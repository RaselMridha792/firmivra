// SA-SUB-R1b and SA-SUB-C4 (Nov 30): open invitations in the daily firm rollup (counts only, never
// negative) and the suspension kind stored with a suspension, only while it is suspended.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '../src/client.js';
import { TEST_CLIENT_OPTIONS } from '../src/testing.js';

const urls = inject('dbUrls');
const owner = createPrismaClient(urls.owner, TEST_CLIENT_OPTIONS);
const app = createPrismaClient(urls.app, TEST_CLIENT_OPTIONS);

const run = randomUUID().slice(0, 8);
const ids = { admin: randomUUID(), firm: '', plan: '' };
const asAdmin = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'admin', adminUserId: ids.admin }, fn);
const asPlatform = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'platform' }, fn);
/** Settles a promise into its error message (or 'ok'), so a rejection is never unhandled. */
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

beforeAll(async () => {
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    await tx.user.create({
      data: {
        id: ids.admin,
        cognitoSub: ids.admin,
        pool: 'ADMIN',
        email: `${ids.admin}@c4.test`,
        name: 'Fake',
      },
    });
    await tx.platformAdmin.create({ data: { userId: ids.admin, role: 'SUPER_ADMIN' } });
    ids.firm = (await tx.business.create({ data: { slug: `c4-${run}`, name: 'Fake C4' } })).id;
    ids.plan = (
      await tx.platformPlan.create({
        data: {
          code: `C4_PLAN_${run.toUpperCase()}`,
          name: 'C4 Plan',
          basePriceCents: 9_900,
          includedSeats: 3,
          displayOrder: 91,
        },
      })
    ).id;
  });
});

afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describe('SA-SUB-C4: the suspension kind', () => {
  it('is kept with SUSPENDED, refused on any other status, and may be null on an older row', async () => {
    const sub = await asAdmin((tx) =>
      tx.platformFirmSubscription.create({
        data: { businessId: ids.firm, planId: ids.plan, seatsIncluded: 3, status: 'ACTIVE' },
      }),
    );
    // A kind on an active subscription: the CHECK refuses it.
    expect(
      await outcome(
        asAdmin((tx) =>
          tx.platformFirmSubscription.update({
            where: { id: sub.id },
            data: { suspensionKind: 'ADMIN' },
          }),
        ),
      ),
    ).toMatch(/platform_firm_subscriptions_suspension_kind/);
    // Suspended with its kind.
    const suspended = await asAdmin((tx) =>
      tx.platformFirmSubscription.update({
        where: { id: sub.id },
        data: {
          status: 'SUSPENDED',
          suspendedAt: new Date(),
          suspendedReason: 'Fake unpaid',
          suspensionKind: 'NONPAYMENT',
        },
      }),
    );
    expect(suspended.suspensionKind).toBe('NONPAYMENT');
    // Resumed while keeping the kind: refused; resumed and cleared: fine.
    expect(
      await outcome(
        asAdmin((tx) =>
          tx.platformFirmSubscription.update({ where: { id: sub.id }, data: { status: 'ACTIVE' } }),
        ),
      ),
    ).toMatch(/platform_firm_subscriptions_suspension_kind/);
    const resumed = await asAdmin((tx) =>
      tx.platformFirmSubscription.update({
        where: { id: sub.id },
        data: { status: 'ACTIVE', suspensionKind: null },
      }),
    );
    expect(resumed.suspensionKind).toBeNull();
    // A suspension stored before the column (no kind) stays valid.
    const older = await asAdmin((tx) =>
      tx.platformFirmSubscription.update({
        where: { id: sub.id },
        data: { status: 'SUSPENDED', suspendedAt: new Date() },
      }),
    );
    expect(older.suspensionKind).toBeNull();
  });
});

describe('SA-SUB-R1b: open invitations in the daily firm rollup', () => {
  it('defaults to 0, keeps a count, and refuses a negative one', async () => {
    const day = new Date('2026-11-30T00:00:00.000Z');
    const row = await asPlatform((tx) =>
      tx.platformFirmMetricsDaily.create({ data: { day, businessId: ids.firm, totalUsers: 4 } }),
    );
    expect(row.pendingInvites).toBe(0);
    const counted = await asPlatform((tx) =>
      tx.platformFirmMetricsDaily.update({
        where: { day_businessId: { day, businessId: ids.firm } },
        data: { pendingInvites: 2 },
      }),
    );
    expect(counted.pendingInvites).toBe(2);
    expect(
      await outcome(
        asPlatform((tx) =>
          tx.platformFirmMetricsDaily.update({
            where: { day_businessId: { day, businessId: ids.firm } },
            data: { pendingInvites: -1 },
          }),
        ),
      ),
    ).toMatch(/platform_firm_metrics_daily_pending_invites/);
    // Super Admin reads it with the rest of the rollup.
    const read = await asAdmin((tx) =>
      tx.platformFirmMetricsDaily.findUnique({
        where: { day_businessId: { day, businessId: ids.firm } },
        select: { pendingInvites: true },
      }),
    );
    expect(read?.pendingInvites).toBe(2);
  });
});
