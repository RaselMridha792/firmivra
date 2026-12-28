// End-to-end: Compliance Review 3 (firmivra-team #91), P18 / D05 the firm's lead times and internal
// targets, and D03 its audit history period: who may set them, what is audited, that no official
// date or audit entry ever changes, and that one firm never uses another's. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { z } from 'zod';
import {
  ComplianceDeadline,
  ComplianceDeadlineOverview,
  ComplianceCalendarMonth,
  ComplianceDeadlinePage,
  ComplianceSummary,
  ComplianceWorkQueue,
  AuditLogPage,
  FirmSettingPolicyItem,
  FirmSettingPolicyList,
  PayrollSettings,
  type SettingKey,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `cr3c-${key}-${run}@cr3c.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  /** Staff: reaches only client 1 (assigned to them). */
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
};
type Who = { email: string };
const ids = { firmA: '', firmB: '' };
const s = { c1: '', c2: '', b1: '' };

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => {
  viewers += 1;
  return `198.55.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
};

async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .set('x-forwarded-for', viewer())
    .send({ email })
    .expect(200);
  const token = (res.body as { token: string }).token;
  tokens.set(email, token);
  return token;
}

async function call(
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  path: string,
  who: Who | undefined,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);

function exact<S extends z.ZodType>(schema: S, res: Response, status = 200): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}

async function asOwner<T>(
  businessId: string,
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, { kind: 'business', businessId }, work);
  } finally {
    await owner.$disconnect();
  }
}

const auditRows = (entityId: string, businessId = ids.firmA) =>
  asOwner(businessId, (tx) =>
    tx.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } }),
  );

let n = 0;
const name = (what: string) => `Fake ${what} ${run} ${(n += 1)}`;

const mkDeadline = async (body: object = {}, who: Who = people.ownerA) =>
  exact(
    ComplianceDeadline,
    await call('post', '/compliance/deadlines', who, {
      clientId: s.c1,
      name: name('deadline'),
      type: 'TAX_FILING',
      dueOn: '2031-07-08',
      ...body,
    }),
    201,
  );
beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `cr3c-${key.toLowerCase()}-${run}`;
      ids[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  const members = [
    [ids.firmA, people.ownerA.id, 'OWNER'],
    [ids.firmA, people.adminA.id, 'ADMIN'],
    [ids.firmA, people.staffA.id, 'STAFF'],
    [ids.firmB, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(owner, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
    const mk = (displayName: string, assignedUserId?: string) =>
      tx.client.create({
        data: { businessId: ids.firmA, displayName, accountType: 'BUSINESS', assignedUserId },
      });
    s.c1 = (await mk(`Fake Client One ${run}`, people.staffA.id)).id;
    s.c2 = (await mk(`Fake Client Two ${run}`)).id;
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmB }, async (tx) => {
    s.b1 = (
      await tx.client.create({
        data: { businessId: ids.firmB, displayName: `Fake B ${run}`, accountType: 'BUSINESS' },
      })
    ).id;
  });
  await owner.$disconnect();

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
  }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app?.close();
});

const overview = async (id: string, who: Who = people.ownerA, firm = ids.firmA) =>
  exact(
    ComplianceDeadlineOverview,
    await call('get', `/compliance/deadlines/${id}/overview`, who, undefined, firm),
  );

const policies = async (who: Who = people.ownerA, firm = ids.firmA) =>
  exact(FirmSettingPolicyList, await call('get', '/setting-policies', who, undefined, firm)).items;
const versionOf = async (key: SettingKey, who?: Who, firm?: string) =>
  (await policies(who, firm)).find((p) => p.key === key)?.policy?.version ?? null;

/** Saves (or with null, resets) one of the firm's setting policies, as the screens do. */
async function setPolicy(
  key: SettingKey,
  value: string | number | null,
  who: Who = people.ownerA,
  firm = ids.firmA,
) {
  const version = await versionOf(key, who, firm);
  if (value === null) {
    return version === null
      ? undefined
      : exact(
          FirmSettingPolicyItem,
          await call('post', '/setting-policies/reset', who, { key, version }, firm),
        );
  }
  return exact(
    FirmSettingPolicyItem,
    await call('put', '/setting-policies', who, { key, value, locked: false, version }, firm),
  );
}
const TAX_LEAD = 'tax_payment.lead_business_days';
const TAX_CUTOFF = 'tax_payment.cutoff_time';
const RETENTION = 'audit.retention_days';

const savePayroll = (body: object, who: Who = people.ownerA, firm = ids.firmA) =>
  call(
    'put',
    '/payroll/settings',
    who,
    { defaultAssigneeId: null, reminderDaysBefore: 3, staleAfterHours: 48, ...body },
    firm,
  );

/** The deadline's stored dates: what no lead time may ever change. */
const storedDates = (id: string) =>
  asOwner(ids.firmA, (tx) =>
    tx.complianceDeadline.findUniqueOrThrow({
      where: { id },
      select: {
        dueOn: true,
        statutoryDueOn: true,
        extendedDueOn: true,
        paymentDueOn: true,
        updatedAt: true,
      },
    }),
  );

describe('P18 / D05: payroll lead time', () => {
  it('puts the internal target next to the official date, which never moves', async () => {
    // 2031-09-02 is the Tuesday after Labor Day (Monday the 1st).
    const d = await mkDeadline({ type: 'PAYROLL', source: 'GOVERNMENT', dueOn: '2031-09-02' });
    expect(await overview(d.id)).toMatchObject({
      officialDueOn: '2031-09-02',
      internalTarget: null,
      paymentTarget: null,
    });
    const stored = await storedDates(d.id);

    const saved = exact(PayrollSettings, await savePayroll({ processingLeadBusinessDays: 2 }));
    expect(saved).toMatchObject({ processingLeadBusinessDays: 2, submitDaysBefore: 2 });
    const after = await overview(d.id);
    expect(after).toMatchObject({
      officialDueOn: '2031-09-02',
      internalTarget: {
        on: '2031-08-28',
        officialOn: '2031-09-02',
        basis: 'PAYROLL_LEAD_TIME',
        leadBusinessDays: 2,
        cutoffTime: null,
        passed: false,
      },
    });
    exact(PayrollSettings, await savePayroll({ processingLeadBusinessDays: 30 }));
    expect((await overview(d.id)).officialDueOn).toBe('2031-09-02');
    expect(await storedDates(d.id)).toEqual(stored);

    // Left out, the lead time stays; a deadline of another type has none.
    expect(exact(PayrollSettings, await savePayroll({})).processingLeadBusinessDays).toBe(30);
    const filing = await mkDeadline({ type: 'TAX_FILING', dueOn: '2031-09-02' });
    expect((await overview(filing.id)).internalTarget).toBeNull();
    exact(PayrollSettings, await savePayroll({ processingLeadBusinessDays: 0 }));
    expect((await overview(d.id)).internalTarget).toBeNull();
  });

  it('is an Owner or Admin setting from 0 to 30 days, and is audited', async () => {
    for (const bad of [-1, 31, 1.5, '3', null]) {
      expectError(await savePayroll({ processingLeadBusinessDays: bad }), 400, 'VALIDATION_FAILED');
    }
    expect((await savePayroll({ processingLeadBusinessDays: 1 }, people.staffA)).status).toBe(403);
    exact(PayrollSettings, await savePayroll({ processingLeadBusinessDays: 1 }, people.adminA));
    const row = (await auditRows(ids.firmA)).filter((r) => r.action === 'payroll.settings.updated');
    expect(row.at(-1)).toMatchObject({ actorUserId: people.adminA.id });
    expect((row.at(-1)?.metadata as { fields: string[] }).fields).toContain(
      'processingLeadBusinessDays',
    );
    exact(PayrollSettings, await savePayroll({ processingLeadBusinessDays: 0 }));
  });
});

describe('P18 / D05: tax payment lead time and cut-off', () => {
  it('plans the payment from its own official date, over a holiday and a month end', async () => {
    await setPolicy(TAX_LEAD, 3);
    await setPolicy(TAX_CUTOFF, '15:00');
    // Estimated tax due Tuesday 2031-06-03: three business days before is Thursday 2031-05-29;
    // six are over Memorial Day (Monday the 26th), so Friday the 23rd.
    const est = await mkDeadline({
      type: 'ESTIMATED_TAX',
      source: 'GOVERNMENT',
      dueOn: '2031-06-03',
    });
    expect(await overview(est.id)).toMatchObject({
      officialDueOn: '2031-06-03',
      internalTarget: {
        on: '2031-05-29',
        basis: 'TAX_PAYMENT_LEAD_TIME',
        leadBusinessDays: 3,
        cutoffTime: '15:00',
      },
      paymentTarget: null,
    });
    await setPolicy(TAX_LEAD, 6);
    expect((await overview(est.id)).internalTarget?.on).toBe('2031-05-23');

    // A return with a payment date: the filing extension moves neither the payment nor its target.
    const ret = await mkDeadline({
      source: 'GOVERNMENT',
      dueOn: '2031-04-15',
      paymentDueOn: '2031-04-15',
    });
    expect(
      (
        await call('post', `/compliance/deadlines/${ret.id}/extension`, people.ownerA, {
          filedOn: '2026-12-01',
          extendedDueOn: '2031-10-15',
        })
      ).status,
    ).toBe(200);
    const stored = await storedDates(ret.id);
    expect(await overview(ret.id)).toMatchObject({
      officialDueOn: '2031-10-15',
      internalTarget: null,
      paymentTarget: { on: '2031-04-07', officialOn: '2031-04-15' },
      dueDates: { payment: { date: '2031-04-15' } },
    });
    await setPolicy(TAX_LEAD, 1);
    expect(await storedDates(ret.id)).toEqual(stored);
    await setPolicy(TAX_LEAD, null);
    await setPolicy(TAX_CUTOFF, null);
    expect((await overview(ret.id)).paymentTarget).toBeNull();
  });

  it('judges the target by the clock of the firm, not the server', async () => {
    const zone = (timezone: string) =>
      asOwner(ids.firmA, (tx) =>
        tx.businessSettings.upsert({
          where: { businessId: ids.firmA },
          create: { businessId: ids.firmA, timezone },
          update: { timezone },
        }),
      );
    const dayIn = (timeZone: string) =>
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
    // Two zones 26 hours apart are never on the same day.
    const [ahead, behind] = ['Pacific/Kiritimati', 'Etc/GMT+12'];
    // A firm date is kept as it is typed, so its target passes exactly at the end of that day.
    const target = dayIn(behind);
    const d = await mkDeadline({
      source: 'GOVERNMENT',
      statutoryDueOn: '2031-07-08',
      dueOn: target,
      dueOverrideReason: 'Fake: the firm works early',
    });
    await zone(behind);
    expect((await overview(d.id)).internalTarget).toMatchObject({ on: target, passed: false });
    await zone(ahead);
    expect((await overview(d.id)).internalTarget).toMatchObject({ on: target, passed: true });
    await zone('America/New_York');
  });

  it('refuses Staff and values out of range, and never says whose they are', async () => {
    const put = (key: string, value: unknown, who: Who = people.ownerA) =>
      call('put', '/setting-policies', who, { key, value, locked: false, version: null });
    for (const [key, value] of [
      [TAX_LEAD, 31],
      [TAX_LEAD, -1],
      [TAX_LEAD, 1.5],
      [TAX_LEAD, '3'],
      [TAX_CUTOFF, '25:00'],
      [TAX_CUTOFF, '3 PM'],
      [TAX_CUTOFF, 15],
    ] as const) {
      expectError(await put(key, value), 400, 'VALIDATION_FAILED');
    }
    expect((await put(TAX_LEAD, 3, people.staffA)).status).toBe(403);
    expect(await versionOf(TAX_LEAD)).toBeNull();
  });
});

describe('P18 / D05: the list and its CSV', () => {
  it('shows the official date and both targets of each deadline', async () => {
    await setPolicy(TAX_LEAD, 2);
    await setPolicy(TAX_CUTOFF, '14:30');
    exact(PayrollSettings, await savePayroll({ processingLeadBusinessDays: 1 }));
    const label = name('payroll deposit');
    // Saturday 2031-03-15 on file: officially due Monday the 17th.
    await mkDeadline({
      name: label,
      type: 'PAYROLL',
      source: 'GOVERNMENT',
      statutoryDueOn: '2031-03-15',
      dueOn: '2031-03-15',
      paymentDueOn: '2031-03-17',
    });
    const page = exact(
      ComplianceDeadlinePage,
      await call('get', `/compliance/deadlines?search=${encodeURIComponent(label)}`, people.staffA),
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      dueOn: '2031-03-15',
      officialDueOn: '2031-03-17',
      internalTarget: { on: '2031-03-14', basis: 'PAYROLL_LEAD_TIME' },
      paymentTarget: { on: '2031-03-13', officialOn: '2031-03-17', cutoffTime: '14:30' },
    });
    const csv = await call(
      'get',
      `/compliance/deadlines/export?search=${encodeURIComponent(label)}`,
      people.ownerA,
    );
    const [head, row] = csv.text.trim().split('\r\n');
    expect(head).toMatch(
      /,Official due date,Internal target,Official payment date,Payment internal target$/,
    );
    expect(row).toMatch(/,2031-03-17,2031-03-14,2031-03-17,2031-03-13 14:30$/);
  });

  it("never uses another firm's lead times", async () => {
    const body = { type: 'PAYROLL', dueOn: '2031-09-10', paymentDueOn: '2031-09-10' };
    const mine = await mkDeadline(body);
    const theirs = exact(
      ComplianceDeadline,
      await call(
        'post',
        '/compliance/deadlines',
        people.ownerB,
        { ...body, clientId: s.b1, name: name('b deadline') },
        ids.firmB,
      ),
      201,
    );
    expect((await overview(mine.id)).internalTarget?.on).toBe('2031-09-09');
    expect(await overview(theirs.id, people.ownerB, ids.firmB)).toMatchObject({
      internalTarget: null,
      paymentTarget: null,
    });
    // Firm B sets its own, and firm A's stay as they were.
    await setPolicy(TAX_LEAD, 10, people.ownerB, ids.firmB);
    expect((await overview(theirs.id, people.ownerB, ids.firmB)).paymentTarget).toMatchObject({
      on: '2031-08-26',
      cutoffTime: null,
    });
    expect((await overview(mine.id)).paymentTarget).toMatchObject({
      on: '2031-09-08',
      cutoffTime: '14:30',
    });
    // Neither an Owner of B naming firm A, nor B's own list, reaches A's policies.
    expect(
      (await call('get', '/setting-policies', people.ownerB, undefined, ids.firmA)).status,
    ).toBe(404);
    expect(
      (await policies(people.ownerB, ids.firmB)).find((p) => p.key === TAX_CUTOFF)?.policy,
    ).toBeNull();
  });
});

describe('D03: the audit history period', () => {
  const read = async (who: Who = people.ownerA, firm = ids.firmA) => {
    const res = await call('get', '/audit-log', who, undefined, firm);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return AuditLogPage.parse(res.body);
  };

  it('is 7 years from Firmivra until the firm sets 1 to 10 whole years', async () => {
    expect((await read()).retention).toMatchObject({ source: 'FIRMIVRA', appDeletes: false });
    for (const bad of [0, 364, 400, 3651, 11 * 365, 365.5, '365']) {
      expectError(
        await call('put', '/setting-policies', people.ownerA, {
          key: RETENTION,
          value: bad,
          locked: false,
          version: null,
        }),
        400,
        'VALIDATION_FAILED',
      );
    }
    const byStaff = await call('put', '/setting-policies', people.staffA, {
      key: RETENTION,
      value: 365,
      locked: false,
      version: null,
    });
    expect(byStaff.status).toBe(403);
    await setPolicy(RETENTION, 3650, people.adminA);
    expect((await read()).retention).toEqual({ days: 3650, source: 'FIRM', appDeletes: false });
    // Firm B keeps Firmivra's.
    expect((await read(people.ownerB, ids.firmB)).retention?.source).toBe('FIRMIVRA');
  });

  it('deletes nothing when it is shortened, and old entries still open', async () => {
    const old = new Date(Date.now() - 5 * 365 * 86_400_000);
    await asOwner(ids.firmA, (tx) =>
      tx.auditLog.create({
        data: {
          businessId: ids.firmA,
          action: 'fake.old_entry',
          entityType: 'cr3c',
          entityId: run,
          createdAt: old,
        },
      }),
    );
    const count = () => asOwner(ids.firmA, (tx) => tx.auditLog.count());
    const before = await count();
    await setPolicy(RETENTION, 365);
    // Only the change itself (and reads) were added.
    expect(await count()).toBeGreaterThan(before);
    expect(await auditRows(run)).toHaveLength(1);
    const from = encodeURIComponent(new Date(old.getTime() - 86_400_000).toISOString());
    const to = encodeURIComponent(new Date(old.getTime() + 86_400_000).toISOString());
    const res = AuditLogPage.parse(
      (await call('get', `/audit-log?from=${from}&to=${to}&action=fake.`, people.ownerA)).body,
    );
    expect(res.items.map((e) => e.action)).toEqual(['fake.old_entry']);
    expect(res.retention).toMatchObject({ days: 365, source: 'FIRM' });
  });

  it('audits each change with its old and new value and who made it', async () => {
    await setPolicy(RETENTION, null);
    expect((await read()).retention?.source).toBe('FIRMIVRA');
    const rows = (await auditRows(RETENTION)).map((r) => ({
      action: r.action,
      actor: r.actorUserId,
      value: (r.metadata as { changes: { value?: unknown } }).changes.value,
    }));
    expect(rows).toEqual([
      {
        action: 'settings.policy_set',
        actor: people.adminA.id,
        value: { from: null, to: 3650 },
      },
      { action: 'settings.policy_set', actor: people.ownerA.id, value: { from: 3650, to: 365 } },
      { action: 'settings.policy_reset', actor: people.ownerA.id, value: { from: 365, to: null } },
    ]);
  });
});

describe('the official date decides what is past due', () => {
  /** Noon in New York on the day, in another firm's clean list; signed in anew for that day. */
  async function onDay<T>(day: string, work: () => Promise<T>): Promise<T> {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T16:00:00Z`) });
    tokens.delete(people.ownerB.email);
    try {
      return await work();
    } finally {
      vi.useRealTimers();
      tokens.delete(people.ownerB.email);
    }
  }
  const get = (path: string) => call('get', path, people.ownerB, undefined, ids.firmB);
  const list = async (query: string) =>
    exact(ComplianceDeadlinePage, await get(`/compliance/deadlines?${query}`)).items;
  const names = async (query: string) => (await list(query)).map((d) => d.name).sort();

  it('counts from Monday for a Saturday date, in the filter, the counts and the rows', async () => {
    const mk = async (label: string, body: object, dates?: object) => {
      const res = await call(
        'post',
        '/compliance/deadlines',
        people.ownerB,
        { clientId: s.b1, name: label, type: 'TAX_FILING', source: 'GOVERNMENT', ...body },
        ids.firmB,
      );
      const { id } = exact(ComplianceDeadline, res, 201);
      if (dates) {
        await asOwner(ids.firmB, (tx) =>
          tx.complianceDeadline.update({ where: { id }, data: dates }),
        );
      }
      return id;
    };
    const utc = (day: string) => new Date(`${day}T00:00:00Z`);
    // Saturday 2031-03-15 is officially due Monday the 17th.
    const moved = await mk('moved', { dueOn: '2031-03-15' });
    await mk('moved, statutory', { dueOn: '2031-03-15' }, { statutoryDueOn: utc('2031-03-15') });
    await mk('monday', { dueOn: '2031-03-17' });
    // These stay on the Saturday: the firm's own date, a date it set, and an extended date.
    await mk('firm date', { dueOn: '2031-03-15', source: 'FIRM' });
    await mk('firm set', { dueOn: '2031-03-15' }, { statutoryDueOn: utc('2031-03-20') });
    await mk(
      'extended',
      { dueOn: '2031-02-14' },
      { extensionFiledOn: utc('2031-02-10'), extendedDueOn: utc('2031-03-15') },
    );

    const all = ['extended', 'firm date', 'firm set', 'monday', 'moved', 'moved, statutory'];
    const own = ['extended', 'firm date', 'firm set'];
    const pastDue: Record<string, string[]> = {
      '2031-03-15': [],
      '2031-03-16': own,
      '2031-03-17': own,
      '2031-03-18': all,
    };
    for (const [day, expected] of Object.entries(pastDue)) {
      await onDay(day, async () => {
        expect(await names('status=OVERDUE'), day).toEqual(expected);
        expect(await names('status=DUE_SOON'), day).toEqual(
          all.filter((x) => !expected.includes(x)),
        );
        const summary = exact(ComplianceSummary, await get('/compliance/deadlines/summary'));
        expect(summary, day).toMatchObject({
          today: day,
          kpis: { overdue: expected.length, next30Days: all.length - expected.length },
        });
        const queue = exact(ComplianceWorkQueue, await get('/compliance/work-queue'));
        expect(queue.counts.overdue, day).toBe(expected.length);
      });
    }

    await onDay('2031-03-16', async () => {
      const row = (await list('search=moved')).find((d) => d.id === moved);
      expect(row).toMatchObject({
        dueOn: '2031-03-15',
        effectiveDueOn: '2031-03-17',
        displayStatus: 'DUE_SOON',
        daysUntilDue: 1,
      });
      expect(exact(ComplianceDeadline, await get(`/compliance/deadlines/${moved}`))).toMatchObject({
        displayStatus: 'DUE_SOON',
        daysUntilDue: 1,
      });
      // The date range and the calendar use the same date.
      expect(await names('from=2031-03-15&to=2031-03-16')).toEqual(own);
      expect(await names('from=2031-03-17&to=2031-03-17')).toEqual([
        'monday',
        'moved',
        'moved, statutory',
      ]);
      const month = exact(
        ComplianceCalendarMonth,
        await get('/compliance/deadlines/calendar?month=2031-03'),
      );
      expect(month.days.map((d) => [d.date, d.deadlines.length])).toEqual([
        ['2031-03-15', 3],
        ['2031-03-17', 3],
      ]);
    });
  });
});
