// Integrations Review 3 (R11): a sync keeps one result per record, and Retry failed records sends
// only the failed ones again. What went through is never sent twice, two clicks start one retry, a
// disconnected connection stays disconnected, and a provider that cannot retry says so. The
// provider is a fake adapter; synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { IntegrationSyncRun, IntegrationSyncRunDetail } from '@firmivra/types';
import request, { type Response } from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { IntegrationsService } from '../../src/integrations/integrations.service.js';
import {
  AdapterError,
  INTEGRATION_ADAPTERS,
  type AdapterRecordResult,
  type AdapterRetryRecord,
  type AdapterRetryResult,
  type ProviderAdapter,
} from '../../src/integrations/provider-adapter.js';

const added = (externalId: string): AdapterRecordResult => ({ externalId, action: 'ADD' });
const failed = (
  externalId: string,
  errorCode: AdapterRecordResult['errorCode'] = 'record_invalid',
): AdapterRecordResult => ({ externalId, action: 'ADD', errorCode });

// What the fake provider does, set per test.
const fake = {
  results: [] as AdapterRecordResult[] | null,
  answer: (records: AdapterRetryRecord[]): AdapterRetryResult[] =>
    records.map((r) => ({ recordId: r.id, action: r.action })),
  gate: null as Promise<void> | null,
  error: null as AdapterError | null,
  retried: [] as (string | null)[][],
};
const quickbooks: ProviderAdapter = {
  provider: 'quickbooks',
  test: () => Promise.resolve([{ key: 'API', ok: true }]),
  sync: () =>
    Promise.resolve(
      fake.results ? { records: 0, failed: 0, results: fake.results } : { records: 5, failed: 2 },
    ),
  retry: async ({ records }) => {
    fake.retried.push(records.map((r) => r.externalId));
    if (fake.gate) await fake.gate;
    if (fake.error) throw fake.error;
    return { results: fake.answer(records) };
  },
};
let release = () => {};
/** Holds each retry at the provider until released; a failed test releases it too (afterEach). */
const holdRetries = () => {
  fake.gate = new Promise<void>((r) => (release = r));
  return release;
};
/** A provider that syncs but cannot send single records again. */
const xero: ProviderAdapter = { provider: 'xero', test: quickbooks.test, sync: quickbooks.sync! };

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r11-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
let conn = '';
let app: INestApplication;
let owner: ReturnType<typeof createPrismaClient>;
const tokens = new Map<string, string>();

const inFirm = <T>(firm: 'a' | 'b', work: Parameters<typeof runInScope<T>>[2]) =>
  runInScope(owner, { kind: 'business', businessId: firms[firm] }, work);

async function call(
  method: 'get' | 'post',
  path: string,
  who: Who = people.ownerA,
  firm: 'a' | 'b' = 'a',
  body?: object,
): Promise<Response> {
  let token = tokens.get(who.email);
  if (!token) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/dev/token')
      .send({ email: who.email })
      .expect(200);
    token = (res.body as { token: string }).token;
    tokens.set(who.email, token);
  }
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/integrations/connections/${path}`)
    .set('x-business-id', firms[firm])
    .set('authorization', `Bearer ${token}`);
  return body ? req.send(body) : req;
}
const expectError = (res: Response, status: number, code: string) =>
  expect(
    [res.status, (res.body as { error?: { code: string } }).error?.code],
    JSON.stringify(res.body),
  ).toEqual([status, code]);
const ok = (res: Response): unknown => {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
};
const started = (res: Response) => IntegrationSyncRun.parse(ok(res)).id;

const detailOf = async (runId: string, id = conn) =>
  IntegrationSyncRunDetail.parse(ok(await call('get', `${id}/history/${runId}`)));
const connectionRow = (id = conn) =>
  inFirm('a', (tx) => tx.integrationConnection.findUniqueOrThrow({ where: { id } }));
/** The run once it is over and its connection is free again. */
async function finished(runId: string, id = conn) {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    const [row, c] = await Promise.all([
      inFirm('a', (tx) => tx.integrationSyncRun.findUniqueOrThrow({ where: { id: runId } })),
      connectionRow(id),
    ]);
    if (row.finishedAt && c.status !== 'SYNCING') return detailOf(runId, id);
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('timed out');
}
const syncOf = async (results: AdapterRecordResult[] | null, id = conn) => {
  fake.results = results;
  return finished(started(await call('post', `${id}/sync`, people.ownerA, 'a', {})), id);
};
const retry = (runId: string, who?: Who, firm?: 'a' | 'b', id = conn) =>
  call('post', `${id}/history/${runId}/retry`, who, firm);
const recordsOf = (runId: string) =>
  inFirm('a', (tx) =>
    tx.integrationSyncRecord.findMany({ where: { runId }, orderBy: { externalId: 'asc' } }),
  );
const newConnection = (provider: string, environment: 'LIVE' | 'TEST' = 'LIVE') =>
  inFirm('a', (tx) =>
    tx.integrationConnection.create({
      data: {
        businessId: firms.a,
        provider,
        environment,
        entities: ['invoices'],
        direction: 'EXPORT',
        syncMode: 'AUTO',
        syncEveryMinutes: 60,
      },
      select: { id: true },
    }),
  ).then((c) => c.id);

beforeAll(async () => {
  owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people))
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    for (const key of ['a', 'b'] as const) {
      const slug = `r11-${key}-${run}`;
      firms[key] = (
        await tx.business.create({ data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' } })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', people.ownerA.id, 'OWNER'],
    ['a', people.staffA.id, 'STAFF'],
    ['b', people.ownerB.id, 'OWNER'],
  ] as const)
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  conn = await newConnection('quickbooks');

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(INTEGRATION_ADAPTERS)
    .useValue([quickbooks, xero])
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});
afterAll(async () => {
  await app?.close();
  await owner?.$disconnect();
});
beforeEach(() => {
  Object.assign(fake, {
    gate: null,
    error: null,
    retried: [],
    answer: (records: AdapterRetryRecord[]) =>
      records.map((r) => ({ recordId: r.id, action: r.action })),
  });
});

afterEach(() => release());

describe('one result per record', () => {
  it('a sync saves a row for each record, and its counts are theirs', async () => {
    const localId = randomUUID();
    const done = await syncOf([
      added('A-1'),
      { externalId: 'A-2', localId, action: 'SKIP' },
      failed('A-3'),
      failed('A-4', 'record_missing'),
      failed('A-5'),
    ]);
    expect(done).toMatchObject({
      status: 'PARTIAL',
      recordCount: 5,
      failedCount: 3,
      failures: [
        { message: 'The provider did not accept this record', count: 2 },
        { message: 'The record no longer exists on the other side', count: 1 },
      ],
      retry: { state: 'AVAILABLE', records: 3 },
      retryOfRunId: null,
    });
    const rows = await recordsOf(done.id);
    expect(rows.map((r) => [r.externalId, r.action, r.status, r.errorCode])).toEqual([
      ['A-1', 'ADD', 'SUCCEEDED', null],
      ['A-2', 'SKIP', 'SUCCEEDED', null],
      ['A-3', 'ADD', 'FAILED', 'record_invalid'],
      ['A-4', 'ADD', 'FAILED', 'record_missing'],
      ['A-5', 'ADD', 'FAILED', 'record_invalid'],
    ]);
    expect(rows[1]!.localId).toBe(localId);
    expect(rows.every((r) => r.entity === 'invoices' && r.connectionId === conn)).toBe(true);
  });

  it("keeps no provider text: an unknown code is ours, and an id that isn't one is left out", async () => {
    const done = await syncOf([
      failed('B-1', 'Pat Example owes 12' as never),
      failed('Pat Example, 12 Main St'),
    ]);
    expect(done).toMatchObject({ recordCount: 2, failedCount: 2 });
    const rows = await recordsOf(done.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      externalId: 'B-1',
      errorCode: 'sync_failed',
      errorMessage: 'This record could not be synced',
    });
    expect(done.retry).toEqual({ state: 'AVAILABLE', records: 1 });
  });
});

describe('Retry failed records', () => {
  it('sends only the failed ones, in a new run; what still fails is retried from there', async () => {
    const source = await syncOf([added('C-1'), failed('C-2'), failed('C-3')]);
    const before = await connectionRow();
    fake.answer = (records) =>
      records.map((r) => ({
        recordId: r.id,
        action: r.action,
        ...(r.externalId === 'C-3' ? { errorCode: 'record_conflict' as const } : {}),
      }));
    const first = await finished(started(await retry(source.id)));
    expect(fake.retried).toEqual([['C-2', 'C-3']]);
    expect(first).toMatchObject({
      entity: 'invoices',
      manual: true,
      requestedBy: { userId: people.ownerA.id },
      status: 'PARTIAL',
      recordCount: 2,
      failedCount: 1,
      failures: [{ message: 'The record was changed on both sides', count: 1 }],
      retry: { state: 'AVAILABLE', records: 1 },
      retryOfRunId: source.id,
    });
    // The first run is a record: unchanged, with nothing left to send from it.
    expect(await detailOf(source.id)).toMatchObject({
      status: 'PARTIAL',
      failedCount: 2,
      retry: { state: 'DONE', records: 0 },
    });
    expectError(await retry(source.id), 409, 'NOTHING_TO_RETRY');

    const second = await finished(started(await retry(first.id)));
    expect(fake.retried[1]).toEqual(['C-3']);
    expect(second.failedCount).toBe(1);
    // The provider answers for records it was not given, and not for the one it was: still failed.
    fake.answer = () => [
      { recordId: randomUUID(), action: 'ADD' },
      { recordId: 'nope', action: 'ADD' },
    ];
    const third = await finished(started(await retry(second.id)));
    expect(third).toMatchObject({ recordCount: 1, failedCount: 1 });
    expect(third.failures).toEqual([{ message: 'This record could not be synced', count: 1 }]);

    fake.answer = (records) => records.map((r) => ({ recordId: r.id, action: r.action }));
    const last = await finished(started(await retry(third.id)));
    expect(last).toMatchObject({ status: 'SUCCEEDED', failedCount: 0, retry: null });
    expectError(await retry(last.id), 409, 'NOTHING_TO_RETRY');
    expect(fake.retried).toHaveLength(4);
    expect(fake.retried.flat()).not.toContain('C-1');

    // A retry is not a sync of the object: the last sync and the schedule stay.
    const after = await connectionRow();
    expect([after.status, after.lastSyncAt, after.nextSyncAt]).toEqual([
      'CONNECTED',
      before.lastSyncAt,
      before.nextSyncAt,
    ]);
    const audits = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { entityId: conn, action: 'integration.sync_retried' },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audits).toHaveLength(4);
    expect(audits[0]).toMatchObject({
      actorUserId: people.ownerA.id,
      metadata: {
        provider: 'quickbooks',
        entity: 'invoices',
        runId: source.id,
        retryRunId: first.id,
        records: 2,
      },
    });
  });

  it('never sends a record that a later sync brought through', async () => {
    const source = await syncOf([failed('D-1'), failed('D-2')]);
    await syncOf([added('D-1'), failed('D-2')]);
    expect((await detailOf(source.id)).retry).toEqual({ state: 'AVAILABLE', records: 1 });
    await finished(started(await retry(source.id)));
    expect(fake.retried).toEqual([['D-2']]);
  });

  it('two clicks at once start one retry', async () => {
    const source = await syncOf([added('E-1'), failed('E-2')]);
    const letGo = holdRetries();
    const answers = await Promise.all([retry(source.id), retry(source.id)]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(
      answers.find((r) => r.status === 409)!,
      409,
      'SYNC_IN_PROGRESS',
    );
    // Nor does Sync Now start beside it.
    expectError(
      await call('post', `${conn}/sync`, people.ownerA, 'a', {}),
      409,
      'SYNC_IN_PROGRESS',
    );
    letGo();
    await finished(started(answers.find((r) => r.status === 200)!));
    expectError(await retry(source.id), 409, 'NOTHING_TO_RETRY');
    expect(fake.retried).toEqual([['E-2']]);
  });

  it('a retry the provider refuses keeps the records waiting', async () => {
    const source = await syncOf([failed('F-1')]);
    fake.error = new AdapterError('rate_limited');
    const refused = await finished(started(await retry(source.id)));
    expect(refused).toMatchObject({ status: 'FAILED', errorCode: 'rate_limited', retry: null });
    expect(await recordsOf(refused.id)).toEqual([]);
    expect((await detailOf(source.id)).retry).toEqual({ state: 'AVAILABLE', records: 1 });
    // An expired authorization is fixed first.
    fake.error = new AdapterError('authorization_expired');
    await finished(started(await retry(source.id)));
    expect((await connectionRow()).status).toBe('NEEDS_ATTENTION');
    expectError(await retry(source.id), 409, 'NOT_CONNECTED');
    await inFirm('a', (tx) =>
      tx.integrationConnection.update({
        where: { id: conn },
        data: { status: 'CONNECTED', statusReason: null },
      }),
    );
  });

  it('is for those who manage integrations, in their own firm', async () => {
    const source = await syncOf([failed('G-1')]);
    expectError(await retry(source.id, people.staffA), 403, 'FORBIDDEN');
    expectError(await retry(source.id, people.ownerB, 'b'), 404, 'NOT_FOUND');
    expectError(await retry(randomUUID()), 404, 'NOT_FOUND');
    expect(fake.retried).toEqual([]);
    // Staff read the run and its reasons.
    const seen = await call('get', `${conn}/history/${source.id}`, people.staffA);
    expect(IntegrationSyncRunDetail.parse(ok(seen)).failures).toHaveLength(1);
  });
});

describe('where a retry cannot run, it says why', () => {
  it('a provider that cannot retry, or a sync that listed no records', async () => {
    const other = await newConnection('xero');
    const source = await syncOf([failed('H-1')], other);
    expect(source.retry).toEqual({ state: 'NOT_SUPPORTED', records: 1 });
    expectError(await retry(source.id, undefined, undefined, other), 409, 'NOT_SUPPORTED');

    const counts = await syncOf(null);
    expect(counts).toMatchObject({
      recordCount: 5,
      failedCount: 2,
      failures: [],
      retry: { state: 'NOT_LISTED', records: 0 },
    });
    expectError(await retry(counts.id), 409, 'NOTHING_TO_RETRY');
    expect(fake.retried).toEqual([]);
  });

  it('an object switched off since, or a connection renewed since', async () => {
    const source = await syncOf([failed('I-1')]);
    const set = (data: object) =>
      inFirm('a', (tx) => tx.integrationConnection.update({ where: { id: conn }, data }));
    await set({ entities: ['customers'] });
    expectError(await retry(source.id), 409, 'INVALID_CONFIGURATION');
    await set({ entities: ['invoices'], connectedAt: new Date() });
    expect((await detailOf(source.id)).retry).toEqual({ state: 'RECONNECTED', records: 1 });
    expectError(await retry(source.id), 409, 'NOTHING_TO_RETRY');
    expect(fake.retried).toEqual([]);
  });

  it('disconnected during the retry: it stays disconnected, and what went through is kept', async () => {
    const id = await newConnection('quickbooks', 'TEST');
    const source = await syncOf([failed('J-1')], id);
    const letGo = holdRetries();
    const runId = started(await retry(source.id, undefined, undefined, id));
    while (fake.retried.length === 0) await new Promise((r) => setTimeout(r, 20));
    ok(await call('post', `${id}/disconnect`, people.ownerA, 'a', { confirm: true }));
    letGo();
    expect(await finished(runId, id)).toMatchObject({ status: 'SUCCEEDED', recordCount: 1 });
    await new Promise((r) => setTimeout(r, 300));
    expect(await connectionRow(id)).toMatchObject({ status: 'DISCONNECTED', nextSyncAt: null });
    expectError(await retry(source.id, undefined, undefined, id), 409, 'NOT_CONNECTED');

    // Disconnected before the retry began: nothing is sent.
    const queued = await inFirm('a', (tx) =>
      tx.integrationSyncRun.create({
        data: { businessId: firms.a, connectionId: id, entity: 'invoices', manual: true },
      }),
    );
    const [record] = await recordsOf(source.id);
    await app.get(IntegrationsService).execute(firms.a, id, [
      {
        id: queued.id,
        entity: 'invoices',
        retry: [{ id: record!.id, externalId: 'J-1', localId: null, action: 'ADD' }],
      },
    ]);
    expect(fake.retried).toHaveLength(1);
    expect(await detailOf(queued.id, id)).toMatchObject({
      status: 'FAILED',
      errorCode: 'disconnected',
      guidance: ['Reconnect the integration, then run Sync Now.'],
    });
    expect((await connectionRow(id)).status).toBe('DISCONNECTED');
  });
});
