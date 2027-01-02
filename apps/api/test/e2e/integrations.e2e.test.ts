// End-to-end: R55, Integrations (contract in packages/types/src/integrations): the main page and
// marketplace (data from the catalog), connect (a provider's own authorization with a state bound
// to the browser, write-only credentials, built-in providers), settings checked against the
// provider, sync runs, pause and resume, the connection test and health, disconnect (secrets
// removed, history kept), mappings, requests and Custom API & Webhooks. No secret is ever in a
// response or an audit row. Firm B never reads or changes firm A's connections.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { z } from 'zod';
import {
  ConnectIntegrationResult,
  CustomIntegrationConfig,
  CustomIntegrationEventList,
  CustomIntegrationTestResult,
  IntegrationActivityPage,
  IntegrationConnectionDetail,
  IntegrationConnectionHealth,
  IntegrationConnectionSummary,
  IntegrationHistoryPage,
  IntegrationMappings,
  IntegrationMarketplace,
  IntegrationPermissionList,
  IntegrationProviderDetail,
  IntegrationRequestList,
  IntegrationRequestRow,
  IntegrationsOverview,
  IntegrationSyncRun,
  IntegrationSyncPreview,
  IntegrationSyncRunDetail,
  IntegrationTestResult,
  StaffPermissions,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import {
  AdapterError,
  INTEGRATION_ADAPTERS,
  type AdapterCheck,
  type ProviderAdapter,
} from '../../src/integrations/provider-adapter.js';
import {
  INTEGRATION_SYNC_LOCK_KEY,
  IntegrationSyncJob,
} from '../../src/integrations/integration-sync.job.js';
import { IntegrationsService } from '../../src/integrations/integrations.service.js';
import { ProviderRegistry } from '../../src/integrations/provider-registry.js';
import { OUTBOUND_HTTP, type OutboundHttp } from '../../src/integrations/safe-http.js';
import { MemorySecretStore, SECRET_STORE } from '../../src/integrations/secret-store.js';

const SECRET = 'tok_SUPERSECRET_value_1234';
const API_KEY = 'key_SUPERSECRET_apikey_9876';
const WEBHOOK_SECRET = 'whsec_SUPERSECRET_webhook_0042';

// What the fake providers do, switched per test.
const behavior = {
  syncGate: null as Promise<void> | null,
  syncError: null as AdapterError | null,
  syncFailed: 0,
  checks: null as AdapterCheck[] | null,
  revoked: 0,
  syncs: 0,
  previewError: null as AdapterError | null,
};
const quickbooks: ProviderAdapter = {
  provider: 'quickbooks',
  authorizeUrl: ({ redirectUri, state }) =>
    `https://login.example/authorize?redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`,
  exchange: (input) => {
    if (input.code === 'bad-code') return Promise.reject(new Error('refused'));
    return Promise.resolve({
      secret: SECRET,
      accountLabel: 'LVP Accounting & Taxes LLC',
      accountId: '1234567890123456',
      grantedPermissions: ['accounting.read', 'accounting.write'],
    });
  },
  test: () =>
    Promise.resolve(
      behavior.checks ?? [
        { key: 'AUTHENTICATION', ok: true },
        { key: 'API', ok: true },
      ],
    ),
  sync: async () => {
    behavior.syncs += 1;
    if (behavior.syncGate) await behavior.syncGate;
    if (behavior.syncError) throw behavior.syncError;
    return { records: 42, failed: behavior.syncFailed };
  },
  revoke: () => {
    behavior.revoked += 1;
    return Promise.resolve();
  },
  // Integrations Review 3 (R10): counts only; a preview never writes.
  preview: ({ entity }) =>
    behavior.previewError
      ? Promise.reject(behavior.previewError)
      : Promise.resolve(
          entity === 'invoices'
            ? { adds: 12, updates: 3, skips: 1, duplicates: 2 }
            : { adds: 5, updates: 0, skips: 4, duplicates: 0 },
        ),
};
const textmagic: ProviderAdapter = {
  provider: 'textmagic',
  verifyCredentials: (credentials) =>
    credentials.apiKey === API_KEY
      ? Promise.resolve({
          secret: JSON.stringify(credentials),
          accountLabel: 'Fake Text Account',
          accountId: '55550001',
        })
      : Promise.reject(new AdapterError('credentials_rejected')),
  test: () => Promise.resolve([{ key: 'AUTHENTICATION', ok: true }]),
};

const secrets = new MemorySecretStore();
const posted: { url: string; headers: Record<string, string>; body: string }[] = [];
const outbound: OutboundHttp & {
  next: { status: number | null; failure: 'blocked' | 'timeout' | 'unreachable' | null };
} = {
  next: { status: 200, failure: null },
  post(url, headers, body) {
    posted.push({ url, headers, body });
    return Promise.resolve({ ...this.next, durationMs: 12 });
  },
};

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55i-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  managerA: person('manager-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.55.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
const waitFor = async (fn: () => Promise<boolean>, ms = 8_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('timed out');
};

const connect = (
  provider: string,
  body: object = {},
  who: Who = people.ownerA,
  firm: 'a' | 'b' = 'a',
) => call('post', `/integrations/providers/${provider}/connect`, who, body, firm);
const connectionOf = async (
  provider: string,
  firm: 'a' | 'b' = 'a',
  env: 'LIVE' | 'TEST' = 'LIVE',
) =>
  inFirm(firm, (tx) =>
    tx.integrationConnection.findFirstOrThrow({
      where: { businessId: firms[firm], provider, environment: env },
    }),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake R55i ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r55i-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', people.ownerA.id, 'OWNER'],
    ['a', people.adminA.id, 'ADMIN'],
    ['a', people.staffA.id, 'STAFF'],
    ['a', people.managerA.id, 'MANAGER'],
    ['b', people.ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  await inFirm('a', async (tx) => {
    const client = await tx.client.create({
      data: { businessId: firms.a, displayName: 'Integration Client (fake)' },
      select: { id: true },
    });
    await tx.clientAccount.create({
      data: {
        businessId: firms.a,
        userId: people.clientA.id,
        email: people.clientA.email,
        clientId: client.id,
        status: 'ACTIVE',
      },
    });
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(INTEGRATION_ADAPTERS)
    .useValue([quickbooks, textmagic])
    .overrideProvider(SECRET_STORE)
    .useValue(secrets)
    .overrideProvider(OUTBOUND_HTTP)
    .useValue(outbound)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

const everywhere = (value: unknown) => JSON.stringify(value);
const noSecrets = (value: unknown) => {
  const text = everywhere(value);
  for (const s of [SECRET, API_KEY, WEBHOOK_SECRET]) expect(text).not.toContain(s);
};

describe('the main page and marketplace', () => {
  it('lists the catalog with counts that follow the Live and Test switch; staff only read', async () => {
    const overview = IntegrationsOverview.parse(
      ok(await call('get', '/integrations', people.ownerA)),
    );
    expect(overview.summary.total).toBeGreaterThanOrEqual(18);
    // IN-F01: with nothing connected nothing was checked, so nothing reads as operational.
    expect(overview.summary).toMatchObject({
      connected: 0,
      lastCheckAt: null,
      allOperational: false,
    });
    expect(overview.summary.total).toBe(
      overview.summary.connected +
        overview.summary.needsAttention +
        overview.summary.available +
        overview.summary.comingSoon +
        overview.summary.paused,
    );
    expect(overview.items.find((c) => c.provider.provider === 'quickbooks')).toMatchObject({
      status: 'AVAILABLE',
      action: 'CONNECT',
    });
    expect(overview.items.find((c) => c.provider.provider === 'custom_api')?.action).toBe(
      'CONFIGURE',
    );
    expect(overview.canManage).toBe(true);
    expect(
      IntegrationsOverview.parse(ok(await call('get', '/integrations', people.staffA))).canManage,
    ).toBe(false);

    const test = IntegrationsOverview.parse(
      ok(await call('get', '/integrations?environment=TEST', people.ownerA)),
    );
    expect(test.items.some((c) => c.provider.provider === 'quickbooks')).toBe(true);
    expect(test.items.some((c) => c.provider.provider === 'microsoft365')).toBe(false);

    const search = IntegrationsOverview.parse(
      ok(await call('get', '/integrations?search=quick', people.ownerA)),
    );
    expect(search.items.map((c) => c.provider.provider).sort()).toEqual([
      'quickbooks',
      'quickbooks_payroll',
    ]);
    expect(
      IntegrationsOverview.parse(
        ok(await call('get', '/integrations?tab=attention', people.ownerA)),
      ).items,
    ).toEqual([]);
    expectError(
      await call('get', '/integrations?tab=everything', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await call('get', '/integrations', people.clientA), 403, 'FORBIDDEN');
    expectError(await call('get', '/integrations', undefined), 401, 'UNAUTHENTICATED');
  });

  it('Ready to connect counts only what can be connected now; readiness filters apart from status (IN-Y01, Y03, Y06)', async () => {
    const all = IntegrationsOverview.parse(ok(await call('get', '/integrations', people.ownerA)));
    const soon = all.items.filter((c) => c.provider.comingSoon && c.connections.length === 0);
    expect(soon.length).toBeGreaterThan(0);
    expect(all.summary.comingSoon).toBe(soon.length);
    expect(all.summary.available).toBe(
      all.items.filter((c) => !c.provider.comingSoon && c.connections.length === 0).length,
    );
    const connectable = IntegrationsOverview.parse(
      ok(await call('get', '/integrations?readiness=connectable', people.ownerA)),
    );
    expect(connectable.items.length).toBeGreaterThan(0);
    expect(connectable.items.every((c) => !c.provider.comingSoon)).toBe(true);
    const comingSoon = IntegrationsOverview.parse(
      ok(await call('get', '/integrations?readiness=coming_soon', people.ownerA)),
    );
    expect(comingSoon.items.map((c) => c.provider.provider).sort()).toEqual(
      soon.map((c) => c.provider.provider).sort(),
    );
    expectError(
      await call('get', '/integrations?readiness=someday', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
    // The marketplace's featured row follows the category, as its search does.
    const payments = IntegrationMarketplace.parse(
      ok(await call('get', '/integrations/marketplace?category=PAYMENTS', people.ownerA)),
    );
    expect(payments.featured.every((c) => c.provider.category === 'PAYMENTS')).toBe(true);
  });

  it('the marketplace has categories, featured providers, a sort and a search', async () => {
    const m = IntegrationMarketplace.parse(
      ok(await call('get', '/integrations/marketplace', people.staffA)),
    );
    expect(m.total).toBe(m.items.length);
    expect(m.featured.length).toBeGreaterThan(0);
    expect(
      m.categories.find((c) => c.category === 'ACCOUNTING_FINANCE')?.count,
    ).toBeGreaterThanOrEqual(3);
    expect(m.items[0]?.provider.popularity).toBeGreaterThanOrEqual(
      m.items.at(-1)?.provider.popularity ?? 0,
    );
    // I-UA05: each provider says how close it is to Connect and who acts next.
    const provider = (key: string) => m.items.find((i) => i.provider.provider === key)?.provider;
    expect(provider('website_forms')).toMatchObject({
      readiness: 'READY',
      nextStep: { who: 'FIRM' },
    });
    expect(provider('xero')).toMatchObject({
      readiness: 'SETUP_PENDING',
      nextStep: { who: 'FIRMIVRA' },
    });
    // This suite registers a QuickBooks adapter: that makes it Ready.
    expect(provider('quickbooks')).toMatchObject({ readiness: 'READY', nextStep: { who: 'FIRM' } });
    expect(m.items.every((i) => i.provider.readiness && i.provider.nextStep?.what)).toBe(true);
    // The overview's cards carry them too.
    const cards = IntegrationsOverview.parse(ok(await call('get', '/integrations', people.staffA)));
    expect(cards.items.find((i) => i.provider.provider === 'xero')?.provider.readiness).toBe(
      'SETUP_PENDING',
    );
    const byName = IntegrationMarketplace.parse(
      ok(await call('get', '/integrations/marketplace?sort=name&category=PAYMENTS', people.ownerA)),
    );
    expect(byName.items.map((c) => c.provider.name)).toEqual(
      [...byName.items.map((c) => c.provider.name)].sort((a, b) => a.localeCompare(b)),
    );
    expect(byName.items.every((c) => c.provider.category === 'PAYMENTS')).toBe(true);
    expectError(
      await call('get', '/integrations/marketplace?sort=best', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('a provider has its definition; an unknown one is not found', async () => {
    const d = IntegrationProviderDetail.parse(
      ok(await call('get', '/integrations/providers/microsoft365', people.staffA)),
    );
    expect(d.provider.entities.map((e) => e.key)).toEqual([
      'email',
      'calendar',
      'contacts',
      'files',
    ]);
    expect(d.provider.authMethod).toBe('OAUTH2');
    expect(d.provider.comingSoon).toBe(true);
    expect(
      IntegrationProviderDetail.parse(
        ok(await call('get', '/integrations/providers/quickbooks', people.ownerA)),
      ).provider.comingSoon,
    ).toBe(false);
    expectError(await call('get', '/integrations/providers/nope', people.ownerA), 404, 'NOT_FOUND');
    expectError(
      await call('get', '/integrations/providers/Not%20A%20Code', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('connecting', () => {
  it('a provider with no adapter is coming soon; only managers connect', async () => {
    expectError(await connect('xero'), 409, 'COMING_SOON');
    expectError(await connect('website_forms', {}, people.staffA), 403, 'FORBIDDEN');
    expectError(await connect('website_forms', {}, people.clientA), 403, 'FORBIDDEN');
    expectError(await connect('website_forms', { businessId: firms.b }), 400, 'VALIDATION_FAILED');
    expectError(await connect('nope'), 404, 'NOT_FOUND');
    expectError(await connect('quickbooks', { environment: 'SANDBOX' }), 400, 'VALIDATION_FAILED');
    expectError(await connect('stripe_nope', {}), 404, 'NOT_FOUND');
  });

  it('a built-in provider connects at once, once per environment, with its own settings', async () => {
    const made = ConnectIntegrationResult.parse(
      ok(await connect('website_forms', { settings: { syncMode: 'MANUAL' } }, people.adminA)),
    );
    expect(made.mode).toBe('CONNECTED');
    if (made.mode !== 'CONNECTED') throw new Error('expected CONNECTED');
    expect(made.connection).toMatchObject({
      provider: 'website_forms',
      status: 'CONNECTED',
      syncMode: 'MANUAL',
      syncEveryMinutes: null,
      direction: 'IMPORT',
    });
    expectError(await connect('website_forms'), 409, 'ALREADY_CONNECTED');
    expectError(await connect('website_forms', { environment: 'TEST' }), 409, 'NOT_SUPPORTED');
    // Firm B has its own and sees none of A's.
    const b = IntegrationsOverview.parse(
      ok(await call('get', '/integrations', people.ownerB, undefined, 'b')),
    );
    expect(b.items.find((c) => c.provider.provider === 'website_forms')?.status).toBe('AVAILABLE');
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { action: 'integration.connected', entityId: made.connection.id },
      }),
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/token|secret/i);
  });

  it('an authorization goes through the provider and returns to a state bound to this browser', async () => {
    const start = await connect('quickbooks', {
      settings: { entities: ['invoices', 'customers'], syncEveryMinutes: 60 },
    });
    const result = ConnectIntegrationResult.parse(ok(start));
    expect(result.mode).toBe('REDIRECT');
    if (result.mode !== 'REDIRECT') throw new Error('expected REDIRECT');
    const url = new URL(result.url);
    const state = url.searchParams.get('state')!;
    expect(url.searchParams.get('redirect_uri')).toMatch(/\/api\/v1\/integrations\/callback$/);
    const cookie = (start.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('fv_int_state='),
    )!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    // Nothing is connected yet.
    expect(
      await inFirm('a', (tx) =>
        tx.integrationConnection.count({ where: { businessId: firms.a, provider: 'quickbooks' } }),
      ),
    ).toBe(0);

    const callback = (qs: string, cookieHeader?: string) => {
      let req = request(app.getHttpServer())
        .get(`/api/v1/integrations/callback?${qs}`)
        .set('x-forwarded-for', viewer());
      if (cookieHeader) req = req.set('cookie', cookieHeader);
      return req;
    };
    // No cookie (another browser): refused, and nothing is connected.
    const foreign = await callback(`state=${encodeURIComponent(state)}&code=good`);
    expect(foreign.status).toBe(302);
    expect(foreign.headers.location).toMatch(/\/integrations\?result=failed$/);
    // A forged state.
    expect(
      (await callback('state=garbage&code=good', cookie.split(';')[0])).headers.location,
    ).toMatch(/result=failed/);
    // The provider refused (error): back to the setup with a failed result, no error text in the address.
    const refused = await callback(
      `state=${encodeURIComponent(state)}&error=access_denied`,
      cookie.split(';')[0],
    );
    expect(refused.headers.location).toMatch(/\/integrations\/quickbooks\/setup\?result=failed$/);
    expect(refused.headers.location).not.toContain('access_denied');
    // A code the provider rejects.
    expect(
      (await callback(`state=${encodeURIComponent(state)}&code=bad-code`, cookie.split(';')[0]))
        .headers.location,
    ).toMatch(/setup\?result=failed$/);
    expect(
      await inFirm('a', (tx) =>
        tx.integrationConnection.count({ where: { businessId: firms.a, provider: 'quickbooks' } }),
      ),
    ).toBe(0);

    const good = await callback(
      `state=${encodeURIComponent(state)}&code=good`,
      cookie.split(';')[0],
    );
    expect(good.status).toBe(302);
    expect(good.headers.location).toMatch(/\/integrations\/quickbooks\/setup\?result=connected$/);
    expect(good.headers.location).not.toMatch(/good|state=/);

    const c = await connectionOf('quickbooks');
    expect(c).toMatchObject({
      status: 'CONNECTED',
      accountLabel: 'LVP Accounting & Taxes LLC',
      accountIdLast4: '3456',
      syncEveryMinutes: 60,
      connectedByUserId: people.ownerA.id,
    });
    expect(c.entities).toEqual(['invoices', 'customers']);
    // Integrations Review 3 (R05): connecting queues no sync, not even on an hourly schedule.
    expect([c.nextSyncAt, c.lastSyncAt]).toEqual([null, null]);
    expect(
      await inFirm('a', (tx) =>
        tx.integrationSyncRun.count({ where: { connectionId: c.id, entity: { notIn: ['test'] } } }),
      ),
    ).toBe(0);
    // The database holds a NAME for the secret, never the secret.
    expect(c.secretRef).toBe(`firmivra/tenant/${firms.a}/integrations/${c.id}`);
    expect(JSON.stringify(c)).not.toContain(SECRET);
    expect(await secrets.get(c.secretRef!)).toBe(SECRET);
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { action: 'integration.connected', entityId: c.id },
        select: { metadata: true },
      }),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.metadata).toMatchObject({ provider: 'quickbooks', environment: 'LIVE' });
    expect(JSON.stringify(audit)).not.toContain(SECRET);
    // A connect test ran after connecting.
    const runs = await inFirm('a', (tx) =>
      tx.integrationSyncRun.findMany({ where: { connectionId: c.id } }),
    );
    expect(runs.map((r) => [r.entity, r.status])).toEqual([['test', 'SUCCEEDED']]);

    const detail = IntegrationConnectionDetail.parse(
      ok(await call('get', `/integrations/connections/${c.id}`, people.staffA)),
    );
    expect(detail).toMatchObject({
      accountIdMasked: '•••• 3456',
      connectionType: 'OAuth 2.0 (Secure)',
      entities: ['invoices', 'customers'],
      canManage: false,
    });
    noSecrets(detail);
    expectError(await connect('quickbooks'), 409, 'ALREADY_CONNECTED');
    // The state cannot be used twice for another connection: the connection exists, so a replay is refused.
    const replay = await callback(
      `state=${encodeURIComponent(state)}&code=good`,
      cookie.split(';')[0],
    );
    expect(replay.headers.location).toMatch(/result=/);
  });

  it('credentials are write-only: rejected ones save nothing, good ones are never shown again', async () => {
    expectError(
      await connect('textmagic', { credentials: { username: 'fake', apiKey: 'wrong' } }),
      400,
      'CREDENTIALS_REJECTED',
    );
    expect(
      await inFirm('a', (tx) =>
        tx.integrationConnection.count({ where: { businessId: firms.a, provider: 'textmagic' } }),
      ),
    ).toBe(0);
    expectError(
      await connect('textmagic', { credentials: { username: 'fake' } }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await connect('textmagic', {}), 400, 'VALIDATION_FAILED');
    expectError(
      await connect('textmagic', {
        credentials: { username: 'fake', apiKey: API_KEY, extra: 'x' },
      }),
      400,
      'VALIDATION_FAILED',
    );
    const made = ConnectIntegrationResult.parse(
      ok(await connect('textmagic', { credentials: { username: 'fake', apiKey: API_KEY } })),
    );
    expect(made.mode).toBe('CONNECTED');
    noSecrets(made);
    const c = await connectionOf('textmagic');
    expect(c.accountIdLast4).toBe('0001');
    noSecrets(c);
    noSecrets(await inFirm('a', (tx) => tx.auditLog.findMany({ where: { entityId: c.id } })));
  });
});

describe('settings', () => {
  it('are checked against the provider: its objects, directions, frequencies and options', async () => {
    const c = await connectionOf('quickbooks');
    const patch = (body: object, who: Who = people.ownerA) =>
      call('patch', `/integrations/connections/${c.id}/settings`, who, body);
    expectError(await patch({ entities: ['unicorns'] }), 409, 'INVALID_CONFIGURATION');
    expectError(
      await patch({ entities: ['employees'], direction: 'TWO_WAY' }),
      409,
      'NOT_SUPPORTED',
    );
    expectError(await patch({ syncEveryMinutes: 7 }), 409, 'NOT_SUPPORTED');
    expectError(
      await patch({ syncMode: 'MANUAL', syncEveryMinutes: 60 }),
      409,
      'INVALID_CONFIGURATION',
    );
    expectError(await patch({ options: { nope: true } }), 409, 'INVALID_CONFIGURATION');
    expectError(await patch({}), 400, 'VALIDATION_FAILED');
    expectError(await patch({ syncMode: 'MANUAL' }, people.staffA), 403, 'FORBIDDEN');
    const saved = IntegrationConnectionDetail.parse(
      ok(
        await patch({
          entities: ['invoices', 'payments'],
          syncEveryMinutes: 240,
          direction: 'IMPORT',
        }),
      ),
    );
    expect(saved).toMatchObject({
      entities: ['invoices', 'payments'],
      syncEveryMinutes: 240,
      direction: 'IMPORT',
      syncMode: 'AUTO',
    });
    // Integrations Review 3 (R05): saving settings queues no first sync; Run First Sync does.
    expect(saved.nextSyncAt).toBeNull();
    const manual = IntegrationConnectionDetail.parse(ok(await patch({ syncMode: 'MANUAL' })));
    expect(manual).toMatchObject({ syncMode: 'MANUAL', syncEveryMinutes: null, nextSyncAt: null });
    ok(
      await patch({
        syncMode: 'AUTO',
        syncEveryMinutes: 60,
        entities: ['invoices', 'customers', 'payments'],
        direction: 'TWO_WAY',
      }),
    );
  });
});

describe('sync, pause, test and health', () => {
  it('Sync Now queues one run per object, refuses a second while one runs, and records the counts', async () => {
    const c = await connectionOf('quickbooks');
    let release!: () => void;
    behavior.syncGate = new Promise<void>((r) => (release = r));
    const first = IntegrationSyncRun.parse(
      ok(
        await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {
          entities: ['invoices'],
        }),
      ),
    );
    expect(first).toMatchObject({
      entity: 'invoices',
      manual: true,
      requestedBy: { userId: people.ownerA.id },
    });
    expect(['QUEUED', 'RUNNING']).toContain(first.status);
    expectError(
      await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {}),
      409,
      'SYNC_IN_PROGRESS',
    );
    expectError(
      await call('post', `/integrations/connections/${c.id}/sync`, people.staffA, {}),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {
        entities: ['employees'],
      }),
      409,
      'SYNC_IN_PROGRESS',
    );
    behavior.syncGate = null;
    release();
    await waitFor(
      async () =>
        (await connectionOf('quickbooks')).status === 'CONNECTED' &&
        (await inFirm('a', (tx) =>
          tx.integrationSyncRun.count({
            where: { connectionId: c.id, status: 'SUCCEEDED', entity: 'invoices' },
          }),
        )) === 1,
    );
    const detail = IntegrationSyncRunDetail.parse(
      ok(await call('get', `/integrations/connections/${c.id}/history/${first.id}`, people.staffA)),
    );
    expect(detail).toMatchObject({
      status: 'SUCCEEDED',
      recordCount: 42,
      failedCount: 0,
      guidance: [],
    });
    expect((await connectionOf('quickbooks')).lastSyncAt).not.toBeNull();
    expectError(
      await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {
        entities: ['employees'],
      }),
      409,
      'INVALID_CONFIGURATION',
    );
    expectError(
      await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, { entities: [] }),
      400,
      'VALIDATION_FAILED',
    );

    const history = IntegrationHistoryPage.parse(
      ok(
        await call(
          'get',
          `/integrations/connections/${c.id}/history?status=SUCCEEDED&manual=true`,
          people.staffA,
        ),
      ),
    );
    expect(history.items.map((r) => r.entity)).toContain('invoices');
    expect(history.items.every((r) => r.status === 'SUCCEEDED' && r.manual)).toBe(true);
    expectError(
      await call('get', `/integrations/connections/${c.id}/history/${randomUUID()}`, people.ownerA),
      404,
      'NOT_FOUND',
    );
  });

  it('a failed sync with an expired authorization needs attention, with the fix; a partial one says so', async () => {
    const c = await connectionOf('quickbooks');
    behavior.syncFailed = 3;
    const partial = IntegrationSyncRun.parse(
      ok(
        await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {
          entities: ['customers'],
        }),
      ),
    );
    await waitFor(
      async () =>
        (
          await inFirm('a', (tx) =>
            tx.integrationSyncRun.findFirstOrThrow({ where: { id: partial.id } }),
          )
        ).finishedAt !== null,
    );
    behavior.syncFailed = 0;
    expect(
      await inFirm('a', (tx) =>
        tx.integrationSyncRun.findFirstOrThrow({ where: { id: partial.id } }),
      ),
    ).toMatchObject({ status: 'PARTIAL', failedCount: 3 });
    await waitFor(async () => (await connectionOf('quickbooks')).status === 'CONNECTED');
    // I-UA04: the last sync is the last one that worked; a failed attempt does not move it.
    const lastWorked = (await connectionOf('quickbooks')).lastSyncAt;

    behavior.syncError = new AdapterError('authorization_expired');
    const failing = IntegrationSyncRun.parse(
      ok(
        await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {
          entities: ['invoices'],
        }),
      ),
    );
    await waitFor(async () => (await connectionOf('quickbooks')).status === 'NEEDS_ATTENTION');
    behavior.syncError = null;
    const run = IntegrationSyncRunDetail.parse(
      ok(
        await call('get', `/integrations/connections/${c.id}/history/${failing.id}`, people.ownerA),
      ),
    );
    expect(run).toMatchObject({ status: 'FAILED', errorCode: 'authorization_expired' });
    expect(run.guidance[0]).toMatch(/Reconnect/);
    const summary = IntegrationConnectionDetail.parse(
      ok(await call('get', `/integrations/connections/${c.id}`, people.ownerA)),
    );
    expect(summary).toMatchObject({
      status: 'NEEDS_ATTENTION',
      issue: 'AUTHORIZATION_EXPIRED',
      statusMessage: 'Authorization expired',
      statusAction: 'RECONNECT',
      // I-UA04: what it stops and what to do next.
      statusImpact: 'Nothing syncs until you sign in again. What is already in Firmivra stays.',
      statusNextStep: 'Choose Reconnect and sign in to the provider again.',
    });
    expect((await connectionOf('quickbooks')).lastSyncAt).toEqual(lastWorked);
    expect(summary.health.lastSuccessAt).not.toBeNull();
    expect(Date.parse(summary.health.lastAttemptAt!)).toBeGreaterThan(
      Date.parse(summary.health.lastSuccessAt!),
    );
    const health = IntegrationConnectionHealth.parse(
      ok(await call('get', `/integrations/connections/${c.id}/health`, people.staffA)),
    );
    expect(health.ok).toBe(false);
    expect(health.checks.find((x) => x.key === 'AUTHENTICATION')?.ok).toBe(false);
    expect(health.suggestions.join(' ')).toMatch(/Reconnect/);
    const overview = IntegrationsOverview.parse(
      ok(await call('get', '/integrations?tab=attention', people.ownerA)),
    );
    expect(overview.items.map((i) => i.provider.provider)).toEqual(['quickbooks']);
    expect(overview.summary.allOperational).toBe(false);
    expect(overview.health.authorizationIssues).toBe(1);
    // A connection that needs attention does not sync until it is reconnected.
    expectError(
      await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {}),
      409,
      'NOT_CONNECTED',
    );
    expectError(
      await call('post', `/integrations/connections/${c.id}/pause`, people.ownerA),
      409,
      'NOT_CONNECTED',
    );
  });

  it('reconnecting an expired connection goes back through the provider and clears the problem', async () => {
    const c = await connectionOf('quickbooks');
    const start = await call(
      'post',
      `/integrations/connections/${c.id}/reconnect`,
      people.ownerA,
      {},
    );
    const result = ConnectIntegrationResult.parse(ok(start));
    expect(result.mode).toBe('REDIRECT');
    if (result.mode !== 'REDIRECT') throw new Error('expected REDIRECT');
    const state = new URL(result.url).searchParams.get('state')!;
    const cookie = (
      (start.headers['set-cookie'] as unknown as string[]).find((x) =>
        x.startsWith('fv_int_state='),
      ) ?? ''
    ).split(';')[0]!;
    const back = await request(app.getHttpServer())
      .get(`/api/v1/integrations/callback?state=${encodeURIComponent(state)}&code=good`)
      .set('cookie', cookie)
      .set('x-forwarded-for', viewer());
    expect(back.headers.location).toMatch(/result=connected$/);
    const after = await connectionOf('quickbooks');
    expect(after).toMatchObject({ id: c.id, status: 'CONNECTED', statusReason: null });
    // The settings it had are kept.
    expect(after.entities).toEqual(['invoices', 'customers', 'payments']);
    expectError(
      await call('post', `/integrations/connections/${c.id}/reconnect`, people.staffA, {}),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', `/integrations/connections/${randomUUID()}/reconnect`, people.ownerA, {}),
      404,
      'NOT_FOUND',
    );
  });

  it('pauses and resumes; repeating either is a clear conflict', async () => {
    const c = await connectionOf('quickbooks');
    // It was connected again just now: a first sync since then is what starts its schedule.
    await inFirm('a', (tx) =>
      tx.integrationConnection.update({ where: { id: c.id }, data: { lastSyncAt: new Date() } }),
    );
    const paused = IntegrationConnectionSummary.parse(
      ok(await call('post', `/integrations/connections/${c.id}/pause`, people.ownerA)),
    );
    expect(paused).toMatchObject({ status: 'PAUSED', nextSyncAt: null });
    expectError(
      await call('post', `/integrations/connections/${c.id}/pause`, people.ownerA),
      409,
      'ALREADY_PAUSED',
    );
    expect(
      IntegrationsOverview.parse(ok(await call('get', '/integrations', people.ownerA))).items.find(
        (i) => i.provider.provider === 'quickbooks',
      ),
    ).toMatchObject({ status: 'PAUSED', action: 'RESUME' });
    const resumed = IntegrationConnectionSummary.parse(
      ok(await call('post', `/integrations/connections/${c.id}/resume`, people.ownerA)),
    );
    expect(resumed.status).toBe('CONNECTED');
    expect(resumed.nextSyncAt).not.toBeNull();
    expectError(
      await call('post', `/integrations/connections/${c.id}/resume`, people.ownerA),
      409,
      'ALREADY_PAUSED',
    );
  });

  it('the connection test records a run and marks what it found', async () => {
    const c = await connectionOf('quickbooks');
    const good = IntegrationTestResult.parse(
      ok(await call('post', `/integrations/connections/${c.id}/test`, people.ownerA)),
    );
    expect(good.ok).toBe(true);
    expect((await connectionOf('quickbooks')).lastCheckAt).not.toBeNull();
    behavior.checks = [
      { key: 'AUTHENTICATION', ok: true },
      { key: 'PERMISSIONS', ok: false, message: 'Missing invoices permission' },
    ];
    const bad = IntegrationTestResult.parse(
      ok(await call('post', `/integrations/connections/${c.id}/test`, people.ownerA)),
    );
    behavior.checks = null;
    expect(bad.ok).toBe(false);
    expect(bad.checks.find((x) => x.key === 'PERMISSIONS')).toMatchObject({
      ok: false,
      message: 'Missing invoices permission',
    });
    expect(await connectionOf('quickbooks')).toMatchObject({
      status: 'NEEDS_ATTENTION',
      statusReason: 'permission_missing',
    });
    ok(await call('post', `/integrations/connections/${c.id}/test`, people.ownerA));
    expect((await connectionOf('quickbooks')).status).toBe('CONNECTED');
    expectError(
      await call('post', `/integrations/connections/${c.id}/test`, people.staffA),
      403,
      'FORBIDDEN',
    );
    const activity = IntegrationActivityPage.parse(
      ok(await call('get', '/integrations/activity?provider=quickbooks', people.staffA)),
    );
    expect(activity.items.some((a) => a.kind === 'TEST')).toBe(true);
    expect(activity.items.some((a) => a.kind === 'CONNECT')).toBe(true);
    expect(everywhere(activity)).not.toMatch(/SUPERSECRET/);
  });
});

describe('Integrations Review 3 (R10): the first sync is previewed without moving data', () => {
  /** Everything a preview must leave alone: runs, the connection, notices, other audit rows. */
  const snapshot = async (id: string) =>
    inFirm('a', async (tx) => ({
      runs: await tx.integrationSyncRun.count({ where: { businessId: firms.a } }),
      connection: await tx.integrationConnection.findFirstOrThrow({
        where: { businessId: firms.a, id },
        select: {
          status: true,
          statusReason: true,
          lastSyncAt: true,
          nextSyncAt: true,
          lastCheckAt: true,
          updatedAt: true,
        },
      }),
      notifications: await tx.notification.count({ where: { businessId: firms.a } }),
      audit: await tx.auditLog.count({
        where: { businessId: firms.a, action: { not: 'integration.sync_previewed' } },
      }),
    }));

  it('counts adds, updates, skips and possible duplicates per object, and writes nothing', async () => {
    const c = await connectionOf('quickbooks');
    const before = await snapshot(c.id);
    const syncs = behavior.syncs;
    const preview = IntegrationSyncPreview.parse(
      ok(await call('get', `/integrations/connections/${c.id}/preview`, people.ownerA)),
    );
    expect(preview).toMatchObject({ environment: 'LIVE', direction: c.direction });
    expect(preview.items.map((i) => [i.entity, i.adds, i.updates, i.skips, i.duplicates])).toEqual(
      c.entities.map((e) => (e === 'invoices' ? [e, 12, 3, 1, 2] : [e, 5, 0, 4, 0])),
    );
    expect(preview.items.find((i) => i.entity === 'invoices')?.entityLabel).toBe('Invoices');
    const others = c.entities.length - 1;
    expect(preview.totals).toEqual({
      adds: 12 + 5 * others,
      updates: 3,
      skips: 1 + 4 * others,
      duplicates: 2,
    });
    noSecrets(preview);
    // No sync ran, no job was queued, the connection is as it was and nobody was notified.
    expect(behavior.syncs).toBe(syncs);
    expect(await snapshot(c.id)).toEqual(before);
    // Only the audit trail says who looked.
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { businessId: firms.a, action: 'integration.sync_previewed', entityId: c.id },
        orderBy: { createdAt: 'desc' },
        select: { actorUserId: true, metadata: true },
      }),
    );
    expect(audit).toMatchObject({
      actorUserId: people.ownerA.id,
      metadata: { provider: 'quickbooks', entities: c.entities },
    });
    // Recent Activity lists changes: looking at a preview is not one ("settings changed").
    const auditId = await inFirm('a', (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { businessId: firms.a, action: 'integration.sync_previewed', entityId: c.id },
        select: { id: true },
      }),
    );
    const activity = IntegrationActivityPage.parse(
      ok(await call('get', '/integrations/activity?provider=quickbooks', people.ownerA)),
    );
    const settingsChanges = await inFirm('a', (tx) =>
      tx.auditLog.count({
        where: {
          businessId: firms.a,
          entityId: c.id,
          entityType: 'integration_connection',
          action: {
            startsWith: 'integration.',
            notIn: [
              'integration.sync_previewed',
              'integration.connected',
              'integration.reconnected',
              'integration.disconnected',
            ],
          },
        },
      }),
    );
    expect(settingsChanges).toBeGreaterThan(0);
    expect(activity.items.map((i) => i.id)).not.toContain(auditId.id);
    expect(activity.items.filter((i) => i.kind === 'SETTINGS')).toHaveLength(settingsChanges);
  });

  it('is for those who manage integrations; a provider that cannot preview or answer says so', async () => {
    const c = await connectionOf('quickbooks');
    const path = `/integrations/connections/${c.id}/preview`;
    expectError(await call('get', path, people.staffA), 403, 'FORBIDDEN');
    const before = await snapshot(c.id);
    behavior.previewError = new AdapterError('provider_outage');
    expectError(await call('get', path, people.ownerA), 503, 'PROVIDER_UNAVAILABLE');
    behavior.previewError = new AdapterError('authorization_expired');
    expectError(await call('get', path, people.ownerA), 409, 'NOT_CONNECTED');
    behavior.previewError = null;
    // A refused preview changes nothing either: the connection does not even need attention.
    expect(await snapshot(c.id)).toEqual(before);
    // TextMagic's connector has no preview.
    const text = await connectionOf('textmagic');
    expectError(
      await call('get', `/integrations/connections/${text.id}/preview`, people.ownerA),
      409,
      'NOT_SUPPORTED',
    );
    // Another firm's connection is unknown here.
    expectError(await call('get', path, people.ownerB, undefined, 'b'), 404, 'NOT_FOUND');
  });
});

describe('mappings and permissions', () => {
  it('save the pairs of a scope from the provider’s lists, nothing else', async () => {
    const c = await connectionOf('quickbooks');
    const put = (body: object, who: Who = people.ownerA) =>
      call('put', `/integrations/connections/${c.id}/mappings`, who, body);
    const pair = (localField: string, externalField: string) => ({ localField, externalField });
    const saved = IntegrationMappings.parse(
      ok(
        await put({
          scope: 'client',
          pairs: [pair('client.name', 'DisplayName'), pair('client.email', 'PrimaryEmailAddr')],
        }),
      ),
    );
    expect(
      saved.scopes
        .find((s) => s.scope === 'client')
        ?.pairs.map((p) => [p.localLabel, p.externalLabel]),
    ).toEqual([
      ['Client Name', 'Customer Name'],
      ['Email', 'Email'],
    ]);
    expectError(
      await put({ scope: 'client', pairs: [pair('client.name', 'Nope')] }),
      409,
      'INVALID_CONFIGURATION',
    );
    expectError(await put({ scope: 'weather', pairs: [] }), 409, 'INVALID_CONFIGURATION');
    expectError(
      await put({
        scope: 'client',
        pairs: [pair('client.name', 'DisplayName'), pair('client.name', 'PrimaryPhone')],
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await put({ scope: 'client', pairs: [] }, people.staffA), 403, 'FORBIDDEN');
    const replaced = IntegrationMappings.parse(
      ok(await put({ scope: 'client', pairs: [pair('client.phone', 'PrimaryPhone')] })),
    );
    expect(replaced.scopes.find((s) => s.scope === 'client')?.pairs).toHaveLength(1);
    expect(
      IntegrationMappings.parse(
        ok(await call('get', `/integrations/connections/${c.id}/mappings`, people.staffA)),
      ).scopes.length,
    ).toBe(2);
    const overview = IntegrationsOverview.parse(
      ok(await call('get', '/integrations', people.ownerA)),
    );
    expect(overview.mapping).toEqual([
      { scope: 'client', label: 'Client fields', mappedFields: 1 },
    ]);
  });

  it('list what was granted in plain words', async () => {
    const c = await connectionOf('quickbooks');
    const list = IntegrationPermissionList.parse(
      ok(await call('get', `/integrations/connections/${c.id}/permissions`, people.staffA)),
    );
    expect(list.items.every((p) => p.granted)).toBe(true);
    expect(list.needsReconnect).toBe(false);
  });
});

describe('Custom API & Webhooks', () => {
  it('keeps its setup, its secret write-only, and tests the endpoint with a signed event', async () => {
    const made = ConnectIntegrationResult.parse(ok(await connect('custom_api')));
    if (made.mode !== 'CONNECTED') throw new Error('expected CONNECTED');
    const id = made.connection.id;
    const events = CustomIntegrationEventList.parse(
      ok(await call('get', '/integrations/custom-events', people.staffA)),
    );
    expect(events.items.map((e) => e.key)).toContain('client.created');

    const initial = CustomIntegrationConfig.parse(
      ok(await call('get', `/integrations/connections/${id}/custom`, people.staffA)),
    );
    expect(initial).toMatchObject({ enabled: false, authMethod: 'NONE', secretLast4: null });
    expect(initial.inboundUrl).toContain(id);

    const patch = (body: object, who: Who = people.ownerA) =>
      call('patch', `/integrations/connections/${id}/custom`, who, body);
    expectError(
      await patch({ endpointUrl: 'http://insecure.example/hook' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await patch({ endpointUrl: 'https://localhost/hook' }), 400, 'VALIDATION_FAILED');
    expectError(
      await patch({ endpointUrl: 'https://169.254.169.254/latest' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await patch({ endpointUrl: 'https://user:pass@hooks.example/x' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await patch({ events: ['nope.event'] }), 409, 'INVALID_CONFIGURATION');
    expectError(await patch({ enabled: true }), 409, 'INVALID_CONFIGURATION');
    expectError(await patch({}), 400, 'VALIDATION_FAILED');
    expectError(await patch({ name: 'x' }, people.staffA), 403, 'FORBIDDEN');
    const saved = CustomIntegrationConfig.parse(
      ok(
        await patch({
          name: 'Acme hook',
          endpointUrl: 'https://hooks.example/firmivra',
          authMethod: 'HMAC_SIGNATURE',
          events: ['client.created', 'invoice.paid'],
        }),
      ),
    );
    expect(saved).toMatchObject({
      name: 'Acme hook',
      events: ['client.created', 'invoice.paid'],
      enabled: false,
    });
    expectError(await patch({ enabled: true }), 409, 'INVALID_CONFIGURATION');

    const rotated = CustomIntegrationConfig.parse(
      ok(
        await call('post', `/integrations/connections/${id}/custom/secret`, people.ownerA, {
          secret: WEBHOOK_SECRET,
        }),
      ),
    );
    expect(rotated.secretLast4).toBe('0042');
    expect(rotated.secretRotatedAt).not.toBeNull();
    noSecrets(rotated);
    expectError(
      await call('post', `/integrations/connections/${id}/custom/secret`, people.ownerA, {
        secret: 'short',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expect(CustomIntegrationConfig.parse(ok(await patch({ enabled: true }))).enabled).toBe(true);
    noSecrets(
      await call('get', `/integrations/connections/${id}/custom`, people.ownerA).then(
        (r) => r.body,
      ),
    );
    noSecrets(
      await inFirm('a', (tx) => tx.integrationConnection.findFirstOrThrow({ where: { id } })),
    );
    noSecrets(await inFirm('a', (tx) => tx.auditLog.findMany({ where: { entityId: id } })));

    posted.length = 0;
    const tested = CustomIntegrationTestResult.parse(
      ok(await call('post', `/integrations/connections/${id}/custom/test`, people.ownerA)),
    );
    expect(tested).toMatchObject({ ok: true, statusCode: 200, durationMs: 12 });
    expect(posted).toHaveLength(1);
    expect(posted[0]!.url).toBe('https://hooks.example/firmivra');
    expect(posted[0]!.headers['x-firmivra-signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(JSON.parse(posted[0]!.body)).toMatchObject({ event: 'test' });
    outbound.next = { status: 500, failure: null };
    const failed = CustomIntegrationTestResult.parse(
      ok(await call('post', `/integrations/connections/${id}/custom/test`, people.ownerA)),
    );
    outbound.next = { status: null, failure: 'blocked' };
    const blocked = CustomIntegrationTestResult.parse(
      ok(await call('post', `/integrations/connections/${id}/custom/test`, people.ownerA)),
    );
    outbound.next = { status: 200, failure: null };
    expect(failed).toMatchObject({ ok: false, statusCode: 500 });
    expect(blocked.ok).toBe(false);
    expect(blocked.message).toMatch(/public https/);
    expectError(
      await call('post', `/integrations/connections/${id}/custom/test`, people.staffA),
      403,
      'FORBIDDEN',
    );
    // Only the custom provider has this route.
    const c = await connectionOf('quickbooks');
    expectError(
      await call('get', `/integrations/connections/${c.id}/custom`, people.ownerA),
      404,
      'NOT_FOUND',
    );
    // Firm B cannot reach it.
    expectError(
      await call('get', `/integrations/connections/${id}/custom`, people.ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(
        'post',
        `/integrations/connections/${id}/custom/secret`,
        people.ownerB,
        { secret: 'x'.repeat(20) },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
  });
});

describe('requests for an integration that is not listed', () => {
  it('are made and listed by the firm; the status and internal note are Super Admin’s', async () => {
    const body = {
      providerName: 'Acme CRM',
      connectTo: 'Leads and clients',
      websiteUrl: 'https://acme.example',
      category: 'CRM_LEADS',
      businessReason: 'We use it daily',
    };
    const made = IntegrationRequestRow.parse(
      ok(await call('post', '/integration-requests', people.ownerA, body), 201),
    );
    expect(made).toMatchObject({
      providerName: 'Acme CRM',
      status: 'NEW',
      requestedBy: { userId: people.ownerA.id },
      category: 'CRM_LEADS',
    });
    expect(everywhere(made)).not.toMatch(/internalNote|businessId/);
    expectError(
      await call('post', '/integration-requests', people.ownerA, { providerName: 'x' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/integration-requests', people.ownerA, { ...body, status: 'AVAILABLE' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await call('post', '/integration-requests', people.staffA, body), 403, 'FORBIDDEN');
    const list = IntegrationRequestList.parse(
      ok(await call('get', '/integration-requests', people.staffA)),
    );
    expect(list.items.map((r) => r.id)).toContain(made.id);
    expect(
      IntegrationRequestList.parse(
        ok(await call('get', '/integration-requests', people.ownerB, undefined, 'b')),
      ).items,
    ).toEqual([]);
  });
});

describe('disconnecting', () => {
  it('needs the confirmation, removes the secret, keeps the history, and can be reconnected', async () => {
    const c = await connectionOf('textmagic');
    expectError(
      await call('post', `/integrations/connections/${c.id}/disconnect`, people.ownerA, {}),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', `/integrations/connections/${c.id}/disconnect`, people.staffA, {
        confirm: true,
      }),
      403,
      'FORBIDDEN',
    );
    const done = IntegrationConnectionSummary.parse(
      ok(
        await call('post', `/integrations/connections/${c.id}/disconnect`, people.ownerA, {
          confirm: true,
        }),
      ),
    );
    expect(done.status).toBe('DISCONNECTED');
    expect(await secrets.get(c.secretRef!)).toBeNull();
    const after = await connectionOf('textmagic');
    expect(after).toMatchObject({ status: 'DISCONNECTED', secretRef: null });
    expect(after.disconnectedAt).not.toBeNull();
    // Idempotent.
    expect(
      IntegrationConnectionSummary.parse(
        ok(
          await call('post', `/integrations/connections/${c.id}/disconnect`, people.ownerA, {
            confirm: true,
          }),
        ),
      ).status,
    ).toBe('DISCONNECTED');
    expectError(
      await call('post', `/integrations/connections/${c.id}/sync`, people.ownerA, {}),
      409,
      'NOT_CONNECTED',
    );
    expectError(
      await call('patch', `/integrations/connections/${c.id}/settings`, people.ownerA, {
        syncMode: 'MANUAL',
      }),
      409,
      'NOT_CONNECTED',
    );
    // The history and the audit stay.
    expect(
      await inFirm('a', (tx) => tx.integrationSyncRun.count({ where: { connectionId: c.id } })),
    ).toBeGreaterThan(0);
    expect(
      (
        await inFirm('a', (tx) =>
          tx.auditLog.findMany({ where: { entityId: c.id }, select: { action: true } }),
        )
      ).map((a) => a.action),
    ).toEqual(expect.arrayContaining(['integration.connected', 'integration.disconnected']));
    // Reconnect reuses the same row.
    const again = ConnectIntegrationResult.parse(
      ok(await connect('textmagic', { credentials: { username: 'fake', apiKey: API_KEY } })),
    );
    if (again.mode !== 'CONNECTED') throw new Error('expected CONNECTED');
    expect(again.connection.id).toBe(c.id);
    expect(again.connection.status).toBe('CONNECTED');
    // A disconnected provider's revoke was asked of the adapter (best effort).
    ok(
      await call(
        'post',
        `/integrations/connections/${(await connectionOf('quickbooks')).id}/disconnect`,
        people.ownerA,
        { confirm: true },
      ),
    );
    expect(behavior.revoked).toBeGreaterThanOrEqual(1);
  });
});

describe('another firm', () => {
  it('never reads or changes firm A’s connections', async () => {
    const c = await connectionOf('website_forms');
    for (const [method, path, body] of [
      ['get', `/integrations/connections/${c.id}`, undefined],
      ['get', `/integrations/connections/${c.id}/health`, undefined],
      ['get', `/integrations/connections/${c.id}/history`, undefined],
      ['get', `/integrations/connections/${c.id}/mappings`, undefined],
      ['get', `/integrations/connections/${c.id}/permissions`, undefined],
      ['patch', `/integrations/connections/${c.id}/settings`, { syncMode: 'MANUAL' }],
      ['post', `/integrations/connections/${c.id}/sync`, {}],
      ['post', `/integrations/connections/${c.id}/pause`, undefined],
      ['post', `/integrations/connections/${c.id}/test`, undefined],
      ['post', `/integrations/connections/${c.id}/reconnect`, {}],
      ['post', `/integrations/connections/${c.id}/disconnect`, { confirm: true }],
      ['put', `/integrations/connections/${c.id}/mappings`, { scope: 'lead', pairs: [] }],
    ] as const) {
      const res = await call(method, path, people.ownerB, body, 'b');
      expect([res.status, codeOf(res)], `${method} ${path}`).toEqual([404, 'NOT_FOUND']);
    }
    expect((await connectionOf('website_forms')).status).toBe('CONNECTED');
    const activity = IntegrationActivityPage.parse(
      ok(await call('get', '/integrations/activity', people.ownerB, undefined, 'b')),
    );
    expect(activity.items).toEqual([]);
  });
});

void z;

describe('who may connect, configure and disconnect (IN-Y20)', () => {
  it('only the Owner and Admin; Staff and the other roles view only; another firm never', async () => {
    const c = await connectionOf('website_forms');
    // Staff reads; a grid role reads only what its grid gives (a Manager has no Integrations right
    // by default); only an Owner or Admin may act.
    expect(
      IntegrationsOverview.parse(ok(await call('get', '/integrations', people.staffA))).canManage,
    ).toBe(false);
    expectError(await call('get', '/integrations', people.managerA), 403, 'FORBIDDEN');
    for (const who of [people.staffA, people.managerA]) {
      expectError(await connect('microsoft365', {}, who), 403, 'FORBIDDEN');
      expectError(
        await call('patch', `/integrations/connections/${c.id}/settings`, who, {
          syncMode: 'MANUAL',
        }),
        403,
        'FORBIDDEN',
      );
      expectError(
        await call('post', `/integrations/connections/${c.id}/disconnect`, who, { confirm: true }),
        403,
        'FORBIDDEN',
      );
    }
    for (const who of [people.ownerA, people.adminA])
      expect(
        IntegrationsOverview.parse(ok(await call('get', '/integrations', who))).canManage,
      ).toBe(true);
    // Firm B's Owner can't reach firm A's connection at all.
    expectError(
      await call(
        'patch',
        `/integrations/connections/${c.id}/settings`,
        people.ownerB,
        { syncMode: 'MANUAL' },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
  });
});

describe('the sync history (Integrations Review Two)', () => {
  it('I-R2-04: runs are listed by when they ran, not when the row was written', async () => {
    const c = await connectionOf('quickbooks');
    const run = (startedAt: string) =>
      inFirm('a', (tx) =>
        tx.integrationSyncRun.create({
          data: {
            businessId: firms.a,
            connectionId: c.id,
            entity: 'customers',
            status: 'SUCCEEDED',
            startedAt: new Date(startedAt),
            finishedAt: new Date(new Date(startedAt).getTime() + 60_000),
          },
          select: { id: true },
        }),
      );
    // Both rows are written now; the earlier one ran later.
    const ranLater = await run('2026-01-05T10:00:00.000Z');
    const ranEarlier = await run('2026-01-02T10:00:00.000Z');
    const page = ok(
      await call('get', `/integrations/connections/${c.id}/history?pageSize=100`, people.ownerA),
    ) as { items: { id: string; startedAt: string | null }[] };
    const mine = page.items.filter((i) => [ranLater.id, ranEarlier.id].includes(i.id));
    expect(mine.map((i) => i.id)).toEqual([ranLater.id, ranEarlier.id]);
    expect(mine[0]!.startedAt).toBe('2026-01-05T10:00:00.000Z');
  });

  it('I-R2-05: an object the runs have stays a filter choice, even one the provider no longer lists', async () => {
    const c = await connectionOf('quickbooks');
    const legacy = await inFirm('a', (tx) =>
      tx.integrationSyncRun.create({
        data: {
          businessId: firms.a,
          connectionId: c.id,
          entity: 'legacy_items',
          status: 'FAILED',
          startedAt: new Date('2026-01-03T10:00:00.000Z'),
          finishedAt: new Date('2026-01-03T10:01:00.000Z'),
        },
        select: { id: true },
      }),
    );
    const history = async (query: string) =>
      ok(
        await call('get', `/integrations/connections/${c.id}/history?${query}`, people.ownerA),
      ) as { items: { id: string }[]; entities: { key: string; label: string }[] };
    // Whatever the filter, the choices list every object the runs have (not tests or webhooks).
    const filtered = await history('status=SUCCEEDED');
    expect(filtered.entities).toEqual(
      expect.arrayContaining([{ key: 'legacy_items', label: 'Legacy_items' }]),
    );
    expect(filtered.entities.map((e) => e.key)).not.toContain('test');
    // Choosing it finds its run.
    expect((await history('entity=legacy_items')).items.map((i) => i.id)).toEqual([legacy.id]);
  });

  it('I-R2-03: a mapping saved in an area the provider no longer offers is shown read-only', async () => {
    const c = await connectionOf('quickbooks');
    await inFirm('a', (tx) =>
      tx.integrationFieldMapping.create({
        data: {
          businessId: firms.a,
          connectionId: c.id,
          scope: 'legacy_projects',
          localField: 'title',
          externalField: 'Name',
        },
      }),
    );
    const mappings = ok(
      await call('get', `/integrations/connections/${c.id}/mappings`, people.ownerA),
    ) as {
      scopes: {
        scope: string;
        label: string;
        readOnly: boolean;
        pairs: { localField: string }[];
      }[];
    };
    const legacy = mappings.scopes.find((s) => s.scope === 'legacy_projects');
    expect(legacy).toMatchObject({ label: 'Legacy projects', readOnly: true });
    expect(legacy!.pairs.map((p) => p.localField)).toEqual(['title']);
    // The provider's own scopes stay editable.
    expect(
      mappings.scopes.filter((s) => s.scope !== 'legacy_projects').every((s) => !s.readOnly),
    ).toBe(true);
  });
});

describe('connection health, one state for the label, the checks and the advice (Integrations Review Two I-R2-01, I-F03)', () => {
  type Health = {
    ok: boolean;
    state: string;
    summary: string;
    checks: { key: string; label: string; state: string }[];
    suggestions: string[];
    lastSuccessAt: string | null;
    lastAttemptAt: string | null;
    checkedAt: string | null;
  };
  const DAY_MS = 86_400_000;
  const make = (
    provider: string,
    data: {
      status?: 'CONNECTED' | 'NEEDS_ATTENTION' | 'DISCONNECTED';
      statusReason?: string;
      lastCheckAt?: Date;
      disconnectedAt?: Date;
      syncEveryMinutes?: number;
    },
    runs: { status: 'SUCCEEDED' | 'FAILED'; at: Date }[] = [],
  ) =>
    inFirm('b', async (tx) => {
      const c = await tx.integrationConnection.create({
        data: {
          businessId: firms.b,
          provider,
          environment: 'LIVE',
          entities: ['contacts'],
          ...data,
        },
        select: { id: true },
      });
      for (const r of runs)
        await tx.integrationSyncRun.create({
          data: {
            businessId: firms.b,
            connectionId: c.id,
            entity: 'contacts',
            status: r.status,
            startedAt: r.at,
            finishedAt: r.at,
            createdAt: r.at,
          },
        });
      return c.id;
    });
  const health = async (id: string) =>
    ok(
      await call('get', `/integrations/connections/${id}/health`, people.ownerB, undefined, 'b'),
    ) as Health;
  const checkOf = (h: Health, key: string) => h.checks.find((c) => c.key === key)!;

  it('never calls a connection working before a connection test, and says what to do in each state', async () => {
    const now = Date.now();
    const unknown = await health(await make('xero', {}));
    expect([unknown.state, unknown.ok]).toEqual(['UNKNOWN', false]);
    expect(unknown.summary).toMatch(/No connection test has run yet/);
    expect(unknown.checks.map((c) => c.state)).not.toContain('OK');
    expect(unknown.suggestions).toEqual(['Run a connection test to check it.']);
    expect(unknown.checkedAt).toBeNull();

    // I-R2-01 (R61 sweep): a finished sync shows data syncing, nothing more; the rest stays
    // unknown and the page's "Last checked" stays empty until a test runs.
    const synced = await health(
      await make('square', {}, [{ status: 'SUCCEEDED', at: new Date(now - 60_000) }]),
    );
    expect([synced.state, synced.checkedAt]).toEqual(['UNKNOWN', null]);
    expect(checkOf(synced, 'DATA_SYNC').state).toBe('OK');
    expect(synced.checks.filter((c) => c.key !== 'DATA_SYNC').map((c) => c.state)).toEqual([
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
    ]);

    const failing = await health(
      await make('hubspot', { status: 'NEEDS_ATTENTION', statusReason: 'sync_failed' }, [
        { status: 'SUCCEEDED', at: new Date(now - 3 * DAY_MS) },
        { status: 'FAILED', at: new Date(now - DAY_MS / 2) },
      ]),
    );
    expect([failing.state, failing.ok]).toEqual(['FAILING', false]);
    // The failing sync reads as failing, never "Data syncing as expected".
    expect(checkOf(failing, 'DATA_SYNC')).toMatchObject({
      state: 'FAIL',
      label: 'Data sync is failing',
    });
    expect(failing.suggestions.length).toBeGreaterThan(0);
    // The last success is told apart from the last (failed) attempt.
    expect(Date.parse(failing.lastSuccessAt!)).toBeLessThan(Date.parse(failing.lastAttemptAt!));

    const off = await health(
      await make('mailchimp', { status: 'DISCONNECTED', disconnectedAt: new Date() }),
    );
    expect([off.state, off.ok]).toEqual(['DISCONNECTED', false]);
    expect(checkOf(off, 'AUTHENTICATION')).toMatchObject({ state: 'FAIL', label: 'Disconnected' });
    expect(off.suggestions).toEqual(['Reconnect this integration to sync again.']);

    const stale = await health(await make('stripe', { lastCheckAt: new Date(now - 10 * DAY_MS) }));
    expect([stale.state, stale.ok]).toEqual(['STALE', false]);
    expect(stale.suggestions).toEqual(['Run a connection test to check it again.']);

    const healthy = await health(
      await make('plaid', { lastCheckAt: new Date(now - 60_000) }, [
        { status: 'SUCCEEDED', at: new Date(now - 120_000) },
      ]),
    );
    expect([healthy.state, healthy.ok]).toEqual(['HEALTHY', true]);
    expect(healthy.summary).toBe('Connection is active and working properly.');
    expect(healthy.checks.every((c) => c.state === 'OK')).toBe(true);
    expect(healthy.suggestions).toEqual([]);
  });

  it('Review 3 (R01): an old successful sync is stale, never "Data syncing as expected"', async () => {
    const now = Date.now();
    const old = await health(
      await make('quickbooks', { lastCheckAt: new Date(now - 60_000) }, [
        { status: 'SUCCEEDED', at: new Date(now - 30 * DAY_MS) },
      ]),
    );
    expect([old.state, old.ok]).toEqual(['STALE', false]);
    const sync = checkOf(old, 'DATA_SYNC');
    expect(sync.state).toBe('UNKNOWN');
    expect(sync.label).toMatch(
      /^Sync data is stale: the last successful sync was \d{4}-\d{2}-\d{2}$/,
    );
    expect(old.summary).toMatch(/^No recent sync/);
    expect(old.suggestions[0]).toMatch(/Sync Now/);
    // The last success stays apart from the last attempt.
    expect(old.lastSuccessAt).not.toBeNull();
    // Synced hourly: two days without a success is stale too.
    const hourly = await health(
      await make('calendly', { lastCheckAt: new Date(now - 60_000), syncEveryMinutes: 60 }, [
        { status: 'SUCCEEDED', at: new Date(now - 2 * DAY_MS) },
      ]),
    );
    expect(hourly.state).toBe('STALE');
    expect(checkOf(hourly, 'DATA_SYNC').state).toBe('UNKNOWN');
  });
});

describe('one environment at a time (Integrations Review Two I-R2-02)', () => {
  it("counts, checks and lists only the chosen environment's connections, on the overview and the marketplace", async () => {
    // A Test connection for a provider that offers Live only: no Test card shows it.
    await inFirm('b', (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.b,
          provider: 'hubspot',
          environment: 'TEST',
          status: 'CONNECTED',
          lastSyncAt: new Date(),
        },
      }),
    );
    type Overview = {
      summary: { connected: number; lastCheckAt: string | null };
      items: { provider: { provider: string } }[];
      health: { operational: number };
    };
    const test = ok(
      await call('get', '/integrations?environment=TEST', people.ownerB, undefined, 'b'),
    ) as Overview;
    expect(test.items.map((i) => i.provider.provider)).not.toContain('hubspot');
    // The health card counts what the cards count, and the last check is of a shown one.
    expect(test.health.operational).toBe(test.summary.connected);
    expect(test.summary.lastCheckAt).toBeNull();
    // The marketplace shows Live connections unless asked for Test.
    type Market = { items: { provider: { provider: string }; status: string }[] };
    const card = (m: Market) => m.items.find((i) => i.provider.provider === 'hubspot')!;
    const live = ok(
      await call('get', '/integrations/marketplace', people.ownerB, undefined, 'b'),
    ) as Market;
    expect(card(live).status).toBe('NEEDS_ATTENTION');
    const sandbox = ok(
      await call(
        'get',
        '/integrations/marketplace?environment=TEST',
        people.ownerB,
        undefined,
        'b',
      ),
    ) as Market;
    expect(card(sandbox).status).toBe('CONNECTED');
  });
});

describe('Integrations Review 3 (R02): connected is not "actively syncing" without a sync', () => {
  it('counts a connection as syncing only once a sync has finished', async () => {
    type Summary = { connected: number; activelySyncing: number; paused: number };
    const summary = async () =>
      (
        ok(await call('get', '/integrations', people.ownerB, undefined, 'b')) as {
          summary: Summary;
        }
      ).summary;
    const before = await summary();
    const id = await inFirm(
      'b',
      async (tx) =>
        (
          await tx.integrationConnection.create({
            data: {
              businessId: firms.b,
              provider: 'zoom',
              environment: 'LIVE',
              entities: ['contacts'],
            },
            select: { id: true },
          })
        ).id,
    );
    const fresh = await summary();
    expect(fresh.connected).toBe(before.connected + 1);
    expect(fresh.activelySyncing).toBe(before.activelySyncing);
    await inFirm('b', (tx) =>
      tx.integrationConnection.update({ where: { id }, data: { lastSyncAt: new Date() } }),
    );
    const synced = await summary();
    expect(synced.activelySyncing).toBe(before.activelySyncing + 1);
    expect(synced.activelySyncing).toBeLessThanOrEqual(synced.connected);
  });
});

describe('Integrations Review 3 (R08): Manage Integrations per staff member', () => {
  it('Staff start without it; the Owner turns it on and off for one employee', async () => {
    // Its own live connection (an earlier test disconnects QuickBooks).
    const c = await inFirm('a', (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.a,
          provider: 'calendly',
          environment: 'LIVE',
          entities: ['events'],
          direction: 'IMPORT',
        },
        select: { id: true },
      }),
    );
    const staffMember = await inFirm('a', (tx) =>
      tx.membership.findFirstOrThrow({
        where: { businessId: firms.a, userId: people.staffA.id },
        select: { id: true },
      }),
    );
    // Staff Management gives View with Manage (PERMISSION_NEEDS_VIEW), as its grid does.
    type Mode = 'ALLOW' | 'DENY' | 'INHERIT';
    const grant = (manage: Mode, view: Mode = manage === 'DENY' ? 'ALLOW' : manage) =>
      call('patch', `/staff/${staffMember.id}/permissions`, people.ownerA, {
        overrides: [
          { module: 'INTEGRATIONS', capability: 'VIEW', mode: view },
          { module: 'INTEGRATIONS', capability: 'MANAGE', mode: manage },
        ],
        acknowledgeEscalation: true,
      });
    const manageFlag = async () =>
      IntegrationsOverview.parse(ok(await call('get', '/integrations', people.staffA))).canManage;
    const settings = () =>
      call('patch', `/integrations/connections/${c.id}/settings`, people.staffA, {
        syncMode: 'MANUAL',
      });

    // Off by default: Staff see, but cannot change.
    expect(await manageFlag()).toBe(false);
    expectError(await settings(), 403, 'FORBIDDEN');

    // The Owner allows Manage Integrations for this employee only.
    ok(await grant('ALLOW'));
    expect(await manageFlag()).toBe(true);
    expect(
      IntegrationConnectionDetail.parse(
        ok(await call('get', `/integrations/connections/${c.id}`, people.staffA)),
      ).canManage,
    ).toBe(true);
    ok(await settings());

    // Taken away again: refused at once.
    ok(await grant('DENY'));
    expect(await manageFlag()).toBe(false);
    expectError(await settings(), 403, 'FORBIDDEN');
    ok(await grant('INHERIT'));
    expectError(await settings(), 403, 'FORBIDDEN');

    // Owner and Admin keep it whatever the grid says.
    expect(
      IntegrationsOverview.parse(ok(await call('get', '/integrations', people.ownerA))).canManage,
    ).toBe(true);
  });
});

describe('Integrations in the Staff grid', () => {
  it('shows View on, as Staff can read it; unticked for one employee, it closes', async () => {
    const { id } = await inFirm('a', (tx) =>
      tx.membership.findFirstOrThrow({
        where: { businessId: firms.a, userId: people.staffA.id },
        select: { id: true },
      }),
    );
    const given = async () =>
      StaffPermissions.parse(ok(await call('get', `/staff/${id}/permissions`, people.ownerA)))
        .cells.filter((c) => c.module === 'INTEGRATIONS' && c.granted)
        .map((c) => c.capability);
    const untick = (granted: boolean) =>
      call('put', `/staff/${id}/permissions`, people.ownerA, {
        grants: [{ module: 'INTEGRATIONS', capability: 'VIEW', granted }],
      });
    expect(await given()).toEqual(['VIEW']);
    expect((await call('get', '/integrations', people.staffA)).status).toBe(200);
    ok(await untick(false));
    expect(await given()).toEqual([]);
    expectError(await call('get', '/integrations', people.staffA), 403, 'FORBIDDEN');
    ok(await untick(true));
    expect((await call('get', '/integrations', people.staffA)).status).toBe(200);
  });
});

describe('automatic sync (Payroll Review 3 Flow-N7): the scheduler syncs what is due, nothing else', () => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  let firmC = '';
  const inC = <T>(work: Parameters<typeof runInScope<T>>[2]) =>
    asOwner({ kind: 'business', businessId: firmC }, work);
  const job = () => app.get(IntegrationSyncJob);
  const runJob = () => job().run({ businessIds: [firmC], wait: true });

  beforeAll(async () => {
    // A firm of its own, so the earlier tests' connections do not matter.
    firmC = await asOwner({ kind: 'platform' }, async (tx) => {
      const slug = `r55i-c-${run}`;
      return (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    });
  });

  it('payroll connections start manual; the others keep a schedule', () => {
    const integrations = app.get(IntegrationsService);
    const registry = app.get(ProviderRegistry);
    expect(integrations.resolveSettings(registry.get('payroll_providers')!, {}).syncMode).toBe(
      'MANUAL',
    );
    expect(integrations.resolveSettings(registry.get('quickbooks')!, {}).syncMode).toBe('AUTO');
    expect(
      integrations.resolveSettings(registry.get('payroll_providers')!, {
        syncMode: 'AUTO',
        syncEveryMinutes: 60,
      }),
    ).toMatchObject({ syncMode: 'AUTO', syncEveryMinutes: 60 });
  });

  it('syncs an AUTO connection when it is due, as an automatic run; skips manual, paused, never-synced, busy and adapter-less ones', async () => {
    Object.assign(behavior, { syncGate: null, syncError: null, syncFailed: 0 });
    const due = await inC((tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firmC,
          provider: 'quickbooks',
          environment: 'LIVE',
          entities: ['invoices'],
          direction: 'IMPORT',
          syncMode: 'AUTO',
          syncEveryMinutes: 60,
          lastSyncAt: ago(120),
          nextSyncAt: ago(1),
        },
      }),
    );
    // TextMagic's adapter has no sync: it is never picked, due or not.
    await inC((tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firmC,
          provider: 'textmagic',
          environment: 'LIVE',
          entities: [],
          syncMode: 'AUTO',
          syncEveryMinutes: 60,
          lastSyncAt: ago(120),
          nextSyncAt: ago(1),
        },
      }),
    );

    expect(await runJob()).toEqual({ skipped: false, queued: 1 });
    const runs = await inC((tx) =>
      tx.integrationSyncRun.findMany({ where: { connectionId: due.id } }),
    );
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      entity: 'invoices',
      manual: false,
      requestedByUserId: null,
      status: 'SUCCEEDED',
      recordCount: 42,
    });
    const after = await inC((tx) =>
      tx.integrationConnection.findUniqueOrThrow({ where: { id: due.id } }),
    );
    expect(after.status).toBe('CONNECTED');
    expect(after.lastSyncAt!.getTime()).toBeGreaterThan(ago(1).getTime());
    expect(after.nextSyncAt!.getTime()).toBeGreaterThan(Date.now());
    const audit = await inC((tx) =>
      tx.auditLog.findMany({ where: { entityId: due.id, action: 'integration.sync_scheduled' } }),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorUserId).toBeNull();
    // Not due again until its next sync time.
    expect(await runJob()).toEqual({ skipped: false, queued: 0 });

    const setDue = (data: object) =>
      inC((tx) =>
        tx.integrationConnection.update({
          where: { id: due.id },
          data: {
            status: 'CONNECTED',
            statusReason: null,
            syncMode: 'AUTO',
            nextSyncAt: ago(1),
            ...data,
          },
        }),
      );
    // Manual (Auto-sync Completed Payrolls off): staff sync by hand, the scheduler never does.
    await setDue({ syncMode: 'MANUAL', syncEveryMinutes: null });
    expect(await runJob()).toEqual({ skipped: false, queued: 0 });
    // Paused, or needing attention.
    await setDue({ syncEveryMinutes: 60, status: 'PAUSED' });
    expect(await runJob()).toEqual({ skipped: false, queued: 0 });
    await setDue({ status: 'NEEDS_ATTENTION', statusReason: 'authorization_expired' });
    expect(await runJob()).toEqual({ skipped: false, queued: 0 });
    // R05: nothing before the first sync (no next sync time yet).
    await setDue({ nextSyncAt: null });
    expect(await runJob()).toEqual({ skipped: false, queued: 0 });
    // A run already queued: no second one.
    await setDue({});
    const busy = await inC((tx) =>
      tx.integrationSyncRun.create({
        data: { businessId: firmC, connectionId: due.id, entity: 'invoices', status: 'QUEUED' },
      }),
    );
    expect(await runJob()).toEqual({ skipped: false, queued: 0 });
    await inC((tx) =>
      tx.integrationSyncRun.update({
        where: { id: busy.id },
        data: { status: 'FAILED', errorCode: 'sync_failed', finishedAt: new Date() },
      }),
    );
    expect(
      await inC((tx) => tx.integrationSyncRun.count({ where: { connectionId: due.id } })),
    ).toBe(2);
    // Due again with nothing in the way: synced.
    expect(await runJob()).toEqual({ skipped: false, queued: 1 });
    expect(
      await inC((tx) =>
        tx.integrationSyncRun.count({
          where: { connectionId: due.id, status: 'SUCCEEDED', manual: false },
        }),
      ),
    ).toBe(2);
  });

  it('ends a sync with the settings changed while it ran: turned on, turned off, paused, disconnected', async () => {
    const due = await inC((tx) =>
      tx.integrationConnection.findFirstOrThrow({
        where: { businessId: firmC, provider: 'quickbooks' },
      }),
    );
    const during = async (data: object, change: object) => {
      await inC((tx) =>
        tx.integrationConnection.update({
          where: { id: due.id },
          data: { status: 'CONNECTED', statusReason: null, syncMode: 'AUTO', ...data },
        }),
      );
      let release!: () => void;
      behavior.syncGate = new Promise<void>((r) => (release = r));
      const running = await inC((tx) =>
        tx.integrationSyncRun.create({
          data: { businessId: firmC, connectionId: due.id, entity: 'invoices', status: 'QUEUED' },
          select: { id: true, entity: true },
        }),
      );
      const sync = app.get(IntegrationsService).execute(firmC, due.id, [running]);
      const current = () =>
        inC((tx) => tx.integrationConnection.findUniqueOrThrow({ where: { id: due.id } }));
      await waitFor(async () => (await current()).status === 'SYNCING');
      await inC((tx) => tx.integrationConnection.update({ where: { id: due.id }, data: change }));
      behavior.syncGate = null;
      release();
      await sync;
      return current();
    };
    const manual = { syncMode: 'MANUAL', syncEveryMinutes: null, nextSyncAt: null };
    // Turned on during the first sync (nothing scheduled yet): that sync starts the schedule.
    const on = await during(
      { ...manual, lastSyncAt: null },
      { syncMode: 'AUTO', syncEveryMinutes: 60 },
    );
    expect(on.status).toBe('CONNECTED');
    expect(on.nextSyncAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    // Turned off during a sync: nothing is scheduled after it.
    const off = await during({ syncEveryMinutes: 60 }, manual);
    expect(off).toMatchObject({ status: 'CONNECTED', syncMode: 'MANUAL', nextSyncAt: null });
    // Paused during a sync: it stays paused.
    const paused = await during({ syncEveryMinutes: 60 }, { status: 'PAUSED', nextSyncAt: null });
    expect(paused).toMatchObject({ status: 'PAUSED', nextSyncAt: null });
    // Disconnected during a sync: it stays disconnected, and the end of the sync schedules nothing.
    const gone = await during(
      { syncEveryMinutes: 60 },
      { status: 'DISCONNECTED', disconnectedAt: new Date(), nextSyncAt: null },
    );
    expect(gone).toMatchObject({ status: 'DISCONNECTED', nextSyncAt: null });
    await inC((tx) =>
      tx.integrationConnection.update({
        where: { id: due.id },
        data: { status: 'PAUSED', disconnectedAt: null },
      }),
    );
  });

  it('one API task at a time: a run that cannot take the lock skips', async () => {
    await asOwner({ kind: 'platform' }, async (tx) => {
      const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(${INTEGRATION_SYNC_LOCK_KEY}::bigint) AS locked`;
      expect(row?.locked).toBe(true);
      expect(await runJob()).toEqual({ skipped: true });
    });
  });
});
