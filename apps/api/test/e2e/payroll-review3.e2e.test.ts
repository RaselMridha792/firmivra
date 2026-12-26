// End-to-end: Payroll Review 3 (firmivra-team #92), the rows F04 and F06.
// - F04: a saved pay period is listed for the client, reopens unchanged, and a task made for it
//   from Payroll keeps naming it after reopening.
// - F06: the Next Payroll and pay-date filters keep the first and last day of a period and leave
//   out the day before and the day after; "today" (Upcoming, the overview's month) is the firm's
//   day in its time zone, on either side of its midnight.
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
  PayrollClientPage,
  PayrollClientWorkspace,
  PayrollOverview,
  PayrollRun,
  PayrollRunPage,
  TaskDetail,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';
import { todayIn } from '../../src/reports/engine.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `pr3-${key}-${run}@r39.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
};
type Who = { email: string };
const ids = { firmA: '', firmB: '', serviceA: '' };

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
/** A new viewer IP per call, so no test meets the per-IP rate limit. */
const viewer = () => {
  viewers += 1;
  return `198.54.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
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

/** A firm route under /api/v1/business (`/payroll/...`, `/tasks/...`). */
async function call(
  method: 'get' | 'post' | 'patch',
  path: string,
  who: Who,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);

/** Parses with the contract and refuses anything the response has beyond it. */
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

/**
 * A firm A client of its own (assigned to Staff), put on payroll (monthly, so runs can be made), with its next payroll
 * date when `next` is given.
 */
async function payrollClient(
  name: string,
  body: object = {},
  next?: string,
): Promise<PayrollClientWorkspace> {
  const clientId = await asOwner(
    ids.firmA,
    async (tx) =>
      (
        await tx.client.create({
          // Assigned to Staff, who reaches only the clients assigned to them.
          data: {
            businessId: ids.firmA,
            displayName: `Fake ${name} ${run}`,
            assignedUserId: people.staffA.id,
          },
          select: { id: true },
        })
      ).id,
  );
  const added = exact(
    PayrollClientWorkspace,
    await call('post', '/payroll/clients', people.ownerA, {
      clientId,
      frequency: 'MONTHLY',
      ...body,
    }),
    201,
  );
  if (next === undefined) return added;
  return exact(
    PayrollClientWorkspace,
    await call('patch', `/payroll/clients/${added.id}`, people.ownerA, { nextPayrollOn: next }),
  );
}

const mkRun = async (pcId: string, period: { start: string; end: string; pay: string }) =>
  exact(
    PayrollRun,
    await call('post', `/payroll/clients/${pcId}/runs`, people.ownerA, {
      periodStart: period.start,
      periodEnd: period.end,
      payDate: period.pay,
    }),
    201,
  );

/** The calendar day `days` after `date` (both "YYYY-MM-DD"). */
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `pr3-${key.toLowerCase()}-${run}`;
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
  ids.serviceA = await runInScope(
    owner,
    { kind: 'business', businessId: ids.firmA },
    async (tx) =>
      (
        await tx.service.create({
          data: {
            businessId: ids.firmA,
            kind: 'PAYROLL',
            name: `Fake payroll ${run}`,
            status: 'ACTIVE',
          },
          select: { id: true },
        })
      ).id,
  );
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
      send: (_message: NotifyMessage) => Promise.resolve({ providerMessageId: 'fake-message' }),
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('F04: a saved pay period on the Payroll task', () => {
  const period = { start: '2027-01-04', end: '2027-01-17', pay: '2027-01-22' };
  /** What Create Task from Payroll fills in for that period. */
  const details = 'For pay period Jan 4 – Jan 17, 2027 (pay date Jan 22, 2027).';

  it('lists the saved period for the client, and it reopens unchanged', async () => {
    const pc = await payrollClient('F04 Period Client');
    const saved = await mkRun(pc.id, period);

    // The client's header: the current period instead of "No period yet".
    const ws = exact(
      PayrollClientWorkspace,
      await call('get', `/payroll/clients/${pc.id}`, people.ownerA),
    );
    expect(ws.currentRun).toMatchObject({
      id: saved.id,
      periodStart: period.start,
      periodEnd: period.end,
      payDate: period.pay,
    });
    // Payroll Runs: the period is there to pick (its own Create Task).
    const runs = exact(
      PayrollRunPage,
      await call('get', `/payroll/clients/${pc.id}/runs`, people.staffA),
    );
    expect(runs.items.map((r) => [r.id, r.periodStart, r.periodEnd, r.payDate])).toEqual([
      [saved.id, period.start, period.end, period.pay],
    ]);
    // Reopened: the same period.
    const reopened = exact(
      PayrollRun,
      await call('get', `/payroll/runs/${saved.id}`, people.ownerA),
    );
    expect(reopened).toMatchObject({
      periodStart: period.start,
      periodEnd: period.end,
      payDate: period.pay,
    });
  });

  it('a task made for the period keeps naming it, on the payroll engagement, after reopening', async () => {
    const pc = await payrollClient('F04 Task Client');
    await mkRun(pc.id, period);
    const made = exact(
      TaskDetail,
      await call('post', '/tasks', people.staffA, {
        clientId: pc.client.id,
        engagementId: pc.engagementId,
        title: 'Fake: collect hours for the pay period',
        details,
      }),
      201,
    );
    expect(made).toMatchObject({ details, engagementId: pc.engagementId });
    const reopened = exact(TaskDetail, await call('get', `/tasks/${made.id}`, people.ownerA));
    expect(reopened).toMatchObject({ details, engagementId: pc.engagementId });
    expect(reopened.client.id).toBe(pc.client.id);
    // Another firm reaches neither the task nor the run.
    expectError(
      await call('get', `/tasks/${made.id}`, people.ownerB, undefined, ids.firmB),
      404,
      'NOT_FOUND',
    );
  });
});

describe('F06: date boundaries', () => {
  const from = '2027-01-01';
  const to = '2027-01-31';
  const dates = [
    { n: 1, date: '2026-12-31' },
    { n: 2, date: '2027-01-01' },
    { n: 3, date: '2027-01-31' },
    { n: 4, date: '2027-02-01' },
  ];
  const made: { n: number; pcId: string; runId: string }[] = [];

  beforeAll(async () => {
    for (const d of dates) {
      const pc = await payrollClient(`F06 Boundary ${d.n}`, {}, d.date);
      // One saved run paid on that date, for the month before it.
      const end = plusDays(d.date, -1);
      const saved = await mkRun(pc.id, { start: `${end.slice(0, 8)}01`, end, pay: d.date });
      made.push({ n: d.n, pcId: pc.id, runId: saved.id });
    }
  });

  const mine = (found: string[], key: 'pcId' | 'runId') =>
    made
      .filter((m) => found.includes(m[key]))
      .map((m) => m.n)
      .sort();

  it('the Next Payroll filter keeps the first and last day and leaves out the days around them', async () => {
    const page = exact(
      PayrollClientPage,
      await call(
        'get',
        `/payroll/clients?nextFrom=${from}&nextTo=${to}&pageSize=100`,
        people.ownerA,
      ),
    );
    expect(
      mine(
        page.items.map((i) => i.id),
        'pcId',
      ),
    ).toEqual([2, 3]);
    // One day wide, at each edge: only that day.
    for (const [day, n] of [
      [from, 2],
      [to, 3],
    ] as const) {
      const one = exact(
        PayrollClientPage,
        await call(
          'get',
          `/payroll/clients?nextFrom=${day}&nextTo=${day}&pageSize=100`,
          people.ownerA,
        ),
      );
      expect(
        mine(
          one.items.map((i) => i.id),
          'pcId',
        ),
      ).toEqual([n]);
    }
    // The CSV of the list follows the same filter.
    const csv = await call(
      'get',
      `/payroll/clients/export?nextFrom=${from}&nextTo=${to}`,
      people.ownerA,
    );
    expect(csv.status).toBe(200);
    for (const d of dates)
      expect(csv.text.includes(`F06 Boundary ${d.n} ${run}`)).toBe(d.n === 2 || d.n === 3);
  });

  it('the pay-date filter of the runs keeps the first and last day and leaves out the days around them', async () => {
    const page = exact(
      PayrollRunPage,
      await call('get', `/payroll/runs?payFrom=${from}&payTo=${to}&pageSize=100`, people.ownerA),
    );
    expect(
      mine(
        page.items.map((r) => r.id),
        'runId',
      ),
    ).toEqual([2, 3]);
    const before = exact(
      PayrollRunPage,
      await call('get', `/payroll/runs?payTo=${plusDays(from, -1)}&pageSize=100`, people.ownerA),
    );
    expect(
      mine(
        before.items.map((r) => r.id),
        'runId',
      ),
    ).toEqual([1]);
    const after = exact(
      PayrollRunPage,
      await call('get', `/payroll/runs?payFrom=${plusDays(to, 1)}&pageSize=100`, people.ownerA),
    );
    expect(
      mine(
        after.items.map((r) => r.id),
        'runId',
      ),
    ).toEqual([4]);
  });

  /**
   * Upcoming and the overview's month start on the firm's day. Kiritimati (UTC+14) and Pago Pago
   * (UTC-11) are 25 hours apart, so at any moment at least one of them is on another calendar day
   * than UTC: a UTC "today" fails one of the two, whatever the time of day the test runs.
   */
  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
    "Upcoming and This Month follow the firm's day in %s",
    async (zone) => {
      await asOwner(ids.firmA, (tx) =>
        tx.businessSettings.upsert({
          where: { businessId: ids.firmA },
          create: { businessId: ids.firmA, timezone: zone },
          update: { timezone: zone },
        }),
      );
      try {
        const today = todayIn(zone);
        const onDay = await payrollClient(`F06 ${zone} today`, {}, today);
        const dayBefore = await payrollClient(`F06 ${zone} yesterday`, {}, plusDays(today, -1));
        const upcoming = exact(
          PayrollClientPage,
          await call('get', '/payroll/clients?tab=UPCOMING&pageSize=100', people.ownerA),
        );
        const overview = exact(
          PayrollOverview,
          await call('get', '/payroll/overview?period=THIS_MONTH', people.ownerA),
        );
        // Only if the firm's day did not turn while the requests ran (then the next run decides).
        if (todayIn(zone) === today) {
          const listed = upcoming.items.map((i) => i.id);
          expect(listed).toContain(onDay.id);
          expect(listed).not.toContain(dayBefore.id);
          const soon = overview.upcomingRuns.map((u) => u.payrollClientId);
          expect(soon[0]).toBe(onDay.id);
          expect(soon).not.toContain(dayBefore.id);
          expect(overview.period.from).toBe(`${today.slice(0, 8)}01`);
          expect(overview.period.to.slice(0, 7)).toBe(today.slice(0, 7));
        }
        // Neither stays in the next zone's checks.
        for (const pc of [onDay, dayBefore])
          await call('post', `/payroll/clients/${pc.id}/archive`, people.ownerA, {});
      } finally {
        await asOwner(ids.firmA, (tx) =>
          tx.businessSettings.update({
            where: { businessId: ids.firmA },
            data: { timezone: 'America/New_York' },
          }),
        );
      }
    },
  );
});
