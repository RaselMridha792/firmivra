// End-to-end: Compliance & Deadlines Review 3 (firmivra-team #91, part 2). Each row's endpoints,
// who may use them, the audit rows they write, and that firm B never reaches firm A's records.
// Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { z } from 'zod';
import {
  ComplianceDeadline,
  ComplianceDeadlineOverview,
  ComplianceRecurrence,
  ComplianceSuggestionExplanation,
  ComplianceSuggestionPage,
  ComplianceWorkQueue,
  DeadlineChangePreview,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `cr3b-${key}-${run}@cr3b.test` });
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

const auditActions = (entityId: string, businessId = ids.firmA) =>
  asOwner(businessId, async (tx) =>
    (await tx.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } })).map(
      (r) => r.action,
    ),
  );

const DAY = 86_400_000;
// The firm's own day (New York unless it set another zone): what the API judges dates by.
const today = () =>
  new Date(
    `${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())}T00:00:00.000Z`,
  );
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (n: number) => iso(new Date(today().getTime() + n * DAY));

let n = 0;
const name = (what: string) => `Fake ${what} ${run} ${(n += 1)}`;

const mkDeadline = async (body: object = {}, who: Who = people.ownerA) =>
  exact(
    ComplianceDeadline,
    await call('post', '/compliance/deadlines', who, {
      clientId: s.c1,
      name: name('deadline'),
      type: 'TAX_FILING',
      dueOn: plus(40),
      ...body,
    }),
    201,
  );
const act = async (id: string, action: string, body?: object, who: Who = people.ownerA) =>
  call('post', `/compliance/deadlines/${id}/${action}`, who, body);

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `cr3b-${key.toLowerCase()}-${run}`;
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

describe('D05: four separate due dates', () => {
  const overview = async (id: string, who: Who = people.ownerA) =>
    exact(
      ComplianceDeadlineOverview,
      await call('get', `/compliance/deadlines/${id}/overview`, who),
    );

  it('keeps the original, moves a weekend date and keeps filing and payment apart', async () => {
    // 2031-03-15 is a Saturday: the adjusted date is Monday 2031-03-17.
    const d = await mkDeadline({
      source: 'GOVERNMENT',
      statutoryDueOn: '2031-03-15',
      dueOn: '2031-03-15',
      paymentDueOn: '2031-03-15',
    });
    const before = await overview(d.id);
    expect(before.dueDates).toEqual({
      original: { date: '2031-03-15', basis: 'STATUTORY' },
      adjusted: { date: '2031-03-17', movedFor: 'WEEKEND', applies: true },
      extendedFiling: { date: null, filedOn: null },
      payment: { date: '2031-03-15', filingExtensionDoesNotApply: false },
    });
    expect(
      (await act(d.id, 'extension', { filedOn: plus(0), extendedDueOn: '2031-09-15' })).status,
    ).toBe(200);
    const after = await overview(d.id);
    expect(after.dueDates.original).toEqual({ date: '2031-03-15', basis: 'STATUTORY' });
    expect(after.dueDates.extendedFiling).toEqual({ date: '2031-09-15', filedOn: plus(0) });
    expect(after.dueDates.payment).toEqual({
      date: '2031-03-15',
      filingExtensionDoesNotApply: true,
    });
    expect(await auditActions(d.id)).toContain('compliance.deadline.overview-viewed');
  });

  it('moves a federal holiday and leaves a business day alone', async () => {
    // 2031-07-04 is a Friday (Independence Day); 2031-07-08 is a Tuesday.
    const holiday = await mkDeadline({ source: 'GOVERNMENT', dueOn: '2031-07-04' });
    expect((await overview(holiday.id)).dueDates).toMatchObject({
      original: { date: '2031-07-04', basis: 'ENTERED' },
      adjusted: { date: '2031-07-07', movedFor: 'HOLIDAY', applies: true },
      payment: { date: null, filingExtensionDoesNotApply: false },
    });
    const plain = await mkDeadline({ source: 'GOVERNMENT', dueOn: '2031-07-08' });
    expect((await overview(plain.id)).dueDates.adjusted).toEqual({
      date: null,
      movedFor: null,
      applies: true,
    });
    // The firm's own deadline on the holiday is due that day.
    const firm = await mkDeadline({ dueOn: '2031-07-04' });
    expect(await overview(firm.id)).toMatchObject({
      officialDueOn: '2031-07-04',
      internalTarget: null,
      dueDates: { adjusted: { date: null, movedFor: null, applies: false } },
    });
  });

  it('has the deadline reach: Staff see their clients only, firm B never', async () => {
    const mine = await mkDeadline();
    const other = await mkDeadline({ clientId: s.c2 });
    await overview(mine.id, people.staffA);
    expectError(
      await call('get', `/compliance/deadlines/${other.id}/overview`, people.staffA),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(
        'get',
        `/compliance/deadlines/${mine.id}/overview`,
        people.ownerB,
        undefined,
        ids.firmB,
      ),
      404,
      'NOT_FOUND',
    );
    expect((await call('get', `/compliance/deadlines/${mine.id}/overview`, undefined)).status).toBe(
      401,
    );
  });
});

describe('Red-N1: the deadline header', () => {
  const overview = async (id: string, who: Who = people.ownerA) =>
    exact(
      ComplianceDeadlineOverview,
      await call('get', `/compliance/deadlines/${id}/overview`, who),
    );

  it('gives the official date, the firm target apart, the next action and the next reminder', async () => {
    // Statutory Saturday 2031-03-15: officially due Monday the 17th; the firm works to the 10th.
    const d = await mkDeadline({
      source: 'GOVERNMENT',
      statutoryDueOn: '2031-03-15',
      dueOn: '2031-03-10',
      dueOverrideReason: 'Fake: the firm files a week early',
      assignedUserId: people.adminA.id,
      reminders: [
        { daysBefore: 3, inApp: true, channels: ['EMAIL'] },
        { daysBefore: 14, inApp: true },
      ],
    });
    const h = await overview(d.id);
    expect(h).toMatchObject({
      officialDueOn: '2031-03-17',
      internalTarget: { on: '2031-03-10', officialOn: '2031-03-17', basis: 'FIRM_DATE' },
      nextAction: 'START_WORK',
      nextReminder: { on: '2031-02-24', daysBefore: 14, inApp: true, channels: [] },
    });
    expect(h.dueDates.original).toEqual({ date: '2031-03-15', basis: 'STATUTORY' });
  });

  it('shows no internal target when the due date is only the weekend original', async () => {
    const d = await mkDeadline({
      source: 'GOVERNMENT',
      statutoryDueOn: '2031-03-15',
      dueOn: '2031-03-15',
    });
    expect(await overview(d.id)).toMatchObject({
      officialDueOn: '2031-03-17',
      internalTarget: null,
      nextAction: 'ASSIGN_OWNER',
    });
  });

  it('asks for an owner, then a follow-up, then filing once past due, and nothing when closed', async () => {
    const d = await mkDeadline({ dueOn: plus(20) });
    expect((await overview(d.id)).nextAction).toBe('ASSIGN_OWNER');
    expect((await act(d.id, 'waiting-on-client')).status).toBe(200);
    expect((await overview(d.id)).nextAction).toBe('FOLLOW_UP_CLIENT');
    const late = await mkDeadline({ dueOn: plus(-5), assignedUserId: people.adminA.id });
    const lateHeader = await overview(late.id);
    expect(lateHeader).toMatchObject({ nextAction: 'FILE_OR_EXTEND', internalTarget: null });
    expect(
      (await act(late.id, 'not-applicable', { reason: 'Fake: the client closed' })).status,
    ).toBe(200);
    expect(await overview(late.id)).toMatchObject({ nextAction: 'NONE', nextReminder: null });
  });

  it('makes the extended filing date official and leaves no reminder once all have passed', async () => {
    const d = await mkDeadline({
      dueOn: plus(-40),
      assignedUserId: people.adminA.id,
      reminders: [{ daysBefore: 1, inApp: true }],
    });
    expect((await overview(d.id)).nextReminder).toBeNull();
    expect(
      (await act(d.id, 'extension', { filedOn: plus(-41), extendedDueOn: '2031-10-15' })).status,
    ).toBe(200);
    expect(await overview(d.id)).toMatchObject({
      officialDueOn: '2031-10-15',
      internalTarget: null,
      nextAction: 'START_WORK',
      nextReminder: { on: '2031-10-14', daysBefore: 1 },
    });
  });
});

describe('Red-N2: the At Risk work queue', () => {
  const queue = async (filter = 'ALL', who: Who = people.ownerA, businessId = ids.firmA) =>
    exact(
      ComplianceWorkQueue,
      await call(
        'get',
        `/compliance/work-queue?filter=${filter}&pageSize=100`,
        who,
        undefined,
        businessId,
      ),
    );
  const find = (q: ComplianceWorkQueue, id: string) => q.items.find((x) => x.deadline.id === id);

  it('says why each deadline is at risk, who owns it and the next step, and filters', async () => {
    // The default At Risk window is 7 days.
    const overdue = await mkDeadline({ dueOn: plus(-3), assignedUserId: people.adminA.id });
    const blocked = await mkDeadline({ dueOn: plus(3), assignedUserId: people.adminA.id });
    expect((await act(blocked.id, 'waiting-on-client')).status).toBe(200);
    const unassigned = await mkDeadline({ dueOn: plus(2), priority: 'HIGH' });
    const fine = await mkDeadline({ dueOn: plus(2), assignedUserId: people.adminA.id });
    const later = await mkDeadline({ dueOn: plus(30) });

    const all = await queue();
    expect(find(all, overdue.id)).toMatchObject({
      reasons: ['OVERDUE'],
      nextAction: 'FILE_OR_EXTEND',
      deadline: { assignedTo: { userId: people.adminA.id }, daysUntilDue: -3 },
    });
    expect(find(all, blocked.id)).toMatchObject({
      reasons: ['BLOCKED'],
      nextAction: 'FOLLOW_UP_CLIENT',
    });
    expect(find(all, unassigned.id)).toMatchObject({
      reasons: ['UNASSIGNED', 'HIGH_PRIORITY'],
      nextAction: 'ASSIGN_OWNER',
      deadline: { assignedTo: null },
    });
    expect(find(all, fine.id)).toBeUndefined();
    expect(find(all, later.id)).toBeUndefined();
    // Soonest first.
    const days = all.items.map((x) => x.deadline.daysUntilDue);
    expect(days).toEqual([...days].sort((a, b) => a - b));
    expect(all.atRiskDays).toBe(7);

    for (const [filter, id, reason] of [
      ['UNASSIGNED', unassigned.id, 'UNASSIGNED'],
      ['OVERDUE', overdue.id, 'OVERDUE'],
      ['BLOCKED', blocked.id, 'BLOCKED'],
    ] as const) {
      const q = await queue(filter);
      expect(q.items.map((x) => x.deadline.id)).toContain(id);
      expect(q.items.every((x) => x.reasons.includes(reason))).toBe(true);
      expect(q.total).toBe(q.items.length);
    }
    expect(all.counts).toEqual({
      all: all.total,
      unassigned: (await queue('UNASSIGNED')).total,
      overdue: (await queue('OVERDUE')).total,
      blocked: (await queue('BLOCKED')).total,
    });
    expect(
      await asOwner(
        ids.firmA,
        async (tx) =>
          (await tx.auditLog.findMany({ where: { action: 'compliance.work-queue.viewed' } }))
            .length,
      ),
    ).toBeGreaterThan(0);
  });

  it('pages the queue and refuses an unknown filter', async () => {
    await mkDeadline({ dueOn: plus(-1) });
    await mkDeadline({ dueOn: plus(-2) });
    const first = exact(
      ComplianceWorkQueue,
      await call('get', '/compliance/work-queue?pageSize=1&page=2', people.ownerA),
    );
    expect(first).toMatchObject({ page: 2, pageSize: 1 });
    expect(first.items).toHaveLength(1);
    expectError(
      await call('get', '/compliance/work-queue?filter=LATE', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('shows Staff their clients only and firm B none of firm A', async () => {
    const mine = await mkDeadline({ dueOn: plus(-4) });
    const other = await mkDeadline({ clientId: s.c2, dueOn: plus(-4) });
    const staff = await queue('ALL', people.staffA);
    expect(staff.items.map((x) => x.deadline.id)).toContain(mine.id);
    expect(staff.items.map((x) => x.deadline.id)).not.toContain(other.id);
    expect(staff.items.every((x) => x.deadline.client.id === s.c1)).toBe(true);
    const b = await queue('ALL', people.ownerB, ids.firmB);
    expect(b.items.map((x) => x.deadline.id)).not.toContain(mine.id);
    expect(b.counts.all).toBe(0);
    expect((await call('get', '/compliance/work-queue', undefined)).status).toBe(401);
  });
});

describe('Red-N3: why a deadline was suggested', () => {
  const explain = (id: string, who: Who = people.ownerA, businessId = ids.firmA) =>
    call('get', `/compliance/suggestions/${id}/explanation`, who, undefined, businessId);
  let review = '';
  let suggested = '';
  let ruleId = '';

  beforeAll(async () => {
    // Client 2 is a Georgia S corporation; client 1 has no entity type or state recorded.
    await asOwner(ids.firmA, (tx) =>
      tx.clientProfile.create({
        data: { clientId: s.c2, businessId: ids.firmA, entityType: 'S_CORPORATION', state: 'GA' },
      }),
    );
    const rec = exact(
      ComplianceRecurrence,
      await call('post', '/compliance/recurrences', people.ownerA, {
        name: name('state report'),
        type: 'ANNUAL_REPORT',
        frequency: 'ANNUAL',
        repeatRule: { month: 4, day: 15 },
        startOn: plus(1),
      }),
      201,
    );
    const rule = await call('post', '/compliance/applicability-rules', people.ownerA, {
      name: name('S corps in Georgia'),
      target: { kind: 'RECURRENCE', id: rec.id },
      entityTypes: ['S_CORPORATION'],
      states: ['GA'],
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);
    ruleId = (rule.body as { id: string }).id;
    const generated = await call('post', '/compliance/suggestions', people.ownerA, {
      ruleId,
      dueOn: '2031-04-15',
    });
    expect(generated.status, JSON.stringify(generated.body)).toBe(200);
    const list = exact(
      ComplianceSuggestionPage,
      await call('get', `/compliance/suggestions?ruleId=${ruleId}&pageSize=100`, people.ownerA),
    );
    review = list.items.find((x) => x.client.id === s.c1)?.id ?? '';
    suggested = list.items.find((x) => x.client.id === s.c2)?.id ?? '';
    expect([review, suggested].every(Boolean)).toBe(true);
  });

  it('names the rule, the client values it read and where the date came from', async () => {
    const e = exact(ComplianceSuggestionExplanation, await explain(suggested));
    expect(e).toMatchObject({
      decision: 'SUGGESTED',
      rule: { id: ruleId, version: 1, currentVersion: 1 },
      manualChecks: [],
      dateSource: { kind: 'RECURRENCE', dueOn: '2031-04-15', fixed: false, calendar: null },
    });
    expect(e.inputs).toEqual([
      {
        field: 'ENTITY_TYPE',
        label: 'Entity type',
        ruleAsks: 'One of: S corporation',
        clientValue: 'S corporation',
        updateAt: { label: 'Edit Client > Entity type', href: `/clients/${s.c2}?edit=1` },
      },
      {
        field: 'STATE',
        label: 'State',
        ruleAsks: 'One of: GA',
        clientValue: 'GA',
        updateAt: { label: 'Edit Client > State', href: `/clients/${s.c2}?edit=1` },
      },
    ]);
    expect(await auditActions(suggested)).toContain('compliance.suggestion.explained');
  });

  it('names each missing field and where staff update it', async () => {
    const e = exact(ComplianceSuggestionExplanation, await explain(review));
    expect(e.decision).toBe('NEEDS_REVIEW');
    expect(e.inputs.map((i) => [i.field, i.clientValue, i.updateAt.href])).toEqual([
      ['ENTITY_TYPE', null, `/clients/${s.c1}?edit=1`],
      ['STATE', null, `/clients/${s.c1}?edit=1`],
    ]);
  });

  it('shows the newer rule version once the rule changes', async () => {
    expect(
      (
        await call('patch', `/compliance/applicability-rules/${ruleId}`, people.ownerA, {
          states: ['GA', 'FL'],
        })
      ).status,
    ).toBe(200);
    const e = exact(ComplianceSuggestionExplanation, await explain(suggested));
    expect(e.rule).toMatchObject({ version: 1, currentVersion: 2 });
    expect(e.inputs[1]?.ruleAsks).toBe('One of: GA, FL');
  });

  it('has the suggestion reach: Staff their clients only, firm B never', async () => {
    exact(ComplianceSuggestionExplanation, await explain(review, people.staffA));
    expectError(await explain(suggested, people.staffA), 404, 'NOT_FOUND');
    expectError(await explain(suggested, people.ownerB, ids.firmB), 404, 'NOT_FOUND');
    expectError(await explain(randomUUID()), 404, 'NOT_FOUND');
    expect(
      (await call('get', `/compliance/suggestions/${suggested}/explanation`, undefined)).status,
    ).toBe(401);
  });
});

describe('Red-N4: preview a deadline edit before saving', () => {
  const preview = (id: string, body: object, who: Who = people.ownerA, businessId = ids.firmA) =>
    call('post', `/compliance/deadlines/${id}/change-preview`, who, body, businessId);

  it('shows which dates, reminders and linked tasks change or stay, and saves nothing', async () => {
    const d = await mkDeadline({
      dueOn: '2031-04-15',
      paymentDueOn: '2031-04-15',
      reminders: [
        { daysBefore: 7, inApp: true },
        { daysBefore: 1, inApp: true },
      ],
    });
    expect((await act(d.id, 'tasks', {})).status).toBe(200);
    const p = exact(
      DeadlineChangePreview,
      await preview(d.id, {
        dueOn: '2031-04-20',
        paymentDueOn: '2031-04-15',
        reminders: [
          { daysBefore: 7, inApp: true },
          { daysBefore: 14, inApp: true },
        ],
      }),
    );
    expect(p.dates).toEqual([
      { field: 'DUE', before: '2031-04-15', after: '2031-04-20', change: 'CHANGES' },
      { field: 'STATUTORY', before: null, after: null, change: 'STAYS' },
      { field: 'PAYMENT', before: '2031-04-15', after: '2031-04-15', change: 'STAYS' },
    ]);
    expect(p.reminders).toEqual([
      { daysBefore: 14, before: null, after: '2031-04-06', change: 'ADDED' },
      { daysBefore: 7, before: '2031-04-08', after: '2031-04-13', change: 'CHANGES' },
      { daysBefore: 1, before: '2031-04-14', after: null, change: 'REMOVED' },
    ]);
    expect(p.remindersCountFrom).toEqual({ field: 'DUE', on: '2031-04-20' });
    expect(p.tasks).toHaveLength(1);
    expect(p.recurrence).toBeNull();
    const after = exact(
      ComplianceDeadline,
      await call('get', `/compliance/deadlines/${d.id}`, people.ownerA),
    );
    expect(after.dueOn).toBe('2031-04-15');
    expect(after.reminders.map((r) => r.daysBefore)).toEqual([7, 1]);
    expect(await auditActions(d.id)).toContain('compliance.deadline.change-previewed');
  });

  it('shows the statutory date the save will keep, and the save keeps it', async () => {
    // A government deadline with no statutory date on file.
    const d = await mkDeadline({ source: 'GOVERNMENT', dueOn: '2031-04-15', reminders: [] });
    expect(d.statutoryDueOn).toBeNull();
    const body = { dueOn: '2031-04-10', paymentDueOn: null, reminders: [] };
    const statutory = async (over: object = {}) =>
      exact(DeadlineChangePreview, await preview(d.id, { ...body, ...over })).dates[1];
    const added = { field: 'STATUTORY', before: null, after: '2031-04-15', change: 'ADDED' };
    expect(await statutory()).toEqual(added);
    // Saved as the firm's own in the same edit, it has none.
    expect(await statutory({ source: 'FIRM' })).toMatchObject({ after: null, change: 'STAYS' });
    const saved = exact(
      ComplianceDeadline,
      await call('patch', `/compliance/deadlines/${d.id}`, people.ownerA, {
        dueOn: '2031-04-10',
        dueOverrideReason: 'Fake: filed early',
      }),
    );
    expect(saved).toMatchObject({ dueOn: '2031-04-10', statutoryDueOn: '2031-04-15' });
  });

  it('warns of a due date after the extended filing date, which the save refuses', async () => {
    const d = await mkDeadline({ dueOn: '2031-04-15', reminders: [] });
    expect(
      (await act(d.id, 'extension', { filedOn: plus(0), extendedDueOn: '2031-10-15' })).status,
    ).toBe(200);
    const body = { paymentDueOn: null, reminders: [] };
    const late = exact(
      DeadlineChangePreview,
      await preview(d.id, { ...body, dueOn: '2031-10-16' }),
    );
    expect(late.dueAfterExtended).toBe(true);
    const ok = exact(DeadlineChangePreview, await preview(d.id, { ...body, dueOn: '2031-10-14' }));
    expect(ok.dueAfterExtended).toBe(false);
    expectError(
      await call('patch', `/compliance/deadlines/${d.id}`, people.ownerA, { dueOn: '2031-10-16' }),
      409,
      'DEADLINE_STATE',
    );
  });

  it('keeps reminders on the extended date when the due date moves', async () => {
    const d = await mkDeadline({
      dueOn: '2031-04-15',
      reminders: [{ daysBefore: 5, inApp: true }],
    });
    expect(
      (await act(d.id, 'extension', { filedOn: plus(0), extendedDueOn: '2031-10-15' })).status,
    ).toBe(200);
    const p = exact(
      DeadlineChangePreview,
      await preview(d.id, {
        dueOn: '2031-04-10',
        paymentDueOn: null,
        reminders: [{ daysBefore: 5, inApp: true }],
      }),
    );
    expect(p.reminders).toEqual([
      { daysBefore: 5, before: '2031-10-10', after: '2031-10-10', change: 'STAYS' },
    ]);
    expect(p.remindersCountFrom).toEqual({ field: 'EXTENDED', on: '2031-10-15' });
  });

  it('has the deadline reach and refuses a bad body', async () => {
    const mine = await mkDeadline();
    const other = await mkDeadline({ clientId: s.c2 });
    const body = { dueOn: '2031-05-01', paymentDueOn: null, reminders: [] };
    exact(DeadlineChangePreview, await preview(mine.id, body, people.staffA));
    expectError(await preview(other.id, body, people.staffA), 404, 'NOT_FOUND');
    expectError(await preview(mine.id, body, people.ownerB, ids.firmB), 404, 'NOT_FOUND');
    expectError(await preview(mine.id, { dueOn: 'soon' }), 400, 'VALIDATION_FAILED');
    expect(
      (await call('post', `/compliance/deadlines/${mine.id}/change-preview`, undefined, body))
        .status,
    ).toBe(401);
  });
});

const deadlineCount = () =>
  asOwner(ids.firmA, (tx) => tx.complianceDeadline.count({ where: { businessId: ids.firmA } }));
const mkTemplate = async (body: object = {}, who: Who = people.ownerA) =>
  call('post', '/compliance/recurrences', who, {
    name: name('template'),
    type: 'TAX_FILING',
    frequency: 'ANNUAL',
    repeatRule: { month: 3, day: 15 },
    isTemplate: true,
    ...body,
  });

describe('P13: Save as Template makes one template and no deadline', () => {
  it('saves exactly one template without a one-off due date or a deadline', async () => {
    const before = await deadlineCount();
    const t = exact(ComplianceRecurrence, await mkTemplate({ agency: 'IRS' }), 201);
    expect(t).toMatchObject({
      isTemplate: true,
      status: 'ACTIVE',
      startOn: null,
      nextDueOn: null,
      deadlineCount: 0,
      repeatRule: { month: 3, day: 15 },
    });
    expect(await deadlineCount()).toBe(before);
    const same = await asOwner(ids.firmA, (tx) =>
      tx.complianceRecurrence.count({ where: { businessId: ids.firmA, name: t.name } }),
    );
    expect(same).toBe(1);
    expect(await auditActions(t.id)).toEqual(['compliance.recurrence.created']);
  });

  it('names the missing template fields and refuses a second template with the same name', async () => {
    const res = await mkTemplate({ name: '', repeatRule: {} });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    const fields = (res.body as { error: { details?: { path: string }[] } }).error.details?.map(
      (d) => d.path,
    );
    expect(fields).toEqual(expect.arrayContaining(['name', 'repeatRule']));
    const t = exact(ComplianceRecurrence, await mkTemplate(), 201);
    expectError(await mkTemplate({ name: t.name }), 409, 'DUPLICATE');
  });

  it('is for the Owner and Admin only', async () => {
    exact(ComplianceRecurrence, await mkTemplate({}, people.adminA), 201);
    expectError(await mkTemplate({}, people.staffA), 403, 'FORBIDDEN');
  });
});

describe('P15: restore an archived recurring template or definition', () => {
  const restore = (id: string, who: Who = people.ownerA, businessId = ids.firmA) =>
    call('post', `/compliance/recurrences/${id}/restore`, who, undefined, businessId);
  const archive = (id: string) =>
    call('post', `/compliance/recurrences/${id}/archive`, people.ownerA);

  it('brings the same template back as active, with its settings and history', async () => {
    const t = exact(
      ComplianceRecurrence,
      await mkTemplate({ agency: 'IRS', relatedForm: '1065' }),
      201,
    );
    exact(ComplianceRecurrence, await archive(t.id));
    const restored = exact(ComplianceRecurrence, await restore(t.id));
    expect(restored).toMatchObject({
      id: t.id,
      name: t.name,
      agency: 'IRS',
      relatedForm: '1065',
      repeatRule: t.repeatRule,
      createdAt: t.createdAt,
      status: 'ACTIVE',
      pausedAt: null,
      endedAt: null,
    });
    expect(await auditActions(t.id)).toEqual([
      'compliance.recurrence.created',
      'compliance.recurrence.archived',
      'compliance.recurrence.restored',
    ]);
    const listed = (
      await call(
        'get',
        '/compliance/recurrences?templates=true&status=ACTIVE&pageSize=100',
        people.ownerA,
      )
    ).body as { items: { id: string }[] };
    expect(listed.items.map((r) => r.id)).toContain(t.id);
  });

  it('keeps an archived template out of the active template list until it is restored', async () => {
    const t = exact(ComplianceRecurrence, await mkTemplate(), 201);
    exact(ComplianceRecurrence, await archive(t.id));
    const listed = (
      await call(
        'get',
        '/compliance/recurrences?templates=true&status=ACTIVE&pageSize=100',
        people.ownerA,
      )
    ).body as { items: { id: string }[] };
    expect(listed.items.map((r) => r.id)).not.toContain(t.id);
  });

  it('brings a recurring definition back paused, so it makes nothing until resumed', async () => {
    const r = exact(
      ComplianceRecurrence,
      await call('post', '/compliance/recurrences', people.ownerA, {
        name: name('recurring'),
        type: 'TAX_FILING',
        frequency: 'ANNUAL',
        repeatRule: { month: 4, day: 15 },
        startOn: plus(1),
      }),
      201,
    );
    exact(
      ComplianceRecurrence,
      await call('post', `/compliance/recurrences/${r.id}/end`, people.ownerA),
    );
    exact(ComplianceRecurrence, await archive(r.id));
    const restored = exact(ComplianceRecurrence, await restore(r.id, people.adminA));
    expect(restored).toMatchObject({ id: r.id, status: 'PAUSED', endedAt: null, nextDueOn: null });
    expect(restored.pausedAt).not.toBeNull();
  });

  it('restores only an archived one, for the Owner and Admin, in their own firm', async () => {
    const t = exact(ComplianceRecurrence, await mkTemplate(), 201);
    expectError(await restore(t.id), 409, 'RECURRENCE_STATE');
    exact(ComplianceRecurrence, await archive(t.id));
    expectError(await restore(t.id, people.staffA), 403, 'FORBIDDEN');
    expectError(await restore(t.id, people.ownerB, ids.firmB), 404, 'NOT_FOUND');
    expectError(await restore(randomUUID()), 404, 'NOT_FOUND');
    expect((await call('post', `/compliance/recurrences/${t.id}/restore`, undefined)).status).toBe(
      401,
    );
    expect(await auditActions(t.id)).not.toContain('compliance.recurrence.restored');
  });
});
