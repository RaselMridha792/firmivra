// End-to-end: SA-SYS-F8 on an existing write path. While the firm locks the staff time zone
// (business/setting-policies), Edit Staff can set a member's zone only to the locked one or clear
// it: any other zone is 409 SETTING_LOCKED and nothing is saved. Firm-scoped only: the platform's
// SMS restriction is global, so it is covered by unit tests (test/unit/setting-precedence.test.ts)
// instead of an e2e that would switch texts off for every other test running at the same time.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { FirmSettingPolicyItem, StaffDetail } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({
  id: randomUUID(),
  email: `f8w-${key.toLowerCase()}-${run}@f8.test`,
  key,
});
const owner = person('owner');
const member = person('member');
let firm = '';
let memberId = '';
let app: INestApplication;
const TZ = 'staff.time_zone';

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: (tx: TxClient) => Promise<T>,
): Promise<T> {
  const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(db, scope, work);
  } finally {
    await db.$disconnect();
  }
}
async function call(method: 'get' | 'put' | 'post' | 'patch', path: string, body?: object) {
  const { token } = await app.get(TokenService).signLocal(owner.id, 'STAFF');
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firm)
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const editZone = async (timeZone: string | null) => {
  const { version } = StaffDetail.parse(ok(await call('get', `/staff/${memberId}`)));
  return call('patch', `/staff/${memberId}`, { version, details: { timeZone } });
};
const savedZone = () =>
  asOwner({ kind: 'business', businessId: firm }, (tx) =>
    tx.staffProfile
      .findUnique({
        where: { businessId_membershipId: { businessId: firm, membershipId: memberId } },
        select: { timeZone: true },
      })
      .then((r) => r?.timeZone ?? null),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const p of [owner, member])
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake F8W ${p.key}`,
        },
      });
    firm = (
      await tx.business.create({
        data: { slug: `f8w-${run}`, name: `Fake Firm f8w ${run}`, status: 'ACTIVE' },
        select: { id: true },
      })
    ).id;
  });
  await asOwner({ kind: 'business', businessId: firm }, async (tx) => {
    await tx.membership.create({
      data: { businessId: firm, userId: owner.id, role: 'OWNER', status: 'ACTIVE' },
    });
    memberId = (
      await tx.membership.create({
        data: { businessId: firm, userId: member.id, role: 'STAFF', status: 'ACTIVE' },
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app?.close();
});

describe('SA-SYS-F8: the firm lock on the staff time zone, in Edit Staff', () => {
  it('without a lock, any zone saves', async () => {
    ok(await editZone('America/Denver'));
    expect(await savedZone()).toBe('America/Denver');
  });

  it('with a lock, another zone is 409 SETTING_LOCKED and nothing changes', async () => {
    const lock = FirmSettingPolicyItem.parse(
      ok(
        await call('put', '/setting-policies', {
          key: TZ,
          value: 'America/Chicago',
          locked: true,
          version: null,
        }),
      ),
    );
    expect(lock.policy?.locked).toBe(true);
    const refused = await editZone('America/Los_Angeles');
    expect([refused.status, codeOf(refused)], JSON.stringify(refused.body)).toEqual([
      409,
      'SETTING_LOCKED',
    ]);
    expect(await savedZone()).toBe('America/Denver');
    // The locked zone itself, or clearing the member's own (the firm's applies): both save.
    ok(await editZone('America/Chicago'));
    expect(await savedZone()).toBe('America/Chicago');
    ok(await editZone(null));
    expect(await savedZone()).toBeNull();
  });

  it('an unlocked firm value is a default, not a lock; Reset frees the zone again', async () => {
    const current = FirmSettingPolicyItem.parse(
      ok(
        await call('put', '/setting-policies', {
          key: TZ,
          value: 'America/Chicago',
          locked: false,
          version: 1,
        }),
      ),
    );
    ok(await editZone('Europe/London'));
    ok(
      await call('post', '/setting-policies/reset', { key: TZ, version: current.policy!.version }),
    );
    ok(await editZone('Asia/Dhaka'));
    expect(await savedZone()).toBe('Asia/Dhaka');
  });
});
