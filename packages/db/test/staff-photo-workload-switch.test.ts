// Staff Review 3 R05 and R06 (owner's approval, Dec 23; migration staff_photo_and_workload_switch):
// memberships.photo_key holds only a key under the firm's own staff-photos prefix, and
// staff_profiles.workload_limit_enabled is on only with a saved maximum. The backfill turns the
// switch on where a maximum was saved. A firm never reads or changes another firm's rows.
// Runs as the app role under RLS; the backfill as the owner.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);
const mine = () => ({ businessId_userId: { businessId: f.firmA, userId: f.memberA } });
const membershipOf = (userId: string) => A().membership.findFirstOrThrow({ where: { userId } });
const profileOf = (membershipId: string) => ({
  businessId_membershipId: { businessId: f.firmA, membershipId },
});

beforeAll(async () => {
  f = await createTwoFirms(owner, 'r3sph');
});

describe('memberships.photo_key (R05)', () => {
  it('is empty at first and takes a key under the firm’s own staff-photos prefix', async () => {
    await expect(A().membership.findUniqueOrThrow({ where: mine() })).resolves.toMatchObject({
      photoKey: null,
    });
    const key = `tenant/${f.firmA}/staff-photos/fake-photo_1.webp`;
    await expect(
      A().membership.update({ where: mine(), data: { photoKey: key } }),
    ).resolves.toMatchObject({ photoKey: key });
    await expect(
      A().membership.update({ where: mine(), data: { photoKey: null } }),
    ).resolves.toMatchObject({ photoKey: null });
  });

  it('refuses another firm’s prefix, another folder and an unsafe path', async () => {
    for (const photoKey of [
      `tenant/${f.firmB}/staff-photos/fake.png`,
      `tenant/${f.firmA}/offices/fake.png`,
      `tenant/${f.firmA}/staff-photos-other/fake.png`,
      `staff-photos/fake.png`,
      `tenant/${f.firmA}/staff-photos/../../${f.firmB}/staff-photos/fake.png`,
      `tenant/${f.firmA}/staff-photos/fake photo.png`,
      '',
    ]) {
      expect(
        await failure(A().membership.update({ where: mine(), data: { photoKey } })),
        photoKey,
      ).toMatch(/memberships_photo_key/);
    }
  });

  it("is firm A's own: firm B neither reads nor changes it", async () => {
    const key = `tenant/${f.firmA}/staff-photos/fake-own.jpg`;
    await A().membership.update({ where: mine(), data: { photoKey: key } });
    expect(await B().membership.findMany({ where: { photoKey: key } })).toEqual([]);
    const changed = await B().membership.updateMany({
      where: { businessId: f.firmA, userId: f.memberA },
      data: { photoKey: null },
    });
    expect(changed.count).toBe(0);
    await expect(
      A().membership.findUniqueOrThrow({ where: mine(), select: { photoKey: true } }),
    ).resolves.toEqual({ photoKey: key });
  });
});

describe('staff_profiles.workload_limit_enabled (R06)', () => {
  it('is off for a new profile, with or without a maximum', async () => {
    const m = await membershipOf(f.memberA);
    const profile = await A().staffProfile.create({
      data: { businessId: f.firmA, membershipId: m.id, maxWorkload: 40 },
    });
    expect(profile).toMatchObject({ workloadLimitEnabled: false, maxWorkload: 40 });
  });

  it('is on only with a saved maximum', async () => {
    const m = await membershipOf(f.memberA);
    const where = profileOf(m.id);
    await expect(
      A().staffProfile.update({ where, data: { workloadLimitEnabled: true } }),
    ).resolves.toMatchObject({ workloadLimitEnabled: true, maxWorkload: 40 });
    // Clearing the number while the switch is on is refused; off keeps the number.
    expect(await failure(A().staffProfile.update({ where, data: { maxWorkload: null } }))).toMatch(
      /staff_profiles_workload_limit/,
    );
    await expect(
      A().staffProfile.update({ where, data: { workloadLimitEnabled: false } }),
    ).resolves.toMatchObject({ workloadLimitEnabled: false, maxWorkload: 40 });
    await A().staffProfile.update({ where, data: { maxWorkload: null } });
    expect(
      await failure(A().staffProfile.update({ where, data: { workloadLimitEnabled: true } })),
    ).toMatch(/staff_profiles_workload_limit/);

    const other = await membershipOf(f.member2A);
    expect(
      await failure(
        A().staffProfile.create({
          data: { businessId: f.firmA, membershipId: other.id, workloadLimitEnabled: true },
        }),
      ),
    ).toMatch(/staff_profiles_workload_limit/);
  });

  it("the migration's backfill turns it on where a maximum is saved, in every firm", async () => {
    const withMax = await membershipOf(f.memberA);
    const without = await membershipOf(f.member2A);
    await A().staffProfile.update({
      where: profileOf(withMax.id),
      data: { maxWorkload: 25, workloadLimitEnabled: false },
    });
    await A().staffProfile.create({ data: { businessId: f.firmA, membershipId: without.id } });
    const inB = await B().membership.findFirstOrThrow({ where: { userId: f.memberB } });
    await B().staffProfile.create({
      data: { businessId: f.firmB, membershipId: inB.id, maxWorkload: 7 },
    });

    const sql = readFileSync(
      new URL(
        '../prisma/migrations/20261223100000_staff_photo_and_workload_switch/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const start = sql.indexOf('DO $$');
    const backfill = sql.slice(start, sql.indexOf('$$;', start) + 3);
    expect(backfill).toMatch(/FOREACH firm IN ARRAY firms LOOP[\s\S]*UPDATE staff_profiles/);
    await owner.$executeRawUnsafe(backfill);

    await expect(
      A().staffProfile.findUniqueOrThrow({ where: profileOf(withMax.id) }),
    ).resolves.toMatchObject({ workloadLimitEnabled: true, maxWorkload: 25 });
    await expect(
      A().staffProfile.findUniqueOrThrow({ where: profileOf(without.id) }),
    ).resolves.toMatchObject({ workloadLimitEnabled: false, maxWorkload: null });
    await expect(
      B().staffProfile.findUniqueOrThrow({
        where: { businessId_membershipId: { businessId: f.firmB, membershipId: inB.id } },
      }),
    ).resolves.toMatchObject({ workloadLimitEnabled: true, maxWorkload: 7 });
  });

  it("is firm A's own: firm B neither reads nor changes it", async () => {
    const m = await membershipOf(f.memberA);
    expect(await B().staffProfile.findMany({ where: { membershipId: m.id } })).toEqual([]);
    const changed = await B().staffProfile.updateMany({
      where: { businessId: f.firmA, membershipId: m.id },
      data: { workloadLimitEnabled: false },
    });
    expect(changed.count).toBe(0);
    await expect(
      A().staffProfile.findUniqueOrThrow({ where: profileOf(m.id) }),
    ).resolves.toMatchObject({ workloadLimitEnabled: true });
  });
});
