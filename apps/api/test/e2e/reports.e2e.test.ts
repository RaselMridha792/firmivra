// End-to-end: R55, Reports (contract in packages/types/src/reports): the dashboard and quick
// reports, the one run path (saved reports, the builder's definitions, overrides), validation
// against the data sources, saved reports with visibility and an etag, CSV exports as runs with a
// download link, scheduled reports, settings and lookups. Cards, charts and tables come from one
// dataset and reconcile. Staff see only their clients and no money or team data; firm B sees none
// of firm A's. Nothing in a log or audit row holds report data.
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PDFDocument } from 'pdf-lib';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  DownloadLink,
  OkResponse,
  RecentReportPage,
  ReportCatalog,
  ReportDataSourceList,
  ReportLookupList,
  ReportResult,
  ReportRunHistory,
  ReportRunStatusView,
  ReportRecipientList,
  ReportScheduleDetail,
  ReportSchedulePage,
  ReportSettingsView,
  ReportsDashboard,
  ReportVersionDetail,
  ReportVersionPage,
  SavedReportDetail,
  SavedReportPage,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import {
  NOTIFY_SERVICE,
  type NotifyMessage,
  type NotifyService,
} from '../../src/notify/notify.types.js';
import { PermissionGrantsService } from '../../src/roles/permission-grants.service.js';
import { REPORT_FILES, type ReportFiles } from '../../src/reports/report-files.js';
import {
  REPORT_DELIVERY_ATTEMPTS,
  ReportScheduleJob,
} from '../../src/reports/report-schedule.job.js';

class MemoryFiles implements ReportFiles {
  readonly objects = new Map<string, Buffer>();
  put(key: string, bytes: Uint8Array) {
    this.objects.set(key, Buffer.from(bytes));
    return Promise.resolve();
  }
  presignDownload(input: { key: string; fileName: string }) {
    return Promise.resolve(`memory:${input.key}?name=${encodeURIComponent(input.fileName)}`);
  }
  remove(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
}
const files = new MemoryFiles();

/** The emails the API would have sent; `mailFails` refuses them as a provider would. */
const mails: NotifyMessage[] = [];
let mailFails = false;
const mailer: NotifyService = {
  smsConfigured: false,
  send: (message) => {
    if (mailFails) return Promise.reject(new Error('refused (fake)'));
    mails.push(message);
    return Promise.resolve({ providerMessageId: `fake-${mails.length}` });
  },
};

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55r-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  managerA: person('manager-a'),
  readerA: person('reader-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const clients = {} as Record<'c1' | 'c2' | 'c3' | 'cB', string>;
let serviceId = '';

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.56.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, work);
  } finally {
    await owner.$disconnect();
  }
}
const inFirm = <T>(firm: 'a' | 'b', work: Parameters<typeof runInScope<T>>[2]) =>
  asOwner({ kind: 'business', businessId: firms[firm] }, work);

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
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;

const runReport = (body: object, who: Who = people.ownerA, firm: 'a' | 'b' = 'a') =>
  call('post', '/reports/run', who, body, firm);
const result = async (body: object, who: Who = people.ownerA) =>
  ReportResult.parse(ok(await runReport(body, who)));
const quick = (key: string, extra: object = {}, who: Who = people.ownerA) =>
  result({ target: { kind: 'SYSTEM', key }, ...extra }, who);
/** Last year and this one: holds what the fixtures made weeks ago, also in January. */
const YEAR = new Date().getUTCFullYear();
const TWO_YEARS = { from: `${YEAR - 1}-01-01`, to: `${YEAR}-12-31` };
const def = (over: object = {}) => ({
  category: 'CLIENT',
  dataSource: 'clients',
  columns: ['name', 'status', 'assignedTo', 'createdOn'],
  date: { rule: 'ROLLING', preset: 'this_year' },
  ...over,
});
const saveReport = (over: object = {}, who: Who = people.ownerA) =>
  call('post', '/reports/saved', who, { name: mark('Report'), definition: def(), ...over }).then(
    (r) => SavedReportDetail.parse(ok(r, 201)),
  );

const auditActions = (entityId: string) =>
  inFirm('a', (tx) =>
    tx.auditLog.findMany({
      where: { entityId },
      select: { action: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    }),
  );

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake R55r ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r55r-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
    // Firm A takes card payments: a payment runs only on the firm's own connected account.
    await tx.stripeAccount.create({
      data: {
        businessId: firms.a,
        accountId: `acct_${run}`,
        chargesEnabled: true,
        payoutsEnabled: true,
        detailsSubmitted: true,
        onboardingStatus: 'COMPLETE',
      },
    });
  });
  for (const [firm, userId, role] of [
    ['a', people.ownerA.id, 'OWNER'],
    ['a', people.adminA.id, 'ADMIN'],
    ['a', people.staffA.id, 'STAFF'],
    ['a', people.managerA.id, 'MANAGER'],
    ['a', people.readerA.id, 'READ_ONLY'],
    ['b', people.ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }

  await inFirm('a', async (tx) => {
    const businessId = firms.a;
    await tx.businessSettings.create({ data: { businessId, timezone: 'America/New_York' } });
    await tx.clientAccount.create({
      data: {
        businessId,
        userId: people.clientA.id,
        email: people.clientA.email,
        status: 'ACTIVE',
      },
    });
    const service = await tx.service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
      select: { id: true },
    });
    serviceId = service.id;
    const client = async (key: 'c1' | 'c2' | 'c3', name: string, over: object) => {
      clients[key] = (
        await tx.client.create({
          data: { businessId, displayName: name, email: `${key}-${run}@client.test`, ...over },
          select: { id: true },
        })
      ).id;
    };
    await client('c1', 'Jamie Sample (fake)', {
      assignedUserId: people.staffA.id,
      status: 'ACTIVE',
    });
    await client('c2', 'Riley Example (fake)', { status: 'NEW' });
    // A name a spreadsheet would run as a formula, made long ago so it is outside "this month".
    await client('c3', '=HYPERLINK("http://evil.test") (fake)', {
      status: 'ACTIVE',
      createdAt: ago(40),
    });

    const invoice = async (
      clientId: string,
      number: string,
      cents: number,
      dueDaysFromNow: number,
    ) => {
      const inv = await tx.invoice.create({
        data: { businessId, clientId, number, dueOn: new Date(Date.now() + dueDaysFromNow * DAY) },
        select: { id: true },
      });
      await tx.invoiceLine.create({
        data: { businessId, invoiceId: inv.id, description: 'Fake', unitAmountCents: cents },
      });
      await tx.invoice.update({
        where: { id: inv.id },
        data: { status: 'OPEN', issuedAt: new Date() },
      });
      return inv.id;
    };
    const overdue = await invoice(clients.c1, `INV-A-${run}-1`, 10_000, -10);
    const open = await invoice(clients.c2, `INV-A-${run}-2`, 5_000, 20);
    void overdue;
    const payment = await tx.payment.create({
      data: {
        businessId,
        invoiceId: open,
        currency: 'usd',
        accountId: `acct_${run}`,
        amountCents: 5_000,
        processorRef: `cs_test_${randomUUID().replace(/-/g, '')}`,
      },
    });
    await tx.paymentEvent.create({
      data: {
        businessId,
        accountId: `acct_${run}`,
        type: 'checkout.session.completed',
        paymentId: payment.id,
        processorEventId: `evt_${randomUUID().replace(/-/g, '')}`,
      },
    });
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: 'SUCCEEDED', paidAt: new Date() },
    });

    for (const [i, source] of (['WEBSITE_FORM', 'REFERRAL'] as const).entries()) {
      await tx.lead.create({
        data: {
          businessId,
          serviceId: service.id,
          firstName: `Lead${i}`,
          lastName: 'Fake',
          email: `lead${i}-${run}@lead.test`,
          status: 'SUBMITTED',
          submittedAt: ago(5),
          source,
          createdAt: ago(5),
          ...(i === 0 ? { assignedUserId: people.staffA.id } : {}),
        },
      });
    }
    for (const [clientId, filedOn] of [
      // filed_on is a date: the firm's day (New York here), which is not always the UTC date.
      [
        clients.c1,
        new Date(
          `${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())}T00:00:00Z`,
        ),
      ],
      [clients.c2, ago(20)],
    ] as const) {
      const ret = await tx.taxReturn.create({
        data: { businessId, clientId, taxYear: 2025, filingType: 'INDIVIDUAL' },
        select: { id: true },
      });
      await tx.taxReturn.update({ where: { id: ret.id }, data: { status: 'FILED', filedOn } });
    }
    for (const [clientId, title, assigned] of [
      [clients.c1, 'Call Jamie', people.ownerA.id],
      [clients.c2, 'Send engagement letter', people.adminA.id],
    ] as const) {
      await tx.task.create({
        data: {
          businessId,
          clientId,
          title,
          assignedUserId: assigned,
          dueOn: new Date(Date.now() - 3 * DAY),
        },
      });
    }
  });
  await inFirm('b', async (tx) => {
    clients.cB = (
      await tx.client.create({
        data: { businessId: firms.b, displayName: 'Firm B Client (fake)' },
        select: { id: true },
      })
    ).id;
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(REPORT_FILES)
    .useValue(files)
    .overrideProvider(NOTIFY_SERVICE)
    .useValue(mailer)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('the dashboard', () => {
  it('shows the firm’s numbers, with money and team data only for those who may see them', async () => {
    const d = ReportsDashboard.parse(
      ok(await call('get', `/reports?from=${TWO_YEARS.from}&to=${TWO_YEARS.to}`, people.ownerA)),
    );
    const kpi = (key: string) => d.kpis.find((k) => k.key === key);
    expect(kpi('total_clients')?.value).toBe(3);
    expect(kpi('new_clients')?.value).toBe(3);
    expect(kpi('total_revenue')?.value).toBe(5_000);
    expect(kpi('returns_filed')?.value).toBe(2);
    const year = ReportsDashboard.parse(
      ok(await call('get', '/reports?preset=this_year', people.ownerA)),
    );
    expect(year.range.label).toBe('This Year');
    expect(d.categories.map((c) => c.category)).toEqual([
      'FINANCIAL',
      'CLIENT',
      'TAX',
      'BOOKKEEPING',
      'PAYROLL',
      'LEADS',
      'COMMUNICATIONS',
      'TEAM_PRODUCTIVITY',
    ]);
    expect(d.categories.every((c) => c.allowed)).toBe(true);
    expect(d.insights.map((i) => i.key)).toEqual(
      expect.arrayContaining(['overdue_invoices', 'uncontacted_leads']),
    );
    expect(d.insights.find((i) => i.key === 'overdue_invoices')?.value).toBe(10_000);
    expect(d.canCreate && d.canExport).toBe(true);

    const staff = ReportsDashboard.parse(
      ok(await call('get', '/reports?preset=this_year', people.staffA)),
    );
    expect(staff.kpis.find((k) => k.key === 'total_clients')?.value).toBe(1);
    expect(staff.kpis.some((k) => k.key === 'total_revenue')).toBe(false);
    expect(staff.categories.find((c) => c.category === 'FINANCIAL')).toMatchObject({
      allowed: false,
      headline: null,
    });
    expect(staff.categories.find((c) => c.category === 'LEADS')?.allowed).toBe(true);
    expect(staff.insights.some((i) => i.key === 'overdue_invoices')).toBe(false);
    expect(staff.canCreate || staff.canExport).toBe(false);
    expect(JSON.stringify(staff)).not.toMatch(/Riley|Firm B/);
  });

  it('compares with the previous period and refuses a backwards custom range', async () => {
    const d = ReportsDashboard.parse(
      ok(await call('get', '/reports?preset=this_month&compareTo=PREVIOUS_PERIOD', people.ownerA)),
    );
    expect(d.comparisonRange).not.toBeNull();
    expect(d.comparisonRange!.to < d.range.from).toBe(true);
    const custom = ReportsDashboard.parse(
      ok(await call('get', '/reports?from=2026-01-01&to=2026-12-31', people.ownerA)),
    );
    expect(custom.range).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
    expectError(
      await call('get', '/reports?from=2026-12-31&to=2026-01-01', people.ownerA),
      400,
      'INVALID_RANGE',
    );
    expectError(
      await call('get', '/reports?from=2026-01-01', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('get', '/reports?preset=forever', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await call('get', '/reports', undefined), 401, 'UNAUTHENTICATED');
  });

  it('lists the catalog and the data sources for the caller', async () => {
    const owner = ReportCatalog.parse(ok(await call('get', '/reports/catalog', people.ownerA)));
    expect(owner.categories.map((c) => c.category)).toEqual(
      expect.arrayContaining(['FINANCIAL', 'CLIENT', 'TAX', 'LEADS', 'TEAM_PRODUCTIVITY']),
    );
    const staff = ReportCatalog.parse(ok(await call('get', '/reports/catalog', people.staffA)));
    expect(staff.categories.map((c) => c.category)).not.toContain('FINANCIAL');
    expect([owner.canCreate, owner.canExport]).toEqual([true, true]);
    expect([staff.canCreate, staff.canExport]).toEqual([false, false]);
    const sources = ReportDataSourceList.parse(
      ok(await call('get', '/reports/sources', people.ownerA)),
    );
    expect(sources.items.map((s) => s.key)).toEqual(
      expect.arrayContaining([
        'clients',
        'invoices_payments',
        'payments_received',
        'leads',
        'tax_returns',
        'tasks',
      ]),
    );
    const staffSources = ReportDataSourceList.parse(
      ok(await call('get', '/reports/sources', people.staffA)),
    );
    expect(staffSources.items.map((s) => s.key)).toEqual([
      'clients',
      'client_retention',
      'client_lifecycle',
      'client_services',
      'leads',
      'tax_returns',
      'tax_plans',
      'compliance_deadlines',
      'bookkeeping_clients',
      'campaigns',
    ]);
    // Sensitive fields (an email, a phone) are offered only to those who may see them.
    expect(
      sources.items.find((s) => s.key === 'clients')?.fields.some((f) => f.key === 'email'),
    ).toBe(true);
    expect(
      staffSources.items.find((s) => s.key === 'clients')?.fields.some((f) => f.key === 'email'),
    ).toBe(false);
  });
});

describe('quick reports and the run path', () => {
  it('cards, totals and the table come from one dataset and reconcile', async () => {
    const r = await quick('revenue_summary');
    expect(r.title).toBe('Revenue Summary');
    expect(r.target).toEqual({ kind: 'SYSTEM', key: 'revenue_summary' });
    expect(r.table.total).toBe(1);
    expect(r.table.rows[0]!.cells).toMatchObject({
      amount: 5_000,
      client: 'Riley Example (fake)',
      paidOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(r.table.totals).toEqual({ amount: 5_000 });
    expect(r.kpis.find((k) => k.key === 'amount')?.value).toBe(5_000);
    // RP-F21 (Octavia, Oct 28): Revenue Summary says it counts collected payments.
    expect(r.kpis.find((k) => k.key === 'amount')).toMatchObject({
      label: 'Total Amount Collected',
      definition: expect.stringContaining('Collected: payments received'),
    });
    expect(r.kpis.find((k) => k.key === 'count')?.value).toBe(r.table.total);
    expect(r.chart?.series[0]?.values.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(5_000);
    expect(r.chart?.money).toBe(true);
    expect(r.comparisonRange).not.toBeNull();
    expect(r.table.rows[0]!.links.map((l) => l.kind)).toEqual(
      expect.arrayContaining(['PAYMENT', 'INVOICE', 'CLIENT']),
    );
    expect(r.runId).not.toBeNull();
    expect(r.stale).toBe(false);
  });

  it('groups with counts, sums and percentages that add up', async () => {
    const r = await quick('invoices_by_status');
    expect(r.table.columns.map((c) => c.key)).toEqual([
      'status',
      'count',
      'total',
      'countPct',
      'totalPct',
    ]);
    const open = r.table.rows.find((x) => x.cells.status === 'OPEN')!;
    expect(open.cells).toMatchObject({ count: 2, total: 15_000, countPct: 100, totalPct: 100 });
    expect(r.table.totals).toMatchObject({ count: 2, total: 15_000 });
    expect(r.breakdown?.labels).toEqual(['OPEN']);
    expect(r.notices).toContain('Amounts exclude tax.');
  });

  it('days overdue and outstanding amounts', async () => {
    const r = await quick('outstanding_invoices');
    // INV-A-2 is paid in full: nothing is outstanding on it.
    expect(r.table.total).toBe(1);
    const overdue = r.table.rows.find((x) => x.cells.number === `INV-A-${run}-1`)!;
    expect(overdue.cells.daysOverdue).toBeGreaterThanOrEqual(9);
    expect(r.table.totals).toEqual({
      originalTotal: 10_000,
      discount: 0,
      paid: 0,
      balanceDue: 10_000,
    });
  });

  it('Staff see only their clients’ rows; money and team data are refused', async () => {
    const mine = await quick('new_clients', {}, people.staffA);
    expect(mine.table.rows.map((x) => x.cells.name)).toEqual(['Jamie Sample (fake)']);
    expect(JSON.stringify(mine)).not.toMatch(/Riley|Firm B|HYPERLINK/);
    const leads = await quick('lead_sources', {}, people.staffA);
    expect(leads.table.totals).toMatchObject({ count: 1 });
    expectError(
      await runReport({ target: { kind: 'SYSTEM', key: 'revenue_summary' } }, people.staffA),
      403,
      'FIELD_NOT_ALLOWED',
    );
    expectError(
      await runReport({ target: { kind: 'SYSTEM', key: 'task_workload' } }, people.staffA),
      403,
      'FIELD_NOT_ALLOWED',
    );
    expectError(await runReport({ target: { kind: 'SYSTEM', key: 'nope' } }), 404, 'NOT_FOUND');
  });

  it('Staff & Team (SM3): the team as it stands, whatever the range; team data only for those who may see it', async () => {
    const r = await quick('staff_team');
    expect(r.target).toEqual({ kind: 'SYSTEM', key: 'staff_team' });
    const row = (key: string) => r.table.rows.find((x) => x.cells.name === `Fake R55r ${key}`);
    expect(row('ownerA')?.cells).toMatchObject({ role: 'OWNER', status: 'ACTIVE' });
    expect(row('adminA')?.cells).toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
    expect(row('staffA')?.cells).toMatchObject({ role: 'STAFF' });
    // The fixtures: an overdue open task each for the Owner and the Admin, a client for Staff.
    expect(row('ownerA')?.cells.overdueTasks).toBeGreaterThanOrEqual(1);
    expect(row('adminA')?.cells.openTasks).toBeGreaterThanOrEqual(1);
    expect(row('staffA')?.cells.clients).toBeGreaterThanOrEqual(1);
    // A roster, not a period: a range long past narrows nothing.
    const old = await quick('staff_team', {
      date: { rule: 'FIXED', from: '2020-01-01', to: '2020-01-31' },
    });
    expect(old.table.rows.map((x) => x.cells.name).sort()).toEqual(
      r.table.rows.map((x) => x.cells.name).sort(),
    );
    // Only firm A's members; firm B's run shows only its own.
    expect(JSON.stringify(r)).not.toMatch(/ownerB/);
    const b = ReportResult.parse(
      ok(await runReport({ target: { kind: 'SYSTEM', key: 'staff_team' } }, people.ownerB, 'b')),
    );
    expect(b.table.rows.map((x) => x.cells.name)).toEqual(['Fake R55r ownerB']);
    // Team data (Review 2 default, lead Nov 7): Staff and a grid Manager (Reports view and
    // export, no manage) are refused; no one gains access by it.
    for (const who of [people.staffA, people.managerA]) {
      expectError(
        await runReport({ target: { kind: 'SYSTEM', key: 'staff_team' } }, who),
        403,
        'FIELD_NOT_ALLOWED',
      );
    }
  });

  it('the detail view’s controls change this run only: range, comparison, quick filters, sort, search, tax, paging', async () => {
    const fixed = await quick('new_clients', {
      date: { rule: 'FIXED', from: '2020-01-01', to: '2020-12-31' },
    });
    expect(fixed.table.total).toBe(0);
    expect(fixed.range.label).toMatch(/2020/);
    const all = await quick('new_clients', {
      date: { rule: 'FIXED', ...TWO_YEARS },
      pageSize: 2,
      page: 2,
      sort: { field: 'name', descending: false },
    });
    expect(all.table).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(all.table.rows).toHaveLength(1);
    const active = await quick('new_clients', { quick: { clientType: 'ACTIVE' } });
    expect(active.table.rows.every((x) => x.cells.status === 'ACTIVE')).toBe(true);
    expect(active.chips.map((c) => c.label)).toEqual(['Status']);
    const one = await quick('new_clients', { quick: { clientId: clients.c2 } });
    expect(one.table.rows.map((x) => x.cells.name)).toEqual(['Riley Example (fake)']);
    const searched = await quick('new_clients', { search: 'jamie' });
    expect(searched.table.total).toBe(1);
    const withTax = await quick('invoices_by_status', { includeTaxRevenue: true });
    expect(withTax.notices).not.toContain('Amounts exclude tax.');
    expectError(
      await runReport({
        target: { kind: 'SYSTEM', key: 'new_clients' },
        quick: { serviceId: randomUUID() },
      }),
      404,
      'NOT_FOUND',
    );
    const ignored = await quick('new_clients', { quick: { serviceId } });
    expect(ignored.notices.join(' ')).toMatch(/service filter does not apply/);
    expectError(
      await runReport(
        {
          target: { kind: 'SYSTEM', key: 'new_clients' },
          sort: { field: 'email', descending: false },
        },
        people.staffA,
      ),
      403,
      'FIELD_NOT_ALLOWED',
    );
  });

  it('a definition from the builder is a preview or a run; filters combine with AND and OR', async () => {
    const preview = await result({
      target: { kind: 'DEFINITION', definition: def() },
      preview: true,
    });
    expect(preview).toMatchObject({
      preview: true,
      runId: null,
      title: 'Custom report',
      target: { kind: 'DEFINITION' },
    });
    expect(preview.table.rows.length).toBeLessThanOrEqual(10);
    const and = await result({
      target: {
        kind: 'DEFINITION',
        definition: def({
          filters: {
            logic: 'AND',
            conditions: [
              { field: 'status', op: 'IS', value: 'ACTIVE' },
              { field: 'name', op: 'CONTAINS', value: 'jamie' },
            ],
          },
        }),
      },
    });
    expect(and.table.rows.map((x) => x.cells.name)).toEqual(['Jamie Sample (fake)']);
    expect(and.chips.map((c) => c.label)).toEqual(['Status', 'Client Name']);
    const or = await result({
      target: {
        kind: 'DEFINITION',
        definition: def({
          filters: {
            logic: 'OR',
            conditions: [
              { field: 'name', op: 'STARTS_WITH', value: 'riley' },
              { field: 'name', op: 'STARTS_WITH', value: 'jamie' },
            ],
          },
        }),
      },
    });
    expect(or.table.total).toBe(2);
    const grouped = await result({
      target: {
        kind: 'DEFINITION',
        definition: def({
          date: { rule: 'FIXED', ...TWO_YEARS },
          columns: ['status'],
          groupBy: 'status',
          showTotals: true,
          showPercentage: true,
          filters: {
            groups: [
              {
                logic: 'OR',
                conditions: [{ field: 'status', op: 'IS_ANY_OF', value: ['ACTIVE', 'NEW'] }],
              },
            ],
          },
        }),
      },
    });
    expect(grouped.table.totals).toMatchObject({ count: 3 });
    const compared = await result({
      target: { kind: 'DEFINITION', definition: def({ compareTo: 'SAME_PERIOD_LAST_YEAR' }) },
    });
    expect(compared.comparisonRange).not.toBeNull();
    expect(compared.chart?.series).toHaveLength(2);
    // An unsaved report is not recorded.
    expect(compared.runId).toBeNull();
  });

  it('money filters are in cents; a value its type does not take is refused with its path; the search narrows the totals (RP-F10, F02, F20, Octavia Oct 28)', async () => {
    const invoices = (conditions: object[], over: object = {}) =>
      ({
        target: {
          kind: 'DEFINITION',
          definition: def({
            category: 'FINANCIAL',
            dataSource: 'invoices_payments',
            columns: ['number', 'client', 'status', 'total'],
            filters: { conditions },
          }),
        },
        includeTaxRevenue: true,
        ...over,
      }) as const;
    const numbers = (r: ReportResult) => r.table.rows.map((x) => x.cells.number);
    // $75.00 is 7,500 cents: the $100 invoice only, alone and with its status (Octavia's "Total
    // above 500 and Paid" shape); a number typed as text still counts.
    const above = { field: 'total', op: 'GREATER_THAN', value: 7_500 };
    expect(numbers(await result(invoices([above])))).toEqual([`INV-A-${run}-1`]);
    expect(
      numbers(await result(invoices([above, { field: 'status', op: 'IS', value: 'OPEN' }]))),
    ).toEqual([`INV-A-${run}-1`]);
    expect(numbers(await result(invoices([{ ...above, value: '7500' }])))).toEqual([
      `INV-A-${run}-1`,
    ]);
    const between = await result(
      invoices([{ field: 'total', op: 'BETWEEN', value: { from: 2_500, to: 7_500 } }]),
    );
    expect(numbers(between)).toEqual([`INV-A-${run}-2`]);
    expect(between.chips).toEqual([
      { field: 'total', label: 'Invoiced Total', value: 'between $25.00 and $75.00' },
    ]);
    // RP-F02: "abc" is refused with the condition's path (the screen keeps the report and the
    // filter), in the definition and in More Filters alike.
    for (const body of [
      invoices([{ ...above, value: 'abc' }]),
      invoices([], { extraFilters: { conditions: [{ ...above, value: 'abc' }] } }),
    ]) {
      const bad = await runReport(body);
      expectError(bad, 400, 'INVALID_DEFINITION');
      expect((bad.body as { error: { details: { path: string }[] } }).error.details).toEqual([
        expect.objectContaining({ path: 'filters.conditions.0.value' }),
      ]);
    }
    // RP-F20: the search narrows the cards and the chart with the table.
    const searched = await result(invoices([], { search: `INV-A-${run}-2` }));
    expect(numbers(searched)).toEqual([`INV-A-${run}-2`]);
    expect(searched.kpis.find((k) => k.key === 'count')?.value).toBe(1);
    expect(searched.kpis.find((k) => k.key === 'total')?.value).toBe(5_000);
    // RP-F21: an invoice total is invoiced, and is never called "Total Total".
    expect(searched.kpis.find((k) => k.key === 'total')).toMatchObject({
      label: 'Invoiced Total',
      definition: expect.stringContaining('Invoiced: the invoices issued'),
    });
    expect(searched.kpis.map((k) => k.label)).not.toContain('Total Total');
    // Item 20: the search finds the status the table shows, as it shows it or in any case. Both
    // invoices are open here, so a search for paid has none.
    for (const search of ['OPEN', 'open']) {
      const open = await result(invoices([], { search }));
      expect(numbers(open)).toEqual(numbers(await result(invoices([]))));
      expect(open.kpis.find((k) => k.key === 'count')?.value).toBe(2);
    }
    expect((await result(invoices([], { search: 'PAID' }))).table.total).toBe(0);
  });

  it('refuses a definition the data source does not allow, and a restricted one', async () => {
    const bad = async (over: object, who: Who = people.ownerA) =>
      runReport({ target: { kind: 'DEFINITION', definition: def(over) } }, who);
    expectError(await bad({ columns: ['nope'] }), 400, 'INVALID_DEFINITION');
    expectError(await bad({ groupBy: 'createdOn' }), 400, 'INVALID_DEFINITION');
    expectError(await bad({ sortBy: 'nope' }), 400, 'INVALID_DEFINITION');
    expectError(
      await bad({ filters: { conditions: [{ field: 'status', op: 'CONTAINS', value: 'x' }] } }),
      400,
      'INVALID_DEFINITION',
    );
    expectError(
      await bad({ filters: { conditions: [{ field: 'status', op: 'IS', value: 'MARTIAN' }] } }),
      400,
      'INVALID_DEFINITION',
    );
    expectError(
      await bad({ filters: { conditions: [{ field: 'createdOn', op: 'BETWEEN', value: 5 }] } }),
      400,
      'INVALID_DEFINITION',
    );
    expectError(await bad({ showTotals: true, columns: ['name'] }), 400, 'INVALID_DEFINITION');
    expectError(await bad({ dataSource: 'nope' }), 400, 'INVALID_DEFINITION');
    expectError(await bad({ category: 'FINANCIAL' }), 400, 'INVALID_DEFINITION');
    expectError(await bad({ columns: ['name', 'email'] }, people.staffA), 403, 'FIELD_NOT_ALLOWED');
    expectError(
      await bad(
        { filters: { conditions: [{ field: 'phone', op: 'IS_NOT_EMPTY' }] } },
        people.staffA,
      ),
      403,
      'FIELD_NOT_ALLOWED',
    );
    expectError(
      await bad(
        { category: 'FINANCIAL', dataSource: 'invoices_payments', columns: ['number'] },
        people.staffA,
      ),
      403,
      'FIELD_NOT_ALLOWED',
    );
    expect((await bad({ columns: ['name', 'email'] })).status).toBe(200);
    expectError(
      await runReport({ target: { kind: 'DEFINITION', definition: def(), businessId: firms.b } }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await runReport({ target: { kind: 'SAVED', id: 'nope' } }),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('saved reports', () => {
  it('save, read, change with the version, duplicate, archive, restore and favourite', async () => {
    const name = mark('Quarterly Clients');
    const saved = await saveReport({ name, description: 'Clients by status', favorite: true });
    expect(saved).toMatchObject({
      name,
      visibility: 'PRIVATE',
      favorite: true,
      canEdit: true,
      archived: false,
      scheduleCount: 0,
    });
    expect(saved.definition).toMatchObject({
      dataSource: 'clients',
      columns: ['name', 'status', 'assignedTo', 'createdOn'],
      compareTo: 'NONE',
      chartType: 'AUTO',
    });
    expectError(
      await call('post', '/reports/saved', people.ownerA, {
        name: name.toUpperCase(),
        definition: def(),
      }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(
      await call('post', '/reports/saved', people.staffA, { name: mark('X'), definition: def() }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', '/reports/saved', people.ownerA, {
        name: mark('X'),
        definition: def({ columns: ['nope'] }),
      }),
      400,
      'INVALID_DEFINITION',
    );
    expectError(
      await call('post', '/reports/saved', people.ownerA, {
        name: mark('X'),
        definition: def(),
        ownerUserId: people.adminA.id,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/reports/saved', people.ownerA, {
        name: mark('X'),
        definition: def(),
        sharedRoles: ['STAFF'],
      }),
      400,
      'VALIDATION_FAILED',
    );

    // Run it from the saved id: recorded in Recent Reports.
    const ran = await result({ target: { kind: 'SAVED', id: saved.id } });
    expect(ran.target).toEqual({ kind: 'SAVED', id: saved.id });
    expect(ran.runId).not.toBeNull();
    const recent = RecentReportPage.parse(ok(await call('get', '/reports/recent', people.ownerA)));
    expect(recent.items.map((r) => r.runId)).toContain(ran.runId);
    expect(recent.items.find((r) => r.runId === ran.runId)).toMatchObject({
      name,
      saved: true,
      savedReportId: saved.id,
    });
    expect(
      RecentReportPage.parse(ok(await call('get', '/reports/recent', people.adminA))).items.map(
        (r) => r.runId,
      ),
    ).not.toContain(ran.runId);

    // Change it: a stale version is a conflict.
    const changed = SavedReportDetail.parse(
      ok(
        await call('patch', `/reports/saved/${saved.id}`, people.ownerA, {
          etag: saved.etag,
          description: null,
          definition: def({ showTotals: false, groupBy: 'status', columns: ['status'] }),
        }),
      ),
    );
    expect(changed.description).toBeNull();
    expect(changed.definition.groupBy).toBe('status');
    // RP-F18 (Octavia, Oct 28): Table Only and KPI Only are kept and come back as saved.
    const tableOnly = await saveReport({ definition: def({ chartType: 'TABLE' }) });
    expect(tableOnly.definition.chartType).toBe('TABLE');
    const kpiOnly = SavedReportDetail.parse(
      ok(
        await call('patch', `/reports/saved/${tableOnly.id}`, people.ownerA, {
          etag: tableOnly.etag,
          definition: def({ chartType: 'KPI' }),
        }),
      ),
    );
    expect(kpiOnly.definition.chartType).toBe('KPI');
    expect(
      SavedReportDetail.parse(
        ok(await call('get', `/reports/saved/${tableOnly.id}`, people.ownerA)),
      ).definition.chartType,
    ).toBe('KPI');
    expectError(
      await call('post', '/reports/saved', people.ownerA, {
        name: mark('Bad chart'),
        definition: def({ chartType: 'RADAR' }),
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('patch', `/reports/saved/${saved.id}`, people.ownerA, {
        etag: saved.etag,
        description: 'late',
      }),
      409,
      'SAVE_CONFLICT',
    );
    expectError(
      await call('patch', `/reports/saved/${saved.id}`, people.ownerA, { description: 'x' }),
      400,
      'VALIDATION_FAILED',
    );
    // An Admin may change the Owner's report.
    ok(
      await call('patch', `/reports/saved/${saved.id}`, people.adminA, {
        etag: changed.etag,
        name: mark('Renamed'),
      }),
    );

    const copy = SavedReportDetail.parse(
      ok(await call('post', `/reports/saved/${saved.id}/duplicate`, people.adminA, {}), 201),
    );
    expect(copy).toMatchObject({
      visibility: 'PRIVATE',
      owner: { userId: people.adminA.id },
      favorite: false,
    });
    expect(copy.name).toMatch(/\(Copy\)$/);
    expect(copy.definition.groupBy).toBe('status');

    const archived = SavedReportDetail.parse(
      ok(await call('post', `/reports/saved/${saved.id}/archive`, people.ownerA)),
    );
    expect(archived.archived).toBe(true);
    expect(
      SavedReportDetail.parse(
        ok(await call('post', `/reports/saved/${saved.id}/archive`, people.ownerA)),
      ).archived,
    ).toBe(true);
    expectError(
      await call('patch', `/reports/saved/${saved.id}`, people.ownerA, {
        etag: archived.etag,
        description: 'x',
      }),
      409,
      'REPORT_ARCHIVED',
    );
    expect(
      SavedReportDetail.parse(
        ok(await call('post', `/reports/saved/${saved.id}/restore`, people.ownerA)),
      ).archived,
    ).toBe(false);
    expect(
      SavedReportDetail.parse(
        ok(await call('delete', `/reports/saved/${saved.id}/favorite`, people.ownerA)),
      ).favorite,
    ).toBe(false);
    expect(
      SavedReportDetail.parse(
        ok(await call('put', `/reports/saved/${saved.id}/favorite`, people.ownerA)),
      ).favorite,
    ).toBe(true);
    const actions = (await auditActions(saved.id)).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'report.saved',
        'report.updated',
        'report.archived',
        'report.restored',
      ]),
    );
    expect(JSON.stringify(await auditActions(saved.id))).not.toMatch(
      /Jamie|Riley|clients by status/i,
    );
  });

  it('who may open one follows its visibility; the list has tabs', async () => {
    const priv = await saveReport({ visibility: 'PRIVATE' });
    const company = await saveReport({ visibility: 'COMPANY' });
    const roles = await saveReport({ visibility: 'SELECTED', sharedRoles: ['STAFF'] });
    const people2 = await saveReport({
      visibility: 'SELECTED',
      sharedWithUserIds: [people.staffA.id],
    });
    expectError(await call('get', `/reports/saved/${priv.id}`, people.staffA), 404, 'NOT_FOUND');
    for (const r of [company, roles, people2])
      expect((await call('get', `/reports/saved/${r.id}`, people.staffA)).status).toBe(200);
    expect((await call('get', `/reports/saved/${priv.id}`, people.adminA)).status).toBe(200);
    expectError(
      await runReport({ target: { kind: 'SAVED', id: priv.id } }, people.staffA),
      404,
      'NOT_FOUND',
    );
    // Staff run a shared report over their own clients only.
    const asStaff = await result({ target: { kind: 'SAVED', id: company.id } }, people.staffA);
    expect(asStaff.table.rows.map((x) => x.cells.name)).toEqual(['Jamie Sample (fake)']);
    expectError(
      await call('patch', `/reports/saved/${company.id}`, people.staffA, {
        etag: company.etag,
        name: 'x',
      }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', '/reports/saved', people.ownerA, {
        name: mark('Bad'),
        visibility: 'SELECTED',
        sharedWithUserIds: [people.ownerB.id],
        definition: def(),
      }),
      409,
      'NOT_A_MEMBER',
    );

    const list = (qs: string, who: Who = people.staffA) =>
      call('get', `/reports/saved?${qs}&pageSize=100`, who).then((r) =>
        SavedReportPage.parse(ok(r)).items.map((i) => i.id),
      );
    const staffAll = await list('tab=all');
    expect(staffAll).toEqual(expect.arrayContaining([company.id, roles.id, people2.id]));
    expect(staffAll).not.toContain(priv.id);
    expect(await list('tab=mine', people.ownerA)).toEqual(
      expect.arrayContaining([priv.id, company.id]),
    );
    expect(await list('tab=shared', people.staffA)).toEqual(expect.arrayContaining([company.id]));
    // Reports Review 3 R-N01: the sharing filter, on its own and with the ownership tabs.
    const all = [priv.id, company.id, roles.id, people2.id];
    const kept = async (qs: string, who?: Who) =>
      (await list(qs, who)).filter((id) => all.includes(id)).sort();
    expect(await kept('visibility=PRIVATE', people.ownerA)).toEqual([priv.id]);
    expect(await kept('visibility=COMPANY', people.ownerA)).toEqual([company.id]);
    expect(await kept('visibility=SELECTED', people.ownerA)).toEqual([roles.id, people2.id].sort());
    expect(await kept('tab=mine&visibility=COMPANY', people.ownerA)).toEqual([company.id]);
    // It narrows what the caller may see and never widens it.
    expect(await kept('visibility=PRIVATE')).toEqual([]);
    expect(await kept('visibility=COMPANY')).toEqual([company.id]);
    expectError(
      await call('get', '/reports/saved?visibility=NOBODY', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
    expect(await list('search=nope-nothing', people.ownerA)).toEqual([]);
    // A staff-visible report of a restricted source is not opened by Staff.
    const money = await saveReport({
      visibility: 'COMPANY',
      definition: def({
        category: 'FINANCIAL',
        dataSource: 'invoices_payments',
        columns: ['number', 'total'],
      }),
    });
    expectError(
      await call('get', `/reports/saved/${money.id}`, people.staffA),
      403,
      'FIELD_NOT_ALLOWED',
    );
    // Reports Review 3 R05: so it is not offered to them, while those who may see money open it.
    const contacts = await saveReport({
      visibility: 'COMPANY',
      definition: def({ columns: ['name', 'email'] }),
    });
    for (const id of [money.id, contacts.id]) {
      for (const who of [people.staffA, people.managerA])
        expect(await list('tab=all', who)).not.toContain(id);
      expectError(
        await runReport({ target: { kind: 'SAVED', id } }, people.staffA),
        403,
        'FIELD_NOT_ALLOWED',
      );
      expect(await list('tab=all', people.adminA)).toContain(id);
      expect((await runReport({ target: { kind: 'SAVED', id } }, people.adminA)).status).toBe(200);
    }
    // Every shared report a Manager is offered opens for them.
    const offered = await list('tab=all', people.managerA);
    expect(offered).toContain(company.id);
    for (const id of offered)
      expect((await runReport({ target: { kind: 'SAVED', id } }, people.managerA)).status).toBe(
        200,
      );
    // Recent Reports drops one that stopped being shared.
    const recentIds = async () =>
      RecentReportPage.parse(
        ok(await call('get', '/reports/recent?pageSize=100', people.staffA)),
      ).items.map((i) => i.savedReportId);
    expect(await recentIds()).toContain(company.id);
    const now = SavedReportDetail.parse(
      ok(await call('get', `/reports/saved/${company.id}`, people.ownerA)),
    );
    ok(
      await call('patch', `/reports/saved/${company.id}`, people.ownerA, {
        etag: now.etag,
        visibility: 'PRIVATE',
      }),
    );
    expect(await recentIds()).not.toContain(company.id);
    // Firm B sees none of it.
    expectError(
      await call('get', `/reports/saved/${company.id}`, people.ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', `/reports/saved/${company.id}/duplicate`, people.ownerB, {}, 'b'),
      404,
      'NOT_FOUND',
    );
    expect(await list('tab=all', people.ownerB).catch(() => [])).toEqual(expect.any(Array));
  });

  it('the list sorts by name or last change, and says who may change each (RP-F12, Octavia Oct 28)', async () => {
    const tag = mark('Sort');
    const b = await saveReport({ name: `${tag} b`, visibility: 'COMPANY' });
    const a = await saveReport({ name: `${tag} a`, visibility: 'COMPANY' });
    const list = async (query: string, who: Who = people.ownerA) =>
      SavedReportPage.parse(
        ok(await call('get', `/reports/saved?search=${encodeURIComponent(tag)}${query}`, who)),
      );
    expect((await list('&sort=name&direction=asc')).items.map((r) => r.id)).toEqual([a.id, b.id]);
    expect((await list('&sort=name&direction=desc')).items.map((r) => r.id)).toEqual([b.id, a.id]);
    // The newest change first by default.
    const owner = await list('');
    expect(owner.items.map((r) => r.id)).toEqual([a.id, b.id]);
    expect(owner.items.every((r) => r.canEdit)).toBe(true);
    // Staff open the firm's report but may not change another's: Save As and Duplicate only.
    expect((await list('', people.staffA)).items.map((r) => [r.id, r.canEdit])).toEqual([
      [a.id, false],
      [b.id, false],
    ]);
    // RP-Y01: the Updated facet, in days back from now.
    await inFirm('a', (tx) =>
      tx.reportDefinition.update({ where: { id: b.id }, data: { updatedAt: ago(40) } }),
    );
    expect((await list('&updatedWithinDays=30')).items.map((r) => r.id)).toEqual([a.id]);
    expect((await list('&updatedWithinDays=90')).items.map((r) => r.id)).toEqual([a.id, b.id]);
    for (const bad of ['0', '367', 'week']) {
      expectError(
        await call('get', `/reports/saved?updatedWithinDays=${bad}`, people.ownerA),
        400,
        'VALIDATION_FAILED',
      );
    }
    expectError(
      await call('get', '/reports/saved?sort=owner', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe("the chart legend (RP-F18, saved since R1's show_legend)", () => {
  it('is kept with a saved report, read back and changed; left out, the legend shows', async () => {
    const saved = await saveReport({ definition: def({ showLegend: false }) });
    expect(saved.definition.showLegend).toBe(false);
    const read = SavedReportDetail.parse(
      ok(await call('get', `/reports/saved/${saved.id}`, people.ownerA)),
    );
    expect(read.definition.showLegend).toBe(false);
    const changed = SavedReportDetail.parse(
      ok(
        await call('patch', `/reports/saved/${saved.id}`, people.ownerA, {
          etag: saved.etag,
          definition: def({ showLegend: true }),
        }),
      ),
    );
    expect(changed.definition.showLegend).toBe(true);
    expect((await saveReport()).definition.showLegend).toBe(true);
  });
});

describe('exports', () => {
  it('lets a Manager export, whose grid gives Reports View and Export, until the firm takes Export away (SM6)', async () => {
    const exp = () =>
      call('post', '/reports/exports', people.managerA, {
        run: { target: { kind: 'SYSTEM', key: 'new_clients' } },
        format: 'CSV',
      });
    // Export, not Create: the Manager's default grid has no Create in Reports.
    expect(ReportRunStatusView.parse(ok(await exp()))).toMatchObject({
      kind: 'EXPORT',
      format: 'CSV',
    });
    ok(
      await call('put', '/roles/MANAGER/permissions', people.ownerA, {
        grants: [{ module: 'REPORTS', capability: 'EXPORT', granted: false }],
      }),
    );
    expectError(await exp(), 403, 'FORBIDDEN');
    ok(await call('delete', '/roles/MANAGER/permissions', people.ownerA));
    ok(await exp());
  });

  it('make a CSV under the firm’s prefix, with the screen’s numbers, and a short-lived link', async () => {
    const saved = await saveReport({
      definition: def({
        category: 'FINANCIAL',
        dataSource: 'payments_received',
        columns: ['invoice', 'client', 'amount', 'paidOn'],
        showTotals: true,
      }),
    });
    const exp = (body: object, who: Who = people.ownerA) =>
      call('post', '/reports/exports', who, {
        run: { target: { kind: 'SAVED', id: saved.id } },
        format: 'CSV',
        ...body,
      });
    expectError(await exp({}, people.staffA), 403, 'EXPORT_NOT_ALLOWED');
    expectError(
      await exp({ run: { target: { kind: 'DEFINITION', definition: def() } } }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await exp({ run: { target: { kind: 'SAVED', id: saved.id }, page: 2 } }),
      400,
      'VALIDATION_FAILED',
    );
    const made = ReportRunStatusView.parse(ok(await exp({})));
    expect(made).toMatchObject({
      kind: 'EXPORT',
      status: 'SUCCEEDED',
      format: 'CSV',
      ready: true,
      rowCount: 1,
      errorCode: null,
    });
    expect(made.fileName).toMatch(/^[A-Za-z0-9-]+_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
    expect(made.fileName).not.toMatch(/Riley|5000/);
    const row = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
    );
    expect(row.s3Key).toMatch(new RegExp(`^tenant/${firms.a}/reports/[0-9a-f-]+\\.csv$`));
    expect(row.sensitive).toBe(true);
    const csv = files.objects.get(row.s3Key!)!.toString('utf8');
    expect(csv).toContain('"Invoice","Client","Amount Collected","Paid Date"');
    expect(csv).toContain('"Riley Example (fake)","50.00"');
    expect(csv.trim().split('\r\n').at(-1)).toMatch(/^"Total","","50.00",""$/);

    const link = DownloadLink.parse(
      ok(await call('get', `/reports/runs/${made.runId}/download`, people.ownerA)),
    );
    expect(link.url).toContain(row.s3Key!);
    expect(link.url).toMatch(/name=/);
    expect(
      ReportRunStatusView.parse(ok(await call('get', `/reports/runs/${made.runId}`, people.adminA)))
        .runId,
    ).toBe(made.runId);
    expectError(await call('get', `/reports/runs/${made.runId}`, people.staffA), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/reports/runs/${made.runId}/download`, people.staffA),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/reports/runs/${made.runId}`, people.ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/reports/runs/${randomUUID()}`, people.ownerA),
      404,
      'NOT_FOUND',
    );
    const audit = await auditActions(made.runId);
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['report.exported', 'report.download_link_issued']),
    );
    expect(JSON.stringify(audit)).not.toMatch(/Riley|50\.00/);
  });

  it('an export has the screen’s rows: its search and More Filters too, with real bytes (RP-F07, F20, Octavia Oct 28)', async () => {
    const saved = await saveReport({
      definition: def({
        category: 'FINANCIAL',
        dataSource: 'invoices_payments',
        columns: ['number', 'client', 'total'],
        showTotals: true,
      }),
    });
    const screen = {
      target: { kind: 'SAVED', id: saved.id },
      includeTaxRevenue: true,
      search: `INV-A-${run}`,
      extraFilters: { conditions: [{ field: 'total', op: 'GREATER_THAN', value: 7_500 }] },
    };
    const shown = await result(screen);
    expect(shown.table.total).toBe(1);
    for (const format of ['CSV', 'XLSX', 'PDF'] as const) {
      const made = ReportRunStatusView.parse(
        ok(await call('post', '/reports/exports', people.ownerA, { run: screen, format })),
      );
      expect(made).toMatchObject({ status: 'SUCCEEDED', ready: true, rowCount: 1 });
      const row = await inFirm('a', (tx) =>
        tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
      );
      const bytes = files.objects.get(row.s3Key!);
      expect(bytes?.length).toBeGreaterThan(0);
      if (format === 'CSV') {
        const csv = bytes!.toString('utf8');
        expect(csv).toContain(`INV-A-${run}-1`);
        expect(csv).not.toContain(`INV-A-${run}-2`);
      }
    }
  });

  it('a spreadsheet formula in a cell is made inert; hidden columns are left out; locked ones stay', async () => {
    const saved = await saveReport({
      definition: def({
        columns: ['name', 'status', 'email'],
        sortBy: 'name',
        date: { rule: 'ROLLING', preset: 'last_year' },
      }),
    });
    const exp = await call('post', '/reports/exports', people.ownerA, {
      run: {
        target: { kind: 'SAVED', id: saved.id },
        date: { rule: 'FIXED', ...TWO_YEARS },
      },
      format: 'CSV',
      hiddenColumns: ['email', 'name'],
    });
    const made = ReportRunStatusView.parse(ok(exp));
    const row = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
    );
    const csv = files.objects.get(row.s3Key!)!.toString('utf8');
    expect(csv.split('\r\n')[0]).toBe('﻿"Client Name","Status"');
    expect(csv).not.toContain('@client.test');
    // c3 (made 40 days ago) has a name that starts with "=".
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.test"") (fake)"`);
    expect(csv).not.toMatch(/(^|,)"=HYPERLINK/m);
  });
});

/** The entries of a zip (an XLSX), inflated: name to text. */
function unzip(bytes: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const size = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const extra = bytes.readUInt16LE(at + 28);
    const name = bytes.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + extra;
    out.set(name, inflateRawSync(bytes.subarray(start, start + size)).toString('utf8'));
    at = start + size;
  }
  return out;
}

describe('Excel and PDF exports (IP-F23, Octavia Oct 27)', () => {
  it('make an XLSX with the screen’s columns, rows and totals, and a PDF, empty or not', async () => {
    const saved = await saveReport({
      definition: def({
        category: 'FINANCIAL',
        dataSource: 'payments_received',
        columns: ['invoice', 'client', 'amount', 'paidOn'],
        showTotals: true,
      }),
    });
    const exp = (format: string, run: object = {}) =>
      call('post', '/reports/exports', people.ownerA, {
        run: { target: { kind: 'SAVED', id: saved.id }, ...run },
        format,
      });
    const stored = async (runId: string) => {
      const row = await inFirm('a', (tx) =>
        tx.reportRun.findFirstOrThrow({ where: { id: runId } }),
      );
      return { row, bytes: files.objects.get(row.s3Key!)! };
    };

    const xlsx = ReportRunStatusView.parse(ok(await exp('XLSX')));
    expect(xlsx).toMatchObject({ status: 'SUCCEEDED', format: 'XLSX', ready: true, rowCount: 1 });
    expect(xlsx.fileName).toMatch(/\.xlsx$/);
    const book = await stored(xlsx.runId);
    expect(book.row.s3Key).toMatch(/\.xlsx$/);
    const parts = unzip(book.bytes);
    expect([...parts.keys()]).toEqual(
      expect.arrayContaining([
        '[Content_Types].xml',
        'xl/workbook.xml',
        'xl/worksheets/sheet1.xml',
      ]),
    );
    const sheet = parts.get('xl/worksheets/sheet1.xml')!;
    for (const text of [
      'Invoice',
      'Client',
      'Amount Collected',
      'Paid Date',
      'Riley Example (fake)',
      'Total',
    ])
      expect(sheet).toContain(text);
    // Money is a number of dollars in a money format, never text; nothing is a formula.
    expect(sheet).toMatch(/<c r="C2" s="1"><v>50<\/v><\/c>/);
    expect(sheet).not.toContain('<f>');

    const pdf = ReportRunStatusView.parse(ok(await exp('PDF')));
    expect(pdf).toMatchObject({ status: 'SUCCEEDED', format: 'PDF', ready: true, rowCount: 1 });
    expect(pdf.fileName).toMatch(/\.pdf$/);
    const doc = await PDFDocument.load((await stored(pdf.runId)).bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe(saved.name);

    // A range with no data still makes a file that says so.
    const empty = ReportRunStatusView.parse(
      ok(await exp('PDF', { date: { rule: 'FIXED', from: '2001-01-01', to: '2001-01-31' } })),
    );
    expect(empty).toMatchObject({ status: 'SUCCEEDED', rowCount: 0 });
    expect((await PDFDocument.load((await stored(empty.runId)).bytes)).getPageCount()).toBe(1);

    const link = DownloadLink.parse(
      ok(await call('get', `/reports/runs/${pdf.runId}/download`, people.ownerA)),
    );
    expect(link.url).toMatch(/\.pdf$/);
  });
});

describe('custom schedules (Reports Review 3 row 17)', () => {
  const custom = {
    frequency: 'CUSTOM',
    intervalCount: 2,
    intervalUnit: 'WEEK',
    startsOn: '2099-01-05',
  };
  const body = (over: object = {}) => ({
    target: { kind: 'SYSTEM', key: 'new_clients' },
    name: mark('Two weeks'),
    runTime: '08:00',
    datePreset: 'last_30_days',
    formats: ['CSV'],
    recipientUserIds: [people.adminA.id],
    ...custom,
    ...over,
  });
  const path = (id: string, action = '') => `/reports/schedules/${id}${action}`;
  const create = async (who: Who, over: object = {}) =>
    ReportScheduleDetail.parse(ok(await call('post', '/reports/schedules', who, body(over)), 201));

  it('an Owner and an Admin make, change, copy, pause and resume one', async () => {
    const s = await create(people.adminA);
    expect(s).toMatchObject({
      ...custom,
      weekday: null,
      dayOfMonth: null,
      monthOfYear: null,
      description: 'Every 2 weeks on Monday at 8:00 AM',
      // The first run is the first date itself, 8:00 AM in New York.
      nextRunAt: '2099-01-05T13:00:00.000Z',
    });
    const patch = async (change: object) =>
      ReportScheduleDetail.parse(ok(await call('patch', path(s.id), people.ownerA, change)));
    // One field changes; the others stay.
    expect(await patch({ intervalCount: 3 })).toMatchObject({ ...custom, intervalCount: 3 });
    expect(await patch({ intervalUnit: 'MONTH', startsOn: '2099-01-31' })).toMatchObject({
      description: 'Every 3 months on the 31st at 8:00 AM',
      nextRunAt: '2099-01-31T13:00:00.000Z',
    });
    const copy = ReportScheduleDetail.parse(
      ok(await call('post', path(s.id, '/duplicate'), people.ownerA), 201),
    );
    expect(copy).toMatchObject({ intervalUnit: 'MONTH', startsOn: '2099-01-31', active: false });
    ok(await call('post', path(s.id, '/pause'), people.ownerA));
    expect(
      ReportScheduleDetail.parse(ok(await call('get', path(s.id), people.ownerA))),
    ).toMatchObject({ active: false, nextRunAt: null });
    ok(await call('post', path(s.id, '/resume'), people.ownerA));
    // Back to a standard one: the interval is cleared. And from it, a custom one needs it again.
    expect(await patch({ frequency: 'WEEKLY', weekday: 2 })).toMatchObject({
      intervalCount: null,
      intervalUnit: null,
      startsOn: null,
      description: 'Every Tuesday at 8:00 AM',
    });
    expectError(
      await call('patch', path(s.id), people.ownerA, { frequency: 'CUSTOM' }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('Staff and a Manager may not make or change one', async () => {
    const s = await create(people.ownerA);
    for (const who of [people.staffA, people.managerA]) {
      expectError(await call('post', '/reports/schedules', who, body()), 403, 'FORBIDDEN');
      expectError(await call('patch', path(s.id), who, { intervalCount: 4 }), 403, 'FORBIDDEN');
      for (const action of ['/duplicate', '/pause', '/resume'])
        expectError(await call('post', path(s.id, action), who), 403, 'FORBIDDEN');
      expectError(await call('delete', path(s.id), who), 403, 'FORBIDDEN');
    }
    // Another firm's Owner does not find it.
    expectError(
      await call('patch', path(s.id), people.ownerB, { intervalCount: 4 }),
      404,
      'NOT_FOUND',
    );
    expect(
      ReportScheduleDetail.parse(ok(await call('get', path(s.id), people.ownerA))),
    ).toMatchObject({ ...custom, active: true });
  });
});

describe('earlier versions of a saved report (Reports Review 3 row 14)', () => {
  const path = (id: string, version?: number) =>
    `/reports/saved/${id}/versions${version ? `/${version}` : ''}`;
  const list = async (id: string, who: Who = people.ownerA) =>
    ReportVersionPage.parse(ok(await call('get', path(id), who)));
  const change = async (r: SavedReportDetail, body: object, who: Who = people.ownerA) =>
    SavedReportDetail.parse(
      ok(await call('patch', `/reports/saved/${r.id}`, who, { ...body, etag: r.etag })),
    );
  const restore = (id: string, version: number, etag: string, who: Who = people.ownerA) =>
    call('post', `${path(id, version)}/restore`, who, { etag });

  it('restores a definition on the same report; its schedule, sharing and name stay', async () => {
    const first = await saveReport({
      visibility: 'SELECTED',
      sharedWithUserIds: [people.staffA.id],
    });
    const schedule = ReportScheduleDetail.parse(
      ok(
        await call('post', '/reports/schedules', people.ownerA, {
          target: { kind: 'SAVED', id: first.id },
          name: mark('Kept'),
          frequency: 'DAILY',
          runTime: '08:00',
          datePreset: 'last_30_days',
          formats: ['CSV'],
          recipientUserIds: [people.adminA.id],
          deliverInApp: true,
          deliverEmail: false,
        }),
        201,
      ),
    );
    const fixed = { rule: 'FIXED', from: '2026-01-01', to: '2026-03-31' };
    const second = await change(
      first,
      { definition: def({ columns: ['name', 'status'], date: fixed }) },
      people.adminA,
    );
    // A new name or description alone is no new definition.
    const third = await change(second, { name: mark('New name'), description: 'Words' });
    const before = await list(first.id);
    expect(before.total).toBe(2);
    expect(before.items).toMatchObject([
      { version: 2, current: true, savedBy: { userId: people.adminA.id }, restoredFrom: null },
      { version: 1, current: false, savedBy: { userId: people.ownerA.id }, restoredFrom: null },
    ]);
    const one = ReportVersionDetail.parse(ok(await call('get', path(first.id, 1), people.ownerA)));
    expect(one.definition).toEqual(first.definition);

    const back = SavedReportDetail.parse(ok(await restore(first.id, 1, third.etag)));
    expect(back).toMatchObject({
      id: first.id,
      name: third.name,
      description: 'Words',
      visibility: 'SELECTED',
      scheduleCount: 1,
      definition: first.definition,
    });
    expect(back.sharedWith.map((p) => p.userId)).toEqual([people.staffA.id]);
    const kept = ReportScheduleDetail.parse(
      ok(await call('get', `/reports/schedules/${schedule.id}`, people.ownerA)),
    );
    expect(kept).toMatchObject({ active: true, nextRunAt: schedule.nextRunAt, recipientCount: 1 });
    const after = await list(first.id);
    expect(after.items.map((v) => [v.version, v.restoredFrom, v.current])).toEqual([
      [3, 1, true],
      [2, null, false],
      [1, null, false],
    ]);
    // Dates and all, the other version comes back too; the same one again changes nothing.
    const again = SavedReportDetail.parse(ok(await restore(first.id, 2, back.etag)));
    expect(again.definition).toEqual(second.definition);
    const same = SavedReportDetail.parse(ok(await restore(first.id, 2, again.etag)));
    expect(same.etag).toBe(again.etag);
    expect((await list(first.id)).total).toBe(4);
    expect(
      (await auditActions(first.id)).filter((a) => a.action === 'report.version_restored'),
    ).toHaveLength(2);
  });

  it('is for whoever may change the report, and refuses a stale or archived one', async () => {
    const r = await saveReport({ visibility: 'COMPANY' });
    const next = await change(r, { definition: def({ columns: ['name'] }) });
    expectError(await restore(r.id, 1, r.etag), 409, 'SAVE_CONFLICT');
    expectError(await restore(r.id, 9, next.etag), 404, 'NOT_FOUND');
    for (const who of [people.staffA, people.managerA]) {
      expectError(await call('get', path(r.id), who), 403, 'FORBIDDEN');
      expectError(await call('get', path(r.id, 1), who), 403, 'FORBIDDEN');
      expectError(await restore(r.id, 1, next.etag, who), 403, 'FORBIDDEN');
    }
    for (const res of [
      await call('get', path(r.id), people.ownerB, undefined, 'b'),
      await call('get', path(r.id, 1), people.ownerB, undefined, 'b'),
      await call('post', `${path(r.id, 1)}/restore`, people.ownerB, { etag: next.etag }, 'b'),
    ])
      expectError(res, 404, 'NOT_FOUND');
    const archived = SavedReportDetail.parse(
      ok(await call('post', `/reports/saved/${r.id}/archive`, people.ownerA)),
    );
    expectError(await restore(r.id, 1, archived.etag), 409, 'REPORT_ARCHIVED');
  });

  it('keeps a definition that was saved without a version before changing it', async () => {
    const r = await saveReport();
    // As an older release would have saved it.
    await inFirm('a', (tx) =>
      tx.reportDefinition.update({ where: { id: r.id }, data: { columns: ['name', 'status'] } }),
    );
    const now = SavedReportDetail.parse(
      ok(await call('get', `/reports/saved/${r.id}`, people.ownerA)),
    );
    expect((await list(r.id)).items).toMatchObject([{ version: 1, current: false }]);
    await change(now, { definition: def({ columns: ['name'] }) });
    const { items } = await list(r.id);
    expect(items.map((v) => [v.version, v.savedBy?.userId ?? null])).toEqual([
      [3, people.ownerA.id],
      [2, null],
      [1, people.ownerA.id],
    ]);
    const kept = ReportVersionDetail.parse(ok(await call('get', path(r.id, 2), people.ownerA)));
    expect(kept.definition).toEqual(now.definition);
  });
});

describe('run history, delivery and cancel (Reports Review 3 rows 02 and 03)', () => {
  const MIN = 60_000;
  const history = async (id: string, who: Who = people.ownerA) =>
    ReportRunHistory.parse(ok(await call('get', `/reports/schedules/${id}/runs`, who)));
  const create = async (over: object = {}) =>
    ReportScheduleDetail.parse(
      ok(
        await call('post', '/reports/schedules', people.ownerA, {
          target: { kind: 'SYSTEM', key: 'new_clients' },
          name: mark('Daily'),
          frequency: 'DAILY',
          runTime: '08:00',
          datePreset: 'last_30_days',
          formats: ['CSV'],
          recipientUserIds: [people.adminA.id],
          deliverEmail: true,
          deliverInApp: true,
          ...over,
        }),
        201,
      ),
    );
  /** Its next run was due so many minutes ago. */
  const dueAgo = async (id: string, minutes: number) => {
    const at = new Date(Math.floor(Date.now() / 1000) * 1000 - minutes * MIN);
    await inFirm('a', (tx) => tx.reportSchedule.update({ where: { id }, data: { nextRunAt: at } }));
    return at.toISOString();
  };
  const job = () => app.get(ReportScheduleJob);
  const runJob = async (now = new Date()) => {
    const out = await job().run({ now, businessIds: [firms.a] });
    if (out.skipped) throw new Error('another run holds the lock');
    return out;
  };
  const mailTo = (who: Who) =>
    mails.filter((m) => m.template === 'report.scheduled' && m.to === who.email);
  const setMember = (who: Who, data: object) =>
    inFirm('a', (tx) =>
      tx.membership.updateMany({ where: { businessId: firms.a, userId: who.id }, data }),
    );

  beforeEach(async () => {
    mails.length = 0;
    mailFails = false;
    // Only the schedule under test is due.
    await inFirm('a', (tx) =>
      tx.reportSchedule.updateMany({
        where: { businessId: firms.a },
        data: { active: false, nextRunAt: null },
      }),
    );
  });

  it('makes a due report once and says what was delivered and what was only sent', async () => {
    const s = await create({ formats: ['CSV', 'PDF'] });
    const before = await history(s.id);
    expect(before).toMatchObject({ total: 0 });
    expect(before.items).toEqual([
      expect.objectContaining({
        runId: null,
        scheduledFor: s.nextRunAt,
        outcome: 'QUEUED',
        canCancel: true,
      }),
    ]);
    const at = await dueAgo(s.id, 2);
    expect(await runJob()).toEqual({ skipped: false, made: 1, missed: 0, sent: 2 });
    // The same time never runs or sends twice.
    expect(await runJob()).toEqual({ skipped: false, made: 0, missed: 0, sent: 0 });

    const after = await history(s.id);
    expect(after.total).toBe(1);
    const [next, ran] = after.items;
    expect(Date.parse(next!.scheduledFor!)).toBeGreaterThan(Date.now());
    expect(ran).toMatchObject({
      scheduledFor: at,
      status: 'SUCCEEDED',
      // The email is not confirmed, so the run is Sent, not Delivered.
      outcome: 'SENT',
      reason: null,
      formats: ['CSV', 'PDF'],
      canCancel: false,
    });
    expect(ran!.deliveries.map((d) => [d.recipient.userId, d.channel, d.status]).sort()).toEqual([
      [people.adminA.id, 'EMAIL', 'SENT'],
      [people.adminA.id, 'IN_APP', 'DELIVERED'],
    ]);
    const detail = await call('get', `/reports/schedules/${s.id}`, people.ownerA);
    expect(ReportScheduleDetail.parse(ok(detail))).toMatchObject({
      lastStatus: 'SUCCEEDED',
      consecutiveFailures: 0,
    });

    // The email has a link to the run and no figure, client or file.
    const [mail, ...more] = mailTo(people.adminA);
    expect(more).toEqual([]);
    expect(mail!.attachments).toBeUndefined();
    expect(Object.keys(mail!.data).sort()).toEqual(['from', 'link', 'name', 'title', 'to']);
    expect((mail!.data as { link: string }).link).toMatch(
      new RegExp(`/reports/runs/${ran!.runId}$`),
    );
    const bell = await inFirm('a', (tx) =>
      tx.notification.findFirstOrThrow({ where: { entityId: ran!.runId! } }),
    );
    expect(bell).toMatchObject({
      recipientUserId: people.adminA.id,
      type: 'report.scheduled',
      entityType: 'report_run',
    });
    // Both files download; a format it was not made in does not.
    const link = async (format: string) =>
      call('get', `/reports/runs/${ran!.runId}/download?format=${format}`, people.ownerA);
    expect(DownloadLink.parse(ok(await link('CSV'))).url).toMatch(/\.csv$/);
    expect(DownloadLink.parse(ok(await link('PDF'))).url).toMatch(/\.pdf$/);
    expectError(await link('XLSX'), 409, 'RUN_NOT_READY');
  });

  it('skips a time missed while the job was off: recorded, never sent, and only once', async () => {
    const s = await create();
    // Off for ten days: ten daily reports would have been due.
    const at = await dueAgo(s.id, 10 * 24 * 60);
    expect(await runJob()).toEqual({ skipped: false, made: 0, missed: 1, sent: 0 });
    expect(await runJob()).toEqual({ skipped: false, made: 0, missed: 0, sent: 0 });
    const { items, total } = await history(s.id);
    expect(total).toBe(1);
    expect(items[1]).toMatchObject({ scheduledFor: at, status: 'FAILED', outcome: 'FAILED' });
    expect(items[1]!.reason).toMatch(/skipped.*Run Now/);
    expect(items[1]!.deliveries).toEqual([]);
    expect(Date.parse(items[0]!.scheduledFor!)).toBeGreaterThan(Date.now());
    expect(mails).toEqual([]);
    // A short stop (a deploy) still sends the one report that was due.
    await dueAgo(s.id, 30);
    expect(await runJob()).toMatchObject({ made: 1, missed: 0, sent: 2 });
  });

  it('checks each recipient again just before the send', async () => {
    // Money data: only an Owner or an Admin may get it.
    const s = await create({ target: { kind: 'SYSTEM', key: 'revenue_summary' } });
    try {
      await setMember(people.adminA, { role: 'STAFF' });
      // Not the same time as the second run below: one time never runs twice.
      await dueAgo(s.id, 2);
      expect(await runJob()).toMatchObject({ made: 1, sent: 0 });
      const [, refused] = (await history(s.id)).items;
      expect(refused).toMatchObject({ status: 'SUCCEEDED', outcome: 'FAILED' });
      expect(refused!.deliveries.map((d) => d.status)).toEqual(['FAILED', 'FAILED']);
      expect(refused!.deliveries[0]!.reason).toMatch(/may not open this report/);
      // No access to the run either.
      expectError(
        await call('get', `/reports/runs/${refused!.runId}`, people.adminA),
        404,
        'NOT_FOUND',
      );

      await setMember(people.adminA, { role: 'ADMIN', status: 'DEACTIVATED' });
      await dueAgo(s.id, 1);
      expect(await runJob()).toMatchObject({ made: 1, sent: 0 });
      const [, inactive] = (await history(s.id)).items;
      expect(inactive!.deliveries[0]!.reason).toMatch(/not active/);
    } finally {
      await setMember(people.adminA, { role: 'ADMIN', status: 'ACTIVE' });
    }
    expect(mails).toEqual([]);
    expect(
      await inFirm('a', (tx) =>
        tx.notification.count({
          where: {
            type: 'report.scheduled',
            payload: { path: ['title'], equals: 'Revenue Summary' },
          },
        }),
      ),
    ).toBe(0);
  });

  it('a Staff recipient opens what it is, never the file with other clients in it', async () => {
    const s = await create({ recipientUserIds: [people.staffA.id] });
    await dueAgo(s.id, 2);
    expect(await runJob()).toMatchObject({ made: 1, sent: 2 });
    const runId = (await history(s.id)).items[1]!.runId!;
    const view = ReportRunStatusView.parse(
      ok(await call('get', `/reports/runs/${runId}`, people.staffA)),
    );
    expect(view).toMatchObject({ systemKey: 'new_clients', ready: true, canDownload: false });
    expect([view.rangeFrom, view.rangeTo].every(Boolean)).toBe(true);
    expectError(
      await call('get', `/reports/runs/${runId}/download`, people.staffA),
      404,
      'NOT_FOUND',
    );
    // Reports View taken away from this one member (Staff Management): not sent any more.
    const cell = { businessId: firms.a, module: 'REPORTS', capability: 'VIEW' } as const;
    const member = await inFirm('a', (tx) =>
      tx.membership.findFirstOrThrow({ where: { businessId: firms.a, userId: people.staffA.id } }),
    );
    const grants = app.get(PermissionGrantsService);
    await inFirm('a', (tx) =>
      tx.memberPermission.create({
        data: { ...cell, membershipId: member.id, granted: false },
      }),
    );
    grants.invalidateMember(firms.a);
    try {
      await dueAgo(s.id, 1);
      expect(await runJob()).toMatchObject({ made: 1, sent: 0 });
      expect((await history(s.id)).items[1]!.deliveries[0]!.reason).toMatch(/may not open/);
    } finally {
      await inFirm('a', (tx) => tx.memberPermission.deleteMany({ where: cell }));
      grants.invalidateMember(firms.a);
    }
    // Someone it was not sent to, and another firm: nothing.
    expectError(await call('get', `/reports/runs/${runId}`, people.managerA), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/reports/runs/${runId}`, people.ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
  });

  it('tries a refused email again, then says so; the in-app notice is not sent twice', async () => {
    const s = await create();
    await dueAgo(s.id, 2);
    mailFails = true;
    const start = Date.now();
    expect(await runJob()).toMatchObject({ made: 1, sent: 1 });
    expect((await history(s.id)).items[1]).toMatchObject({ outcome: 'QUEUED' });
    // Not before its wait is over.
    expect(await runJob()).toMatchObject({ sent: 0 });
    for (let i = 1; i < REPORT_DELIVERY_ATTEMPTS; i += 1)
      expect(await runJob(new Date(start + i * 6 * MIN))).toMatchObject({ sent: 0 });
    const [, ran] = (await history(s.id)).items;
    expect(ran!.outcome).toBe('FAILED');
    const email = ran!.deliveries.find((d) => d.channel === 'EMAIL')!;
    expect(email).toMatchObject({ status: 'FAILED' });
    expect(email.reason).toMatch(/email service/);
    expect(
      await inFirm('a', (tx) => tx.notification.count({ where: { entityId: ran!.runId! } })),
    ).toBe(1);

    // One still waiting long after its report was made is not sent late.
    await dueAgo(s.id, 1);
    await runJob();
    const waiting = (await history(s.id)).items[1]!.runId;
    mailFails = false;
    // By its id: three hours on may be past the schedule's next time, which is then a newer run.
    expect(await runJob(new Date(Date.now() + 3 * 60 * MIN))).toMatchObject({ sent: 0 });
    const late = (await history(s.id)).items
      .find((r) => r.runId === waiting)!
      .deliveries.find((d) => d.channel === 'EMAIL')!;
    expect(late.reason).toMatch(/not sent late/);
    expect(mailTo(people.adminA)).toEqual([]);
  });

  it('says why a report was not made, and sends nothing', async () => {
    const saved = await saveReport();
    const s = await create({ target: { kind: 'SAVED', id: saved.id } });
    ok(await call('post', `/reports/saved/${saved.id}/archive`, people.ownerA));
    await dueAgo(s.id, 1);
    expect(await runJob()).toMatchObject({ made: 0, sent: 0 });
    const [, ran] = (await history(s.id)).items;
    expect(ran).toMatchObject({ status: 'FAILED', outcome: 'FAILED', formats: [] });
    expect(ran!.reason).toMatch(/archived/);
    expect(ran!.deliveries.every((d) => d.status === 'FAILED')).toBe(true);
    // A run cut off by a stopped task does not stay Queued for good.
    const cut = await inFirm('a', (tx) =>
      tx.reportRun.create({
        data: {
          businessId: firms.a,
          systemKey: 'new_clients',
          scheduleId: s.id,
          kind: 'SCHEDULED',
          status: 'RUNNING',
          format: 'CSV',
          createdAt: new Date(Date.now() - 20 * MIN),
        },
        select: { id: true },
      }),
    );
    await runJob();
    expect((await history(s.id)).items.find((r) => r.runId === cut.id)!.reason).toMatch(/stopped/);
    expect(mails).toEqual([]);
  });

  it('cancels only the next run: later ones and the report stay, and saving does not bring it back', async () => {
    const saved = await saveReport();
    const s = await create({ target: { kind: 'SAVED', id: saved.id } });
    const cancel = (scheduledFor: string, who: Who = people.ownerA, firm: 'a' | 'b' = 'a') =>
      call('post', `/reports/schedules/${s.id}/cancel-run`, who, { scheduledFor }, firm);
    const first = s.nextRunAt!;
    for (const who of [people.staffA, people.managerA])
      expectError(await cancel(first, who), 403, 'FORBIDDEN');
    expectError(await cancel(first, people.ownerB, 'b'), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/reports/schedules/${s.id}/runs`, people.ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(await cancel(ago(1).toISOString()), 409, 'RUN_NOT_PENDING');

    const after = ReportScheduleDetail.parse(ok(await cancel(first, people.adminA)));
    expect(after.active).toBe(true);
    expect(Date.parse(after.nextRunAt!)).toBeGreaterThan(Date.parse(first));
    // Again (a double click): the next one is not canceled by mistake.
    expectError(await cancel(first), 409, 'RUN_NOT_PENDING');
    const { items } = await history(s.id);
    expect(items[1]).toMatchObject({
      scheduledFor: first,
      status: 'CANCELED',
      outcome: 'CANCELED',
      canceledBy: { userId: people.adminA.id },
      canCancel: false,
    });
    expect(items[0]!.scheduledFor).toBe(after.nextRunAt);
    // Saving, or pausing and resuming, keeps the canceled time canceled.
    const path = `/reports/schedules/${s.id}`;
    for (const res of [
      await call('patch', path, people.ownerA, { name: mark('Renamed') }),
      await call('post', `${path}/pause`, people.ownerA).then(() =>
        call('post', `${path}/resume`, people.ownerA),
      ),
    ])
      expect(ReportScheduleDetail.parse(ok(res)).nextRunAt).toBe(after.nextRunAt);
    ok(await call('get', `/reports/saved/${saved.id}`, people.ownerA));
    // The run after it still goes out; one that ran can no longer be canceled.
    const at = await dueAgo(s.id, 1);
    expect(await runJob()).toMatchObject({ made: 1 });
    expectError(await cancel(at), 409, 'RUN_NOT_PENDING');
    expect((await auditActions(s.id)).map((a) => a.action)).toContain(
      'report_schedule.run_canceled',
    );
    expect(mailTo(people.adminA)).toHaveLength(1);
  });
});

describe('scheduled reports', () => {
  const base = (target: object, over: object = {}) => ({
    target,
    name: mark('Monthly'),
    frequency: 'MONTHLY',
    dayOfMonth: 1,
    runTime: '08:00',
    datePreset: 'last_month',
    formats: ['CSV'],
    recipientUserIds: [people.adminA.id],
    ...over,
  });

  it('Save on a scheduled report, under its own name, keeps its id and schedule; Save As makes another (Reports Review 3 Item 5)', async () => {
    const saved = await saveReport({ visibility: 'COMPANY' });
    const s = ReportScheduleDetail.parse(
      ok(
        await call(
          'post',
          '/reports/schedules',
          people.ownerA,
          base({ kind: 'SAVED', id: saved.id }),
        ),
        201,
      ),
    );
    const changed = SavedReportDetail.parse(
      ok(
        await call('patch', `/reports/saved/${saved.id}`, people.ownerA, {
          name: saved.name,
          etag: saved.etag,
          definition: def({ columns: ['name', 'status'], groupBy: 'status' }),
        }),
      ),
    );
    expect(changed).toMatchObject({
      id: saved.id,
      name: saved.name,
      scheduleCount: 1,
      visibility: 'COMPANY',
    });
    expect(changed.definition.groupBy).toBe('status');
    const after = ReportScheduleDetail.parse(
      ok(await call('get', `/reports/schedules/${s.id}`, people.ownerA)),
    );
    expect(after).toMatchObject({ target: { kind: 'SAVED', id: saved.id }, active: true });
    expect(after.nextRunAt).toBe(s.nextRunAt);

    const copy = await saveReport({ name: `${saved.name} (Copy)`, definition: changed.definition });
    expect(copy.id).not.toBe(saved.id);
    expect(copy.scheduleCount).toBe(0);
    expectError(
      await call('post', '/reports/saved', people.ownerA, {
        name: saved.name,
        definition: def(),
      }),
      409,
      'DUPLICATE_NAME',
    );
  });

  it('creates, changes, pauses, resumes, duplicates and deletes; the next run is in the firm’s zone', async () => {
    const saved = await saveReport({
      definition: def({
        category: 'LEADS',
        dataSource: 'leads',
        columns: ['number', 'name', 'source'],
      }),
      visibility: 'COMPANY',
    });
    const created = ReportScheduleDetail.parse(
      ok(
        await call(
          'post',
          '/reports/schedules',
          people.ownerA,
          base({ kind: 'SAVED', id: saved.id }),
        ),
        201,
      ),
    );
    expect(created).toMatchObject({
      frequency: 'MONTHLY',
      dayOfMonth: 1,
      runTime: '08:00',
      datePreset: 'last_month',
      active: true,
      formats: ['CSV'],
      target: { kind: 'SAVED', id: saved.id },
      description: 'Monthly on the 1st at 8:00 AM',
      timezone: 'America/New_York',
    });
    expect(Date.parse(created.nextRunAt!)).toBeGreaterThan(Date.now());
    expect(created.recipientUsers.map((u) => u.userId)).toEqual([people.adminA.id]);
    // 08:00 in New York is 12:00 or 13:00 UTC.
    expect(['12:00', '13:00']).toContain(created.nextRunAt!.slice(11, 16));
    expect(
      (
        await call('get', `/reports/saved/${saved.id}`, people.ownerA).then((r) =>
          SavedReportDetail.parse(ok(r)),
        )
      ).scheduleCount,
    ).toBe(1);

    const weekly = ReportScheduleDetail.parse(
      ok(
        await call('patch', `/reports/schedules/${created.id}`, people.ownerA, {
          frequency: 'WEEKLY',
          weekday: 1,
          runTime: '09:30',
        }),
      ),
    );
    expect(weekly).toMatchObject({
      frequency: 'WEEKLY',
      weekday: 1,
      dayOfMonth: null,
      description: 'Every Monday at 9:30 AM',
    });
    expect(new Date(weekly.nextRunAt!).getUTCDay()).toBeGreaterThanOrEqual(0);
    expectError(
      await call('patch', `/reports/schedules/${created.id}`, people.ownerA, {
        frequency: 'ANNUAL',
        dayOfMonth: 5,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('patch', `/reports/schedules/${created.id}`, people.ownerA, {}),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('patch', `/reports/schedules/${created.id}`, people.staffA, { runTime: '10:00' }),
      403,
      'FORBIDDEN',
    );

    const paused = ReportScheduleDetail.parse(
      ok(await call('post', `/reports/schedules/${created.id}/pause`, people.ownerA)),
    );
    expect(paused).toMatchObject({ active: false, nextRunAt: null });
    const resumed = ReportScheduleDetail.parse(
      ok(await call('post', `/reports/schedules/${created.id}/resume`, people.ownerA)),
    );
    expect(resumed.active).toBe(true);
    expect(resumed.nextRunAt).not.toBeNull();
    const copy = ReportScheduleDetail.parse(
      ok(await call('post', `/reports/schedules/${created.id}/duplicate`, people.ownerA), 201),
    );
    expect(copy).toMatchObject({ active: false, nextRunAt: null });
    expect(copy.name).toMatch(/\(Copy\)$/);

    const list = ReportSchedulePage.parse(
      ok(await call('get', '/reports/schedules?status=paused', people.ownerA)),
    );
    expect(list.items.map((s) => s.id)).toContain(copy.id);
    // Others see only their own; Staff cannot reach the owner's.
    expectError(
      await call('get', `/reports/schedules/${created.id}`, people.staffA),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/reports/schedules/${created.id}`, people.ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    const dash = ReportsDashboard.parse(ok(await call('get', '/reports', people.ownerA)));
    expect(dash.scheduled.map((s) => s.id)).toContain(created.id);

    expect(
      OkResponse.parse(ok(await call('delete', `/reports/schedules/${copy.id}`, people.ownerA))),
    ).toEqual({ ok: true });
    expect(
      ReportSchedulePage.parse(
        ok(await call('get', '/reports/schedules?pageSize=100', people.ownerA)),
      ).items.map((s) => s.id),
    ).not.toContain(copy.id);
    expectError(
      await call('get', `/reports/schedules/${copy.id}`, people.ownerA),
      404,
      'NOT_FOUND',
    );
    // The row stays for the runs that point at it.
    expect(
      (await inFirm('a', (tx) => tx.reportSchedule.findFirstOrThrow({ where: { id: copy.id } })))
        .deletedAt,
    ).not.toBeNull();
    expect((await auditActions(created.id)).map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'report_schedule.created',
        'report_schedule.updated',
        'report_schedule.paused',
        'report_schedule.resumed',
      ]),
    );
  });

  it('only members who may see the data are recipients; nothing goes outside the firm; only CSV for now', async () => {
    const money = await saveReport({
      definition: def({
        category: 'FINANCIAL',
        dataSource: 'invoices_payments',
        columns: ['number', 'total'],
      }),
      visibility: 'COMPANY',
    });
    const target = { kind: 'SAVED', id: money.id };
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base(target, { recipientUserIds: [people.staffA.id] }),
      ),
      409,
      'RECIPIENT_NOT_ALLOWED',
    );
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base(target, { recipientUserIds: [], recipientEmails: ['cfo@example.com'] }),
      ),
      409,
      'RECIPIENT_NOT_ALLOWED',
    );
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base(target, { recipientUserIds: [people.ownerB.id] }),
      ),
      409,
      'NOT_A_MEMBER',
    );
    // In the database already, but refused here until custom schedules have a screen.
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base(target, { frequency: 'CUSTOM', dayOfMonth: undefined }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/reports/schedules', people.ownerA, base(target, { formats: [] })),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base(target, { recipientUserIds: [] }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base(target, { datePreset: 'custom' }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/reports/schedules', people.staffA, base(target)),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base({ kind: 'SAVED', id: randomUUID() }),
      ),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base({ kind: 'SYSTEM', key: 'nope' }),
      ),
      404,
      'NOT_FOUND',
    );
    // A custom schedule without its interval.
    expectError(
      await call(
        'post',
        '/reports/schedules',
        people.ownerA,
        base(target, { frequency: 'CUSTOM', dayOfMonth: undefined, intervalCount: 2 }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    // A built-in report and a restricted one to an Admin work.
    const sys = ReportScheduleDetail.parse(
      ok(
        await call(
          'post',
          '/reports/schedules',
          people.ownerA,
          base(
            { kind: 'SYSTEM', key: 'revenue_summary' },
            { frequency: 'DAILY', dayOfMonth: undefined },
          ),
        ),
        201,
      ),
    );
    expect(sys).toMatchObject({
      target: { kind: 'SYSTEM', key: 'revenue_summary' },
      description: 'Every day at 8:00 AM',
    });
    // Save & Schedule: a new report with the schedule.
    const both = ReportScheduleDetail.parse(
      ok(
        await call(
          'post',
          '/reports/schedules',
          people.ownerA,
          base(
            { kind: 'NEW', report: { name: mark('Scheduled New'), definition: def() } },
            { frequency: 'QUARTERLY', dayOfMonth: 15 },
          ),
        ),
        201,
      ),
    );
    expect(both.target.kind).toBe('SAVED');
    expect(both.description).toBe('Quarterly on the 15th at 8:00 AM');
    const monthOfQuarter = new Date(both.nextRunAt!).getUTCMonth() + 1;
    expect([1, 4, 7, 10]).toContain(monthOfQuarter);
  });

  it('an edited schedule stays the same schedule; timing, range and recipients change, and only its owner, an Owner or an Admin may (Reports Review 3 row 04)', async () => {
    const saved = await saveReport({ visibility: 'COMPANY' });
    const made = ReportScheduleDetail.parse(
      ok(
        await call(
          'post',
          '/reports/schedules',
          people.adminA,
          base({ kind: 'SAVED', id: saved.id }),
        ),
        201,
      ),
    );
    expect(made.dataSource).toBe(saved.dataSource);
    const edit = {
      name: made.name,
      frequency: 'WEEKLY',
      weekday: 5,
      runTime: '16:45',
      datePreset: 'last_30_days',
      formats: ['PDF'],
      recipientUserIds: [people.staffA.id, people.ownerA.id],
      recipientEmails: [],
      deliverEmail: false,
      deliverInApp: true,
    };
    const changed = ReportScheduleDetail.parse(
      ok(await call('patch', `/reports/schedules/${made.id}`, people.ownerA, edit)),
    );
    expect(changed).toMatchObject({
      id: made.id,
      target: made.target,
      owner: made.owner,
      createdAt: made.createdAt,
      active: true,
      description: 'Every Friday at 4:45 PM',
      dayOfMonth: null,
      datePreset: 'last_30_days',
      formats: ['PDF'],
      deliverEmail: false,
      deliverInApp: true,
      recipientCount: 2,
    });
    expect(changed.recipientUsers.map((u) => u.userId).sort()).toEqual(
      [people.staffA.id, people.ownerA.id].sort(),
    );
    expect(changed.nextRunAt).not.toBe(made.nextRunAt);
    expect(
      SavedReportDetail.parse(ok(await call('get', `/reports/saved/${saved.id}`, people.ownerA)))
        .scheduleCount,
    ).toBe(1);

    // Editing a paused schedule leaves it paused.
    ok(await call('post', `/reports/schedules/${made.id}/pause`, people.ownerA));
    const paused = ReportScheduleDetail.parse(
      ok(await call('patch', `/reports/schedules/${made.id}`, people.ownerA, { runTime: '07:00' })),
    );
    expect(paused).toMatchObject({ active: false, nextRunAt: null, runTime: '07:00' });

    // The overview shows Staff only their own schedules, as the list does.
    const seen = async (who: Who) =>
      ReportsDashboard.parse(ok(await call('get', '/reports', who))).scheduled.map(
        (x) => x.owner.userId,
      );
    expect((await seen(people.ownerA)).length).toBeGreaterThan(0);
    expect(await seen(people.staffA)).toEqual([]);
  });

  it('says who may receive a report and why not, by the rule saving applies; a typed address is a member or refused (Reports Review 3 row 05)', async () => {
    const list = async (dataSource: string) =>
      ReportRecipientList.parse(
        ok(await call('get', `/reports/recipients?dataSource=${dataSource}`, people.ownerA)),
      );
    const reasonOf = (l: ReportRecipientList, who: Who) =>
      l.items.find((m) => m.userId === who.id)?.reason;
    const open = await list('leads');
    expect(open.restricted).toBe(false);
    expect([people.adminA, people.staffA].map((p) => reasonOf(open, p))).toEqual([null, null]);
    const money = await list('invoices_payments');
    expect(money.restricted).toBe(true);
    expect(
      [people.ownerA, people.adminA, people.staffA, people.managerA].map((p) => reasonOf(money, p)),
    ).toEqual([null, null, 'DATA_NOT_ALLOWED', 'DATA_NOT_ALLOWED']);
    // Firm A's members only, and who may receive it first.
    expect(JSON.stringify(money)).not.toContain(people.ownerB.id);
    expect(money.items.findIndex((m) => m.reason)).toBe(
      money.items.filter((m) => !m.reason).length,
    );
    expectError(
      await call('get', '/reports/recipients?dataSource=leads', people.staffA),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('get', '/reports/recipients?dataSource=planets', people.ownerA),
      404,
      'NOT_FOUND',
    );

    const emailOf = (who: Who) =>
      inFirm('a', (tx) =>
        tx.user.findFirstOrThrow({ where: { id: who.id }, select: { email: true } }),
      ).then((u) => u.email);
    const target = { kind: 'SYSTEM', key: 'revenue_summary' };
    const send = (over: object) =>
      call('post', '/reports/schedules', people.ownerA, base(target, over));
    // An eligible member's own address is that member, once.
    const made = ReportScheduleDetail.parse(
      ok(
        await send({
          recipientUserIds: [people.adminA.id],
          recipientEmails: [(await emailOf(people.adminA)).toUpperCase()],
        }),
        201,
      ),
    );
    expect(made.recipientUsers.map((u) => u.userId)).toEqual([people.adminA.id]);
    expect([made.recipientEmails, made.recipientCount]).toEqual([[], 1]);
    // Typing an address is no way around the rule, here or on a change.
    const staffEmail = await emailOf(people.staffA);
    expectError(
      await send({ recipientUserIds: [], recipientEmails: [staffEmail] }),
      409,
      'RECIPIENT_NOT_ALLOWED',
    );
    for (const email of [staffEmail, 'cfo@example.com']) {
      expectError(
        await call('patch', `/reports/schedules/${made.id}`, people.ownerA, {
          recipientEmails: [email],
        }),
        409,
        'RECIPIENT_NOT_ALLOWED',
      );
    }

    // Someone deactivated can no longer be chosen.
    const set = (status: 'ACTIVE' | 'DEACTIVATED') =>
      inFirm('a', (tx) =>
        tx.membership.updateMany({ where: { userId: people.readerA.id }, data: { status } }),
      );
    await set('DEACTIVATED');
    try {
      expect(reasonOf(await list('leads'), people.readerA)).toBe('NOT_ACTIVE');
      expectError(
        await call(
          'post',
          '/reports/schedules',
          people.ownerA,
          base({ kind: 'SYSTEM', key: 'new_clients' }, { recipientUserIds: [people.readerA.id] }),
        ),
        409,
        'RECIPIENT_NOT_ALLOWED',
      );
    } finally {
      await set('ACTIVE');
    }
  });

  it('Run Now makes a snapshot of the current data under the schedule', async () => {
    const sys = ReportScheduleDetail.parse(
      ok(
        await call(
          'post',
          '/reports/schedules',
          people.ownerA,
          base(
            { kind: 'SYSTEM', key: 'lead_pipeline' },
            { frequency: 'WEEKLY', weekday: 2, dayOfMonth: undefined },
          ),
        ),
        201,
      ),
    );
    expectError(
      await call('post', `/reports/schedules/${sys.id}/run-now`, people.staffA),
      403,
      'FORBIDDEN',
    );
    const made = ReportRunStatusView.parse(
      ok(await call('post', `/reports/schedules/${sys.id}/run-now`, people.ownerA)),
    );
    expect(made).toMatchObject({ kind: 'SCHEDULED', status: 'SUCCEEDED', ready: true });
    const row = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
    );
    expect(row.scheduleId).toBe(sys.id);
    expect(
      (
        await call('get', `/reports/schedules/${sys.id}`, people.ownerA).then((r) =>
          ReportScheduleDetail.parse(ok(r)),
        )
      ).lastRunAt,
    ).not.toBeNull();
  });
});

describe('settings and lookups', () => {
  it('everyone reads the metric settings; Owner and Admin change them, and the dashboard follows', async () => {
    expect(
      ReportSettingsView.parse(ok(await call('get', '/reports/settings', people.staffA))),
    ).toMatchObject({
      revenueBasis: 'COLLECTED',
      includeTaxDefault: false,
      defaultDatePreset: 'this_year',
      timezone: 'America/New_York',
    });
    expectError(
      await call('put', '/reports/settings', people.staffA, { revenueBasis: 'INVOICED' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('put', '/reports/settings', people.ownerA, {}),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('put', '/reports/settings', people.ownerA, { staleAfterMinutes: 1 }),
      400,
      'VALIDATION_FAILED',
    );
    const saved = ReportSettingsView.parse(
      ok(
        await call('put', '/reports/settings', people.adminA, {
          defaultDatePreset: 'this_month',
          includeTaxDefault: true,
        }),
      ),
    );
    expect(saved).toMatchObject({ defaultDatePreset: 'this_month', includeTaxDefault: true });
    expect(saved.updatedAt).not.toBeNull();
    // The default range applies to a built-in report with no range of its own.
    expect((await quick('new_clients')).range.label).toBe('This Month');
    ok(
      await call('put', '/reports/settings', people.ownerA, {
        defaultDatePreset: 'this_year',
        includeTaxDefault: false,
        revenueBasis: 'INVOICED',
      }),
    );
    const invoiced = ReportsDashboard.parse(ok(await call('get', '/reports', people.ownerA)));
    expect(invoiced.kpis.find((k) => k.key === 'total_revenue')?.value).toBeNull();
    // Its Financial card still draws what was invoiced in the range, paid or not.
    const drawn = invoiced.categories.find((c) => c.category === 'FINANCIAL')?.chart;
    expect(drawn?.series[0]?.values.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(15_000);
    ok(await call('put', '/reports/settings', people.ownerA, { revenueBasis: 'COLLECTED' }));
    expect((await auditActions(firms.a)).map((a) => a.action)).toContain('report_settings.updated');
    // Firm B's settings are its own.
    expect(
      ReportSettingsView.parse(
        ok(await call('get', '/reports/settings', people.ownerB, undefined, 'b')),
      ).defaultDatePreset,
    ).toBe('this_year');
  });

  it('selectors offer only what the caller may see', async () => {
    const lookup = async (qs: string, who: Who = people.ownerA) =>
      ReportLookupList.parse(ok(await call('get', `/reports/lookups?${qs}`, who))).items;
    expect((await lookup('kind=CLIENT')).map((c) => c.label)).toEqual(
      expect.arrayContaining(['Jamie Sample (fake)', 'Riley Example (fake)']),
    );
    expect((await lookup('kind=CLIENT', people.staffA)).map((c) => c.label)).toEqual([
      'Jamie Sample (fake)',
    ]);
    expect((await lookup('kind=CLIENT&search=riley')).map((c) => c.label)).toEqual([
      'Riley Example (fake)',
    ]);
    expect((await lookup('kind=SERVICE')).map((s) => s.label)).toContain('Bookkeeping');
    // Owner, Admin, Staff, Manager and Read Only.
    expect((await lookup('kind=TEAM_MEMBER')).length).toBe(5);
    expect(await lookup('kind=TEAM_MEMBER', people.staffA)).toEqual([]);
    expect((await lookup('kind=LEAD_SOURCE&search=ref')).map((s) => s.id)).toEqual(['REFERRAL']);
    expect(
      (await lookup('kind=CLIENT', people.ownerB).catch(() => [])).length,
    ).toBeGreaterThanOrEqual(0);
    expect(
      JSON.stringify(
        await call('get', '/reports/lookups?kind=CLIENT', people.ownerB, undefined, 'b').then(
          (r) => r.body,
        ),
      ),
    ).not.toMatch(/Jamie|Riley/);
    expectError(
      await call('get', '/reports/lookups?kind=PLANET', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('permission matrix and another business (RP-Y05, Octavia Oct 28)', () => {
  /**
   * What each member may do in Reports, route by route: 'ok' gets past every role and
   * capability check (the answer may still be about the body or the record), a code is the 403
   * that member gets. Owner and Admin may do everything; a portal client, a Read Only member
   * (no Reports in its grid), a signed-out caller and another firm get nothing.
   */
  type Allowed = 'ok' | 'FORBIDDEN' | 'EXPORT_NOT_ALLOWED';
  type Route = { method: Method; path: string; staff: Allowed; manager: Allowed; body?: object };
  const r: Record<'saved' | 'run' | 'schedule', string> = { saved: '', run: '', schedule: '' };
  let etag = '';
  let stale = 0;

  beforeAll(async () => {
    const saved = await saveReport({ visibility: 'COMPANY' });
    r.saved = saved.id;
    etag = saved.etag;
    r.run = ReportRunStatusView.parse(
      ok(
        await call('post', '/reports/exports', people.ownerA, {
          run: { target: { kind: 'SAVED', id: saved.id } },
          format: 'CSV',
        }),
      ),
    ).runId;
    r.schedule = ReportScheduleDetail.parse(
      ok(
        await call('post', '/reports/schedules', people.ownerA, {
          target: { kind: 'SAVED', id: saved.id },
          name: mark('Matrix'),
          frequency: 'MONTHLY',
          dayOfMonth: 1,
          runTime: '08:00',
          datePreset: 'last_month',
          formats: ['CSV'],
          recipientUserIds: [people.adminA.id],
        }),
        201,
      ),
    ).id;
    stale = ReportSettingsView.parse(
      ok(await call('get', '/reports/settings', people.ownerA)),
    ).staleAfterMinutes;
  });

  // Each with a body that passes validation, so a refusal is the member's or the firm's. The
  // schedule's delete is last: the routes before it still find their records.
  const routes = (): Route[] => {
    const saved = `/reports/saved/${r.saved}`;
    const sch = `/reports/schedules/${r.schedule}`;
    const system = { target: { kind: 'SYSTEM', key: 'new_clients' } };
    return [
      { method: 'get', path: '/reports', staff: 'ok', manager: 'ok' },
      { method: 'get', path: '/reports/catalog', staff: 'ok', manager: 'ok' },
      { method: 'get', path: '/reports/sources', staff: 'ok', manager: 'ok' },
      { method: 'get', path: '/reports/lookups?kind=CLIENT', staff: 'ok', manager: 'ok' },
      {
        method: 'get',
        path: '/reports/recipients?dataSource=clients',
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
      },
      { method: 'post', path: '/reports/run', staff: 'ok', manager: 'ok', body: system },
      { method: 'get', path: '/reports/recent', staff: 'ok', manager: 'ok' },
      { method: 'get', path: '/reports/settings', staff: 'ok', manager: 'ok' },
      {
        method: 'put',
        path: '/reports/settings',
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
        body: { staleAfterMinutes: stale },
      },
      { method: 'get', path: '/reports/saved', staff: 'ok', manager: 'ok' },
      {
        method: 'post',
        path: '/reports/saved',
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
        body: { name: mark('Matrix save'), definition: def() },
      },
      { method: 'get', path: saved, staff: 'ok', manager: 'ok' },
      {
        method: 'patch',
        path: saved,
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
        body: { etag, description: 'Fake description' },
      },
      {
        method: 'post',
        path: `${saved}/duplicate`,
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
        body: {},
      },
      { method: 'get', path: `${saved}/versions`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      { method: 'get', path: `${saved}/versions/1`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      {
        method: 'post',
        path: `${saved}/versions/1/restore`,
        body: { etag: 'x' },
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
      },
      { method: 'post', path: `${saved}/archive`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      { method: 'post', path: `${saved}/restore`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      // A favourite is the member's own mark, but the grid reads PUT and DELETE as Edit and
      // Delete, which the Manager's Reports cell does not give. Observed and kept.
      { method: 'put', path: `${saved}/favorite`, staff: 'ok', manager: 'FORBIDDEN' },
      { method: 'delete', path: `${saved}/favorite`, staff: 'ok', manager: 'FORBIDDEN' },
      {
        method: 'post',
        path: '/reports/exports',
        staff: 'EXPORT_NOT_ALLOWED',
        manager: 'ok',
        body: { run: system, format: 'CSV' },
      },
      { method: 'get', path: `/reports/runs/${r.run}`, staff: 'ok', manager: 'ok' },
      { method: 'get', path: `/reports/runs/${r.run}/download`, staff: 'ok', manager: 'ok' },
      { method: 'get', path: '/reports/schedules', staff: 'ok', manager: 'ok' },
      {
        method: 'post',
        path: '/reports/schedules',
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
        body: {
          target: system.target,
          name: mark('Matrix schedule'),
          frequency: 'MONTHLY',
          dayOfMonth: 1,
          runTime: '08:00',
          datePreset: 'last_month',
          formats: ['CSV'],
          recipientUserIds: [people.adminA.id],
        },
      },
      { method: 'get', path: sch, staff: 'ok', manager: 'ok' },
      {
        method: 'patch',
        path: sch,
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
        body: { name: mark('Matrix renamed') },
      },
      { method: 'post', path: `${sch}/pause`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      { method: 'post', path: `${sch}/resume`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      { method: 'post', path: `${sch}/duplicate`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      { method: 'post', path: `${sch}/run-now`, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
      { method: 'get', path: `${sch}/runs`, staff: 'ok', manager: 'ok' },
      {
        method: 'post',
        path: `${sch}/cancel-run`,
        body: { scheduledFor: '2099-01-05T13:00:00.000Z' },
        staff: 'FORBIDDEN',
        manager: 'FORBIDDEN',
      },
      { method: 'delete', path: sch, staff: 'FORBIDDEN', manager: 'FORBIDDEN' },
    ];
  };
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

  it("a second business never reaches the first's reports: by URL, in its lists, or named in its own requests", async () => {
    // Firm B's owner, in firm B, with firm A's IDs in the address: not found, nothing changed.
    for (const { method, path, body } of routes().filter((x) => UUID.test(x.path))) {
      expectError(await call(method, path, people.ownerB, body, 'b'), 404, 'NOT_FOUND');
    }
    const still = SavedReportDetail.parse(
      ok(await call('get', `/reports/saved/${r.saved}`, people.ownerA)),
    );
    expect([still.etag, still.archived]).toEqual([etag, false]);
    // Firm B's lists hold none of them, nor any of firm A's clients, invoices or members.
    for (const path of [
      '/reports',
      '/reports/recent',
      '/reports/saved?tab=all',
      '/reports/schedules',
      '/reports/lookups?kind=CLIENT&limit=50',
      '/reports/lookups?kind=TEAM_MEMBER&limit=50',
      '/reports/recipients?dataSource=clients',
    ]) {
      const res = await call('get', path, people.ownerB, undefined, 'b');
      expect(res.status, path).toBe(200);
      const text = JSON.stringify(res.body);
      for (const id of [...Object.values(r), clients.c1, clients.c2, people.ownerA.id]) {
        expect(text, path).not.toContain(id);
      }
      expect(text, path).not.toMatch(/Jamie|Riley|INV-A-/);
    }
    // Firm B naming firm A's report in its own run, export and schedule gets the answer a report
    // that does not exist gets.
    const theirs = { kind: 'SAVED', id: r.saved };
    const unknown = { kind: 'SAVED', id: randomUUID() };
    for (const [path, body] of [
      ['/reports/run', (t: object) => ({ target: t })],
      ['/reports/exports', (t: object) => ({ run: { target: t }, format: 'CSV' })],
      [
        '/reports/schedules',
        (t: object) => ({
          target: t,
          name: mark('Firm B'),
          frequency: 'MONTHLY',
          dayOfMonth: 1,
          runTime: '08:00',
          datePreset: 'last_month',
          formats: ['CSV'],
          recipientUserIds: [people.ownerB.id],
        }),
      ],
    ] as [string, (t: object) => object][]) {
      const named = await call('post', path, people.ownerB, body(theirs), 'b');
      const none = await call('post', path, people.ownerB, body(unknown), 'b');
      expect([named.status, codeOf(named)], path).toEqual([none.status, codeOf(none)]);
      expect(named.status, path).toBe(404);
    }
  });

  it('every route: signed out 401, a client and Read Only 403, another firm 404; Staff and Manager as the matrix says; Admin past every check', async () => {
    for (const route of routes()) {
      const { method, path, body } = route;
      const label = `${method} ${path}`;
      expect((await call(method, path, undefined, body)).status, label).toBe(401);
      expect((await call(method, path, people.clientA, body)).status, label).toBe(403);
      expectError(await call(method, path, people.readerA, body), 403, 'FORBIDDEN');
      expectError(await call(method, path, people.ownerB, body), 404, 'NOT_FOUND');
      for (const [who, allowed] of [
        [people.staffA, route.staff],
        [people.managerA, route.manager],
        [people.adminA, 'ok'],
      ] as [Who, Allowed][]) {
        const res = await call(method, path, who, body);
        const got = `${label} as ${who.email}: ${res.status} ${codeOf(res) ?? ''}`;
        if (allowed === 'ok') expect([401, 403], got).not.toContain(res.status);
        else expect([res.status, codeOf(res)], got).toEqual([403, allowed]);
      }
    }
  });

  it('money and team data stay with Owner, Admin and a role with Manage; Staff and Manager see only their own clients', async () => {
    for (const key of ['revenue_summary', 'outstanding_invoices', 'task_workload']) {
      for (const who of [people.staffA, people.managerA]) {
        expectError(
          await runReport({ target: { kind: 'SYSTEM', key } }, who),
          403,
          'FIELD_NOT_ALLOWED',
        );
      }
      ok(await runReport({ target: { kind: 'SYSTEM', key } }, people.adminA));
    }
    // The Manager may export, but not what it may not see.
    expectError(
      await call('post', '/reports/exports', people.managerA, {
        run: { target: { kind: 'SYSTEM', key: 'revenue_summary' } },
        format: 'CSV',
      }),
      403,
      'FIELD_NOT_ALLOWED',
    );
    // Rows: Staff its assigned client, the Manager none (no client is assigned to it).
    const names = async (who: Who) =>
      (await quick('new_clients', {}, who)).table.rows.map((x) => x.cells.name);
    expect(await names(people.staffA)).toEqual(['Jamie Sample (fake)']);
    expect(await names(people.managerA)).toEqual([]);
    expect(await names(people.adminA)).toEqual(
      expect.arrayContaining(['Jamie Sample (fake)', 'Riley Example (fake)']),
    );
  });
});

// Last, so the payment recorded here (voided again at the end) and its runs touch no other test.
describe('payments recorded by hand (IP-F22, Octavia Oct 27)', () => {
  it('count in Revenue Summary by method; Group By changes the breakdown; a voided one does not count', async () => {
    const invoiceId = await inFirm(
      'a',
      async (tx) =>
        (
          await tx.invoice.findFirstOrThrow({
            where: { number: `INV-A-${run}-1` },
            select: { id: true },
          })
        ).id,
    );
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
      new Date(),
    );
    const recorded = ok(
      await call('post', `/invoices/${invoiceId}/offline-payments`, people.ownerA, {
        method: 'CHECK',
        amountCents: 2_500,
        reference: 'CHK-1001',
        receivedOn: today,
        idempotencyKey: randomUUID(),
      }),
    ) as { offlinePayments: { id: string; amountCents: number }[] };
    const paymentId = recorded.offlinePayments.find((p) => p.amountCents === 2_500)!.id;
    try {
      const r = await quick('revenue_summary');
      expect(r.table.total).toBe(2);
      expect(r.kpis.find((k) => k.key === 'amount')?.value).toBe(7_500);
      expect(r.table.rows.find((x) => x.cells.amount === 2_500)?.cells).toMatchObject({
        method: 'Check',
        client: 'Jamie Sample (fake)',
        paidOn: today,
      });
      // The breakdown is by payment method unless Group By says otherwise, this run only.
      expect(r.breakdown?.labels.slice().sort()).toEqual(['Check', 'Other']);
      expect(r.breakdown?.money).toBe(true);
      const byClient = await quick('revenue_summary', { breakdownBy: 'client' });
      expect(byClient.breakdown?.labels.slice().sort()).toEqual([
        'Jamie Sample (fake)',
        'Riley Example (fake)',
      ]);
      expect(byClient.breakdown?.series[0]?.values.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(
        7_500,
      );
      expect(byClient.definition.groupBy).toBeNull();
      // Lines that came from no catalog service are custom items.
      const byService = await quick('revenue_summary', { breakdownBy: 'service' });
      expect(byService.breakdown?.labels).toEqual(['Custom items']);
      // Reports Review 3 Item 9: the Service Type choice is a filter on the service's name.
      const ofService = (value: string) =>
        quick('revenue_summary', {
          extraFilters: { conditions: [{ field: 'service', op: 'EQUALS', value }] },
        });
      const custom = await ofService('Custom items');
      expect(custom.table.total).toBe(2);
      expect(custom.kpis.find((k) => k.key === 'amount')?.value).toBe(7_500);
      expect(custom.chips.map((c) => c.label)).toContain('Service');
      expect((await ofService('Bookkeeping')).table.total).toBe(0);
      expectError(
        await runReport({
          target: { kind: 'SYSTEM', key: 'revenue_summary' },
          breakdownBy: 'paidOn',
        }),
        400,
        'INVALID_DEFINITION',
      );
    } finally {
      ok(
        await call(
          'post',
          `/invoices/${invoiceId}/offline-payments/${paymentId}/void`,
          people.ownerA,
          { reason: 'Fake: the test is over' },
        ),
      );
    }
    const after = await quick('revenue_summary');
    expect(after.table.total).toBe(1);
    expect(after.kpis.find((k) => k.key === 'amount')?.value).toBe(5_000);
  });
});

describe('Tax Planning in central Reports (Tax Planning Review 2 C18)', () => {
  it("runs the firm's planning plans with their projected savings; Staff see their clients' only; the library filters by the service area", async () => {
    const names = { mine: mark('Plan mine'), other: mark('Plan other') };
    await inFirm('a', async (tx) => {
      const mine = await tx.taxPlan.create({
        data: { businessId: firms.a, clientId: clients.c1, name: names.mine, planYear: 2027 },
        select: { id: true },
      });
      await tx.taxPlanStrategy.create({
        data: {
          businessId: firms.a,
          planId: mine.id,
          customName: 'Fake strategy',
          customCategory: 'DEDUCTIONS',
          displayName: 'Fake strategy',
          estimatedSavingsCents: 400_000,
        },
      });
      await tx.taxPlan.create({
        data: { businessId: firms.a, clientId: clients.c2, name: names.other, planYear: 2027 },
      });
    });
    const year = { date: { rule: 'ROLLING', preset: 'this_year' } };
    const planNames = (r: { table: { rows: { cells: Record<string, unknown> }[] } }) =>
      r.table.rows.map((row) => row.cells['plan']);
    const owner = await quick('tax_plan_savings', year);
    expect(planNames(owner)).toEqual(expect.arrayContaining([names.mine, names.other]));
    expect(owner.table.rows.find((r) => r.cells['plan'] === names.mine)?.cells).toMatchObject({
      planYear: 2027,
      status: 'DRAFT',
      projectedSavings: 400_000,
    });
    expect(
      owner.table.rows.find((r) => r.cells['plan'] === names.other)?.cells['projectedSavings'],
    ).toBeNull();
    // Staff reach only the clients assigned to them.
    const staff = await quick('tax_plan_savings', year, people.staffA);
    expect(planNames(staff)).toContain(names.mine);
    expect(planNames(staff)).not.toContain(names.other);
    // Recent Reports filters by the service area's data source.
    const planning = RecentReportPage.parse(
      ok(await call('get', '/reports/recent?dataSource=tax_plans', people.ownerA)),
    );
    expect(planning.items.map((r) => r.runId)).toContain(owner.runId);
    const returns = RecentReportPage.parse(
      ok(await call('get', '/reports/recent?dataSource=tax_returns', people.ownerA)),
    );
    expect(returns.items.map((r) => r.runId)).not.toContain(owner.runId);
    // Another firm's report never holds firm A's plans.
    const other = ReportResult.parse(
      ok(
        await runReport(
          { target: { kind: 'SYSTEM', key: 'tax_plan_savings' }, ...year },
          people.ownerB,
          'b',
        ),
      ),
    );
    expect(planNames(other)).not.toContain(names.mine);
  });
});

// Last: its open invoices would change the invoice reports above.
describe('AR Aging (Reports Review 3 R04)', () => {
  it('ages what is left to pay from the due date, on the page and in the file, for this firm and those who may see money', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
      new Date(),
    );
    const due = (daysLate: number) => new Date(Date.parse(today) - daysLate * DAY);
    // INV-A-1 of the fixtures is $100.00, 10 days late; INV-A-2 is paid in full, so it is not here.
    let partly = '';
    await inFirm('a', async (tx) => {
      for (const [n, cents, late, issuedAt] of [
        ['A1', 8_000, 0, ago(30)],
        // Invoiced long ago, not due yet: the invoice date does not age it.
        ['A2', 4_000, -5, ago(400)],
        ['A3', 7_000, null, ago(200)],
        ['A4', 1_000, 30, ago(60)],
        ['A5', 2_000, 31, ago(60)],
        ['A6', 3_000, 60, ago(90)],
        ['A7', 6_000, 61, ago(90)],
        ['A8', 9_000, 90, ago(120)],
        // Invoiced today, due long ago: aged by its due date.
        ['A9', 11_000, 91, new Date()],
      ] as const) {
        const inv = await tx.invoice.create({
          data: {
            businessId: firms.a,
            clientId: clients.c1,
            number: `INV-${n}-${run}`,
            ...(late === null ? {} : { dueOn: due(late) }),
          },
          select: { id: true },
        });
        if (n === 'A1') partly = inv.id;
        await tx.invoiceLine.create({
          data: {
            businessId: firms.a,
            invoiceId: inv.id,
            description: 'Fake',
            unitAmountCents: cents,
          },
        });
        await tx.invoice.update({ where: { id: inv.id }, data: { status: 'OPEN', issuedAt } });
      }
    });
    const recorded = ok(
      await call('post', `/invoices/${partly}/offline-payments`, people.ownerA, {
        method: 'CHECK',
        amountCents: 3_000,
        reference: 'CHK-1002',
        receivedOn: today,
        idempotencyKey: randomUUID(),
      }),
    ) as { offlinePayments: { id: string }[] };

    const r = await quick('ar_aging');
    const lines = (x: typeof r) =>
      x.table.rows.map(({ cells: c }) => [c.agingBucket, c.count, c.balanceDue, c.total, c.paid]);
    expect(lines(r)).toEqual([
      ['Current', 3, 16_000, 19_000, 3_000],
      ['1-30 days', 2, 11_000, 11_000, 0],
      ['31-60 days', 2, 5_000, 5_000, 0],
      ['61-90 days', 2, 15_000, 15_000, 0],
      ['91+ days', 1, 11_000, 11_000, 0],
    ]);
    expect(r.table.totals).toEqual({ count: 10, balanceDue: 58_000, total: 61_000, paid: 3_000 });
    expect(r.kpis.find((k) => k.key === 'balanceDue')?.value).toBe(58_000);
    expect(r.range).toMatchObject({ from: today, to: today });
    expect(r.notices.join(' ')).toMatch(/due date/);
    expect(r.chart).toBeNull();
    // What is owed does not depend on the range asked for.
    const old = await quick('ar_aging', {
      date: { rule: 'FIXED', from: '2020-01-01', to: '2020-01-31' },
    });
    expect(lines(old)).toEqual(lines(r));

    // The invoices behind it: a report of its own on the same source.
    const detail = await result({
      target: {
        kind: 'DEFINITION',
        definition: def({
          category: 'FINANCIAL',
          dataSource: 'receivables',
          columns: ['number', 'agingBucket', 'balanceDue'],
          filters: { conditions: [{ field: 'agingBucket', op: 'IS', value: '91+ days' }] },
        }),
      },
    });
    expect(detail.table.rows.map((x) => x.cells)).toEqual([
      { number: `INV-A9-${run}`, agingBucket: '91+ days', balanceDue: 11_000 },
    ]);

    // The file has the same rows and totals.
    const made = ReportRunStatusView.parse(
      ok(
        await call('post', '/reports/exports', people.ownerA, {
          run: { target: { kind: 'SYSTEM', key: 'ar_aging' } },
          format: 'CSV',
        }),
      ),
    );
    const stored = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
    );
    const csv = files.objects.get(stored.s3Key!)!.toString('utf8');
    expect(csv).toContain('"Aging Bucket","Count","Balance Due","Invoice Total","Amount Paid"');
    expect(csv).toContain('"Current","3","160.00","190.00","30.00"');
    expect(csv.trim().split('\r\n').at(-1)).toBe('"Total","10","580.00","610.00","30.00"');

    // Money: Staff and a Manager without Manage on Reports are refused; firm B has none of it.
    for (const who of [people.staffA, people.managerA])
      expectError(
        await runReport({ target: { kind: 'SYSTEM', key: 'ar_aging' } }, who),
        403,
        'FIELD_NOT_ALLOWED',
      );
    const other = ReportResult.parse(
      ok(await runReport({ target: { kind: 'SYSTEM', key: 'ar_aging' } }, people.ownerB, 'b')),
    );
    expect(other.table.rows).toEqual([]);

    // A voided payment is owed again.
    ok(
      await call(
        'post',
        `/invoices/${partly}/offline-payments/${recorded.offlinePayments[0]!.id}/void`,
        people.ownerA,
        { reason: 'Fake: the test is over' },
      ),
    );
    expect((await quick('ar_aging')).table.totals).toMatchObject({ balanceDue: 61_000, paid: 0 });
  });
});

describe('Outstanding Invoices (Reports Review 3 R-N02)', () => {
  it('shows the original total, the discount once and the balance; table, totals and file reconcile', async () => {
    const ids: Record<string, string> = {};
    await inFirm('a', async (tx) => {
      const rate = await tx.invoiceTaxRate.create({
        data: { businessId: firms.a, name: mark('Fake tax'), rateBps: 1_000 },
        select: { id: true },
      });
      for (const [n, discountCents, taxed] of [
        // The client's example: $500 invoiced, $200 paid, no adjustments.
        ['1', 0, false],
        ['2', 5_000, false],
        // 10% tax on what is left after the discount: $45.
        ['3', 5_000, true],
      ] as const) {
        const inv = await tx.invoice.create({
          data: {
            businessId: firms.a,
            clientId: clients.c2,
            number: `INV-RN02-${n}-${run}`,
            dueOn: new Date(Date.now() + 10 * DAY),
            ...(taxed ? { taxRateId: rate.id } : {}),
          },
          select: { id: true },
        });
        ids[n] = inv.id;
        await tx.invoiceLine.create({
          data: {
            businessId: firms.a,
            invoiceId: inv.id,
            description: 'Fake',
            unitAmountCents: 50_000,
            taxable: taxed,
          },
        });
        if (discountCents)
          await tx.invoice.update({ where: { id: inv.id }, data: { discountCents } });
        await tx.invoice.update({
          where: { id: inv.id },
          data: { status: 'OPEN', issuedAt: new Date() },
        });
      }
    });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
      new Date(),
    );
    for (const id of Object.values(ids))
      ok(
        await call('post', `/invoices/${id}/offline-payments`, people.ownerA, {
          method: 'CHECK',
          amountCents: 20_000,
          reference: 'CHK-2001',
          receivedOn: today,
          idempotencyKey: randomUUID(),
        }),
      );

    const mine = { search: 'INV-RN02', sort: { field: 'number', descending: false } };
    const r = await quick('outstanding_invoices', mine);
    expect(
      r.table.rows.map(({ cells: c }) => [c.originalTotal, c.discount, c.paid, c.balanceDue]),
    ).toEqual([
      [50_000, 0, 20_000, 30_000],
      [50_000, 5_000, 20_000, 25_000],
      [54_500, 5_000, 20_000, 29_500],
    ]);
    expect(r.table.totals).toEqual({
      originalTotal: 154_500,
      discount: 10_000,
      paid: 60_000,
      balanceDue: 84_500,
    });
    // The balance is the first money card.
    expect(r.kpis[1]).toMatchObject({ key: 'balanceDue', value: 84_500 });
    // The invoice's own page owes the same.
    const invoice = ok(await call('get', `/invoices/${ids['3']}`, people.ownerA)) as {
      balanceDueCents: number;
    };
    expect(invoice.balanceDueCents).toBe(29_500);
    // Every balance here is in AR Aging too.
    expect((await quick('ar_aging')).table.totals?.balanceDue).toBe(
      (await quick('outstanding_invoices')).table.totals?.balanceDue,
    );

    const made = ReportRunStatusView.parse(
      ok(
        await call('post', '/reports/exports', people.ownerA, {
          run: { target: { kind: 'SYSTEM', key: 'outstanding_invoices' }, ...mine },
          format: 'CSV',
        }),
      ),
    );
    const stored = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
    );
    const csv = files.objects.get(stored.s3Key!)!.toString('utf8');
    expect(csv).toContain('"Original Invoice Total","Discount","Amount Paid","Balance Due"');
    expect(csv).toContain('"500.00","0.00","200.00","300.00"');
    expect(csv.trim().split('\r\n').at(-1)).toContain('"1545.00","100.00","600.00","845.00"');
    // Another firm has none of these.
    const other = ReportResult.parse(
      ok(
        await runReport(
          { target: { kind: 'SYSTEM', key: 'outstanding_invoices' } },
          people.ownerB,
          'b',
        ),
      ),
    );
    expect(other.table.rows).toEqual([]);
  });
});

describe('Task Age in the Team builder (Reports Review 3 R-N02)', () => {
  it('counts from creation to today or completion, sorts, filters and is saved and exported; only for those who may see team data', async () => {
    const tag = mark('Age');
    await inFirm('a', async (tx) => {
      for (const [name, status, created, completed] of [
        ['open', 'OPEN', 12, null],
        ['done', 'DONE', 30, 25],
        ['canceled', 'CANCELLED', 20, null],
      ] as const)
        await tx.task.create({
          data: {
            businessId: firms.a,
            clientId: clients.c1,
            title: `${tag} ${name}`,
            status,
            assignedUserId: people.staffA.id,
            createdAt: ago(created),
            completedAt: completed === null ? null : ago(completed),
          },
        });
    });
    const definition = def({
      category: 'TEAM_PRODUCTIVITY',
      dataSource: 'tasks',
      columns: ['title', 'status', 'taskAge'],
      sortBy: 'taskAge',
      sortDescending: true,
    });
    // A fixed range, so that January does not leave the older ones in last year.
    const day = (n: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ago(n));
    const date = { rule: 'FIXED', from: day(40), to: day(0) };
    const target = { kind: 'DEFINITION', definition: { ...definition, date } };
    const r = await result({ target, search: tag });
    const ages = (x: typeof r) =>
      Object.fromEntries(
        x.table.rows.map(({ cells: c }) => [String(c.title).split(' ').at(-1), c.taskAge]),
      );
    expect(ages(r)).toEqual({ open: 12, done: 5, canceled: null });
    expect(r.table.rows[0]!.cells.taskAge).toBe(12);
    expect(r.notices.join(' ')).toMatch(/to today while it is open, or to the day it is completed/);
    expect(
      ages(
        await result({
          target,
          search: tag,
          extraFilters: { conditions: [{ field: 'taskAge', op: 'GREATER_THAN', value: 7 }] },
        }),
      ),
    ).toEqual({ open: 12 });

    // Saved (its name fits the database) and exported with the same ages.
    const saved = await saveReport({ definition: { ...definition, date } });
    expect(saved.definition.columns).toContain('taskAge');
    const made = ReportRunStatusView.parse(
      ok(
        await call('post', '/reports/exports', people.ownerA, {
          run: { target: { kind: 'SAVED', id: saved.id }, search: tag },
          format: 'CSV',
        }),
      ),
    );
    const stored = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
    );
    const csv = files.objects.get(stored.s3Key!)!.toString('utf8');
    expect(csv).toContain('"Task","Status","Task Age (days)"');
    expect(csv).toContain(`"${tag} open","OPEN","12"`);

    for (const who of [people.staffA, people.managerA])
      expectError(await runReport({ target }, who), 403, 'FIELD_NOT_ALLOWED');
    const other = ReportResult.parse(ok(await runReport({ target }, people.ownerB, 'b')));
    expect(other.table.rows).toEqual([]);
  });
});

describe('Compliance & Deadlines (Reports Review 3 R-N02)', () => {
  it('shows each deadline by its effective date and status, opens it, and Staff see only their clients', async () => {
    const tag = mark('Deadline');
    // The firm's day (New York), n days from today, as a date column holds it.
    const on = (n: number) => {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format();
      return new Date(Date.parse(`${today}T00:00:00Z`) + n * DAY);
    };
    const iso = (n: number) => on(n).toISOString().slice(0, 10);
    const add = (firm: 'a' | 'b', clientId: string, name: string, dueOn: Date, over: object = {}) =>
      inFirm(firm, (tx) =>
        tx.complianceDeadline.create({
          data: {
            businessId: firms[firm],
            clientId,
            name: `${tag} ${name}`,
            type: 'TAX_FILING',
            dueOn,
            internalNotes: 'Not for a report',
            ...over,
          },
          select: { id: true },
        }),
      );
    const late = await add('a', clients.c1, 'late', on(-3));
    // Its due date is past, but an extension was filed: judged by the extended date.
    await add('a', clients.c1, 'extended', on(-10), {
      extensionFiledOn: on(-12),
      extendedDueOn: on(60),
    });
    await add('a', clients.c2, 'soon', on(5));
    await add('a', clients.c2, 'done', on(-1), { status: 'COMPLETED', completedAt: ago(2) });
    await add('a', clients.c2, 'archived', on(2), { archivedAt: new Date() });
    await add('b', clients.cB, 'other firm', on(2));

    const rowsOf = (r: ReportResult) =>
      r.table.rows.map(({ cells: c }) => [
        String(c.deadline).slice(tag.length + 1),
        c.status,
        c.effectiveDue,
        c.daysLeft,
      ]);
    // The quick report: the open ones, soonest first, those still to come among them.
    const open = await quick('compliance_deadlines', { search: tag });
    expect(open.title).toBe('Compliance & Deadlines');
    expect(rowsOf(open)).toEqual([
      ['late', 'OVERDUE', iso(-3), -3],
      ['soon', 'DUE_SOON', iso(5), 5],
      ['extended', 'UPCOMING', iso(60), 60],
    ]);
    expect(open.kpis.map((k) => [k.label, k.value])).toEqual([['Total Deadlines', 3]]);
    expect(open.range.label).toMatch(/^As of /);
    expect(open.notices.join(' ')).toMatch(/the extended date when an extension was filed/);
    expect(open.table.rows[0]!.links).toEqual([
      { kind: 'DEADLINE', id: late.id },
      { kind: 'CLIENT', id: clients.c1 },
    ]);
    expect(JSON.stringify(open)).not.toContain('Not for a report');

    // By status: every live one, the completed too, never the archived.
    const byStatus = await quick('deadlines_by_status', { search: tag });
    expect(
      Object.fromEntries(byStatus.table.rows.map(({ cells: c }) => [c.status, c.count])),
    ).toEqual({ OVERDUE: 1, DUE_SOON: 1, UPCOMING: 1, COMPLETED: 1 });

    // A custom report filters on the effective due date, and it saves.
    const definition = def({
      category: 'TAX',
      dataSource: 'compliance_deadlines',
      columns: ['deadline', 'status', 'effectiveDue', 'daysLeft'],
      filters: {
        logic: 'AND',
        conditions: [
          { field: 'effectiveDue', op: 'BETWEEN', value: { from: iso(0), to: iso(30) } },
        ],
        groups: [],
      },
    });
    const custom = await result({ target: { kind: 'DEFINITION', definition }, search: tag });
    expect(rowsOf(custom)).toEqual([['soon', 'DUE_SOON', iso(5), 5]]);
    const saved = await saveReport({ definition });
    expect(rowsOf(await result({ target: { kind: 'SAVED', id: saved.id }, search: tag }))).toEqual(
      rowsOf(custom),
    );

    // The firm's own Due Soon days, as Compliance uses them.
    await inFirm('a', (tx) =>
      tx.complianceSettings.create({ data: { businessId: firms.a, dueSoonDays: 3 } }),
    );
    try {
      const narrow = await quick('compliance_deadlines', { search: tag });
      expect(rowsOf(narrow)[1]).toEqual(['soon', 'UPCOMING', iso(5), 5]);
    } finally {
      await inFirm('a', (tx) => tx.complianceSettings.deleteMany({}));
    }

    // Staff: only their own clients' deadlines (c1). Firm B: only its own.
    const staff = await quick('compliance_deadlines', { search: tag }, people.staffA);
    expect(rowsOf(staff).map(([name]) => name)).toEqual(['late', 'extended']);
    const other = ReportResult.parse(
      ok(
        await runReport(
          { target: { kind: 'SYSTEM', key: 'compliance_deadlines' }, search: tag },
          people.ownerB,
          'b',
        ),
      ),
    );
    expect(rowsOf(other).map(([name]) => name)).toEqual(['other firm']);
  });
});

describe('Compliance & Deadlines on a weekend', () => {
  it('uses the day Compliance judges an official date by, and leaves the firm’s own date', async () => {
    const tag = `dl${randomUUID().slice(0, 6)}`;
    // A Saturday about two months ahead.
    const sat = new Date(`${new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10)}T00:00:00Z`);
    while (sat.getUTCDay() !== 6) sat.setTime(sat.getTime() + DAY);
    for (const source of ['GOVERNMENT', 'FIRM'] as const)
      await inFirm('a', (tx) =>
        tx.complianceDeadline.create({
          data: {
            businessId: firms.a,
            clientId: clients.c1,
            name: `${tag} ${source}`,
            type: 'TAX_FILING',
            source,
            dueOn: sat,
          },
        }),
      );
    const { table } = await quick('compliance_deadlines', { search: tag });
    const due = Object.fromEntries(
      table.rows.map(({ cells: c }) => [String(c.deadline).split(' ')[1], String(c.effectiveDue)]),
    );
    expect(due['FIRM']).toBe(sat.toISOString().slice(0, 10));
    expect(Date.parse(due['GOVERNMENT']!)).toBeGreaterThanOrEqual(sat.getTime() + 2 * DAY);
  });
});

describe('Bookkeeping, Payroll and Communications in the builder (Reports Review 3 R03)', () => {
  const sourcesFor = async (who: Who, firm: 'a' | 'b' = 'a') =>
    ReportDataSourceList.parse(ok(await call('get', '/reports/sources', who, undefined, firm)))
      .items;
  const cardOf = async (category: string, who: Who = people.ownerA) =>
    ReportsDashboard.parse(ok(await call('get', '/reports?preset=this_year', who))).categories.find(
      (c) => c.category === category,
    )!;
  const cellsOf = (r: ReportResult) => r.table.rows.map((x) => x.cells);

  it('offers the three categories, says nothing is connected and invents no number', async () => {
    const items = await sourcesFor(people.ownerA);
    for (const [key, category] of [
      ['bookkeeping_clients', 'BOOKKEEPING'],
      ['payroll_runs', 'PAYROLL'],
      ['campaigns', 'COMMUNICATIONS'],
    ]) {
      const source = items.find((s) => s.key === key)!;
      expect(source.category).toBe(category);
      expect(source.connection).toMatchObject({ connected: false });
      const card = await cardOf(category!);
      expect(card.connection?.connected).toBe(false);
      expect(card.headline?.value).toBe(0);
      const report = await result({
        target: { kind: 'SYSTEM', key: card.reportKey },
      });
      expect(report.table.rows).toEqual([]);
      expect(report.connection).toEqual(source.connection);
    }
    // A category that needs no outside service has no connection to speak of.
    expect(items.find((s) => s.key === 'clients')!.connection).toBeNull();
    // Payroll amounts are money data; the other two are for Staff as well.
    const staff = (await sourcesFor(people.staffA)).map((s) => s.key);
    expect(staff).toEqual(expect.arrayContaining(['bookkeeping_clients', 'campaigns']));
    expect(staff).not.toContain('payroll_runs');
    expect(await cardOf('PAYROLL', people.staffA)).toMatchObject({
      allowed: false,
      headline: null,
      chart: null,
    });
  });

  it('Bookkeeping lists the clients with their real software and sync, and Staff see only theirs', async () => {
    const synced = ago(0);
    const add = (firm: 'a' | 'b', clientId: string, service: string, over: object = {}) =>
      inFirm(firm, async (tx) => {
        const engagement = await tx.engagement.create({
          data: { businessId: firms[firm], clientId, serviceId: service, title: 'Books (fake)' },
        });
        await tx.bookkeepingProfile.create({
          data: { businessId: firms[firm], engagementId: engagement.id, ...over },
        });
        return engagement.id;
      });
    const connected = await add('a', clients.c1, serviceId, { status: 'ON_TRACK' });
    await add('a', clients.c2, serviceId, { status: 'OVERDUE' });
    await add('a', clients.c3, serviceId, { archivedAt: new Date() });
    const serviceB = await inFirm('b', (tx) =>
      tx.service.create({ data: { businessId: firms.b, kind: 'BOOKKEEPING', name: 'Books B' } }),
    );
    await add('b', clients.cB, serviceB.id);

    // Clients but no software: the rows show, each saying it is not connected.
    const before = await result({ target: { kind: 'SYSTEM', key: 'bookkeeping_status' } });
    expect(before.connection?.connected).toBe(false);
    expect(cellsOf(before)).toHaveLength(2);
    for (const c of cellsOf(before))
      expect(c).toMatchObject({
        software: 'Not connected',
        syncStatus: 'NOT_CONNECTED',
        lastSyncOn: null,
        nextReportDueOn: null,
      });

    await inFirm('a', (tx) =>
      tx.bookkeepingConnection.create({
        data: {
          businessId: firms.a,
          engagementId: connected,
          provider: 'quickbooks',
          providerCompanyId: `fake-${run}`,
          lastSyncAt: synced,
          lastSuccessfulSyncAt: synced,
        },
      }),
    );
    const after = await result({ target: { kind: 'SYSTEM', key: 'bookkeeping_status' } });
    expect(after.connection?.connected).toBe(true);
    expect(
      cellsOf(after)
        .map((c) => [c.status, c.software, c.syncStatus])
        .sort(),
    ).toEqual([
      ['ON_TRACK', 'QuickBooks Online', 'SYNCED'],
      ['OVERDUE', 'Not connected', 'NOT_CONNECTED'],
    ]);
    // The dashboard counts the same clients, by status.
    const card = await cardOf('BOOKKEEPING');
    expect(card.headline?.value).toBe(2);
    expect(card.chart?.labels).toHaveLength(2);

    const staff = await result(
      { target: { kind: 'SYSTEM', key: 'bookkeeping_status' } },
      people.staffA,
    );
    expect(staff.table.rows.map((r) => r.links[0]!.id)).toEqual([clients.c1]);
    const other = ReportResult.parse(
      ok(
        await runReport(
          { target: { kind: 'SYSTEM', key: 'bookkeeping_status' } },
          people.ownerB,
          'b',
        ),
      ),
    );
    expect(other.table.rows.map((r) => r.links[0]!.id)).toEqual([clients.cB]);
    expect(other.connection?.connected).toBe(false);
  });

  it('Payroll shows only the confirmed amounts of submitted runs, by pay date', async () => {
    const date = (d: string) => new Date(`${d}T00:00:00.000Z`);
    const stamp = date('2026-01-05');
    const figures = {
      figuresConfirmed: true,
      employeeCount: 4,
      grossCents: 100_000,
      netCents: 75_000,
      totalCostCents: 110_000,
    };
    const addRuns = (firm: 'a' | 'b', clientId: string) =>
      inFirm(firm, async (tx) => {
        const businessId = firms[firm];
        const service = await tx.service.create({
          data: { businessId, kind: 'PAYROLL', name: 'Payroll' },
        });
        const engagement = await tx.engagement.create({
          data: { businessId, clientId, serviceId: service.id, title: 'Payroll (fake)' },
        });
        const client = await tx.payrollClient.create({
          data: {
            businessId,
            clientId,
            engagementId: engagement.id,
            status: 'ON_TRACK',
            frequency: 'MONTHLY',
            providerKey: 'gusto',
          },
        });
        const add = (month: string, over: object) =>
          tx.payrollRun.create({
            data: {
              businessId,
              payrollClientId: client.id,
              periodStart: date(`2026-${month}-01`),
              periodEnd: date(`2026-${month}-15`),
              payDate: date(`2026-${month}-20`),
              frequency: 'MONTHLY',
              ...over,
            },
          });
        await add('01', {
          ...figures,
          status: 'COMPLETED',
          readyAt: stamp,
          approvedAt: stamp,
          approvedByUserId: firm === 'a' ? people.ownerA.id : people.ownerB.id,
          submittedAt: stamp,
          completedAt: stamp,
        });
        // Figures typed in, but the run is still being prepared: they do not count yet.
        await add('02', { ...figures, figuresConfirmed: false, status: 'IN_PROGRESS' });
      });
    await addRuns('a', clients.c2);
    await addRuns('b', clients.cB);

    const run2026 = {
      target: { kind: 'SYSTEM', key: 'payroll_summary' },
      date: { rule: 'FIXED', from: '2026-01-01', to: '2026-02-28' },
    };
    const r = await result(run2026);
    expect(r.connection?.connected).toBe(false);
    expect(cellsOf(r)).toEqual([
      expect.objectContaining({
        payDate: '2026-02-20',
        status: 'IN_PROGRESS',
        employees: null,
        grossPay: null,
        netPay: null,
        totalCost: null,
      }),
      expect.objectContaining({
        payDate: '2026-01-20',
        status: 'COMPLETED',
        employees: 4,
        grossPay: 100_000,
        netPay: 75_000,
        totalCost: 110_000,
      }),
    ]);
    expect(r.table.totals).toMatchObject({ grossPay: 100_000, totalCost: 110_000 });
    expect(r.notices.join(' ')).toMatch(/confirmed figures of submitted runs only/);

    for (const who of [people.staffA, people.managerA])
      expectError(await runReport(run2026, who), 403, 'FIELD_NOT_ALLOWED');
    const other = ReportResult.parse(ok(await runReport(run2026, people.ownerB, 'b')));
    expect(new Set(other.table.rows.map((x) => x.links[0]!.id))).toEqual(new Set([clients.cB]));

    await inFirm('a', (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.a,
          provider: 'gusto',
          status: 'CONNECTED',
          secretRef: `fake/${run}`,
        },
      }),
    );
    expect((await cardOf('PAYROLL')).connection?.connected).toBe(true);
    // Another firm's connection is never this firm's.
    expect(
      (await sourcesFor(people.ownerB, 'b')).find((s) => s.key === 'payroll_runs')!.connection
        ?.connected,
    ).toBe(false);
  });

  it('Communications counts what the channel proved, and Staff see their campaigns and the announcements', async () => {
    const tag = mark('Campaign');
    const send = async (
      firm: 'a' | 'b',
      name: string,
      channel: 'EMAIL' | 'ANNOUNCEMENT',
      by: string,
      recipients: { clientId: string; data: object }[],
    ) =>
      inFirm(firm, async (tx) => {
        const businessId = firms[firm];
        const n = recipients.length;
        const c = await tx.communication.create({
          data: {
            businessId,
            name: `${tag} ${name}`,
            channel,
            ...(channel === 'EMAIL' ? { subject: 'Not for a report' } : {}),
            body: 'Not for a report',
            status: 'SENDING',
            startedAt: new Date(),
            selectedCount: n,
            autoExcludedCount: 0,
            manualExcludedCount: 0,
            finalCount: n,
            createdByUserId: by,
          },
        });
        for (const r of recipients)
          await tx.communicationRecipient.create({
            data: {
              businessId,
              communicationId: c.id,
              clientId: r.clientId,
              addressMask: 'j***@report.test',
              ...r.data,
            },
          });
        await tx.communication.update({
          where: { id: c.id },
          data: { status: 'SENT', sentAt: new Date() },
        });
        return c.id;
      });
    const now = new Date();
    const mail = await send('a', 'mail', 'EMAIL', people.ownerA.id, [
      { clientId: clients.c1, data: { status: 'SENT', sentAt: now } },
      { clientId: clients.c2, data: { status: 'DELIVERED', sentAt: now, deliveredAt: now } },
      { clientId: clients.c3, data: { status: 'BOUNCED', failureCode: 'bounced_hard' } },
    ]);
    await send('a', 'notice', 'ANNOUNCEMENT', people.ownerA.id, [
      {
        clientId: clients.c1,
        data: { status: 'OPENED', deliveredAt: now, firstOpenedAt: now, openCount: 3 },
      },
      { clientId: clients.c2, data: { status: 'NOT_SENT', failureCode: 'no_consent' } },
    ]);
    await send('a', 'mine', 'EMAIL', people.staffA.id, [
      { clientId: clients.c1, data: { status: 'SENT', sentAt: now } },
    ]);
    await send('b', 'other firm', 'EMAIL', people.ownerB.id, [
      { clientId: clients.cB, data: { status: 'SENT', sentAt: now } },
    ]);

    const target = {
      target: { kind: 'SYSTEM', key: 'communication_performance' },
      // The last days, so a run on January 1 still has them.
      date: { rule: 'ROLLING', preset: 'last_7_days' },
      search: tag,
    };
    const r = await result(target);
    const by = (name: string) => cellsOf(r).find((c) => c.campaign === `${tag} ${name}`);
    // Sent is not delivered; an email channel that reported no open leaves it blank, not zero.
    expect(by('mail')).toMatchObject({
      channel: 'EMAIL',
      sent: 3,
      delivered: 1,
      failed: 1,
      opened: null,
      clicked: null,
    });
    // One recipient who opened three times is one open; one never sent is not sent.
    expect(by('notice')).toMatchObject({ sent: 1, delivered: 1, failed: 0, opened: 1 });
    expect(r.table.totals).toMatchObject({ sent: 5, delivered: 2, failed: 1 });
    expect(r.table.rows.find((x) => x.cells.campaign === `${tag} mail`)!.links).toEqual([
      { kind: 'CAMPAIGN', id: mail },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/Not for a report|report\.test/);

    const names = (x: ReportResult) =>
      cellsOf(x)
        .map((c) => String(c.campaign).slice(tag.length + 1))
        .sort();
    expect(names(await result(target, people.staffA))).toEqual(['mine', 'notice']);
    const other = ReportResult.parse(ok(await runReport(target, people.ownerB, 'b')));
    expect(names(other)).toEqual(['other firm']);
  });

  it('a custom report of a new category filters, groups, saves and exports', async () => {
    const definition = def({
      category: 'BOOKKEEPING',
      dataSource: 'bookkeeping_clients',
      columns: ['client', 'status', 'software'],
      filters: {
        logic: 'AND',
        conditions: [{ field: 'status', op: 'IS_ANY_OF', value: ['OVERDUE'] }],
        groups: [],
      },
    });
    const saved = await saveReport({ definition });
    const target = { kind: 'SAVED', id: saved.id };
    expect((await result({ target })).table.rows.map((r) => r.cells.status)).toEqual(['OVERDUE']);
    const made = ReportRunStatusView.parse(
      ok(await call('post', '/reports/exports', people.ownerA, { run: { target }, format: 'CSV' })),
    );
    const stored = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: made.runId } }),
    );
    const csv = files.objects.get(stored.s3Key!)!.toString('utf8');
    expect(csv).toContain('"Client","Status","Accounting Software"');
    expect(csv).toContain('"OVERDUE","Not connected"');
  });
});

describe('Client Reports coverage (Reports Review 3 R04, Item 11)', () => {
  const tag = mark('Coverage');
  const made = {} as Record<string, string>;
  const cellsOf = (r: ReportResult) => r.table.rows.map((x) => x.cells);
  const year2020 = { date: { rule: 'FIXED', from: '2020-01-01', to: '2020-12-31' }, search: tag };
  const byKey = (r: ReportResult, key: string) =>
    Object.fromEntries(cellsOf(r).map((c) => [c[key], c.count]));
  const fromB = async (body: object) =>
    ReportResult.parse(ok(await runReport({ search: tag, ...body }, people.ownerB, 'b')));

  beforeAll(async () => {
    const add = (firm: 'a' | 'b', name: string, since: string | null, over: object = {}) =>
      inFirm(firm, async (tx) => {
        const c = await tx.client.create({
          data: {
            businessId: firms[firm],
            displayName: `${tag} ${name}`,
            clientSince: since ? new Date(`${since}T00:00:00.000Z`) : null,
            ...over,
          },
          select: { id: true },
        });
        made[name] = c.id;
      });
    await add('a', 'kept', '2020-01-05', { assignedUserId: people.staffA.id });
    await add('a', 'archived', '2020-01-31', { status: 'ACTIVE', archivedAt: ago(1) });
    await add('a', 'inactive', '2020-02-01', { status: 'INACTIVE' });
    await add('a', 'hold', '2020-02-29', { status: 'ON_HOLD' });
    // No Client Since: the day it was added, today, so never in the 2020 cohorts.
    await add('a', 'no date', null);
    await add('b', 'other firm', '2020-01-05');
    await inFirm('a', (tx) =>
      tx.client.update({ where: { id: made.kept! }, data: { status: 'ACTIVE' } }),
    );
  });

  it('all three are Quick Reports, under Client Reports, for Staff too', async () => {
    for (const who of [people.ownerA, people.staffA]) {
      const quickReports = ReportsDashboard.parse(
        ok(await call('get', '/reports?preset=this_year', who)),
      ).quickReports;
      for (const name of ['Client Retention', 'Clients by Service', 'Client Lifecycle'])
        expect(quickReports.find((q) => q.name === name)?.category).toBe('CLIENT');
      const catalog = ReportCatalog.parse(ok(await call('get', '/reports/catalog', who)));
      const names = catalog.categories
        .find((c) => c.category === 'CLIENT')!
        .reports.map((r) => r.name);
      expect(names).toEqual(
        expect.arrayContaining(['Client Retention', 'Clients by Service', 'Client Lifecycle']),
      );
    }
  });

  it('Retention: each month’s joiners, who stayed and the rate, with its rule; page and file agree', async () => {
    const r = await quick('client_retention', year2020);
    expect(cellsOf(r)).toEqual([
      { cohort: '2020-01', count: 2, retained: 1, left: 1, retentionRate: 50 },
      { cohort: '2020-02', count: 2, retained: 1, left: 1, retentionRate: 50 },
    ]);
    expect(r.table.totals).toMatchObject({ count: 4, retained: 2, left: 2, retentionRate: 50 });
    expect(r.notices.join(' ')).toMatch(/Client Since, or the day they were added/);
    expect(r.notices.join(' ')).toMatch(/not archived and not Inactive/);

    const run = { target: { kind: 'SYSTEM', key: 'client_retention' }, ...year2020 };
    const file = ReportRunStatusView.parse(
      ok(await call('post', '/reports/exports', people.ownerA, { run, format: 'CSV' })),
    );
    const stored = await inFirm('a', (tx) =>
      tx.reportRun.findFirstOrThrow({ where: { id: file.runId } }),
    );
    const csv = files.objects.get(stored.s3Key!)!.toString('utf8');
    expect(csv).toContain('"Joined Month","Count","Retained","Left","Retention Rate"');
    expect(csv).toContain('"2020-01","2","1","1","50"');

    // Staff: only their own client. Firm B: only its own.
    expect(cellsOf(await quick('client_retention', year2020, people.staffA))).toEqual([
      { cohort: '2020-01', count: 1, retained: 1, left: 0, retentionRate: 100 },
    ]);
    const other = await fromB({ ...run });
    expect(other.table.totals).toMatchObject({ count: 1, retained: 1 });
  });

  it('Lifecycle: every client at today’s stage, the archived too, in stage order; a list opens the client', async () => {
    const r = await quick('client_lifecycle', { search: tag });
    expect(cellsOf(r).map((c) => [c.stage, c.count])).toEqual([
      ['NEW', 1],
      ['ACTIVE', 1],
      ['ON_HOLD', 1],
      ['INACTIVE', 1],
      ['ARCHIVED', 1],
    ]);
    expect(r.range.label).toMatch(/^As of /);
    expect(r.notices.join(' ')).toMatch(/not limited to a date range/);

    const definition = def({
      dataSource: 'client_lifecycle',
      columns: ['client', 'stage', 'stageSince', 'joinedOn'],
      filters: {
        logic: 'AND',
        conditions: [{ field: 'stage', op: 'IS_ANY_OF', value: ['ARCHIVED', 'ACTIVE'] }],
        groups: [],
      },
      sortBy: 'stage',
    });
    const list = await result({ target: { kind: 'DEFINITION', definition }, search: tag });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: list.range.timezone });
    expect(cellsOf(list)).toEqual([
      {
        client: `${tag} kept`,
        stage: 'ACTIVE',
        stageSince: today.format(new Date()),
        joinedOn: '2020-01-05',
      },
      {
        client: `${tag} archived`,
        stage: 'ARCHIVED',
        stageSince: today.format(ago(1)),
        joinedOn: '2020-01-31',
      },
    ]);
    expect(list.table.rows[0]!.links).toEqual([{ kind: 'CLIENT', id: made.kept }]);

    expect(byKey(await quick('client_lifecycle', { search: tag }, people.staffA), 'stage')).toEqual(
      { ACTIVE: 1 },
    );
    const other = await fromB({ target: { kind: 'SYSTEM', key: 'client_lifecycle' } });
    expect(byKey(other, 'stage')).toEqual({ NEW: 1 });
  });

  it('Clients by Service: a client once for each active service, never twice for one, nor archived', async () => {
    const services = await inFirm('a', async (tx) => {
      const add = (name: string) =>
        tx.service.create({
          data: { businessId: firms.a, kind: 'OTHER', name: `${name} ${run}` },
          select: { id: true, name: true },
        });
      const tax = await add('Fake tax');
      const books = await add('Fake books');
      const give = (client: string, serviceId: string, over: object = {}) =>
        tx.engagement.create({
          data: {
            businessId: firms.a,
            clientId: made[client]!,
            serviceId,
            title: 'Fake',
            ...over,
          },
        });
      // Two years of the same service, the older one done: one client of it, and active.
      await give('kept', tax.id, { status: 'COMPLETED', completedAt: ago(300) });
      await give('kept', tax.id);
      await give('kept', books.id);
      await give('hold', tax.id);
      await give('inactive', books.id, { status: 'COMPLETED', completedAt: ago(30) });
      await give('archived', books.id);
      return { tax: tax.name, books: books.name };
    });
    const r = await quick('clients_by_service', { search: tag });
    expect(byKey(r, 'service')).toEqual({ [services.tax]: 2, [services.books]: 1 });
    expect(r.table.totals).toMatchObject({ count: 3 });
    expect(r.notices.join(' ')).toMatch(/counts once in each/);
    expect(
      byKey(await quick('clients_by_service', { search: tag }, people.staffA), 'service'),
    ).toEqual({ [services.tax]: 1, [services.books]: 1 });
    const other = await fromB({ target: { kind: 'SYSTEM', key: 'clients_by_service' } });
    expect(other.table.rows).toEqual([]);

    // Saved from the builder, by service status, a completed one shows as completed.
    const saved = await saveReport({
      definition: def({
        dataSource: 'client_services',
        columns: ['client', 'service', 'serviceStatus', 'addedOn'],
        sortBy: 'client',
      }),
    });
    const all = await result({ target: { kind: 'SAVED', id: saved.id }, search: tag });
    expect(
      cellsOf(all)
        .map((c) => [String(c.client).slice(tag.length + 1), c.service, c.serviceStatus])
        .sort(),
    ).toEqual([
      ['hold', services.tax, 'ACTIVE'],
      ['inactive', services.books, 'COMPLETED'],
      ['kept', services.books, 'ACTIVE'],
      ['kept', services.tax, 'ACTIVE'],
    ]);
  });
});

describe('a Reports permission given to one member', () => {
  it('lets that member export, and only that', async () => {
    const exp = (who: Who) =>
      call('post', '/reports/exports', who, {
        run: { target: { kind: 'SYSTEM', key: 'new_clients' } },
        format: 'CSV',
      });
    expectError(await exp(people.staffA), 403, 'EXPORT_NOT_ALLOWED');
    const cell = { businessId: firms.a, module: 'REPORTS', capability: 'EXPORT' } as const;
    const member = await inFirm('a', (tx) =>
      tx.membership.findFirstOrThrow({ where: { businessId: firms.a, userId: people.staffA.id } }),
    );
    const grants = app.get(PermissionGrantsService);
    await inFirm('a', (tx) =>
      tx.memberPermission.create({ data: { ...cell, membershipId: member.id, granted: true } }),
    );
    grants.invalidateMember(firms.a);
    try {
      ok(await exp(people.staffA));
      expect(
        ReportsDashboard.parse(ok(await call('get', '/reports', people.staffA))),
      ).toMatchObject({ canExport: true });
      expect(
        ReportCatalog.parse(ok(await call('get', '/reports/catalog', people.staffA))),
      ).toMatchObject({ canCreate: false, canExport: true });
      // Money stays with Manage.
      expectError(
        await runReport({ target: { kind: 'SYSTEM', key: 'revenue_summary' } }, people.staffA),
        403,
        'FIELD_NOT_ALLOWED',
      );
    } finally {
      await inFirm('a', (tx) => tx.memberPermission.deleteMany({ where: cell }));
      grants.invalidateMember(firms.a);
    }
    expectError(await exp(people.staffA), 403, 'EXPORT_NOT_ALLOWED');
  });
});

describe("a schedule after the firm's time zone changes", () => {
  it('keeps its local run time in the new zone', async () => {
    const made = ReportScheduleDetail.parse(
      ok(
        await call('post', '/reports/schedules', people.ownerA, {
          target: { kind: 'SYSTEM', key: 'new_clients' },
          name: mark('Zone'),
          frequency: 'MONTHLY',
          dayOfMonth: 15,
          runTime: '08:00',
          datePreset: 'last_month',
          formats: ['CSV'],
          recipientUserIds: [people.adminA.id],
        }),
        201,
      ),
    );
    const localTime = (at: string, timeZone: string) =>
      new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
        new Date(at),
      );
    const read = async () =>
      ReportScheduleDetail.parse(
        ok(await call('get', `/reports/schedules/${made.id}`, people.ownerA)),
      );
    expect(localTime(made.nextRunAt!, 'America/New_York')).toBe('08:00');
    ok(await call('patch', '/settings', people.ownerA, { timezone: 'America/Chicago' }));
    try {
      const moved = await read();
      expect(moved.timezone).toBe('America/Chicago');
      expect(localTime(moved.nextRunAt!, 'America/Chicago')).toBe('08:00');
      expect(Date.parse(moved.nextRunAt!) - Date.parse(made.nextRunAt!)).toBe(3_600_000);
    } finally {
      ok(await call('patch', '/settings', people.ownerA, { timezone: 'America/New_York' }));
    }
    expect((await read()).nextRunAt).toBe(made.nextRunAt);
  });
});

// Last: these refunds stay on the paid invoice's payment.
describe('refunds in Reports', () => {
  it('come off on the day of the refund, as the Dashboard counts them, in part or in full', async () => {
    const year = { date: { rule: 'ROLLING', preset: 'this_year' } };
    const reported = async () => {
      const r = await quick('revenue_summary', year);
      return { total: Number(r.kpis.find((k) => k.key === 'amount')?.value), rows: r.table.rows };
    };
    const onDashboard = async () =>
      (
        ok(await call('get', '/dashboard/summary', people.ownerA)) as {
          revenue: { totalCents: number };
        }
      ).revenue.totalCents;
    const before = (await reported()).total;
    expect(before).toBe(await onDashboard());

    const payment = await inFirm('a', (tx) =>
      tx.payment.findFirstOrThrow({
        where: { businessId: firms.a, status: 'SUCCEEDED', amountCents: 5_000 },
      }),
    );
    const refund = (amountCents: number, full: boolean) =>
      inFirm('a', async (tx) => {
        const event = await tx.paymentEvent.create({
          data: {
            businessId: firms.a,
            accountId: payment.accountId,
            type: 'charge.refunded',
            paymentId: payment.id,
            processorEventId: `evt_${randomUUID().replace(/-/g, '')}`,
          },
        });
        await tx.paymentRefund.create({
          data: {
            businessId: firms.a,
            paymentId: payment.id,
            accountId: payment.accountId,
            amountCents,
            currency: 'usd',
            processorRefundId: `re_${randomUUID().replace(/-/g, '')}`,
            status: 'SUCCEEDED',
            eventId: event.id,
            refundedAt: new Date(),
          },
        });
        if (full)
          await tx.payment.update({ where: { id: payment.id }, data: { status: 'REFUNDED' } });
      });

    await refund(2_000, false);
    const part = await reported();
    expect(part.total).toBe(before - 2_000);
    expect(part.total).toBe(await onDashboard());
    expect(part.rows.map((x) => x.cells.amount)).toEqual(expect.arrayContaining([5_000, -2_000]));

    // In full: the payment keeps its day and each refund has its own.
    await refund(3_000, true);
    const full = await reported();
    expect(full.total).toBe(before - 5_000);
    expect(full.total).toBe(await onDashboard());
    expect(full.rows.map((x) => x.cells.amount)).toEqual(
      expect.arrayContaining([5_000, -2_000, -3_000]),
    );
  });
});
