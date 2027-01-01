// End-to-end: SA-SYS-F8, the settings precedence API. Super Admin's platform restrictions
// (admin/system-settings/precedence) and the firm's own value and lock for a catalog setting
// (business/setting-policies): versions, refusals, the audit rows, Owner/Admin only, and one
// firm never sees another's. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AdminSettingPrecedenceItem,
  AdminSettingPrecedenceList,
  FirmSettingPolicyItem,
  FirmSettingPolicyList,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
type Person = { id: string; email: string; key: string; pool: 'STAFF' | 'ADMIN' };
const person = (key: string, pool: Person['pool'] = 'STAFF'): Person => ({
  id: randomUUID(),
  email: `f8-${key.toLowerCase()}-${run}@f8.test`,
  key,
  pool,
});
const people = {
  super1: person('super1', 'ADMIN'),
  ownerA: person('ownerA'),
  adminA: person('adminA'),
  staffA: person('staffA'),
  ownerB: person('ownerB'),
};
const { super1, ownerA, adminA, staffA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
let app: INestApplication;
const SMS = 'notifications.sms';
const TZ = 'staff.time_zone';

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: (tx: TxClient) => Promise<T>,
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, work);
  } finally {
    await owner.$disconnect();
  }
}

async function adminCall(method: 'get' | 'put' | 'post', path: string, body?: object) {
  const tok = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email: super1.email })
    .expect(200);
  const req = request(app.getHttpServer())
    [method](`/api/v1/admin/system-settings/precedence${path}`)
    .set('authorization', `Bearer ${(tok.body as { token: string }).token}`);
  return body === undefined ? req : req.send(body);
}
async function firmCall(
  method: 'get' | 'put' | 'post',
  path: string,
  who: Person,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/setting-policies${path}`)
    .set('x-business-id', firms[firm])
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code?: string) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  if (code) expect(codeOf(res), JSON.stringify(res.body)).toBe(code);
};
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const adminItem = async (key: string) =>
  AdminSettingPrecedenceList.parse(ok(await adminCall('get', ''))).items.find(
    (i) => i.key === key,
  )!;
const firmItem = async (key: string, who = ownerA, firm: 'a' | 'b' = 'a') =>
  FirmSettingPolicyList.parse(ok(await firmCall('get', '', who, undefined, firm))).items.find(
    (i) => i.key === key,
  )!;

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const p of Object.values(people))
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: p.pool,
          email: p.email,
          name: `Fake F8 ${p.key}`,
        },
      });
    await tx.platformAdmin.create({ data: { userId: super1.id } });
    for (const key of ['a', 'b'] as const) {
      firms[key] = (
        await tx.business.create({
          data: { slug: `f8-${key}-${run}`, name: `Fake Firm f8 ${key}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, p, role] of [
    ['a', ownerA, 'OWNER'],
    ['a', adminA, 'ADMIN'],
    ['a', staffA, 'STAFF'],
    ['b', ownerB, 'OWNER'],
  ] as const) {
    await asOwner({ kind: 'business', businessId: firms[firm] }, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm], userId: p.id, role, status: 'ACTIVE' },
      }),
    );
  }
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

describe('Super Admin: platform restrictions', () => {
  it('lists the catalog with each level, where values live and what it touches', async () => {
    const list = AdminSettingPrecedenceList.parse(ok(await adminCall('get', '')));
    expect(list.items.map((i) => i.key)).toEqual([
      SMS,
      TZ,
      'firm.date_format',
      'audit.retention_days',
      'tax_payment.lead_business_days',
      'tax_payment.cutoff_time',
    ]);
    expect(list.items.find((i) => i.key === TZ)).toMatchObject({
      platformRestriction: false,
      firmLock: true,
      userChoice: true,
      userValueAt: 'staff_profiles.time_zone',
    });
  });

  it('sets one with a reason, refuses a stale version or a value it may not force, and lifts it', async () => {
    const before = await adminItem(SMS);
    const version = before.restriction?.version ?? null;
    const reason = `Fake carrier outage ${run}`;
    const set = AdminSettingPrecedenceItem.parse(
      ok(await adminCall('put', '/restriction', { key: SMS, value: false, reason, version })),
    );
    expect(set.restriction).toMatchObject({
      value: false,
      reason,
      version: (version ?? 0) + 1,
      updatedBy: 'Fake F8 super1',
    });
    expectError(
      await adminCall('put', '/restriction', { key: SMS, value: false, reason, version }),
      409,
      'SAVE_CONFLICT',
    );
    // Texts can only be forced off; the time zone is not a platform-level setting.
    expectError(
      await adminCall('put', '/restriction', { key: SMS, value: true, reason, version: null }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await adminCall('put', '/restriction', { key: TZ, value: 'UTC', reason, version: null }),
      400,
      'VALIDATION_FAILED',
    );
    // The firm sees it, with the reason.
    expect((await firmItem(SMS)).restriction).toEqual({ value: false, reason });

    const v = set.restriction!.version;
    expectError(
      await adminCall('post', '/restriction/lift', { key: SMS, reason: 'Fake', version: v + 5 }),
      409,
      'SAVE_CONFLICT',
    );
    const lifted = AdminSettingPrecedenceItem.parse(
      ok(
        await adminCall('post', '/restriction/lift', {
          key: SMS,
          reason: 'Fake fixed',
          version: v,
        }),
      ),
    );
    expect(lifted.restriction).toBeNull();

    const actions = await asOwner({ kind: 'platform' }, (tx) =>
      tx.auditLog.findMany({
        where: { actorUserId: super1.id, entityType: 'platform_setting_restriction' },
        select: { action: true, severity: true },
      }),
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        { action: 'system_settings.restriction_set', severity: 'HIGH' },
        { action: 'system_settings.restriction_lifted', severity: 'HIGH' },
      ]),
    );
  });

  it('a firm user cannot reach it', async () => {
    const { token } = await app.get(TokenService).signLocal(ownerA.id, 'STAFF');
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/system-settings/precedence')
      .set('x-business-id', firms.a)
      .set('authorization', `Bearer ${token}`);
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.status).toBeLessThan(500);
  });
});

describe('Firm: setting policies and locks', () => {
  it("the Owner locks the staff time zone; a stale save is refused; firm B doesn't see it", async () => {
    expect((await firmItem(TZ)).policy).toBeNull();
    const body = { key: TZ, value: 'America/Chicago', locked: true, version: null };
    const set = FirmSettingPolicyItem.parse(ok(await firmCall('put', '', ownerA, body)));
    expect(set.policy).toMatchObject({
      value: 'America/Chicago',
      locked: true,
      version: 1,
      updatedBy: 'Fake F8 ownerA',
    });
    expectError(await firmCall('put', '', ownerA, body), 409, 'SAVE_CONFLICT');
    const changed = FirmSettingPolicyItem.parse(
      ok(await firmCall('put', '', adminA, { ...body, value: 'America/Denver', version: 1 })),
    );
    expect(changed.policy).toMatchObject({
      value: 'America/Denver',
      version: 2,
      updatedBy: 'Fake F8 adminA',
    });

    expect((await firmItem(TZ, ownerB, 'b')).policy).toBeNull();
    const counts = (await adminItem(TZ)).firmPolicies;
    expect(counts.total).toBeGreaterThanOrEqual(1);
    expect(counts.locked).toBeGreaterThanOrEqual(1);
  });

  it('refuses a bad time zone, a setting the firm cannot lock, and Staff', async () => {
    expectError(
      await firmCall('put', '', ownerA, {
        key: TZ,
        value: 'Mars/Base',
        locked: true,
        version: null,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await firmCall('put', '', ownerA, {
        key: 'firm.date_format',
        value: 'YYYY-MM-DD',
        locked: true,
        version: null,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await firmCall('get', '', staffA), 403);
    expectError(
      await firmCall('put', '', staffA, { key: TZ, value: 'UTC', locked: false, version: null }),
      403,
    );
  });

  it('Reset removes the row (inherit again), once, and both saves are audited', async () => {
    const v = (await firmItem(TZ)).policy!.version;
    expectError(
      await firmCall('post', '/reset', ownerA, { key: TZ, version: v + 1 }),
      409,
      'SAVE_CONFLICT',
    );
    const reset = FirmSettingPolicyItem.parse(
      ok(await firmCall('post', '/reset', ownerA, { key: TZ, version: v })),
    );
    expect(reset.policy).toBeNull();
    expectError(
      await firmCall('post', '/reset', ownerA, { key: TZ, version: v }),
      409,
      'SAVE_CONFLICT',
    );
    const actions = await asOwner({ kind: 'business', businessId: firms.a }, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a, entityType: 'firm_setting_policy' },
        select: { action: true },
      }),
    );
    expect(actions.map((a) => a.action).sort()).toEqual([
      'settings.policy_reset',
      'settings.policy_set',
      'settings.policy_set',
    ]);
  });
});
