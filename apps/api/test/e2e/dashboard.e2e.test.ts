// End-to-end: R30, GET /api/v1/business/dashboard/summary (contract in
// packages/types/src/dashboard). Every number comes from the firm's own rows: firm B's clients,
// returns and money never reach firm A's numbers, and firm A's never reach firm B's. Staff get
// the numbers of the clients assigned to them. Clients are 403. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { DashboardSummary, INTAKE_FORMS, addDays, seasonOf } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { zonedInstant } from '../../src/appointments/calendar.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r30-${key}-${run}@r30.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Person = (typeof people)[keyof typeof people];
/**
 * The summary as a member who may view every module gets it (Owner, Admin, Staff by default):
 * since Dashboard Review Two V5 the API leaves out what a member may not view.
 */
type FullSummary = Omit<DashboardSummary, 'kpis' | 'pipeline' | 'revenue' | 'tasksDue'> & {
  kpis: Required<DashboardSummary['kpis']>;
  pipeline: Required<DashboardSummary['pipeline']>;
  revenue: NonNullable<DashboardSummary['revenue']>;
  tasksDue: NonNullable<DashboardSummary['tasksDue']>;
};
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
/** The firm's today and tomorrow (no settings row: America/New_York). */
/** Today in New York, moved by whole calendar days (never by 24 hours: a clock change is 23 or 25). */
const nyDay = (offset: number) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
    new Date(),
  );
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
};

let app: INestApplication;
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const inFirm = <T>(k: 'a' | 'b', actor: Person, work: (tx: TxClient) => Promise<T>) =>
  runInScope(db, { kind: 'business', businessId: firms[k].id, actorUserId: actor.id }, work);

async function summary(
  who: Person,
  firm: 'a' | 'b',
  pool: 'STAFF' | 'CLIENT' = 'STAFF',
  query = '',
) {
  const { token } = await app.get(TokenService).signLocal(who.id, pool);
  return request(app.getHttpServer())
    .get(`/api/v1/business/dashboard/summary${query}`)
    .set('x-business-id', firms[firm].id)
    .set('authorization', `Bearer ${token}`);
}
/** A list the dashboard opens, as the same member reads it: its total. */
async function bodyOf<T>(who: Person, path: string): Promise<T> {
  const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
  const res = await request(app.getHttpServer())
    .get(`/api/v1${path}`)
    .set('x-business-id', firms.a.id)
    .set('authorization', `Bearer ${token}`);
  expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
  return res.body as T;
}

async function totalOf(who: Person, path: string): Promise<number> {
  const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
  const res = await request(app.getHttpServer())
    .get(`/api/v1${path}`)
    .set('x-business-id', firms.a.id)
    .set('authorization', `Bearer ${token}`);
  expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
  return (res.body as { total: number }).total;
}
const read = async (who: Person, firm: 'a' | 'b', query = '') => {
  const res = await summary(who, firm, 'STAFF', query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return DashboardSummary.parse(res.body) as FullSummary;
};
const day = (offset: number) => new Date(`${nyDay(offset)}T00:00:00.000Z`);

/** An OPEN invoice of `cents` for the client, with `paid` cents in cash received today. */
const billed = (
  k: 'a' | 'b',
  owner: Person,
  clientId: string,
  cents: number,
  paid: number,
  engagementId?: string,
) =>
  inFirm(k, owner, async (tx) => {
    const businessId = firms[k].id;
    const { id } = await tx.invoice.create({
      data: { businessId, clientId, engagementId, number: `INV-${randomUUID()}` },
    });
    await tx.invoiceLine.create({
      data: { businessId, invoiceId: id, description: 'Fake', unitAmountCents: cents },
    });
    await tx.invoice.update({ where: { id }, data: { status: 'OPEN', issuedAt: new Date() } });
    const cash = {
      method: 'CASH',
      amountCents: paid,
      receivedOn: day(0),
      idempotencyKey: randomUUID(),
    } as const;
    await tx.offlinePayment.create({
      data: { businessId, invoiceId: id, recordedByUserId: owner.id, ...cash },
    });
  });

let bookkeeping: string;

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    await tx.user.createMany({
      data: Object.entries(people).map(([key, p]) => ({
        ...p,
        cognitoSub: p.id,
        pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
        name: `Fake R30 ${key}`,
      })),
    });
    for (const key of ['a', 'b'] as const) {
      const slug = `r30-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
  });
  for (const [k, userId, role] of [
    ['a', people.ownerA.id, 'OWNER'],
    ['a', people.staffA.id, 'STAFF'],
    ['b', people.ownerB.id, 'OWNER'],
  ] as const) {
    await runInScope(db, { kind: 'business', businessId: firms[k].id }, (tx) =>
      tx.membership.create({ data: { businessId: firms[k].id, userId, role, status: 'ACTIVE' } }),
    );
  }

  // Firm A: c1 is the staff member's, c2 nobody's, c3 archived, c4 from two months ago.
  const ids = await inFirm('a', people.ownerA, async (tx) => {
    const businessId = firms.a.id;
    const client = (key: string, extra: object = {}) =>
      tx.client
        .create({ data: { businessId, displayName: `Dash ${key} (fake)`, ...extra } })
        .then((c) => c.id);
    const c1 = await client('c1', { assignedUserId: people.staffA.id });
    const c2 = await client('c2');
    await client('c3', { archivedAt: new Date() });
    await client('c4', { createdAt: ago(62) });
    const { email, id: userId } = people.clientA;
    await tx.clientAccount.create({
      data: { businessId, userId, email, clientId: c1, status: 'ACTIVE' },
    });
    const ret = (clientId: string, extra: object = {}) =>
      tx.taxReturn.create({
        data: { businessId, clientId, taxYear: 2025, filingType: 'INDIVIDUAL', ...extra },
      });
    await ret(c1);
    await ret(c2, { createdAt: ago(10) });
    const filed = await ret(c2);
    // Accepted this month (K5): the database keeps the client status and the history with it.
    await tx.taxReturn.update({
      where: { id: filed.id },
      data: { workflowStatus: 'ACCEPTED', filedOn: day(0) },
    });
    const service = await tx.service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
    });
    bookkeeping = service.id;
    // New Leads (K3): still at New Lead and in this month; a later stage and an archived lead are
    // left out. (The database sets created_at, so no lead of last month can be seeded here.)
    const lead = (key: string, extra: object) =>
      tx.lead.create({
        data: {
          businessId,
          serviceId: service.id,
          firstName: 'Dash',
          lastName: `Lead ${key} (fake)`,
          email: `dash-${key}-${firms.a.id.slice(0, 8)}@lead.test`,
          ...extra,
        },
      });
    const sent = { submittedAt: new Date() };
    await lead('new', { status: 'SUBMITTED', ...sent });
    const review = await lead('review', {
      status: 'IN_REVIEW',
      ...sent,
      assignedUserId: people.staffA.id,
    });
    await lead('archived', {
      status: 'SUBMITTED',
      ...sent,
      archivedAt: new Date(),
      archivedByUserId: people.ownerA.id,
    });
    const engagement = await tx.engagement.create({
      data: { businessId, clientId: c2, serviceId: service.id, title: 'Bookkeeping (fake)' },
    });
    // Intake (C5, Review 2): forms not finished, a client's and a lead's; a finished one is not.
    const form = await tx.intakeForm.create({
      data: {
        businessId,
        serviceId: service.id,
        version: 1,
        title: 'Dash intake (fake)',
        definition: (INTAKE_FORMS.BOOKKEEPING ?? {}) as object,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        createdByUserId: people.ownerA.id,
      },
    });
    const intake = (data: object) =>
      tx.intake.create({ data: { businessId, formId: form.id, sentAt: new Date(), ...data } });
    await intake({ engagementId: engagement.id, status: 'SENT' });
    await intake({
      engagementId: engagement.id,
      status: 'IN_PROGRESS',
      assignedUserId: people.staffA.id,
    });
    await intake({ leadId: review.id, status: 'SENT' });
    await intake({ engagementId: engagement.id, status: 'COMPLETED' });
    await tx.appointment.create({
      data: {
        businessId,
        clientId: c1,
        staffUserId: people.ownerA.id,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 60_000),
        locationKind: 'PHONE',
      },
    });
    await tx.task.createMany({
      data: [
        { businessId, clientId: c1, title: 'Fake task tomorrow', dueOn: day(1) },
        { businessId, clientId: c2, title: 'Fake task today', dueOn: day(0), priority: 'HIGH' },
        { businessId, clientId: c2, title: 'Fake task undated' },
        // Dashboard Review 2 (T2): an archived open task is in neither Tasks Due nor View All.
        {
          businessId,
          clientId: c2,
          title: 'Fake task archived',
          dueOn: day(0),
          archivedAt: new Date(),
        },
      ],
    });
    return { c1, c2, engagement: engagement.id };
  });
  await billed('a', people.ownerA, ids.c2, 50_000, 20_000, ids.engagement);
  await billed('a', people.ownerA, ids.c1, 10_000, 4_000);

  // Firm B: one client, one return in progress, and more money than firm A.
  const cB = await inFirm('b', people.ownerB, async (tx) => {
    const businessId = firms.b.id;
    const c = await tx.client.create({ data: { businessId, displayName: 'Dash B (fake)' } });
    await tx.taxReturn.create({
      data: { businessId, clientId: c.id, taxYear: 2025, filingType: 'BUSINESS' },
    });
    return c.id;
  });
  await billed('b', people.ownerB, cB, 200_000, 99_900);

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('GET /business/dashboard/summary', () => {
  it("gives the Owner the firm's numbers, each with the period before where history keeps it", async () => {
    const s = await read(people.ownerA, 'a');
    expect(s.today).toBe(nyDay(0));
    expect(s.kpis).toEqual({
      totalClients: { value: 3, previous: 1 },
      newLeads: { value: 1, previous: 0 },
      // The return made 10 days ago did not exist on the same day last month.
      returnsInProgress: { value: 2, previous: 0 },
      acceptedReturns: { value: 1, previous: 0 },
      outstandingInvoicesCents: { value: 36_000, previous: null },
      appointmentsToday: { value: 1, previous: null },
    });
    expect(s.range).toEqual({
      period: 'THIS_MONTH',
      from: `${s.today.slice(0, 8)}01`,
      to: s.today,
      previousFrom: expect.stringMatching(/-01$/) as string,
      previousTo: expect.any(String) as string,
    });
    expect(s.pipeline).toEqual({
      // C5: the New Lead that came this month, as Leads lists them (In Review and archived not).
      leads: 1,
      consultation: null,
      // C5 (Review 2): a client's two open forms and a lead's, as Not Finished lists them.
      intake: 3,
      inProgress: 2,
      completed: 1,
      period: 'THIS_MONTH',
      from: s.range.from,
      to: s.today,
    });
  });

  it("adds up this year's money by month and by service", async () => {
    const { revenue, today } = await read(people.ownerA, 'a');
    const month = Number(today.slice(5, 7)) - 1;
    expect(revenue).toMatchObject({
      period: 'YEAR',
      from: `${today.slice(0, 4)}-01-01`,
      to: today,
    });
    expect(revenue.totalCents).toBe(24_000);
    expect(revenue.buckets).toHaveLength(12);
    expect(revenue.buckets[month]?.cents).toBe(24_000);
    expect(revenue.buckets.filter((b) => b.cents !== 0)).toHaveLength(1);
    expect(revenue.byService).toEqual([
      { serviceId: bookkeeping, name: 'Bookkeeping', cents: 20_000 },
      { serviceId: null, name: null, cents: 4_000 },
    ]);
  });

  it('lists open tasks with a due date, soonest first', async () => {
    const { tasksDue } = await read(people.ownerA, 'a');
    expect(tasksDue.map((t) => [t.title, t.dueOn])).toEqual([
      ['Fake task today', nyDay(0)],
      ['Fake task tomorrow', nyDay(1)],
    ]);
  });

  it('T2: Tasks Due and its View All list the same tasks; an archived one is in neither', async () => {
    const { tasksDue } = await read(people.ownerA, 'a');
    const { token } = await app.get(TokenService).signLocal(people.ownerA.id, 'STAFF');
    const get = async (path: string) => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/business${path}`)
        .set('x-business-id', firms.a.id)
        .set('authorization', `Bearer ${token}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (res.body as { items: { title: string }[] }).items.map((t) => t.title);
    };
    // View All: open tasks with a due date (the Tasks table's dueSet view).
    const viewAll = await get('/tasks/overview?status=OPEN&dueSet=true&pageSize=100');
    expect(tasksDue.map((t) => t.title).sort()).toEqual(viewAll.sort());
    expect(viewAll).not.toContain('Fake task archived');
    // The open tasks a client's Tasks list reads (GET /business/tasks) leave it out too.
    expect(await get('/tasks?status=OPEN&limit=100')).not.toContain('Fake task archived');
  });

  it('T6: a task completed leaves Tasks Due at once and is Done, not deleted', async () => {
    const { token } = await app.get(TokenService).signLocal(people.ownerA.id, 'STAFF');
    const api = (method: 'get' | 'post', path: string) =>
      request(app.getHttpServer())
        [method](`/api/v1/business${path}`)
        .set('x-business-id', firms.a.id)
        .set('authorization', `Bearer ${token}`);
    const due = async () => ((await read(people.ownerA, 'a')).tasksDue ?? []).map((t) => t.id);
    const [first] = await due();
    expect(first).toBeDefined();
    const done = await api('post', `/tasks/${first}/complete`);
    expect(done.status, JSON.stringify(done.body)).toBeLessThan(300);
    expect(await due()).not.toContain(first);
    const completed = await api('get', '/tasks/overview?view=completed&pageSize=100');
    expect((completed.body as { items: { id: string }[] }).items.map((t) => t.id)).toContain(first);
    // Back as it was, for the tests after this one.
    expect((await api('post', `/tasks/${first}/reopen`)).status).toBeLessThan(300);
    expect(await due()).toContain(first);
  });

  it('gives Staff the numbers of the clients assigned to them only', async () => {
    const s = await read(people.staffA, 'a');
    expect(s.kpis.totalClients).toEqual({ value: 1, previous: 0 });
    expect(s.kpis.returnsInProgress).toEqual({ value: 1, previous: 0 });
    expect(s.kpis.acceptedReturns.value).toBe(0);
    expect(s.kpis.newLeads).toEqual({ value: 0, previous: 0 });
    expect(s.kpis.outstandingInvoicesCents.value).toBe(6_000);
    expect(s.kpis.appointmentsToday.value).toBe(1);
    expect(s.revenue.totalCents).toBe(4_000);
    expect(s.tasksDue.map((t) => t.title)).toEqual(['Fake task tomorrow']);
  });

  it("a firm only ever sees its own numbers; another firm's id is 404", async () => {
    const b = await read(people.ownerB, 'b');
    expect(b.kpis.totalClients.value).toBe(1);
    expect(b.kpis.returnsInProgress.value).toBe(1);
    expect(b.kpis.acceptedReturns.value).toBe(0);
    expect(b.kpis.newLeads.value).toBe(0);
    expect(b.kpis.outstandingInvoicesCents.value).toBe(100_100);
    expect(b.kpis.appointmentsToday.value).toBe(0);
    expect(b.revenue.totalCents).toBe(99_900);
    expect(b.revenue.byService).toEqual([{ serviceId: null, name: null, cents: 99_900 }]);
    expect(b.tasksDue).toEqual([]);
    expect((await summary(people.ownerB, 'a')).status).toBe(404);
    expect((await summary(people.ownerA, 'b')).status).toBe(404);
  });

  // R1: the design's selectors, task priority, last year and the tax season.
  it("counts the pipeline's Completed for the chosen period", async () => {
    const year = await read(people.ownerA, 'a', '?pipelinePeriod=THIS_YEAR');
    expect(year.pipeline).toMatchObject({ completed: 1, period: 'THIS_YEAR' });
    const last = await read(people.ownerA, 'a', '?pipelinePeriod=LAST_MONTH');
    expect(last.pipeline).toMatchObject({ completed: 0, period: 'LAST_MONTH' });
    const today = await read(people.ownerA, 'a', '?pipelinePeriod=TODAY');
    expect(today.pipeline).toMatchObject({ completed: 1, from: today.today, to: today.today });
    const custom = await read(
      people.ownerA,
      'a',
      `?pipelinePeriod=CUSTOM&pipelineFrom=${nyDay(-3)}&pipelineTo=${nyDay(-1)}`,
    );
    expect(custom.pipeline).toMatchObject({ completed: 0, from: nyDay(-3), to: nyDay(-1) });
    expect((await summary(people.ownerA, 'a', 'STAFF', '?pipelinePeriod=NEXT_YEAR')).status).toBe(
      400,
    );
  });

  // Octavia's review of Oct 25: C1 (the global period) and K8 (each card's period before).
  it('counts the cards for the global period and its equivalent period before', async () => {
    const today = await read(people.ownerA, 'a', '?period=TODAY');
    expect(today.range).toMatchObject({
      from: today.today,
      to: today.today,
      previousTo: nyDay(-1),
    });
    expect(today.kpis.acceptedReturns).toEqual({ value: 1, previous: 0 });
    expect(today.kpis.newLeads).toEqual({ value: 1, previous: 0 });
    expect(today.kpis.totalClients).toEqual({ value: 3, previous: 1 });
    const lastMonth = await read(people.ownerA, 'a', '?period=LAST_MONTH');
    // Nothing was accepted last month; the cards that never follow the period stay as they are.
    expect(lastMonth.kpis.acceptedReturns.value).toBe(0);
    expect(lastMonth.kpis.newLeads.value).toBe(0);
    expect(lastMonth.kpis.totalClients.value).toBe(1);
    expect(lastMonth.kpis.outstandingInvoicesCents).toEqual({ value: 36_000, previous: null });
    expect(lastMonth.kpis.appointmentsToday).toEqual({ value: 1, previous: null });
    const custom = await read(
      people.ownerA,
      'a',
      `?period=CUSTOM&from=${nyDay(-11)}&to=${nyDay(0)}`,
    );
    expect(custom.range).toMatchObject({
      period: 'CUSTOM',
      from: nyDay(-11),
      to: nyDay(0),
      previousFrom: nyDay(-23),
      previousTo: nyDay(-12),
    });
    expect(custom.kpis.returnsInProgress).toEqual({ value: 2, previous: 0 });
  });

  it('refuses a Custom period without both days, ending after today or backwards', async () => {
    for (const query of [
      '?period=CUSTOM',
      `?period=CUSTOM&from=${nyDay(-2)}`,
      `?period=CUSTOM&from=${nyDay(-1)}&to=${nyDay(1)}`,
      `?period=CUSTOM&from=${nyDay(-1)}&to=${nyDay(-3)}`,
      `?period=THIS_MONTH&from=${nyDay(-1)}`,
      `?revenuePeriod=CUSTOM&revenueFrom=${nyDay(-1)}&revenueTo=${nyDay(2)}`,
      '?revenuePeriod=MONTH&revenueYear=2024',
    ]) {
      const res = await summary(people.ownerA, 'a', 'STAFF', query);
      expect([query, res.status]).toEqual([query, 400]);
      expect((res.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('gives Revenue Overview by month, quarter, year or Custom days, with the span before', async () => {
    const now = await read(people.ownerA, 'a');
    // No money before this year: nothing to compare with.
    expect(now.revenue.previousCents).toBeNull();
    const month = await read(people.ownerA, 'a', '?revenuePeriod=MONTH');
    expect(month.revenue.buckets).toHaveLength(Number(now.today.slice(8)));
    expect(month.revenue.buckets.at(-1)).toEqual({ from: now.today, to: now.today, cents: 24_000 });
    expect(month.revenue.totalCents).toBe(24_000);
    const quarter = await read(people.ownerA, 'a', '?revenuePeriod=QUARTER');
    expect(quarter.revenue.buckets.length).toBeLessThanOrEqual(3);
    expect(quarter.revenue.buckets.at(-1)?.cents).toBe(24_000);
    const custom = await read(
      people.ownerA,
      'a',
      `?revenuePeriod=CUSTOM&revenueFrom=${nyDay(-2)}&revenueTo=${nyDay(-1)}`,
    );
    expect(custom.revenue).toMatchObject({ totalCents: 0, previousCents: null });
    expect(custom.revenue.buckets).toHaveLength(2);
    const lastYear = Number(now.today.slice(0, 4)) - 1;
    const past = await read(people.ownerA, 'a', `?revenueYear=${lastYear}`);
    expect(past.revenue).toMatchObject({
      from: `${lastYear}-01-01`,
      to: `${lastYear}-12-31`,
      totalCents: 0,
      previousCents: null,
    });
    expect(past.revenue.buckets.every((b) => b.cents === 0)).toBe(true);
    const future = await summary(people.ownerA, 'a', 'STAFF', `?revenueYear=${lastYear + 2}`);
    expect(future.status).toBe(400);
    expect((future.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
  });

  // Octavia's C5 (V1): each stage counts exactly what the list it opens shows, for each member.
  it('counts each pipeline stage as the list it opens shows it', async () => {
    for (const who of [people.ownerA, people.staffA]) {
      for (const query of ['', '?pipelinePeriod=THIS_YEAR', '?pipelinePeriod=TODAY']) {
        const { pipeline: p } = await read(who, 'a', query);
        const span = `from=${p.from}&to=${p.to}`;
        expect([
          query,
          await totalOf(who, `/business/leads/pipeline?stage=SUBMITTED&${span}`),
          await totalOf(who, '/business/intakes?tab=open'),
          await totalOf(who, '/business/tax-returns?workflowGroup=IN_PROGRESS'),
          await totalOf(who, `/business/tax-returns?acceptedFrom=${p.from}&acceptedTo=${p.to}`),
        ]).toEqual([query, p.leads, p.intake, p.inProgress, p.completed]);
      }
    }
  });

  it('still counts a return accepted in the period after it is closed', async () => {
    const before = await read(people.ownerA, 'a');
    await inFirm('a', people.ownerA, (tx) =>
      tx.taxReturn.updateMany({
        where: { businessId: firms.a.id, workflowStatus: 'ACCEPTED' },
        data: { workflowStatus: 'CLOSED' },
      }),
    );
    const after = await read(people.ownerA, 'a');
    expect(after.kpis.acceptedReturns).toEqual(before.kpis.acceptedReturns);
    expect(after.kpis.acceptedReturns.value).toBe(1);
    expect(after.pipeline.completed).toBe(1);
    const { from, to } = after.pipeline;
    expect(
      await totalOf(people.ownerA, `/business/tax-returns?acceptedFrom=${from}&acceptedTo=${to}`),
    ).toBe(1);
  });

  // Dashboard Review 2 (C2, C4, V3): a bar and a service open the payments they add up.
  it('opens each revenue bar and each service on the payments that make it up', async () => {
    for (const who of [people.ownerA, people.staffA]) {
      const { revenue } = await read(who, 'a');
      const received = (q: string) =>
        bodyOf<{ receivedCents: number }>(who, `/business/invoices/payments?${q}`).then(
          (b) => b.receivedCents,
        );
      for (const bar of revenue.buckets.filter((b) => b.cents !== 0)) {
        expect([bar.from, await received(`from=${bar.from}&to=${bar.to}`)]).toEqual([
          bar.from,
          bar.cents,
        ]);
      }
      for (const s of revenue.byService) {
        const q = `from=${revenue.from}&to=${revenue.to}&serviceId=${s.serviceId ?? 'NONE'}`;
        expect([s.name, await received(q)]).toEqual([s.name, s.cents]);
      }
    }
  });

  // Dashboard Review 2 (K1, V1): a past period's Total Clients opens the books as they stood then.
  it('opens Total Clients on the clients it counts, for a past period too', async () => {
    for (const who of [people.ownerA, people.staffA]) {
      for (const period of ['THIS_MONTH', 'LAST_MONTH', 'LAST_YEAR']) {
        const s = await read(who, 'a', `?period=${period}`);
        const past = s.range.to < s.today;
        const total = await totalOf(who, `/business/clients${past ? `?asOf=${s.range.to}` : ''}`);
        expect([period, total]).toEqual([period, s.kpis.totalClients.value]);
      }
    }
    // Last month the client made 62 days ago was on the books; the ones made since were not.
    const last = await read(people.ownerA, 'a', '?period=LAST_MONTH');
    expect(last.kpis.totalClients.value).toBeGreaterThan(0);
  });

  it("gives each due task its priority, and no tax season until the firm's settings hold one", async () => {
    const s = await read(people.ownerA, 'a');
    expect(s.tasksDue.map((t) => [t.title, t.priority])).toEqual([
      ['Fake task today', 'HIGH'],
      ['Fake task tomorrow', 'MEDIUM'],
    ]);
    expect(s.taxSeason).toBeNull();
  });

  it("shows the firm's tax season from its settings: in season, off season, across Jan 1, never another firm's", async () => {
    const setSeason = (k: 'a' | 'b', start: string | null, end: string | null) =>
      inFirm(k, k === 'a' ? people.ownerA : people.ownerB, (tx) =>
        tx.businessSettings.upsert({
          where: { businessId: firms[k].id },
          create: { businessId: firms[k].id, taxSeasonStart: start, taxSeasonEnd: end },
          update: { taxSeasonStart: start, taxSeasonEnd: end },
        }),
      );
    const { today } = await read(people.ownerA, 'a');
    // A day of the year some days from today (never Feb 29, which no season takes).
    const md = (days: number) => {
      const d = addDays(today, days).slice(5);
      return d === '02-29' ? '03-01' : d;
    };
    try {
      // Ten days either side of today: in season, for every role.
      await setSeason('a', md(-10), md(10));
      const now = (await read(people.staffA, 'a')).taxSeason;
      expect(now).toMatchObject({ inSeason: true });
      expect(now && now.start <= today && today <= now.end).toBe(true);
      // Starting in 20 days: Off-Season, with the next season's dates.
      await setSeason('a', md(20), md(40));
      const next = (await read(people.ownerA, 'a')).taxSeason;
      expect(next).toMatchObject({ inSeason: false });
      expect(next && next.start > today).toBe(true);
      // Across Jan 1.
      await setSeason('a', '12-01', '04-30');
      expect((await read(people.ownerA, 'a')).taxSeason).toEqual(seasonOf('12-01', '04-30', today));
      // Firm B's own season; firm A keeps its own.
      await setSeason('b', '02-01', '03-15');
      expect((await read(people.ownerB, 'b')).taxSeason).toEqual(seasonOf('02-01', '03-15', today));
      expect((await read(people.ownerA, 'a')).taxSeason).toEqual(seasonOf('12-01', '04-30', today));
    } finally {
      await setSeason('a', null, null);
      await setSeason('b', null, null);
    }
  });

  it('refuses a client (403) and audits each view without numbers', async () => {
    expect((await summary(people.clientA, 'a', 'CLIENT')).status).toBe(403);
    const rows = await inFirm('a', people.ownerA, (tx) =>
      tx.auditLog.findMany({ where: { businessId: firms.a.id, action: 'dashboard.viewed' } }),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.metadata === null)).toBe(true);
  });
});

describe('Outstanding Invoices and Appointments Today against their lists (Dashboard Review Two V1)', () => {
  it('give the same money and the same appointments as the lists they open, for the Owner and Staff', async () => {
    for (const who of [people.ownerA, people.staffA]) {
      const s = await read(who, 'a');
      // Outstanding Invoices opens the unpaid invoices: their balances due add up to the card.
      const invoices = await bodyOf<{ items: { status: string; balanceDueCents: number }[] }>(
        who,
        '/business/invoices?status=OPEN&archived=include&limit=100',
      );
      expect(invoices.items.reduce((sum, i) => sum + i.balanceDueCents, 0)).toBe(
        s.kpis.outstandingInvoicesCents.value,
      );
      // Appointments Today opens the firm's today on the calendar: its scheduled ones.
      const tz = s.timeZone!;
      const from = new Date(zonedInstant(tz, s.today, 0)).toISOString();
      const to = new Date(zonedInstant(tz, addDays(s.today, 1), 0)).toISOString();
      const day = await bodyOf<{ items: { status: string; restricted?: boolean }[] }>(
        who,
        `/business/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
      expect(day.items.filter((a) => a.status === 'SCHEDULED' && !a.restricted)).toHaveLength(
        s.kpis.appointmentsToday.value,
      );
    }
  });
});

describe('Dashboard Appointments Today (Q08)', () => {
  it('matches the Today agenda for a late appointment in America/Chicago', async () => {
    const timezone = 'America/Chicago';
    const setZone = (value: string) =>
      inFirm('a', people.ownerA, (tx) =>
        tx.businessSettings.upsert({
          where: { businessId: firms.a.id },
          create: { businessId: firms.a.id, timezone: value },
          update: { timezone: value },
        }),
      );
    await setZone(timezone);

    let fixture: { appointmentId: string; clientId: string } | undefined;
    try {
      let today: string | undefined;
      let current: FullSummary | undefined;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const before = await read(people.ownerA, 'a');
        today = before.today;
        const startsAt = new Date(zonedInstant(timezone, today, 23 * 60 + 30));
        fixture = await inFirm('a', people.ownerA, async (tx) => {
          const client = await tx.client.create({
            data: {
              businessId: firms.a.id,
              displayName: `Q08 late appointment ${randomUUID().slice(0, 8)}`,
              assignedUserId: people.staffA.id,
            },
            select: { id: true },
          });
          const appointment = await tx.appointment.create({
            data: {
              businessId: firms.a.id,
              clientId: client.id,
              staffUserId: people.staffA.id,
              startsAt,
              endsAt: new Date(startsAt.getTime() + 30 * 60_000),
              locationKind: 'PHONE',
              status: 'SCHEDULED',
            },
            select: { id: true },
          });
          return { appointmentId: appointment.id, clientId: client.id };
        });
        current = await read(people.ownerA, 'a');
        if (current.today === today) break;
        await inFirm('a', people.ownerA, async (tx) => {
          await tx.appointment.deleteMany({
            where: { businessId: firms.a.id, id: fixture!.appointmentId },
          });
          await tx.clientStatusHistory.deleteMany({
            where: { businessId: firms.a.id, clientId: fixture!.clientId },
          });
          await tx.client.deleteMany({ where: { businessId: firms.a.id, id: fixture!.clientId } });
        });
        fixture = undefined;
      }

      expect(today).toBeDefined();
      expect(current?.today).toBe(today);
      expect(fixture).toBeDefined();
      const from = new Date(zonedInstant(timezone, today!, 0)).toISOString();
      const to = new Date(zonedInstant(timezone, addDays(today!, 1), 0)).toISOString();
      const agenda = await bodyOf<{
        items: { id: string; status: string; startsAt: string; restricted?: boolean }[];
      }>(
        people.ownerA,
        `/business/appointments/agenda?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
      const scheduled = agenda.items.filter(
        (item) => ['PENDING', 'CONFIRMED', 'RESCHEDULED'].includes(item.status) && !item.restricted,
      );
      expect(scheduled).toHaveLength(current!.kpis.appointmentsToday.value);
      expect(scheduled.find((item) => item.id === fixture!.appointmentId)?.startsAt).toBe(
        new Date(zonedInstant(timezone, today!, 23 * 60 + 30)).toISOString(),
      );
    } finally {
      if (fixture) {
        await inFirm('a', people.ownerA, async (tx) => {
          await tx.appointment.deleteMany({
            where: { businessId: firms.a.id, id: fixture!.appointmentId },
          });
          await tx.clientStatusHistory.deleteMany({
            where: { businessId: firms.a.id, clientId: fixture!.clientId },
          });
          await tx.client.deleteMany({ where: { businessId: firms.a.id, id: fixture!.clientId } });
        });
      }
      await setZone('America/New_York');
    }
  });
});

describe('a firm in another time zone (Dashboard Review Two U2, V2)', () => {
  it("counts today and its periods on the firm's own calendar, and says which zone", async () => {
    // UTC+14: its today is ahead of New York's for most of the day.
    const zone = 'Pacific/Kiritimati';
    const setZone = (timezone: string) =>
      inFirm('b', people.ownerB, (tx) =>
        tx.businessSettings.upsert({
          where: { businessId: firms.b.id },
          create: { businessId: firms.b.id, timezone },
          update: { timezone },
        }),
      );
    await setZone(zone);
    try {
      const s = await read(people.ownerB, 'b');
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
      expect([s.timeZone, s.today]).toEqual([zone, today]);
      expect(s.range).toMatchObject({
        period: 'THIS_MONTH',
        from: `${today.slice(0, 8)}01`,
        to: today,
      });
      // A Custom period may end on the firm's today, never the day after it.
      const custom = (to: string) =>
        summary(people.ownerB, 'b', 'STAFF', `?period=CUSTOM&from=${today}&to=${to}`);
      expect((await custom(today)).status).toBe(200);
      expect((await custom(addDays(today, 1))).status).toBe(400);
    } finally {
      await setZone('America/New_York');
    }
  });
});
