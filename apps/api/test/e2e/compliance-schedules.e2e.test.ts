// End-to-end: Compliance & Deadlines Review 3 (firmivra-team #91): client schedules by service
// (D01), the reminders a deadline takes from the firm default (D04) and Send Reminder Now. Who may
// use each, what each writes, the audit rows, and that firm B never reaches firm A. Synthetic data
// only; fixed future dates, so nothing depends on the time of day.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { z } from 'zod';
import {
  ClientServiceSchedules,
  ComplianceDeadline,
  ComplianceDeadlineOverview,
  ComplianceDeadlinePage,
  ComplianceSettings,
  ComplianceTarget,
  FirmServiceScheduleList,
  INTAKE_FORMS,
  MyServiceSchedules,
  NotificationList,
  ReminderNowPreview,
  SendReminderNowResult,
  ServiceUsage,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { AuditService } from '../../src/audit/audit.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { lockVersion } from '../../src/intake/intake-submit.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `csch-${key}-${run}@csch.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  /** Staff: reaches only client 1 (assigned to them). */
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
  /** Client 1's logins, and client 2's main one. */
  clientA: person('client-a'),
  spouseA: person('spouse-a'),
  authorizedA: person('authorized-a'),
  clientTwo: person('client-two'),
};
const CLIENT_LOGINS = ['clientA', 'spouseA', 'authorizedA', 'clientTwo'];
type Who = { email: string };
const ids = { firmA: '', firmB: '' };
const slugA = `csch-firma-${run}`;
const s = { c1: '', c2: '', b1: '' };
/** Firm A's services: c1 has both of its engagements' services, c2 only the tax one. */
const svc = { tax: '', books: '', unused: '', b: '' };
const eng = { c1Tax: '', c1Books: '' };
const account = { clientA: '', clientTwo: '' };

const outbox: NotifyMessage[] = [];
const delivery = { failing: false };

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => {
  viewers += 1;
  return `198.56.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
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

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
async function call(
  method: Method,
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
async function portal(method: Method, path: string, who: Who, body?: object): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/portal/${slugA}/me${path}`)
    .set('authorization', `Bearer ${await tokenFor(who.email)}`)
    .set('x-forwarded-for', viewer());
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
const auditRows = (entityId: string, action: string) =>
  asOwner(ids.firmA, (tx) =>
    tx.auditLog.findMany({
      where: { entityId, action },
      orderBy: { createdAt: 'asc' },
      select: { actorUserId: true, metadata: true },
    }),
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
      dueOn: '2031-05-20',
      ...body,
    }),
    201,
  );
const getDeadline = async (id: string) =>
  exact(ComplianceDeadline, await call('get', `/compliance/deadlines/${id}`, people.ownerA));
const act = async (id: string, action: string, body?: object) => {
  const res = await call('post', `/compliance/deadlines/${id}/${action}`, people.ownerA, body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const target = async (id: string, who: Who = people.ownerA) =>
  exact(ComplianceTarget, await call('get', `/compliance/deadlines/${id}/target`, who));

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      const pool = CLIENT_LOGINS.includes(key) ? 'CLIENT' : 'STAFF';
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool, email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `csch-${key.toLowerCase()}-${run}`;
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
    const client = async (displayName: string, assignedUserId?: string) =>
      (
        await tx.client.create({
          data: { businessId: ids.firmA, displayName, accountType: 'BUSINESS', assignedUserId },
        })
      ).id;
    s.c1 = await client(`Fake Client One ${run}`, people.staffA.id);
    s.c2 = await client(`Fake Client Two ${run}`);
    const service = async (kind: 'ANNUAL_TAX' | 'BOOKKEEPING' | 'OTHER', title: string) =>
      (
        await tx.service.create({
          data: {
            businessId: ids.firmA,
            kind,
            name: `Fake ${title} ${run}`,
            status: 'ACTIVE',
            // Its intake is submitted below without a signature.
            agreementOff: kind === 'BOOKKEEPING',
          },
        })
      ).id;
    svc.tax = await service('ANNUAL_TAX', 'Tax');
    svc.books = await service('BOOKKEEPING', 'Books');
    svc.unused = await service('OTHER', 'Unused');
    const engagement = async (clientId: string, serviceId: string) =>
      (
        await tx.engagement.create({
          data: {
            businessId: ids.firmA,
            clientId,
            serviceId,
            title: name('engagement'),
            status: 'ACTIVE',
          },
        })
      ).id;
    eng.c1Tax = await engagement(s.c1, svc.tax);
    eng.c1Books = await engagement(s.c1, svc.books);
    await engagement(s.c2, svc.tax);
    const login = async (p: { id: string; email: string }, clientId: string, role: string) =>
      (
        await tx.clientAccount.create({
          data: {
            businessId: ids.firmA,
            clientId,
            userId: p.id,
            email: p.email,
            status: 'ACTIVE',
            portalRole: role as 'PRIMARY',
          },
        })
      ).id;
    account.clientA = await login(people.clientA, s.c1, 'PRIMARY');
    await login(people.spouseA, s.c1, 'SPOUSE');
    await login(people.authorizedA, s.c1, 'AUTHORIZED');
    account.clientTwo = await login(people.clientTwo, s.c2, 'PRIMARY');
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmB }, async (tx) => {
    s.b1 = (
      await tx.client.create({
        data: { businessId: ids.firmB, displayName: `Fake B ${run}`, accountType: 'BUSINESS' },
      })
    ).id;
    svc.b = (
      await tx.service.create({
        data: { businessId: ids.firmB, kind: 'OTHER', name: `Fake B ${run}`, status: 'ACTIVE' },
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({
      send: async (message: NotifyMessage) => {
        // Long enough that two clicks sent together really overlap.
        await new Promise((done) => setTimeout(done, 50));
        if (delivery.failing) {
          const error = new Error('provider down');
          error.name = 'NotifyDeliveryError';
          throw error;
        }
        outbox.push(message);
      },
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app?.close();
});
beforeEach(() => {
  outbox.length = 0;
  delivery.failing = false;
});

const monthly = (dayOfMonth: number) => ({ cadence: 'MONTHLY', dayOfMonth });

describe('D01: schedules by service and the target date', () => {
  const FIRM = '/compliance/service-schedules';
  const ofClient = (id = s.c1) => `/clients/${id}/compliance/schedules`;
  const mine = '/compliance/schedules';
  const itemOf = (list: ClientServiceSchedules, id: string) =>
    list.items.find((i) => i.service.id === id);

  it('takes the first of portal, client, intake, firm default and the authority date', async () => {
    const d = await mkDeadline({ engagementId: eng.c1Books, type: 'BOOKKEEPING' });
    expect(await target(d.id)).toMatchObject({
      service: { id: svc.books },
      source: 'AUTHORITY',
      schedule: null,
      targetOn: '2031-05-20',
      officialDueOn: '2031-05-20',
    });

    // The firm default.
    const firm = exact(
      FirmServiceScheduleList,
      await call('put', `${FIRM}/${svc.books}`, people.adminA, monthly(15)),
    );
    expect(firm.items.find((i) => i.service.id === svc.books)?.schedule).toEqual(monthly(15));
    expect(await target(d.id)).toMatchObject({ source: 'FIRM_DEFAULT', targetOn: '2031-05-15' });

    // The intake answer: the version is locked by the same function every submit uses.
    const audit = app.get(AuditService);
    const submit = async (answer: string | null) =>
      asOwner(ids.firmA, async (tx) => {
        const definition = INTAKE_FORMS.BOOKKEEPING!;
        const form = await tx.intakeForm.create({
          data: {
            businessId: ids.firmA,
            serviceId: svc.books,
            title: name('form'),
            version: (n += 1),
            definition: definition as never,
            status: 'PUBLISHED',
            publishedAt: new Date(),
          },
        });
        const intake = await tx.intake.create({
          data: {
            businessId: ids.firmA,
            formId: form.id,
            engagementId: eng.c1Books,
            status: 'IN_PROGRESS',
          },
        });
        const draft = await tx.intakeSubmission.create({
          data: { businessId: ids.firmA, intakeId: intake.id, version: 1, answers: {} },
        });
        await lockVersion(
          tx,
          audit,
          { businessId: ids.firmA, intakeId: intake.id, submissionId: draft.id },
          answer ? { serviceSchedule: answer } : {},
          people.clientA.id,
          null,
        );
      });
    // The audit row needs its firm where there is no request; the submit routes have one.
    const at = { businessId: ids.firmA, actorUserId: people.clientA.id };
    const logIn = audit.logIn.bind(audit);
    audit.logIn = (tx, action, entity, metadata) => logIn(tx, action, entity, metadata, at);
    try {
      await submit(null);
      expect((await target(d.id)).source).toBe('FIRM_DEFAULT');
      await submit('MONTHLY_10');
    } finally {
      audit.logIn = logIn;
    }
    expect(await target(d.id)).toMatchObject({ source: 'INTAKE', targetOn: '2031-05-10' });

    // Staff set the client's own; then the client chooses in the portal.
    exact(
      ClientServiceSchedules,
      await call('put', `${ofClient()}/${svc.books}`, people.staffA, monthly(8)),
    );
    expect(await target(d.id)).toMatchObject({ source: 'CLIENT', targetOn: '2031-05-08' });
    const chosen = exact(
      MyServiceSchedules,
      await portal('put', `${mine}/${svc.books}`, people.clientA, monthly(5)),
    );
    expect(chosen.items.find((i) => i.service.id === svc.books)?.preference).toEqual(monthly(5));
    expect(await target(d.id)).toMatchObject({ source: 'PORTAL', targetOn: '2031-05-05' });

    // The header and the list say the same target.
    const internalTarget = { on: '2031-05-05', officialOn: '2031-05-20', basis: 'PORTAL' };
    expect(
      exact(
        ComplianceDeadlineOverview,
        await call('get', `/compliance/deadlines/${d.id}/overview`, people.staffA),
      ),
    ).toMatchObject({ officialDueOn: '2031-05-20', internalTarget });
    const rows = exact(
      ComplianceDeadlinePage,
      await call('get', `/compliance/deadlines?clientId=${s.c1}`, people.staffA),
    );
    expect(rows.items.find((r) => r.id === d.id)).toMatchObject({ internalTarget });

    const list = exact(ClientServiceSchedules, await call('get', ofClient(), people.staffA));
    expect(itemOf(list, svc.books)).toMatchObject({
      portal: monthly(5),
      client: monthly(8),
      intake: monthly(10),
      firmDefault: monthly(15),
      source: 'PORTAL',
      schedule: monthly(5),
    });

    // Each one removed, the next counts again; the due dates never moved.
    await portal('delete', `${mine}/${svc.books}`, people.clientA);
    expect((await target(d.id)).source).toBe('CLIENT');
    await call('delete', `${ofClient()}/${svc.books}`, people.ownerA);
    expect((await target(d.id)).source).toBe('INTAKE');
    expect(await getDeadline(d.id)).toMatchObject({ dueOn: '2031-05-20', statutoryDueOn: null });
    const saved = await auditRows(s.c1, 'client.service-schedule.saved');
    expect(saved.map((r) => (r.metadata as { via: string }).via)).toEqual([
      'INTAKE',
      'STAFF',
      'PORTAL',
    ]);
    expect(await auditRows(s.c1, 'client.service-schedule.removed')).toHaveLength(2);
    expect(await auditRows(svc.books, 'compliance.service-schedule.saved')).toHaveLength(1);
  });

  it('is never after the official due date and stays apart from the statutory one', async () => {
    await call('put', `${ofClient()}/${svc.tax}`, people.ownerA, monthly(28));
    // Statutory Saturday 2031-03-15: officially due Monday the 17th.
    const d = await mkDeadline({
      source: 'GOVERNMENT',
      statutoryDueOn: '2031-03-15',
      dueOn: '2031-03-15',
    });
    // No engagement: the client's one annual tax service.
    expect(await target(d.id)).toMatchObject({
      service: { id: svc.tax },
      source: 'CLIENT',
      targetOn: '2031-03-17',
      officialDueOn: '2031-03-17',
    });
    await call('put', `${ofClient()}/${svc.tax}`, people.ownerA, monthly(3));
    expect((await target(d.id)).targetOn).toBe('2031-03-03');
    const h = exact(
      ComplianceDeadlineOverview,
      await call('get', `/compliance/deadlines/${d.id}/overview`, people.ownerA),
    );
    expect(h.officialDueOn).toBe('2031-03-17');
    expect(h.dueDates.original).toEqual({ date: '2031-03-15', basis: 'STATUTORY' });
    expect(await auditRows(d.id, 'compliance.deadline.target-viewed')).toHaveLength(2);
    // A type that is no service's own work has no schedule.
    const other = await mkDeadline({ type: 'OTHER' });
    expect(await target(other.id)).toMatchObject({ service: null, source: 'AUTHORITY' });
  });

  it('is never after the date the team chose on the deadline, in every place it shows', async () => {
    const d = await mkDeadline({
      source: 'GOVERNMENT',
      statutoryDueOn: '2031-05-20',
      dueOn: '2031-05-12',
      dueOverrideReason: 'Fake: filed a week early',
    });
    const shown = async () => {
      const card = await target(d.id);
      const header = exact(
        ComplianceDeadlineOverview,
        await call('get', `/compliance/deadlines/${d.id}/overview`, people.ownerA),
      );
      const search = `search=${encodeURIComponent(d.name)}`;
      const list = exact(
        ComplianceDeadlinePage,
        await call('get', `/compliance/deadlines?${search}`, people.ownerA),
      );
      const csv = await call('get', `/compliance/deadlines/export?${search}`, people.ownerA);
      expect(csv.status).toBe(200);
      const [head, line] = csv.text.split('\r\n').map((l) => l.split(','));
      const cell = line![head!.indexOf('Internal target')]!;
      expect([card.officialDueOn, header.officialDueOn]).toEqual(['2031-05-20', '2031-05-20']);
      expect(list.items).toHaveLength(1);
      return [
        [card.targetOn, card.source],
        [header.internalTarget?.on, header.internalTarget?.basis],
        [list.items[0]!.internalTarget?.on, list.items[0]!.internalTarget?.basis],
        cell,
      ];
    };
    const everywhere = (on: string, why: string) => [
      [on, why],
      [on, why],
      [on, why],
      expect.stringContaining(on),
    ];
    const path = `${ofClient()}/${svc.tax}`;
    exact(ClientServiceSchedules, await call('put', path, people.ownerA, monthly(8)));
    expect(await shown()).toEqual(everywhere('2031-05-08', 'CLIENT'));
    exact(ClientServiceSchedules, await call('put', path, people.ownerA, monthly(15)));
    expect(await shown()).toEqual(everywhere('2031-05-12', 'FIRM_DATE'));
    expect((await target(d.id)).schedule).toEqual(monthly(15));
  });

  it('only Owners and Admins change the firm default; Staff read it', async () => {
    const path = `${FIRM}/${svc.unused}`;
    exact(FirmServiceScheduleList, await call('put', path, people.ownerA, monthly(9)));
    expectError(await call('put', path, people.staffA, monthly(2)), 403, 'FORBIDDEN');
    expectError(await call('delete', path, people.staffA), 403, 'FORBIDDEN');
    const read = async (who: Who) =>
      exact(FirmServiceScheduleList, await call('get', FIRM, who)).items.find(
        (i) => i.service.id === svc.unused,
      )?.schedule;
    expect(await read(people.staffA)).toEqual(monthly(9));
    // A service with a schedule is in use: it is archived, never deleted.
    const deletable = async () =>
      exact(ServiceUsage, await call('get', `/catalog/services/${svc.unused}/usage`, people.ownerA))
        .deletable;
    expect(await deletable()).toBe(false);
    exact(FirmServiceScheduleList, await call('delete', path, people.adminA));
    expect(await read(people.staffA)).toBeNull();
    expect(await deletable()).toBe(true);
  });

  it('keeps each side to its own: roles, reach, logins and firms', async () => {
    const path = `${ofClient(s.c2)}`;
    expectError(await call('get', path, people.staffA), 404, 'NOT_FOUND');
    expectError(
      await call('put', `${path}/${svc.tax}`, people.staffA, monthly(1)),
      404,
      'NOT_FOUND',
    );
    // A service this client does not have, and another firm's.
    for (const id of [svc.unused, svc.b]) {
      expectError(
        await call('put', `${ofClient()}/${id}`, people.ownerA, monthly(1)),
        404,
        'NOT_FOUND',
      );
      expectError(
        await portal('put', `${mine}/${id}`, people.clientA, monthly(1)),
        404,
        'NOT_FOUND',
      );
    }
    expectError(await call('put', `${FIRM}/${svc.b}`, people.ownerA, monthly(1)), 404, 'NOT_FOUND');
    expectError(
      await call('get', ofClient(), people.ownerB, undefined, ids.firmB),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('put', `${FIRM}/${svc.tax}`, people.ownerA, monthly(32)),
      400,
      'VALIDATION_FAILED',
    );
    expect((await call('get', FIRM, undefined)).status).toBe(401);
    // The client sees only their services and their own choices, never the firm's schedules.
    const two = exact(MyServiceSchedules, await portal('get', mine, people.clientTwo));
    expect(two.items.map((i) => i.service.id)).toEqual([svc.tax]);
    // A spouse login reads, an authorized one does not; neither changes.
    exact(MyServiceSchedules, await portal('get', mine, people.spouseA));
    for (const who of [people.spouseA, people.authorizedA]) {
      expectError(await portal('put', `${mine}/${svc.tax}`, who, monthly(1)), 403, 'FORBIDDEN');
    }
    expectError(await portal('get', mine, people.authorizedA), 403, 'FORBIDDEN');
  });
});

describe('D04: reminders inherited from the firm default', () => {
  const days = (d: ComplianceDeadline) => d.reminders.map((r) => r.daysBefore);
  const setDefault = async (...list: number[]) =>
    exact(
      ComplianceSettings,
      await call('patch', '/compliance/settings', people.ownerA, {
        defaultReminders: list.map((daysBefore) => ({ daysBefore, inApp: true, channels: [] })),
      }),
    );

  it('open deadlines that inherit follow the default; own, closed and archived ones do not', async () => {
    await setDefault(14, 7);
    const inherits = await mkDeadline();
    const own = await mkDeadline({ reminders: [{ daysBefore: 3, inApp: true }] });
    const none = await mkDeadline({ reminders: [] });
    const closed = await mkDeadline();
    const archived = await mkDeadline();
    await act(closed.id, 'complete', {});
    await act(archived.id, 'archive');
    expect([inherits.remindersInherited, days(inherits)]).toEqual([true, [14, 7]]);
    expect([own.remindersInherited, days(own)]).toEqual([false, [3]]);

    await setDefault(30);
    const after = async (d: ComplianceDeadline) => days(await getDeadline(d.id));
    expect(await after(inherits)).toEqual([30]);
    expect(await after(own)).toEqual([3]);
    expect(await after(none)).toEqual([]);
    expect(await after(closed)).toEqual([14, 7]);
    expect(await after(archived)).toEqual([14, 7]);
    // The stored rows too, not only what the screen reads.
    const stored = await asOwner(ids.firmA, (tx) =>
      tx.complianceDeadlineReminder.findMany({ where: { deadlineId: inherits.id } }),
    );
    expect(stored.map((r) => r.daysBefore)).toEqual([30]);
    const h = exact(
      ComplianceDeadlineOverview,
      await call('get', `/compliance/deadlines/${inherits.id}/overview`, people.ownerA),
    );
    expect(h.nextReminder?.daysBefore).toBe(30);
    // Open again, it has the default as it is now.
    await act(closed.id, 'reopen');
    expect(await after(closed)).toEqual([30]);
  });

  it('its own reminders replace the default, and removing them brings it back', async () => {
    await setDefault(21);
    const d = await mkDeadline();
    const path = `/compliance/deadlines/${d.id}/reminders`;
    const saved = exact(
      ComplianceDeadline,
      await call('put', path, people.staffA, { reminders: [{ daysBefore: 2, inApp: true }] }),
    );
    expect([saved.remindersInherited, days(saved)]).toEqual([false, [2]]);
    await setDefault(28);
    expect(days(await getDeadline(d.id))).toEqual([2]);
    const back = exact(ComplianceDeadline, await call('delete', path, people.staffA));
    expect([back.remindersInherited, days(back)]).toEqual([true, [28]]);
    // Asked again it changes nothing.
    exact(ComplianceDeadline, await call('delete', path, people.staffA));
    expect(await auditRows(d.id, 'compliance.deadline.reminders-default-restored')).toHaveLength(1);
    await act(d.id, 'complete', {});
    expectError(await call('delete', path, people.ownerA), 409, 'DEADLINE_STATE');
    const hidden = await mkDeadline({ clientId: s.c2 });
    expectError(
      await call('delete', `/compliance/deadlines/${hidden.id}/reminders`, people.staffA),
      404,
      'NOT_FOUND',
    );
  });

  it('only the Owner and Admins change the firm default', async () => {
    expectError(
      await call('patch', '/compliance/settings', people.staffA, { defaultReminders: [] }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('Send Reminder Now', () => {
  const path = (id: string) => `/compliance/deadlines/${id}/reminder-now`;
  const preview = async (id: string, who: Who = people.ownerA) =>
    exact(ReminderNowPreview, await call('get', path(id), who));
  const body = (over: object = {}) => ({
    requestId: randomUUID(),
    staffUserId: people.staffA.id,
    clientAccountId: null as string | null,
    ...over,
  });
  const send = (id: string, b: object, who: Who = people.ownerA) => call('post', path(id), who, b);
  const sends = (id: string) =>
    asOwner(ids.firmA, (tx) =>
      tx.complianceReminderSend.findMany({
        where: { deadlineId: id },
        orderBy: [{ createdAt: 'asc' }, { channel: 'asc' }],
      }),
    );
  const assigned = (over: object = {}) => mkDeadline({ assignedUserId: people.staffA.id, ...over });

  it('shows the exact people first and reaches only the assigned member by default', async () => {
    const d = await assigned({ clientVisible: true });
    const p = await preview(d.id);
    expect(p).toMatchObject({
      blocked: null,
      staff: { id: people.staffA.id, email: people.staffA.email, channels: ['IN_APP', 'EMAIL'] },
      client: { id: account.clientA, email: people.clientA.email },
      clientBlocked: null,
      history: [],
    });
    expect(outbox).toEqual([]);

    const result = exact(SendReminderNowResult, await send(d.id, body()));
    expect(result).toMatchObject({ failed: 0 });
    expect(result.results.map((r) => [r.to, r.channel, r.status])).toEqual([
      ['STAFF', 'IN_APP', 'SENT'],
      ['STAFF', 'EMAIL', 'SENT'],
    ]);
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['compliance-deadline.reminder', people.staffA.email],
    ]);
    expect(outbox[0]!.data).toMatchObject({ title: d.name, dueOn: '2031-05-20' });
    // The regular schedule is as it was.
    expect((await getDeadline(d.id)).reminders).toEqual(d.reminders);
    expect((await preview(d.id)).history).toHaveLength(2);
    const [row] = await auditRows(d.id, 'compliance.deadline.reminder-sent');
    expect(row).toMatchObject({
      actorUserId: people.ownerA.id,
      metadata: { to: 'STAFF', recipientId: people.staffA.id },
    });
    expect(JSON.stringify(row)).not.toContain('@');
  });

  it('reaches the client’s main login only when chosen and only for a deadline they can see', async () => {
    const d = await assigned({ clientVisible: true });
    const result = exact(
      SendReminderNowResult,
      await send(d.id, body({ clientAccountId: account.clientA })),
    );
    expect(result.results.map((r) => r.to)).toEqual(['STAFF', 'STAFF', 'CLIENT', 'CLIENT']);
    expect(outbox.map((m) => m.to)).toEqual([people.staffA.email, people.clientA.email]);
    const bell = async (who: Who) => {
      const list = exact(NotificationList, await portal('get', '/notifications', who));
      return list.items.filter((i) => i.target.id === d.id);
    };
    const [item] = await bell(people.clientA);
    expect(item?.body).toContain(d.name);
    expect(await bell(people.spouseA)).toEqual([]);
    // Hidden from the client later, the item no longer names it.
    exact(
      ComplianceDeadline,
      await call('patch', `/compliance/deadlines/${d.id}`, people.ownerA, { clientVisible: false }),
    );
    expect((await bell(people.clientA))[0]?.body).not.toContain(d.name);

    const hidden = await assigned();
    expect(await preview(hidden.id)).toMatchObject({ client: null, clientBlocked: 'NOT_VISIBLE' });
    outbox.length = 0;
    expectError(
      await send(hidden.id, body({ clientAccountId: account.clientA })),
      409,
      'RECIPIENT_CHANGED',
    );
    // Another client's login, on a deadline its own client can see.
    const shown = await assigned({ clientVisible: true });
    expectError(
      await send(shown.id, body({ clientAccountId: account.clientTwo })),
      409,
      'RECIPIENT_CHANGED',
    );
    expect(outbox).toEqual([]);
    expect(await sends(hidden.id)).toEqual([]);
  });

  it('cannot go out without an assignee, or for a closed or archived deadline, and says why', async () => {
    const alone = await mkDeadline();
    expect(await preview(alone.id)).toMatchObject({ blocked: 'NO_ASSIGNEE', staff: null });
    expectError(await send(alone.id, body()), 409, 'REMINDER_BLOCKED');
    const closed = await assigned();
    await act(closed.id, 'complete', {});
    expect((await preview(closed.id)).blocked).toBe('CLOSED');
    expectError(await send(closed.id, body()), 409, 'REMINDER_BLOCKED');
    const archived = await assigned();
    await act(archived.id, 'archive');
    expect((await preview(archived.id)).blocked).toBe('ARCHIVED');
    // Someone else is assigned since the preview.
    const moved = await assigned();
    await act(moved.id, 'reassign', { assignedUserId: people.adminA.id });
    expectError(await send(moved.id, body()), 409, 'RECIPIENT_CHANGED');
    expect(outbox).toEqual([]);
  });

  it('two clicks send once, together or one after the other', async () => {
    const d = await assigned();
    const b = body();
    const [one, two] = await Promise.all([send(d.id, b), send(d.id, b)]);
    expect(exact(SendReminderNowResult, one)).toEqual(exact(SendReminderNowResult, two));
    exact(SendReminderNowResult, await send(d.id, b));
    expect(outbox).toHaveLength(1);
    expect(await sends(d.id)).toHaveLength(2);
    // Another window, or another member, moments later.
    expectError(await send(d.id, body(), people.staffA), 409, 'REMINDER_JUST_SENT');
    expect(outbox).toHaveLength(1);
  });

  it('records a failed email, and a try again sends only that', async () => {
    const d = await assigned();
    const b = body();
    delivery.failing = true;
    const first = exact(SendReminderNowResult, await send(d.id, b));
    expect(first).toMatchObject({ failed: 1 });
    expect((await sends(d.id)).map((r) => [r.channel, r.status, r.errorCode])).toEqual([
      ['IN_APP', 'SENT', null],
      ['EMAIL', 'FAILED', 'NOT_DELIVERED'],
    ]);
    delivery.failing = false;
    const second = exact(SendReminderNowResult, await send(d.id, b));
    expect(second.failed).toBe(0);
    expect(outbox).toHaveLength(1);
    const rows = await sends(d.id);
    expect(rows.map((r) => [r.channel, r.status])).toEqual([
      ['IN_APP', 'SENT'],
      ['EMAIL', 'FAILED'],
      ['EMAIL', 'SENT'],
    ]);
    const bells = await asOwner(ids.firmA, (tx) =>
      tx.notification.count({ where: { entityId: d.id } }),
    );
    expect(bells).toBe(1);
  });

  it('has the deadline reach: Staff their clients only, firm B never', async () => {
    const other = await mkDeadline({ clientId: s.c2, assignedUserId: people.adminA.id });
    expectError(await call('get', path(other.id), people.staffA), 404, 'NOT_FOUND');
    expectError(await send(other.id, body(), people.staffA), 404, 'NOT_FOUND');
    expectError(
      await call('get', path(other.id), people.ownerB, undefined, ids.firmB),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', path(other.id), people.ownerB, body(), ids.firmB),
      404,
      'NOT_FOUND',
    );
    expectError(
      await send(other.id, { ...body(), clientAccountId: undefined }),
      400,
      'VALIDATION_FAILED',
    );
  });
});
