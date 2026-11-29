// SA-SYS-F8 (Nov 29): storage for the settings precedence contract. A platform restriction is
// platform data written only by a SUPER_ADMIN; a firm policy is firm data, read and written by its
// own firm, readable (never writable) by the settings team. Every save is a new version and the
// database stamps who saved it.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '../src/client.js';
import { TEST_CLIENT_OPTIONS } from '../src/testing.js';

const urls = inject('dbUrls');
const owner = createPrismaClient(urls.owner, TEST_CLIENT_OPTIONS);
const app = createPrismaClient(urls.app, TEST_CLIENT_OPTIONS);

const run = randomUUID().slice(0, 8);
const ids = {
  superAdmin: randomUUID(),
  support: randomUUID(),
  firmA: '',
  firmB: '',
  actor: randomUUID(),
};
const key = `f8test_${run}.sms`;

const asSuperAdmin = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'admin', adminUserId: ids.superAdmin }, fn);
const asSupport = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'admin', adminUserId: ids.support }, fn);
const asFirm = <T>(businessId: string, fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'business', businessId, actorUserId: ids.actor }, fn);
/** Settles a promise into its error message (or 'ok'), so a rejection is never unhandled. */
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

beforeAll(async () => {
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [id, role] of [
      [ids.superAdmin, 'SUPER_ADMIN'],
      [ids.support, 'TEAM_MEMBER'],
    ] as const) {
      await tx.user.create({
        data: { id, cognitoSub: id, pool: 'ADMIN', email: `${id}@sup.test`, name: 'Fake' },
      });
      await tx.platformAdmin.create({ data: { userId: id, role } });
    }
    ids.firmA = (
      await tx.business.create({ data: { name: `F8 Fake Firm A ${run}`, slug: `f8-a-${run}` } })
    ).id;
    ids.firmB = (
      await tx.business.create({ data: { name: `F8 Fake Firm B ${run}`, slug: `f8-b-${run}` } })
    ).id;
  });
});

afterAll(async () => {
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    await tx.firmSettingPolicy.deleteMany({ where: { settingKey: key } });
    await tx.platformSettingRestriction.deleteMany({ where: { settingKey: key } });
  });
  await owner.$disconnect();
  await app.$disconnect();
});

describe('SA-SYS-F8 platform setting restrictions', () => {
  it('a SUPER_ADMIN writes a restriction; each save is a new version stamped with the admin', async () => {
    const created = await asSuperAdmin((tx) =>
      tx.platformSettingRestriction.create({
        data: { settingKey: key, value: false, reason: 'SMS carrier not registered yet' },
      }),
    );
    expect(created).toMatchObject({ version: 1, updatedByUserId: ids.superAdmin });
    const updated = await asSuperAdmin((tx) =>
      tx.platformSettingRestriction.update({
        where: { settingKey: key },
        data: { reason: 'Still waiting on the carrier' },
      }),
    );
    expect(updated.version).toBe(2);
  });

  it('an admin who is not a SUPER_ADMIN or on the team neither reads nor writes it; a firm cannot see it', async () => {
    expect(
      await asSupport((tx) =>
        tx.platformSettingRestriction.findUnique({ where: { settingKey: key } }),
      ),
    ).toBeNull();
    expect(
      await outcome(
        asSupport((tx) =>
          tx.platformSettingRestriction.create({
            data: { settingKey: `f8test_${run}.other`, value: true, reason: 'Fake' },
          }),
        ),
      ),
    ).not.toBe('ok');
    expect(
      await asFirm(ids.firmA, (tx) =>
        tx.platformSettingRestriction.findMany({ where: { settingKey: key } }),
      ),
    ).toEqual([]);
  });

  it('refuses a key outside the catalog form and an empty reason', async () => {
    expect(
      await outcome(
        asSuperAdmin((tx) =>
          tx.platformSettingRestriction.create({
            data: { settingKey: 'NoDot', value: 1, reason: 'Fake' },
          }),
        ),
      ),
    ).toMatch(/platform_setting_restrictions_values/);
    expect(
      await outcome(
        asSuperAdmin((tx) =>
          tx.platformSettingRestriction.create({
            data: { settingKey: `f8test_${run}.blank`, value: 1, reason: '  ' },
          }),
        ),
      ),
    ).toMatch(/platform_setting_restrictions_values/);
  });
});

describe('SA-SYS-F8 firm setting policies', () => {
  it('a firm writes its own lock; the actor and the next version are stamped', async () => {
    const row = await asFirm(ids.firmA, (tx) =>
      tx.firmSettingPolicy.create({
        data: { businessId: ids.firmA, settingKey: key, value: 'America/Chicago', locked: true },
      }),
    );
    expect(row).toMatchObject({ version: 1, locked: true, updatedByUserId: ids.actor });
    const unlocked = await asFirm(ids.firmA, (tx) =>
      tx.firmSettingPolicy.update({
        where: { businessId_settingKey: { businessId: ids.firmA, settingKey: key } },
        data: { locked: false },
      }),
    );
    expect(unlocked.version).toBe(2);
  });

  it('another firm neither sees nor writes it', async () => {
    expect(
      await asFirm(ids.firmB, (tx) =>
        tx.firmSettingPolicy.findMany({ where: { settingKey: key } }),
      ),
    ).toEqual([]);
    expect(
      await outcome(
        asFirm(ids.firmB, (tx) =>
          tx.firmSettingPolicy.create({
            data: { businessId: ids.firmA, settingKey: `f8test_${run}.tz`, value: 'UTC' },
          }),
        ),
      ),
    ).not.toBe('ok');
  });

  it('the settings team reads firm policies but cannot write them', async () => {
    const seen = await asSuperAdmin((tx) =>
      tx.firmSettingPolicy.findMany({ where: { settingKey: key } }),
    );
    expect(seen.map((r) => r.businessId)).toEqual([ids.firmA]);
    expect(
      await outcome(
        asSuperAdmin((tx) =>
          tx.firmSettingPolicy.create({
            data: { businessId: ids.firmB, settingKey: key, value: 'UTC' },
          }),
        ),
      ),
    ).not.toBe('ok');
  });

  it('a policy keeps its firm and setting; reset deletes the row', async () => {
    expect(
      await outcome(
        asFirm(ids.firmA, (tx) =>
          tx.firmSettingPolicy.update({
            where: { businessId_settingKey: { businessId: ids.firmA, settingKey: key } },
            data: { settingKey: `f8test_${run}.moved` },
          }),
        ),
      ),
    ).toMatch(/keeps its firm and setting/);
    await asFirm(ids.firmA, (tx) =>
      tx.firmSettingPolicy.delete({
        where: { businessId_settingKey: { businessId: ids.firmA, settingKey: key } },
      }),
    );
    expect(
      await asFirm(ids.firmA, (tx) =>
        tx.firmSettingPolicy.findMany({ where: { settingKey: key } }),
      ),
    ).toEqual([]);
  });
});
