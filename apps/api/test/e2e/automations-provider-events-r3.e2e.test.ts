// End-to-end: Automations Review 3 R03, supported integration events. A provider adapter lists the
// client events it reports; its sync hands them over, and "Provider event received" starts a rule
// once for each. The trigger is offered only because an adapter that reports events is registered
// here (automations-triggers-r3 checks that it stays hidden without one). Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AutomationCatalog, AutomationRuleDetail, AutomationRunPage } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { AutomationEngine } from '../../src/automations/engine.service.js';
import { IntegrationSyncJob } from '../../src/integrations/integration-sync.job.js';
import {
  type AdapterClientEvent,
  INTEGRATION_ADAPTERS,
  type ProviderAdapter,
} from '../../src/integrations/provider-adapter.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r3p-${key}-${run}@r3p.test` });
const ownerA = person('owner-a');
const ownerB = person('owner-b');
const firms = {} as Record<'a' | 'b', string>;
const clients = {} as Record<'c1' | 'c2' | 'cB', string>;
const connections = {} as Record<'a' | 'b', string>;

/** What the next sync of each connection reports (the adapter itself knows no firm). */
const reports = new Map<string, AdapterClientEvent[]>();
const quickbooks: ProviderAdapter = {
  provider: 'quickbooks',
  automationEvents: [
    { type: 'invoice.paid', label: 'Invoice paid' },
    { type: 'estimate.accepted', label: 'Estimate accepted' },
  ],
  test: () => Promise.resolve([{ key: 'AUTHENTICATION', ok: true }]),
  sync: ({ connection }) => {
    const events = reports.get(connection.id) ?? [];
    reports.delete(connection.id);
    return Promise.resolve({ records: events.length, failed: 0, events });
  },
};

let app: INestApplication;
let engine: AutomationEngine;
let syncJob: IntegrationSyncJob;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.62.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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

async function call(method: 'get' | 'post', path: string, body?: object) {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/automations${path}`)
    .set('x-business-id', firms.a)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;
const note = () => ({ id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Provider said so' } });
const trigger = { module: 'INTEGRATIONS', event: 'integration.provider_event' };

const liveRule = async (conditions: object[]) => {
  const made = AutomationRuleDetail.parse(
    ok(
      await call('post', '/rules', {
        name: mark('Provider event'),
        category: 'INTEGRATIONS',
        definition: { trigger, conditions, actions: [note()] },
      }),
      201,
    ),
  );
  ok(await call('post', `/rules/${made.id}/activate`, {}));
  return made.id;
};
const runsOf = async (ruleId: string) =>
  AutomationRunPage.parse(ok(await call('get', `/runs?ruleId=${ruleId}&pageSize=100`))).items;

/** The automatic sync, as the job runs it when a connection's next sync time has come. */
const syncNow = async (firm: 'a' | 'b', events: AdapterClientEvent[]) => {
  reports.set(connections[firm], events);
  await inFirm(firm, (tx) =>
    tx.integrationConnection.update({
      where: { id: connections[firm] },
      data: { nextSyncAt: new Date(Date.now() - 60_000) },
    }),
  );
  const result = await syncJob.run({ businessIds: [firms[firm]], wait: true });
  expect(result).toEqual({ skipped: false, queued: 1 });
};
const event = (
  type: string,
  clientId: string,
  providerEventId = `evt-${randomUUID()}`,
): AdapterClientEvent => ({ type, clientId, providerEventId, occurredAt: new Date() });
const storedIn = (firm: 'a' | 'b') =>
  inFirm(firm, (tx) =>
    tx.automationIntegrationEvent.findMany({
      where: { businessId: firms[firm] },
      select: { clientId: true, eventType: true, connectionId: true },
    }),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries({ ownerA, ownerB })) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r3p-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId] of [
    ['a', ownerA.id],
    ['b', ownerB.id],
  ] as const) {
    await inFirm(firm, async (tx) => {
      await tx.membership.create({
        data: { businessId: firms[firm], userId, role: 'OWNER', status: 'ACTIVE' },
      });
      connections[firm] = (
        await tx.integrationConnection.create({
          data: {
            businessId: firms[firm],
            provider: 'quickbooks',
            status: 'CONNECTED',
            accountLabel: `Synthetic books ${firm}`,
            entities: ['invoices'],
            syncMode: 'AUTO',
            syncEveryMinutes: 60,
          },
          select: { id: true },
        })
      ).id;
    });
  }
  const client = (firm: 'a' | 'b', displayName: string) =>
    inFirm(
      firm,
      async (tx) =>
        (
          await tx.client.create({
            data: { businessId: firms[firm], displayName },
            select: { id: true },
          })
        ).id,
    );
  clients.c1 = await client('a', 'Jordan Sample (fake)');
  clients.c2 = await client('a', 'Riley Sample (fake)');
  clients.cB = await client('b', 'Firm B Client (fake)');

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(INTEGRATION_ADAPTERS)
    .useValue([quickbooks])
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: () => Promise.resolve() })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  engine = nest.get(AutomationEngine, { strict: false });
  syncJob = nest.get(IntegrationSyncJob, { strict: false });
});

afterAll(async () => {
  await app.close();
});

describe('Automations Review 3 R03: supported integration events', () => {
  it('lists "Provider event received" with the adapter’s own event types and the firm’s connection', async () => {
    const catalog = AutomationCatalog.parse(ok(await call('get', '/catalog')));
    const listed = catalog.events.find((e) => e.code === 'integration.provider_event');
    expect(listed).toMatchObject({
      module: 'INTEGRATIONS',
      label: 'Provider event received',
      recordKind: 'client',
      hasClient: true,
      timings: ['IMMEDIATE', 'AFTER'],
    });
    const field = (key: string) => listed?.conditionFields.find((f) => f.field === key);
    // Plain words from the adapter's fixed list, never a code a provider happened to send, each
    // naming its provider as Integrations does (#81, Dec 26: QuickBooks first, "Invoice paid").
    expect(field('providerEventType')?.options).toEqual([
      { value: 'invoice.paid', label: 'Invoice paid (QuickBooks Online)' },
      { value: 'estimate.accepted', label: 'Estimate accepted (QuickBooks Online)' },
    ]);
    // This firm's connection only (firm B's is never offered here).
    expect(field('integrationConnectionId')?.options.map((o) => o.value)).toEqual([connections.a]);
    expect(catalog.connectedProviders).toContain('quickbooks');
  });

  it('refuses an event type no adapter reports', async () => {
    const res = await call('post', '/rules', {
      name: mark('Unknown provider event type'),
      category: 'INTEGRATIONS',
      definition: {
        trigger,
        conditions: [{ field: 'providerEventType', operator: 'IS', value: 'invoice.deleted' }],
        actions: [note()],
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body).toMatchObject({ error: { code: 'INVALID_DEFINITION' } });
  });

  it('runs a rule once for each event a sync reports, for this firm’s clients only', async () => {
    const paid = await liveRule([
      { field: 'providerEventType', operator: 'IS', value: 'invoice.paid' },
      { field: 'integrationConnectionId', operator: 'IS', value: connections.a },
    ]);
    const any = await liveRule([]);
    const before = (await storedIn('a')).length;
    const repeated = `evt-repeat-${run}`;

    await syncNow('a', [
      event('invoice.paid', clients.c1, repeated),
      event('estimate.accepted', clients.c2),
      // Not on the adapter's list: dropped.
      event('invoice.deleted', clients.c1),
      // Another firm's client: refused, and the rest of the sync is kept.
      event('invoice.paid', clients.cB),
    ]);
    const stored = await storedIn('a');
    expect(stored).toHaveLength(before + 2);
    expect(stored.map((s) => s.eventType).sort()).toEqual(['estimate.accepted', 'invoice.paid']);
    expect(stored.every((s) => s.connectionId === connections.a)).toBe(true);
    expect(stored.some((s) => s.clientId === clients.cB)).toBe(false);
    expect(await storedIn('b')).toHaveLength(0);

    await engine.scanFirm(firms.a, new Date());
    const paidRuns = await runsOf(paid);
    expect(paidRuns).toHaveLength(1);
    expect(paidRuns[0]).toMatchObject({ status: 'SUCCESS', client: { id: clients.c1 } });
    expect((await runsOf(any)).map((r) => r.client?.id).sort()).toEqual(
      [clients.c1, clients.c2].sort(),
    );

    // The provider reports the same occurrence again: one event, one run.
    await syncNow('a', [event('invoice.paid', clients.c1, repeated)]);
    expect(await storedIn('a')).toHaveLength(before + 2);
    await engine.scanFirm(firms.a, new Date());
    expect(await runsOf(paid)).toHaveLength(1);

    // A new occurrence for another client runs once more.
    await syncNow('a', [event('invoice.paid', clients.c2)]);
    await engine.scanFirm(firms.a, new Date());
    await engine.scanFirm(firms.a, new Date());
    const again = await runsOf(paid);
    expect(again).toHaveLength(2);
    expect(again.map((r) => r.client?.id).sort()).toEqual([clients.c1, clients.c2].sort());

    // The client's note was written for firm A's client, and nothing in firm B.
    const notes = await inFirm('a', (tx) =>
      tx.note.count({ where: { businessId: firms.a, clientId: clients.c1 } }),
    );
    expect(notes).toBeGreaterThanOrEqual(2);
    expect(
      await inFirm('b', (tx) => tx.automationRun.count({ where: { businessId: firms.b } })),
    ).toBe(0);
  });

  it('keeps firm B’s events in firm B', async () => {
    await syncNow('b', [event('invoice.paid', clients.cB), event('invoice.paid', clients.c1)]);
    const stored = await storedIn('b');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ clientId: clients.cB, connectionId: connections.b });
    expect((await storedIn('a')).some((s) => s.connectionId === connections.b)).toBe(false);
  });
});
