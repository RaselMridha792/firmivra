// End-to-end: Integrations Review 3 (R06, P13): the firm's own QuickBooks company and its
// clients' companies at once. The firm's own company is its IntegrationConnection; each client
// company is that client's BookkeepingConnection. Integrations lists both (Staff see their own
// clients' companies, a member without the Bookkeeping view and another firm none of them); a
// firm sync never writes into a client's
// books, a client sync never into another client's or the firm's; reconnecting the same company,
// the firm's or a client's, reuses its row. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  BookkeepingClientWorkspace,
  BookkeepingConnection,
  ConnectIntegrationResult,
  IntegrationCompanies,
  IntegrationSyncRun,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import {
  type AdapterConnection,
  INTEGRATION_ADAPTERS,
  type ProviderAdapter,
} from '../../src/integrations/provider-adapter.js';
import { MemorySecretStore, SECRET_STORE } from '../../src/integrations/secret-store.js';

const FIRM_REALM = '9130350000000001';
const ONE_REALM = '9130350000004821';
const TWO_REALM = '9130350000007310';

/** Every connection the fake QuickBooks was asked to sync, as the adapter received it. */
const synced: AdapterConnection[] = [];
const quickbooks: ProviderAdapter = {
  provider: 'quickbooks',
  authorizeUrl: ({ state }) => `https://login.example/authorize?state=${encodeURIComponent(state)}`,
  exchange: () =>
    Promise.resolve({
      secret: 'tok_fake_r06',
      accountLabel: 'Firm Books (fake)',
      accountId: FIRM_REALM,
    }),
  test: () => Promise.resolve([{ key: 'AUTHENTICATION', ok: true }]),
  sync: ({ connection }) => {
    synced.push(connection);
    return Promise.resolve({ records: 7, failed: 0 });
  },
};

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r06-${key}-${run}@r06.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  plainA: person('plain-a'),
  customA: person('custom-a'),
  customOffA: person('custom-off-a'),
  adminA: person('admin-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
type Firm = 'a' | 'b';
const firms = {} as Record<Firm, string>;
const clients = {} as Record<'one' | 'two' | 'foreign', string>;
/** Bookkeeping client ids (the profile the Bookkeeping page opens). */
const books = {} as Record<'one' | 'two' | 'foreign', string>;
/** Each client company's Bookkeeping connection. */
const companies = {} as Record<'one' | 'two' | 'foreign', string>;
let firmConnection = '';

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
const inFirm = <T>(firm: Firm, work: Parameters<typeof runInScope<T>>[2]) =>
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

async function call(
  method: 'get' | 'post',
  path: string,
  who: Who,
  body?: object,
  firm: Firm = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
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

/** The provider's sign-in, done: the callback with the browser's own state cookie. */
async function authorize(start: Response): Promise<void> {
  const result = ConnectIntegrationResult.parse(ok(start));
  if (result.mode !== 'REDIRECT') throw new Error('expected REDIRECT');
  const state = new URL(result.url).searchParams.get('state') ?? '';
  const cookie = (start.headers['set-cookie'] as unknown as string[])
    .find((c) => c.startsWith('fv_int_state='))
    ?.split(';')[0];
  const back = await request(app.getHttpServer())
    .get(`/api/v1/integrations/callback?state=${encodeURIComponent(state)}&code=good`)
    .set('cookie', cookie ?? '')
    .set('x-forwarded-for', viewer());
  expect(back.headers.location).toMatch(/result=connected$/);
}

const listCompanies = async (who: Who, firm: Firm = 'a') =>
  IntegrationCompanies.parse(
    ok(await call('get', '/integrations/providers/quickbooks/companies', who, undefined, firm)),
  );

async function addToBookkeeping(clientId: string, firm: Firm, who: Who): Promise<string> {
  return BookkeepingClientWorkspace.parse(
    ok(await call('post', '/bookkeeping/clients', who, { clientId }, firm), 201),
  ).id;
}

async function connectCompany(
  bk: string,
  realm: string,
  companyName: string,
  firm: Firm = 'a',
  who: Who = people.ownerA,
): Promise<Response> {
  return call(
    'post',
    `/bookkeeping/clients/${bk}/connections`,
    who,
    { provider: 'quickbooks', providerCompany: realm, companyName },
    firm,
  );
}

/** The firm's books as they stand: what a sync of the firm must never touch. */
const clientBooks = (firm: Firm = 'a') =>
  inFirm(firm, async (tx) => ({
    runs: await tx.bookkeepingSyncRun.findMany({
      where: { businessId: firms[firm] },
      select: { id: true, connectionId: true, outcome: true },
      orderBy: { id: 'asc' },
    }),
    connections: await tx.bookkeepingConnection.findMany({
      where: { businessId: firms[firm] },
      select: { id: true, engagementId: true, lastSyncAt: true, status: true },
      orderBy: { id: 'asc' },
    }),
    accounts: await tx.bookkeepingAccount.count({ where: { businessId: firms[firm] } }),
    transactions: await tx.bookkeepingTransaction.count({ where: { businessId: firms[firm] } }),
  }));

/** A Bookkeeping sync is finished by the integration worker; this stands in for it. */
const finishClientSyncs = () =>
  inFirm('a', (tx) =>
    tx.bookkeepingSyncRun.updateMany({
      where: { businessId: firms.a, outcome: 'RUNNING' },
      data: { outcome: 'SUCCESS', finishedAt: new Date() },
    }),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r06-${key}-${run}`;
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
    ['a', people.staffA.id, 'STAFF'],
    ['a', people.plainA.id, 'STAFF'],
    ['a', people.customA.id, 'STAFF'],
    ['a', people.customOffA.id, 'STAFF'],
    ['a', people.adminA.id, 'ADMIN'],
    ['b', people.ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  // Who may view Bookkeeping: Staff do not by default. One is given it in Staff Management, one by
  // a custom role; one has that role but it was taken away from them, and so it was from an Admin.
  await inFirm('a', async (tx) => {
    const role = await tx.customRole.create({
      data: { businessId: firms.a, name: `R06 Books ${run}`, basedOn: 'STAFF' },
    });
    await tx.customRolePermission.createMany({
      data: (['INTEGRATIONS', 'BOOKKEEPING'] as const).map((module) => ({
        businessId: firms.a,
        customRoleId: role.id,
        module,
        capability: 'VIEW' as const,
        granted: true,
      })),
    });
    await tx.membership.updateMany({
      where: { businessId: firms.a, userId: { in: [people.customA.id, people.customOffA.id] } },
      data: { customRoleId: role.id },
    });
    for (const [who, granted] of [
      [people.staffA, true],
      [people.customOffA, false],
      [people.adminA, false],
    ] as const) {
      const member = await tx.membership.findFirstOrThrow({
        where: { businessId: firms.a, userId: who.id },
        select: { id: true },
      });
      await tx.memberPermission.create({
        data: {
          businessId: firms.a,
          membershipId: member.id,
          module: 'BOOKKEEPING',
          capability: 'VIEW',
          granted,
        },
      });
    }
  });
  for (const firm of ['a', 'b'] as const) {
    await inFirm(firm, async (tx) => {
      await tx.service.create({
        data: {
          businessId: firms[firm],
          kind: 'BOOKKEEPING',
          name: `Fake bookkeeping ${run}`,
          status: 'ACTIVE',
        },
      });
      const mk = async (displayName: string, assignedUserId: string | null = null) =>
        (
          await tx.client.create({
            data: { businessId: firms[firm], displayName: `${displayName} ${run}`, assignedUserId },
          })
        ).id;
      if (firm === 'a') {
        clients.one = await mk('Fake Alder Bakery', people.staffA.id);
        clients.two = await mk('Fake Birch Studio');
      } else {
        clients.foreign = await mk('Fake Cedar Works');
      }
    });
  }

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
    .overrideProvider(SECRET_STORE)
    .useValue(new MemorySecretStore())
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  // The firm's own QuickBooks company (Integrations), and two client companies (Bookkeeping).
  await authorize(
    await call('post', '/integrations/providers/quickbooks/connect', people.ownerA, {
      settings: { entities: ['invoices', 'customers'], syncMode: 'MANUAL' },
      testAfterConnect: false,
    }),
  );
  firmConnection = (
    await inFirm('a', (tx) =>
      tx.integrationConnection.findFirstOrThrow({
        where: { businessId: firms.a, provider: 'quickbooks', environment: 'LIVE' },
        select: { id: true },
      }),
    )
  ).id;
  books.one = await addToBookkeeping(clients.one, 'a', people.ownerA);
  books.two = await addToBookkeeping(clients.two, 'a', people.ownerA);
  books.foreign = await addToBookkeeping(clients.foreign, 'b', people.ownerB);
  companies.one = BookkeepingConnection.parse(
    ok(await connectCompany(books.one, ONE_REALM, 'Alder Bakery LLC (fake)'), 201),
  ).id;
  companies.two = BookkeepingConnection.parse(
    ok(await connectCompany(books.two, TWO_REALM, 'Birch Studio Inc. (fake)'), 201),
  ).id;
  // Another firm may connect a company with the same id at the provider: firms never meet.
  companies.foreign = BookkeepingConnection.parse(
    ok(
      await connectCompany(books.foreign, ONE_REALM, 'Cedar Works (fake)', 'b', people.ownerB),
      201,
    ),
  ).id;
  await finishClientSyncs();
});

afterAll(async () => {
  await app.close();
});

describe('R06: the firm’s own company and its client companies', () => {
  it('lists the firm’s own company and every client company, each with its own connection', async () => {
    const list = await listCompanies(people.ownerA);
    expect(list.provider).toBe('quickbooks');
    expect(list.firm.map((c) => [c.id, c.environment, c.accountLabel])).toEqual([
      [firmConnection, 'LIVE', 'Firm Books (fake)'],
    ]);
    expect(list.clientTotal).toBe(2);
    expect(list.canViewClients).toBe(true);
    expect(
      list.clients.map((c) => [c.id, c.client.id, c.bookkeepingClientId, c.companyIdMasked]),
    ).toEqual([
      [companies.one, clients.one, books.one, '•••• 4821'],
      [companies.two, clients.two, books.two, '•••• 7310'],
    ]);
    expect(list.clients[0]).toMatchObject({
      companyName: 'Alder Bakery LLC (fake)',
      status: 'CONNECTED',
    });
    // The provider's full company id never leaves the API.
    expect(JSON.stringify(list)).not.toContain(ONE_REALM);
    expect(JSON.stringify(list)).not.toContain(TWO_REALM);

    // The list reads client data, so it is audited: the provider and counts, no names.
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { businessId: firms.a, action: 'integration.companies.listed' },
        orderBy: { createdAt: 'desc' },
        select: { actorUserId: true, entityId: true, metadata: true },
      }),
    );
    expect(audit).toMatchObject({
      actorUserId: people.ownerA.id,
      entityId: 'quickbooks',
      metadata: { provider: 'quickbooks', firmCompanies: 1, clientCompanies: 2 },
    });
    expect(JSON.stringify(audit)).not.toContain('Alder');
  });

  it('Staff see only the companies of the clients assigned to them', async () => {
    const list = await listCompanies(people.staffA);
    expect(list.firm.map((c) => c.id)).toEqual([firmConnection]);
    expect(list.clients.map((c) => c.id)).toEqual([companies.one]);
    expect(list.clientTotal).toBe(1);
  });

  it('a member without the Bookkeeping view gets the firm’s company and no client company', async () => {
    // By the role's grid, by the member's own change over a custom role, and for an Admin.
    for (const who of [people.plainA, people.customOffA, people.adminA]) {
      const list = await listCompanies(who);
      expect(list.firm.map((c) => c.id)).toEqual([firmConnection]);
      expect(list).toMatchObject({ canViewClients: false, clients: [], clientTotal: 0 });
    }
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: {
          businessId: firms.a,
          action: 'integration.companies.listed',
          actorUserId: people.plainA.id,
        },
        select: { metadata: true },
      }),
    );
    expect(audit.metadata).toMatchObject({ firmCompanies: 1, clientCompanies: 0 });
  });

  it('a custom role with the Bookkeeping view lists the client companies its member reaches', async () => {
    const reach = (assignedUserId: string | null) =>
      inFirm('a', (tx) =>
        tx.client.updateMany({
          where: { businessId: firms.a, id: clients.two },
          data: { assignedUserId },
        }),
      );
    await reach(people.customA.id);
    try {
      const list = await listCompanies(people.customA);
      expect(list.canViewClients).toBe(true);
      expect(list.clients.map((c) => c.id)).toEqual([companies.two]);
    } finally {
      await reach(null);
    }
  });

  it('another firm sees only its own company, never this firm’s', async () => {
    const list = await listCompanies(people.ownerB, 'b');
    expect(list.firm).toEqual([]);
    expect(list.clients.map((c) => [c.id, c.client.id])).toEqual([
      [companies.foreign, clients.foreign],
    ]);
    expect(JSON.stringify(list)).not.toContain(firmConnection);
    // Naming firm A from a firm B account is refused outright.
    expectError(
      await call('get', '/integrations/providers/quickbooks/companies', people.ownerB, undefined),
      404,
      'NOT_FOUND',
    );
  });

  it('answers only for an accounting provider of the catalog', async () => {
    for (const provider of ['zoom', 'not_a_provider']) {
      expectError(
        await call('get', `/integrations/providers/${provider}/companies`, people.ownerA),
        404,
        'NOT_FOUND',
      );
    }
    expectError(
      await call('get', '/integrations/providers/Bad-Key/companies', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('a firm sync updates the firm’s own company and never writes into a client’s books', async () => {
    const before = await clientBooks();
    const foreignBefore = await clientBooks('b');
    synced.length = 0;
    const started = IntegrationSyncRun.parse(
      ok(await call('post', `/integrations/connections/${firmConnection}/sync`, people.ownerA, {})),
    );
    expect(started.entity).toBe('invoices');
    await waitFor(async () =>
      inFirm('a', async (tx) => {
        const open = await tx.integrationSyncRun.count({
          where: { businessId: firms.a, status: { in: ['QUEUED', 'RUNNING'] } },
        });
        return open === 0;
      }),
    );
    // The adapter was handed the firm's own connection only, once per object.
    expect(synced.map((c) => [c.id, c.businessId, c.provider])).toEqual([
      [firmConnection, firms.a, 'quickbooks'],
      [firmConnection, firms.a, 'quickbooks'],
    ]);
    const runs = await inFirm('a', (tx) =>
      tx.integrationSyncRun.findMany({
        where: { businessId: firms.a, entity: { in: ['invoices', 'customers'] } },
        select: { connectionId: true, status: true, recordCount: true },
      }),
    );
    expect(runs).toHaveLength(2);
    for (const r of runs)
      expect(r).toEqual({ connectionId: firmConnection, status: 'SUCCEEDED', recordCount: 7 });
    // No client's books moved: no sync run, no last sync, no account, no transaction.
    expect(await clientBooks()).toEqual(before);
    expect(await clientBooks('b')).toEqual(foreignBefore);
  });

  it('a client sync stays in that client’s books, never another client’s or the firm’s', async () => {
    const firmBefore = await inFirm('a', (tx) =>
      tx.integrationConnection.findFirstOrThrow({
        where: { businessId: firms.a, id: firmConnection },
        select: { lastSyncAt: true, status: true },
      }),
    );
    const firmRuns = await inFirm('a', (tx) =>
      tx.integrationSyncRun.count({ where: { businessId: firms.a } }),
    );
    const before = await clientBooks();
    const foreignBefore = await clientBooks('b');
    ok(await call('post', `/bookkeeping/clients/${books.one}/sync`, people.ownerA, {}));
    const after = await clientBooks();
    const added = after.runs.filter((r) => !before.runs.some((b) => b.id === r.id));
    expect(added.map((r) => r.connectionId)).toEqual([companies.one]);
    const two = (s: typeof before) => s.connections.find((c) => c.id === companies.two);
    expect(two(after)).toEqual(two(before));
    expect(after.runs.filter((r) => r.connectionId === companies.two)).toEqual(
      before.runs.filter((r) => r.connectionId === companies.two),
    );
    // The firm's own company is untouched: no run, no last sync.
    expect(
      await inFirm('a', (tx) => tx.integrationSyncRun.count({ where: { businessId: firms.a } })),
    ).toBe(firmRuns);
    expect(
      await inFirm('a', (tx) =>
        tx.integrationConnection.findFirstOrThrow({
          where: { businessId: firms.a, id: firmConnection },
          select: { lastSyncAt: true, status: true },
        }),
      ),
    ).toEqual(firmBefore);
    expect(await clientBooks('b')).toEqual(foreignBefore);
    await finishClientSyncs();
  });

  it('reconnecting the same company, the firm’s or a client’s, reuses its row', async () => {
    const firmRows = () =>
      inFirm('a', (tx) =>
        tx.integrationConnection.findMany({
          where: { businessId: firms.a, provider: 'quickbooks' },
          select: { id: true, status: true },
        }),
      );
    // The firm's own company: Reconnect, then disconnect and connect again.
    await authorize(
      await call(
        'post',
        `/integrations/connections/${firmConnection}/reconnect`,
        people.ownerA,
        {},
      ),
    );
    expect(await firmRows()).toEqual([{ id: firmConnection, status: 'CONNECTED' }]);
    ok(
      await call('post', `/integrations/connections/${firmConnection}/disconnect`, people.ownerA, {
        confirm: true,
      }),
    );
    expect(await firmRows()).toEqual([{ id: firmConnection, status: 'DISCONNECTED' }]);
    await authorize(
      await call('post', '/integrations/providers/quickbooks/connect', people.ownerA, {
        testAfterConnect: false,
      }),
    );
    expect(await firmRows()).toEqual([{ id: firmConnection, status: 'CONNECTED' }]);

    // A client's company: disconnect and connect the same company again.
    ok(
      await call('post', `/bookkeeping/connections/${companies.one}/disconnect`, people.ownerA, {}),
    );
    const again = BookkeepingConnection.parse(
      ok(await connectCompany(books.one, ONE_REALM, 'Alder Bakery LLC (fake)'), 201),
    );
    expect(again.id).toBe(companies.one);
    expect(
      await inFirm('a', (tx) =>
        tx.bookkeepingConnection.count({
          where: { businessId: firms.a, provider: 'quickbooks', providerCompanyId: ONE_REALM },
        }),
      ),
    ).toBe(1);
    // The same company can't be a second client's, nor a second company for the same client.
    expectError(
      await connectCompany(books.two, ONE_REALM, 'Alder again'),
      409,
      'COMPANY_ALREADY_CONNECTED',
    );
    expectError(
      await connectCompany(books.one, '9130350000009999', 'Another company'),
      409,
      'CONNECTION_EXISTS',
    );
    await finishClientSyncs();

    const list = await listCompanies(people.ownerA);
    expect(list.firm.map((c) => c.id)).toEqual([firmConnection]);
    expect(list.clients.map((c) => c.id)).toEqual([companies.one, companies.two]);
  });
});
