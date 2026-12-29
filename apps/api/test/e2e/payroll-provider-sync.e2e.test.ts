// End-to-end: Payroll Review 3 (firmivra-team #92), the rows F01/B03 (provider sync) and
// F09/B02/B03 (completed runs), with QuickBooks Payroll's real adapter against a fake Intuit HTTP
// server (test/fake-intuit.ts). One firm's story, in order: connect, preview, first sync with a
// worker and a run it must not overwrite, matching, a second sync, auto import, corrections, approval and
// one publish, the comparison, expired and revoked access, outages, and who reaches what.
// Synthetic data only; nothing leaves the machine.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createPrismaClient, type Database, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  ConnectIntegrationResult,
  IntegrationSyncPreview,
  PayrollAutoSync,
  PayrollClientWorkspace,
  PayrollProviderComparison,
  PayrollReport,
  PayrollRun,
  PayrollRunPage,
  PayrollSyncResult,
  PayrollWorker,
  PayrollWorkerList,
} from '@firmivra/types';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { z } from 'zod';
import { AppModule } from '../../src/app.module.js';
import { AuditService } from '../../src/audit/audit.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { DATABASE } from '../../src/database/database.module.js';
import { IntegrationSyncJob } from '../../src/integrations/integration-sync.job.js';
import { INTEGRATION_ADAPTERS } from '../../src/integrations/provider-adapter.js';
import { MemorySecretStore, SECRET_STORE } from '../../src/integrations/secret-store.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';
import { quickBooksPayrollAdapters } from '../../src/payroll/quickbooks/quickbooks-payroll.setup.js';
import { REPORT_FILES } from '../../src/reports/report-files.js';
import { FakeIntuit, type FakePayslip } from '../fake-intuit.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `qbp-${key}-${run}@r39.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  otherStaffA: person('other-staff-a'),
  ownerB: person('owner-b'),
};
type Who = { email: string };
const ids = { firmA: '', firmB: '', pc: '', other: '', conn: '' };
const intuit = new FakeIntuit();
const secrets = new MemorySecretStore();
let app: INestApplication;
let owner: ReturnType<typeof createPrismaClient>;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => {
  viewers += 1;
  return `198.56.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
};

async function call(
  method: 'get' | 'post' | 'patch',
  path: string,
  who: Who = people.ownerA,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  let token = tokens.get(who.email);
  if (!token) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/dev/token')
      .set('x-forwarded-for', viewer())
      .send({ email: who.email })
      .expect(200);
    token = (res.body as { token: string }).token;
    tokens.set(who.email, token);
  }
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const expectError = (res: Response, status: number, code: string) =>
  expect(
    [res.status, (res.body as { error?: { code: string } }).error?.code],
    JSON.stringify(res.body),
  ).toEqual([status, code]);
function exact<S extends z.ZodType>(schema: S, res: Response, status = 200): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}
const inFirm = <T>(work: Parameters<typeof runInScope<T>>[2], businessId = ids.firmA) =>
  runInScope(owner, { kind: 'business', businessId }, work);

const pcPath = (rest = '', id = ids.pc) => `/payroll/clients/${id}${rest}`;
const result = async (who?: Who) =>
  exact(PayrollSyncResult, await call('get', pcPath('/sync-result'), who));
const workspace = async () => exact(PayrollClientWorkspace, await call('get', pcPath()));
const workers = async () =>
  exact(PayrollWorkerList, await call('get', pcPath('/workers?pageSize=100'))).items;
const runs = async () =>
  exact(PayrollRunPage, await call('get', pcPath('/runs?pageSize=100'))).items;
const runOn = async (periodStart: string) => {
  const row = (await runs()).find((r) => r.periodStart === periodStart);
  expect(row, periodStart).toBeDefined();
  return exact(PayrollRun, await call('get', `/payroll/runs/${row!.id}`));
};
const connection = () =>
  inFirm((tx) => tx.integrationConnection.findUniqueOrThrow({ where: { id: ids.conn } }));

/** Waits until the connection has nothing queued or running. */
async function idle() {
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    const [open, c] = await Promise.all([
      inFirm((tx) =>
        tx.integrationSyncRun.count({
          where: { connectionId: ids.conn, status: { in: ['QUEUED', 'RUNNING'] } },
        }),
      ),
      connection(),
    ]);
    if (open === 0 && c.status !== 'SYNCING') return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('timed out');
}
async function sync(who: Who = people.staffA) {
  const res = await call('post', pcPath('/sync'), who, {});
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await idle();
  return result();
}

const Y = new Date().getUTCFullYear() - 1;
const d = (monthDay: string) => `${Y}-${monthDay}`;
const P1: [string, string] = [d('03-02'), d('03-15')];
const P2: [string, string] = [d('03-16'), d('03-29')];
const P3: [string, string] = [d('03-30'), d('04-12')];
const P4: [string, string] = [d('04-13'), d('04-26')];
/** Two employees' payslips of one payroll. */
const payroll = (
  sourceId: string,
  period: [string, string],
  payDate: string,
  more: Partial<FakePayslip> = {},
): FakePayslip[] =>
  ['1', '2'].map((employeeId) => ({
    id: `${sourceId}-${employeeId}`,
    sourceId,
    employeeId,
    period,
    payDate,
    regular: 1600,
    hours: 80,
    hoursSource: 'TimeSheet',
    employeeTax: 200,
    employerTax: 122.4,
    deduction: 50,
    employerContribution: 25,
    ...more,
  }));
const changedNow = () => new Date(Date.now() + 1000).toISOString();

async function connect(code = 'good') {
  const start = await call(
    'post',
    '/integrations/providers/quickbooks_payroll/connect',
    undefined,
    {
      environment: 'LIVE',
    },
  );
  const body = ConnectIntegrationResult.parse(start.body);
  if (body.mode !== 'REDIRECT') throw new Error('expected REDIRECT');
  return { url: new URL(body.url), back: () => callback(start, new URL(body.url), code) };
}
async function callback(start: Response, url: URL, code: string) {
  const cookie = (start.headers['set-cookie'] as unknown as string[]).find((c) =>
    c.startsWith('fv_int_state='),
  )!;
  const state = encodeURIComponent(url.searchParams.get('state')!);
  const res = await request(app.getHttpServer())
    .get(`/api/v1/integrations/callback?state=${state}&code=${code}&realmId=${intuit.company.id}`)
    .set('x-forwarded-for', viewer())
    .set('cookie', cookie.split(';')[0]!);
  return String(res.headers.location);
}

beforeAll(async () => {
  await intuit.start();
  owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people))
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `qbp-${key.toLowerCase()}-${run}`;
      ids[key] = (await tx.business.create({ data: { slug, name: slug, status: 'ACTIVE' } })).id;
    }
  });
  for (const [businessId, userId, role] of [
    [ids.firmA, people.ownerA.id, 'OWNER'],
    [ids.firmA, people.staffA.id, 'STAFF'],
    [ids.firmA, people.otherStaffA.id, 'STAFF'],
    [ids.firmB, people.ownerB.id, 'OWNER'],
  ] as const)
    await inFirm(
      (tx) => tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
      businessId,
    );
  await inFirm((tx) =>
    tx.service.create({
      data: {
        businessId: ids.firmA,
        kind: 'PAYROLL',
        name: `Fake payroll ${run}`,
        status: 'ACTIVE',
      },
    }),
  );

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const files = new Map<string, Buffer>();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(SECRET_STORE)
    .useValue(secrets)
    .overrideProvider(INTEGRATION_ADAPTERS)
    .useFactory({
      inject: [DATABASE, AuditService],
      factory: (database: Database, audit: AuditService) =>
        quickBooksPayrollAdapters(
          {
            QUICKBOOKS_PAYROLL_CLIENT_ID: 'fake-client-id',
            QUICKBOOKS_PAYROLL_CLIENT_SECRET: 'fake-client-secret',
          },
          intuit.http,
          database,
          audit,
          secrets,
        ),
    })
    .overrideProvider(REPORT_FILES)
    .useValue({
      put: (key: string, bytes: Buffer) => {
        files.set(key, bytes);
        return Promise.resolve();
      },
      presignDownload: () => Promise.resolve('memory:fake'),
      remove: (key: string) => Promise.resolve(void files.delete(key)),
    })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: () => Promise.resolve({ providerMessageId: 'fake-message' }) })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  for (const key of ['pc', 'other'] as const) {
    const client = await inFirm((tx) =>
      tx.client.create({
        data: {
          businessId: ids.firmA,
          displayName: `Fake ${key} ${run}`,
          assignedUserId: people.staffA.id,
        },
      }),
    );
    ids[key] = exact(
      PayrollClientWorkspace,
      await call('post', '/payroll/clients', undefined, {
        clientId: client.id,
        frequency: 'BIWEEKLY',
        // The client chose QuickBooks Payroll before the firm connected it.
        ...(key === 'pc' ? { providerKey: 'quickbooks_payroll' } : {}),
      }),
      201,
    ).id;
  }
  intuit.employees = [
    { id: '1', firstName: 'Fake', lastName: 'Baker', jobTitle: 'Baker' },
    { id: '2', firstName: 'Fake', lastName: 'Cashier', detailedStatus: 'Paid Leave' },
  ];
  intuit.payslips = [
    ...payroll('100', P1, d('03-20')),
    ...payroll('101', P2, d('04-03'), { overtime: 60, bonus: 100 }),
    // Still a draft at QuickBooks.
    ...payroll('102', P3, d('04-17'), { approved: null }),
  ];
}, 120_000);
afterAll(async () => {
  await app?.close();
  await owner?.$disconnect();
  await intuit.stop();
});
beforeEach(() => {
  intuit.fail = null;
});

describe('connecting', () => {
  it('asks Intuit for read scopes only and connects the company, importing nothing', async () => {
    const refused = await connect('bad');
    expect(refused.url.origin + refused.url.pathname).toBe(
      'https://appcenter.intuit.com/connect/oauth2',
    );
    expect(refused.url.searchParams.get('scope')).toBe(
      'qb.company.read qb.employee.read qb.payroll.compensation.read',
    );
    expect(refused.url.toString()).not.toContain('fake-client-secret');
    expect(await refused.back()).toMatch(/result=failed$/);

    expect(await (await connect()).back()).toMatch(/quickbooks_payroll\/setup\?result=connected$/);
    const c = await inFirm((tx) =>
      tx.integrationConnection.findFirstOrThrow({ where: { provider: 'quickbooks_payroll' } }),
    );
    ids.conn = c.id;
    expect(c).toMatchObject({
      status: 'CONNECTED',
      accountLabel: 'Fake Bakery LLC',
      accountIdLast4: '1234',
      syncMode: 'MANUAL',
      entities: ['payroll'],
    });
    // The client that chose the provider earlier is on the connection now.
    expect((await workspace()).provider).toMatchObject({
      connected: true,
      syncable: true,
      connectionId: ids.conn,
    });
    expect(await workers()).toEqual([]);
    expect(await runs()).toEqual([]);
    const detail = await call('get', `/integrations/connections/${ids.conn}`);
    expect(JSON.stringify(detail.body)).not.toMatch(/fake-(access|refresh)|9130350000001234/);
  });

  it('the connection test reads the company, the employees and the payrolls', async () => {
    const good = await call('post', `/integrations/connections/${ids.conn}/test`, undefined, {});
    expect((good.body as { ok: boolean }).ok, JSON.stringify(good.body)).toBe(true);
    intuit.fail = { code: 'AUTHORIZATION_ERROR' };
    const denied = await call('post', `/integrations/connections/${ids.conn}/test`, undefined, {});
    expect(denied.body).toMatchObject({ ok: false });
    expect(await connection()).toMatchObject({
      status: 'NEEDS_ATTENTION',
      statusReason: 'permission_missing',
    });
    intuit.fail = null;
    await call('post', `/integrations/connections/${ids.conn}/test`, undefined, {});
    expect((await connection()).status).toBe('CONNECTED');
  });
});

describe('the first sync', () => {
  const handWorker = { id: '' };
  const handRun = { id: '' };

  it('the preview counts what it would do and writes nothing', async () => {
    // Staff already keep this person, and a run of the second period with other figures.
    handWorker.id = exact(
      PayrollWorker,
      await call('post', pcPath('/workers'), people.staffA, {
        displayName: 'fake  BAKER',
        workerType: 'PART_TIME',
        payType: 'HOURLY',
        rateCents: 2000,
      }),
      201,
    ).id;
    handRun.id = exact(
      PayrollRun,
      await call('post', pcPath('/runs'), people.staffA, {
        periodStart: P2[0],
        periodEnd: P2[1],
        payDate: d('04-03'),
      }),
      201,
    ).id;
    const before = await inFirm((tx) => tx.integrationSyncRun.count());
    const preview = exact(
      IntegrationSyncPreview,
      await call('get', `/integrations/connections/${ids.conn}/preview`),
    );
    // Adds: the cashier and the first payroll. The baker and the second period are staff's.
    expect(preview.totals).toEqual({ adds: 2, updates: 0, skips: 0, duplicates: 2 });
    expect(await inFirm((tx) => tx.integrationSyncRun.count())).toBe(before);
    expect(await workers()).toHaveLength(1);
    expect(await runs()).toHaveLength(1);
  });

  it('brings in what is new, overwrites nothing and says what it could not place', async () => {
    const after = await sync();
    expect(after).toMatchObject({
      linked: true,
      linkedToAnother: false,
      lastSync: { status: 'PARTIAL', manual: true, records: 4, failed: 3, message: null },
    });
    expect(after.problems.map((p) => [p.kind, p.providerId, p.canMatch])).toEqual([
      ['WORKER', '1', true],
      // Its baker is not placed yet, so the payroll waits rather than coming in one worker short.
      ['RUN', '100', false],
      ['RUN', '101', false],
    ]);
    expect(after.problems[0]!.worker).toEqual({ id: handWorker.id, displayName: 'fake  BAKER' });
    expect(after.problems[2]!.run?.id).toBe(handRun.id);

    const cashier = (await workers()).find((w) => w.source === 'provider')!;
    expect(cashier).toMatchObject({
      displayName: 'Fake Cashier',
      status: 'ON_LEAVE',
      startedOn: '2024-06-01',
      payType: null,
      rateCents: null,
    });
    expect(cashier.lastChangeNote).toContain('Check the worker type');
    const mine = (await workers()).find((w) => w.id === handWorker.id)!;
    expect(mine).toMatchObject({ source: 'manual', rateCents: 2000, workerType: 'PART_TIME' });
    expect(exact(PayrollRun, await call('get', `/payroll/runs/${handRun.id}`))).toMatchObject({
      source: 'manual',
      status: 'IN_PROGRESS',
      figures: { grossCents: null, confirmed: false },
    });
    const w = await workspace();
    expect(w.lastSyncedAt).not.toBeNull();
    expect(w.employeeCount).toBe(2);
    expect(w.lastRunOn).toBeNull();
  });

  it('auto-sync turned on after it is scheduled, though some records wait for staff', async () => {
    const autoSync = async (on: boolean) =>
      exact(
        PayrollAutoSync,
        await call('patch', `/payroll/connections/${ids.conn}/auto-sync`, undefined, {
          autoSync: on,
        }),
      );
    await autoSync(true);
    expect((await workspace()).provider).toMatchObject({ autoSync: true, autoSyncScheduled: true });
    await autoSync(false);
    expect((await workspace()).provider).toMatchObject({ autoSyncScheduled: false });
  });

  it('a worker is matched only to the one the sync named, by someone who reaches the client', async () => {
    const path = pcPath(`/workers/${handWorker.id}/match`);
    expectError(
      await call('post', path, people.otherStaffA, { providerId: '1' }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', path, people.staffA, { providerId: '2' }),
      409,
      'WORKER_NOT_MATCHABLE',
    );
    const matched = exact(
      PayrollWorker,
      await call('post', path, people.staffA, { providerId: '1' }),
    );
    expect(matched).toMatchObject({ id: handWorker.id, source: 'provider' });
    // Read again before the next sync, they are no longer offered to be matched.
    const settled = (await result()).problems.find((p) => p.worker?.id === handWorker.id);
    expect(settled).toMatchObject({ canMatch: false });
    expect(settled?.message).toMatch(/^This worker is matched/);
  });

  it('retrying the failed records brings in the ones now settled, and only those', async () => {
    const last = (await result()).lastSync!;
    const asked = intuit.requests.length;
    const retried = await call(
      'post',
      `/integrations/connections/${ids.conn}/history/${last.runId}/retry`,
      undefined,
      {},
    );
    expect(retried.status, JSON.stringify(retried.body)).toBe(200);
    await idle();
    const filters = intuit.requests
      .slice(asked)
      .map((r) => JSON.stringify(r.variables?.['filter'] ?? null));
    expect(filters.some((f) => f.includes('"sourceIds":["100","101"]'))).toBe(true);

    const after = await result();
    expect(after.lastSync).toMatchObject({ status: 'PARTIAL', records: 3, failed: 1 });
    expect(after.problems.map((p) => p.providerId)).toEqual(['101']);
    // The matched worker follows QuickBooks; what staff set and QuickBooks doesn't give stays.
    expect((await workers()).find((w) => w.id === handWorker.id)).toMatchObject({
      displayName: 'Fake Baker',
      jobTitle: 'Baker',
      rateCents: 2000,
      workerType: 'PART_TIME',
    });
    expect(await workers()).toHaveLength(2);
  });

  it("the imported run holds the provider's confirmed figures and where the hours came from", async () => {
    const imported = await runOn(P1[0]);
    expect(imported).toMatchObject({
      source: 'provider',
      status: 'READY_FOR_REVIEW',
      frequency: 'BIWEEKLY',
      payDate: d('03-20'),
      providerStatus: 'approved',
      providerConfirmation: null,
      approvedBy: null,
      figures: {
        employeeCount: 2,
        regularPayCents: 320_000,
        overtimePayCents: 0,
        otherEarningsCents: 0,
        grossCents: 320_000,
        employeeTaxesCents: 40_000,
        deductionsCents: 10_000,
        netCents: 270_000,
        employerTaxesCents: 24_480,
        employerBenefitsCents: 5_000,
        employerCostsCents: 29_480,
        totalCostCents: 349_480,
        confirmed: true,
      },
    });
    const lines = await call('get', `/payroll/runs/${imported.id}/lines`);
    for (const l of (lines.body as { items: { hours: number; note: string }[] }).items)
      expect([l.hours, l.note]).toEqual([80, 'Hours source: TimeSheet']);
  });

  it('a second sync adds nothing twice, and keeps saying what is still open', async () => {
    const counts = [(await workers()).length, (await runs()).length];
    const after = await sync();
    expect(after.lastSync).toMatchObject({ status: 'PARTIAL', failed: 1 });
    expect(after.problems.map((p) => p.providerId)).toEqual(['101']);
    expect([(await workers()).length, (await runs()).length]).toEqual(counts);
    const actions = await inFirm((tx) =>
      tx.integrationSyncRecord.findMany({
        where: { runId: after.lastSync!.runId, status: 'SUCCEEDED' },
        select: { action: true },
      }),
    );
    expect(actions.every((a) => a.action === 'SKIP')).toBe(true);
  });

  it('a run staff sent to the provider is confirmed when QuickBooks says the same', async () => {
    const list = await workers();
    const path = `/payroll/runs/${handRun.id}`;
    const saved = await request(app.getHttpServer())
      .put(`/api/v1/business${path}/lines`)
      .set('x-business-id', ids.firmA)
      .set('x-forwarded-for', viewer())
      .set('authorization', `Bearer ${tokens.get(people.staffA.email)}`)
      .send({
        lines: list.map((w) => ({
          workerId: w.id,
          hours: 82,
          regularPayCents: 160_000,
          overtimePayCents: 6_000,
          otherEarningsCents: 10_000,
          deductionsCents: 5_000,
        })),
      });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    // Same figures, but not sent yet: still staff's draft, so still theirs to settle.
    expect((await sync()).problems.map((p) => p.providerId)).toEqual(['101']);
    exact(PayrollRun, await call('post', `${path}/ready`, people.staffA, {}));
    exact(PayrollRun, await call('post', `${path}/approve`, undefined, {}));
    exact(
      PayrollRun,
      await call('post', `${path}/submit`, undefined, { providerConfirmation: 'FAKE-1' }),
    );
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED', failed: 0 });
    expect(exact(PayrollRun, await call('get', path))).toMatchObject({
      source: 'manual',
      status: 'COMPLETED',
      providerConfirmation: 'FAKE-1',
      // What staff left empty (the taxes) is QuickBooks' now.
      figures: {
        grossCents: 352_000,
        employeeTaxesCents: 40_000,
        netCents: 302_000,
        confirmed: true,
      },
    });
    // And it stays settled.
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED', failed: 0 });
  });
});

describe('completed runs', () => {
  it('auto-sync imports a payroll once it is approved at QuickBooks, reading only what changed', async () => {
    exact(
      PayrollAutoSync,
      await call('patch', `/payroll/connections/${ids.conn}/auto-sync`, undefined, {
        autoSync: true,
      }),
    );
    intuit.payslips = intuit.payslips.map((p) =>
      p.sourceId === '102'
        ? { ...p, approved: `${p.payDate}T09:00:00Z`, modified: changedNow() }
        : p,
    );
    const asked = intuit.requests.length;
    const job = app.get(IntegrationSyncJob);
    const due = new Date(Date.now() + 2 * 86_400_000);
    expect(await job.run({ now: due, businessIds: [ids.firmA], wait: true })).toEqual({
      skipped: false,
      queued: 1,
    });
    expect((await result()).lastSync).toMatchObject({ manual: false, status: 'SUCCEEDED' });
    expect(await runOn(P3[0])).toMatchObject({ source: 'provider', status: 'READY_FOR_REVIEW' });
    const read = intuit.requests.slice(asked).map((r) => r.variables?.['filter'] as object);
    expect(read).toContainEqual({ sourceIds: ['102'] });
    expect((await workspace()).lastRunOn).toBe(d('04-17'));
  });

  it("QuickBooks' correction replaces a run nobody has approved yet, and says so", async () => {
    intuit.payslips = intuit.payslips.map((p) =>
      p.id === '102-1' ? { ...p, regular: 1700, modified: changedNow() } : p,
    );
    await sync();
    expect(await runOn(P3[0])).toMatchObject({
      status: 'READY_FOR_REVIEW',
      reopenReason: 'QuickBooks Payroll corrected this payroll',
      lineCounts: { total: 2 },
      figures: { grossCents: 330_000, confirmed: true },
    });
  });

  it('a net that does not add up is left empty with a warning, never a wrong number', async () => {
    intuit.payslips.push(
      ...payroll('103', P4, d('05-01'), { reimbursement: 30, modified: changedNow() }),
    );
    await sync();
    const imported = await runOn(P4[0]);
    expect(imported.figures).toMatchObject({
      grossCents: 320_000,
      netCents: null,
      confirmed: true,
    });
    expect(imported.issueCounts.warning).toBe(1);
  });

  it('staff cannot approve it; an Owner does, which completes it, and it is published once', async () => {
    const { id } = await runOn(P1[0]);
    expectError(
      await call('post', `/payroll/runs/${id}/approve`, people.staffA, {}),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', `/payroll/runs/${id}/report`, people.staffA, {}),
      409,
      'RUN_NOT_CONFIRMED',
    );
    const done = exact(
      PayrollRun,
      await call('post', `/payroll/runs/${id}/approve`, undefined, {}),
    );
    expect(done).toMatchObject({
      status: 'COMPLETED',
      approvedBy: { userId: people.ownerA.id },
      submittedBy: null,
      figures: { confirmed: true, grossCents: 320_000 },
    });
    const report = exact(
      PayrollReport,
      await call('post', `/payroll/runs/${id}/report`, people.staffA, {}),
      201,
    );
    const csv = await call('get', `/payroll/reports/${report.id}/export`, people.staffA);
    expect(csv.text).toContain('3200.00');
    const publish = () => call('post', `/payroll/reports/${report.id}/publish`, people.staffA, {});
    expect((await publish()).status).toBe(200);
    expectError(await publish(), 409, 'REPORT_PUBLISHED');
  });

  it('a completed run never changes: a later correction is reported', async () => {
    intuit.payslips = intuit.payslips.map((p) =>
      p.id === '100-1' ? { ...p, regular: 1650, modified: changedNow() } : p,
    );
    const after = await sync();
    expect(after.problems.map((p) => [p.kind, p.providerId])).toEqual([['RUN', '100']]);
    expect((await runOn(P1[0])).figures.grossCents).toBe(320_000);
  });

  it('the comparison shows each difference and the year totals, and saves nothing', async () => {
    const year = `?payFrom=${d('01-01')}&payTo=${d('12-31')}`;
    const audits = await inFirm((tx) => tx.payrollRun.findMany({ select: { updatedAt: true } }));
    const c = exact(
      PayrollProviderComparison,
      await call('get', pcPath(`/provider-comparison${year}`), people.staffA),
    );
    expect(c).toMatchObject({ provider: 'QuickBooks Payroll', matches: false, unreadable: 0 });
    expect(c.runs.map((r) => r.result)).toEqual(['DIFFERENT', 'MATCH', 'MATCH', 'MATCH']);
    expect(c.runs[0]!.differences).toEqual([
      { figure: 'grossCents', firmivraCents: 320_000, providerCents: 325_000 },
      { figure: 'netCents', firmivraCents: 270_000, providerCents: 275_000 },
    ]);
    expect(c.totals[0]).toEqual({
      figure: 'grossCents',
      firmivraCents: 320_000 + 352_000 + 330_000 + 320_000,
      providerCents: 325_000 + 352_000 + 330_000 + 320_000,
    });
    // One run has no net pay, so neither side shows a net total.
    expect(c.totals[3]).toEqual({ figure: 'netCents', firmivraCents: null, providerCents: null });
    expect(await inFirm((tx) => tx.payrollRun.findMany({ select: { updatedAt: true } }))).toEqual(
      audits,
    );
    const one = exact(
      PayrollProviderComparison,
      await call('get', pcPath(`/provider-comparison?payFrom=${d('04-03')}&payTo=${d('04-03')}`)),
    );
    expect(one).toMatchObject({ matches: true, runs: [{ result: 'MATCH' }] });
    expectError(
      await call('get', pcPath(`/provider-comparison?payFrom=${d('01-01')}&payTo=${Y + 2}-01-01`)),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('a payroll that cannot be read is reported and never comes in half', async () => {
    intuit.payslips = [
      ...intuit.payslips.map((p) => (p.id === '100-1' ? { ...p, regular: 1600 } : p)),
      ...payroll('104', [d('04-27'), d('05-10')], d('05-15'), { modified: changedNow() }).map(
        (p, i) => ({ ...p, broken: i === 0 }),
      ),
    ];
    const after = await sync();
    expect(after.problems).toMatchObject([{ kind: 'RUN', providerId: '104', run: null }]);
    expect((await runs()).some((r) => r.payDate === d('05-15'))).toBe(false);
    intuit.payslips = intuit.payslips.map((p) => ({ ...p, broken: false }));
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED' });
    expect((await runs()).some((r) => r.payDate === d('05-15'))).toBe(true);
  });
});

describe('when Intuit does not answer', () => {
  it.each([
    [{ status: 503 }, 'provider_outage', 'CONNECTED'],
    [{ status: 429 }, 'rate_limited', 'CONNECTED'],
    [{ code: 'SERVICE_UNAVAILABLE' }, 'provider_outage', 'CONNECTED'],
  ])('%o fails the sync, writes nothing and recovers', async (fail, code, status) => {
    intuit.payslips = intuit.payslips.filter((p) => p.sourceId !== '105');
    intuit.payslips.push(
      ...payroll('105', [d('05-11'), d('05-24')], d('05-29'), { modified: changedNow() }),
    );
    const before = await workspace();
    // The employees arrive, then the payrolls don't: still nothing is written.
    intuit.fail = { ...fail, after: 1 };
    const failed = await sync();
    expect(failed.lastSync).toMatchObject({ status: 'FAILED', records: 0 });
    expect(failed.lastSync!.message).toBeTruthy();
    expect(JSON.stringify(failed)).not.toContain('fake detail');
    const row = await inFirm((tx) =>
      tx.integrationSyncRun.findUniqueOrThrow({ where: { id: failed.lastSync!.runId } }),
    );
    expect(row.errorCode).toBe(code);
    expect((await connection()).status).toBe(status);
    expect((await workspace()).lastSyncedAt).toBe(before.lastSyncedAt);
    intuit.fail = null;
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED' });
  });

  it('an ended access token is renewed without anyone, and the new refresh token is kept', async () => {
    const before = intuit.refreshes;
    intuit.expireAccess();
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED' });
    expect(intuit.refreshes).toBe(before + 1);
    expect([...secrets.values.values()].join()).toContain(`fake-refresh-`);
    // The kept one works: a second renewal succeeds too.
    intuit.expireAccess();
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED' });
    expect(intuit.refreshes).toBe(before + 2);
  });

  it('access taken back at QuickBooks stops the sync until someone reconnects', async () => {
    intuit.revokeAccess();
    const failed = await sync();
    expect(failed.lastSync).toMatchObject({ status: 'FAILED' });
    expect(await connection()).toMatchObject({
      status: 'NEEDS_ATTENTION',
      statusReason: 'authorization_expired',
      nextSyncAt: null,
    });
    expectError(
      await call('post', pcPath('/sync'), people.staffA, {}),
      409,
      'PROVIDER_NOT_CONNECTED',
    );
    const start = await call(
      'post',
      `/integrations/connections/${ids.conn}/reconnect`,
      undefined,
      {},
    );
    const body = ConnectIntegrationResult.parse(start.body);
    if (body.mode !== 'REDIRECT') throw new Error('expected REDIRECT');
    expect(await callback(start, new URL(body.url), 'good')).toMatch(/result=connected$/);
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED', failed: 0 });
  });
});

describe('who reaches what', () => {
  it('Staff reach only their assigned clients; another firm reaches none of it', async () => {
    const year = `?payFrom=${d('01-01')}&payTo=${d('12-31')}`;
    for (const path of [pcPath('/sync-result'), pcPath(`/provider-comparison${year}`)]) {
      expectError(await call('get', path, people.otherStaffA), 404, 'NOT_FOUND');
      expectError(await call('get', path, people.ownerB, undefined, ids.firmB), 404, 'NOT_FOUND');
    }
    expectError(await call('post', pcPath('/sync'), people.otherStaffA, {}), 404, 'NOT_FOUND');
    expectError(
      await call('post', pcPath('/sync'), people.ownerB, {}, ids.firmB),
      404,
      'NOT_FOUND',
    );
    // Employer or client firm, the connection itself is the managers' to change.
    expectError(
      await call('post', `/integrations/connections/${ids.conn}/disconnect`, people.staffA, {
        confirm: true,
      }),
      403,
      'FORBIDDEN',
    );
  });

  it("one company is one payroll client's: another client on the connection gets none of it", async () => {
    exact(
      PayrollClientWorkspace,
      await call('patch', pcPath('', ids.other), undefined, { providerKey: 'quickbooks_payroll' }),
    );
    expectError(
      await call('post', pcPath('/sync', ids.other), undefined, {}),
      409,
      'PROVIDER_COMPANY_IN_USE',
    );
    expect(exact(PayrollSyncResult, await call('get', pcPath('/sync-result', ids.other)))).toEqual({
      linked: false,
      linkedToAnother: true,
      lastSync: null,
      problems: [],
    });
    // The scheduled sync still knows whose company it is.
    const others = () =>
      inFirm((tx) => tx.payrollRun.count({ where: { payrollClientId: ids.other } }));
    expect((await sync()).lastSync).toMatchObject({ status: 'SUCCEEDED' });
    expect(await others()).toBe(0);
  });

  it('a different company behind the connection is refused, not mixed in', async () => {
    const real = intuit.company;
    intuit.company = { id: '9130350000009999', name: 'Fake Other LLC' };
    const start = await call(
      'post',
      `/integrations/connections/${ids.conn}/reconnect`,
      undefined,
      {},
    );
    const body = ConnectIntegrationResult.parse(start.body);
    if (body.mode !== 'REDIRECT') throw new Error('expected REDIRECT');
    await callback(start, new URL(body.url), 'good');
    const preview = await call('get', `/integrations/connections/${ids.conn}/preview`);
    expectError(preview, 409, 'INVALID_CONFIGURATION');
    expect(JSON.stringify(preview.body)).toContain('not matched to one payroll client');
    const counts = [(await workers()).length, (await runs()).length];
    const failed = await sync();
    expect(failed.lastSync).toMatchObject({
      status: 'FAILED',
      message: 'This company is not matched to one payroll client',
    });
    expect([(await workers()).length, (await runs()).length]).toEqual(counts);
    intuit.company = real;
  });

  it('nothing is imported while the service is on hold', async () => {
    const start = await call(
      'post',
      `/integrations/connections/${ids.conn}/reconnect`,
      undefined,
      {},
    );
    const body = ConnectIntegrationResult.parse(start.body);
    if (body.mode !== 'REDIRECT') throw new Error('expected REDIRECT');
    await callback(start, new URL(body.url), 'good');
    expect((await call('post', pcPath('/pause'), undefined, {})).status).toBe(200);
    intuit.payslips.push(
      ...payroll('106', [d('05-25'), d('06-07')], d('06-12'), { modified: changedNow() }),
    );
    const before = (await runs()).length;
    // The preview says so too: a sync now would bring nothing.
    const preview = await call('get', `/integrations/connections/${ids.conn}/preview`);
    expect(exact(IntegrationSyncPreview, preview).totals).toEqual({
      adds: 0,
      updates: 0,
      skips: 0,
      duplicates: 0,
    });
    await sync();
    expect((await runs()).length).toBe(before);
    expect((await call('post', pcPath('/resume'), undefined, {})).status).toBe(200);
    await sync();
    expect((await runs()).length).toBe(before + 1);
  });

  it('disconnecting ends the access at Intuit and keeps what was imported', async () => {
    const before = (await runs()).length;
    const res = await call('post', `/integrations/connections/${ids.conn}/disconnect`, undefined, {
      confirm: true,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(intuit.requests.at(-1)!.path).toContain('/tokens/revoke');
    expect(secrets.values.size).toBe(0);
    expect((await runs()).length).toBe(before);
    expectError(await call('post', pcPath('/sync'), undefined, {}), 409, 'PROVIDER_NOT_CONNECTED');
  });

  it('asks Intuit for no private detail, and the audit trail holds ids only', async () => {
    const queries = intuit.requests.map((r) => r.query ?? '').join('\n');
    expect(queries).not.toMatch(/taxIdentifier|birthDate|contactInfo|bank|governmentId|gender/i);
    expect(queries).not.toMatch(/\bmutation\b/);
    const rows = await inFirm((tx) =>
      tx.auditLog.findMany({
        where: {
          action: {
            in: [
              'payroll.worker.imported',
              'payroll.worker.import_updated',
              'payroll.worker.matched',
              'payroll.run.imported',
              'payroll.run.import_updated',
              'payroll.run.provider_confirmed',
              'payroll.client.provider_imported',
              'payroll.client.provider_compared',
            ],
          },
        },
      }),
    );
    expect(new Set(rows.map((r) => r.action)).size).toBe(8);
    expect(JSON.stringify(rows.map((r) => r.metadata))).not.toMatch(
      /Baker|Cashier|Bakery|320000|3200|fake-(access|refresh)|9130350000001234/,
    );
  });
});
