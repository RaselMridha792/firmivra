// What a sync leaves behind when something else happens while it runs: the API restarts, the
// connection is disconnected and connected again, the secret store does not answer, or a first sync
// ends with some records failed. The provider is a fake adapter; synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { IntegrationSyncJob } from '../../src/integrations/integration-sync.job.js';
import {
  type AdapterCheck,
  AdapterError,
  INTEGRATION_ADAPTERS,
  type ProviderAdapter,
} from '../../src/integrations/provider-adapter.js';
import { MemorySecretStore, SECRET_STORE } from '../../src/integrations/secret-store.js';

const fake = {
  /** What the provider does with an object; the default brings one record in. */
  sync: (_entity: string): Promise<{ records: number; failed: number }> =>
    Promise.resolve({ records: 1, failed: 0 }),
  test: (): Promise<AdapterCheck[]> => Promise.resolve([{ key: 'AUTHENTICATION', ok: true }]),
  synced: [] as string[],
};
const normal = { ...fake };
const adapter: ProviderAdapter = {
  provider: 'tax_software',
  verifyCredentials: () => Promise.resolve({ secret: 'fake-secret', accountLabel: 'Fake' }),
  test: () => fake.test(),
  sync: ({ entity }) => {
    fake.synced.push(entity);
    return fake.sync(entity);
  },
};
class Secrets extends MemorySecretStore {
  down = false;
  override get(ref: string) {
    return this.down ? Promise.reject(new Error('store down')) : super.get(ref);
  }
}
const secrets = new Secrets();
/** Something a test holds back, and whether anyone waits for it. */
const held = () => {
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  return { gate, open };
};

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const ownerUser = { id: randomUUID(), email: `edges-${run}@r55.test` };
let businessId = '';
let conn = '';
let token = '';
let app: INestApplication;
let owner: ReturnType<typeof createPrismaClient>;

const inFirm = <T>(work: Parameters<typeof runInScope<T>>[2]) =>
  runInScope(owner, { kind: 'business', businessId }, work);
const call = (method: 'post' | 'patch', path: string, body: object = {}): Promise<Response> =>
  Promise.resolve(
    request(app.getHttpServer())
      [method](`/api/v1/business${path}`)
      .set('x-business-id', businessId)
      .set('authorization', `Bearer ${token}`)
      .send(body),
  );
const ok = (res: Response) => {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { id: string };
};
const on = (action: string, body?: object) =>
  call('post', `/integrations/connections/${conn}/${action}`, body);
const connection = () =>
  inFirm((tx) => tx.integrationConnection.findUniqueOrThrow({ where: { id: conn } }));
const set = (data: object) =>
  inFirm((tx) => tx.integrationConnection.update({ where: { id: conn }, data }));
const runs = () =>
  inFirm((tx) =>
    tx.integrationSyncRun.findMany({
      where: { connectionId: conn, entity: { not: 'test' } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  );
const until = async (what: () => Promise<boolean> | boolean) => {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    if (await what()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('timed out');
};
const ended = () =>
  until(
    async () =>
      (await runs()).every((r) => r.finishedAt) && (await connection()).status !== 'SYNCING',
  );
const syncNow = async () => {
  ok(await on('sync'));
  await ended();
};
const runJob = () => app.get(IntegrationSyncJob).run({ businessIds: [businessId], wait: true });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

beforeAll(async () => {
  owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.user.create({
      data: { ...ownerUser, cognitoSub: ownerUser.id, pool: 'STAFF', name: 'Fake owner' },
    }),
  );
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(INTEGRATION_ADAPTERS)
    .useValue([adapter])
    .overrideProvider(SECRET_STORE)
    .useValue(secrets)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email: ownerUser.email })
    .expect(200);
  token = (res.body as { token: string }).token;
});
afterAll(async () => {
  await app?.close();
  await owner?.$disconnect();
});

/** A firm of its own per test, connected and never synced, on a schedule. */
beforeEach(async () => {
  Object.assign(fake, normal, { synced: [] });
  secrets.down = false;
  const slug = `edges-${randomUUID().slice(0, 12)}`;
  businessId = (
    await runInScope(owner, { kind: 'platform' }, (tx) =>
      tx.business.create({ data: { slug, name: slug, status: 'ACTIVE' } }),
    )
  ).id;
  await inFirm((tx) =>
    tx.membership.create({
      data: { businessId, userId: ownerUser.id, role: 'OWNER', status: 'ACTIVE' },
    }),
  );
  conn = randomUUID();
  const secretRef = `firmivra/tenant/${businessId}/integrations/${conn}`;
  await secrets.put(secretRef, 'fake-secret');
  await inFirm((tx) =>
    tx.integrationConnection.create({
      data: {
        id: conn,
        businessId,
        provider: 'tax_software',
        environment: 'LIVE',
        entities: ['contacts', 'messages'],
        syncMode: 'AUTO',
        syncEveryMinutes: 60,
        secretRef,
      },
    }),
  );
});

describe('a sync the API never finished (a restart or a deploy)', () => {
  /** What is left in the database: one object under way, the next one waiting. */
  const leftOver = async (minutes: number) => {
    await set({ status: 'SYNCING', lastSyncAt: ago(600), nextSyncAt: ago(minutes) });
    await inFirm((tx) =>
      tx.integrationSyncRun.createMany({
        data: [
          {
            businessId,
            connectionId: conn,
            entity: 'contacts',
            status: 'RUNNING',
            createdAt: ago(minutes),
            startedAt: ago(minutes),
          },
          { businessId, connectionId: conn, entity: 'messages', createdAt: ago(minutes) },
        ],
      }),
    );
  };

  it('is closed as failed, and the schedule goes on', async () => {
    await leftOver(180);
    expect(await runJob()).toEqual({ skipped: false, queued: 1 });
    const all = await runs();
    expect(all.map((r) => r.status)).toEqual(['FAILED', 'FAILED', 'SUCCEEDED', 'SUCCEEDED']);
    expect(all[0]).toMatchObject({
      errorCode: 'sync_failed',
      errorMessage: 'The sync was interrupted before it finished',
    });
    expect((await connection()).status).toBe('CONNECTED');
  });

  it('does not refuse Sync Now for ever', async () => {
    await leftOver(180);
    await syncNow();
    expect(fake.synced).toEqual(['contacts', 'messages']);
  });

  it('is left alone while it may still be running', async () => {
    await leftOver(20);
    expect(await runJob()).toEqual({ skipped: false, queued: 0 });
    expect((await on('sync')).status).toBe(409);
    expect((await runs()).map((r) => r.status)).toEqual(['RUNNING', 'QUEUED']);
    expect((await connection()).status).toBe('SYNCING');
  });
});

describe('disconnected while a sync runs', () => {
  it('sends no further object, and its end changes nothing on the connection made since', async () => {
    const { gate, open } = held();
    fake.sync = async () => {
      await gate;
      throw new AdapterError('authorization_revoked');
    };
    ok(await on('sync'));
    await until(() => fake.synced.length === 1);
    ok(await on('disconnect', { confirm: true }));
    ok(await on('reconnect', { credentials: { apiKey: 'fake-key' } }));
    open();
    await until(async () => (await runs()).every((r) => r.finishedAt));
    await new Promise((r) => setTimeout(r, 300));
    expect(fake.synced).toEqual(['contacts']);
    expect((await runs()).map((r) => r.errorCode)).toEqual([
      'authorization_revoked',
      'disconnected',
    ]);
    expect(await connection()).toMatchObject({
      status: 'CONNECTED',
      statusReason: null,
      lastSyncAt: null,
      nextSyncAt: null,
    });
  });

  it('a connection test under way says so and does not bring it back', async () => {
    const { gate, open } = held();
    let asked = false;
    fake.test = async () => {
      asked = true;
      await gate;
      return [{ key: 'AUTHENTICATION', ok: false }];
    };
    const testing = on('test');
    await until(() => asked);
    ok(await on('disconnect', { confirm: true }));
    open();
    expect((await testing).status).toBe(409);
    expect(await connection()).toMatchObject({ status: 'DISCONNECTED', statusReason: null });
  });
});

describe('the secret store does not answer', () => {
  it('the sync fails and the next one can start', async () => {
    secrets.down = true;
    await syncNow();
    expect((await runs()).map((r) => r.status)).toEqual(['FAILED', 'FAILED']);
    expect(fake.synced).toEqual([]);
    secrets.down = false;
    await syncNow();
    expect(fake.synced).toEqual(['contacts', 'messages']);
  });
});

describe('the schedule', () => {
  const scheduled = async () => (await connection()).nextSyncAt?.getTime() ?? 0;

  it('starts after a first sync that left some records out, and stays through a pause and a change', async () => {
    fake.sync = () => Promise.resolve({ records: 5, failed: 1 });
    await syncNow();
    expect(await scheduled()).toBeGreaterThan(Date.now());
    ok(await on('pause'));
    expect(await scheduled()).toBe(0);
    ok(await on('resume'));
    expect(await scheduled()).toBeGreaterThan(Date.now());
    await set({ entities: ['returns'] });
    ok(await call('patch', `/integrations/connections/${conn}/settings`, { syncMode: 'MANUAL' }));
    expect(await scheduled()).toBe(0);
    ok(await call('patch', `/integrations/connections/${conn}/settings`, { syncMode: 'AUTO' }));
    expect(await scheduled()).toBeGreaterThan(Date.now());
  });

  it('waits for a first sync again once the connection is made anew', async () => {
    await set({ entities: ['returns'] });
    await syncNow();
    expect(await scheduled()).toBeGreaterThan(Date.now());
    ok(await on('disconnect', { confirm: true }));
    ok(await on('reconnect', { credentials: { apiKey: 'fake-key' } }));
    // The sync before belongs to the account connected then: saving settings starts no schedule.
    expect((await connection()).lastSyncAt).not.toBeNull();
    ok(await call('patch', `/integrations/connections/${conn}/settings`, { syncEveryMinutes: 30 }));
    expect(await scheduled()).toBe(0);
    await syncNow();
    expect(await scheduled()).toBeGreaterThan(Date.now());
  });

  it('comes back when a connection test clears the problem that stopped it', async () => {
    await syncNow();
    fake.sync = () => Promise.reject(new AdapterError('permission_missing'));
    await syncNow();
    expect(await connection()).toMatchObject({ status: 'NEEDS_ATTENTION', nextSyncAt: null });
    ok(await on('test'));
    expect((await connection()).status).toBe('CONNECTED');
    expect(await scheduled()).toBeGreaterThan(Date.now());
  });
});
