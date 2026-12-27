// FIR-70 the public website (20261226150000_website_inquiries_and_public_plans).
// The signed-out website (platform scope) reads active plans only, and adds website inquiries
// it can never change; Super Admin reads them and marks them handled; no firm sees either.
// Runs as the app role.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '../src/client.js';
import { TEST_CLIENT_OPTIONS } from '../src/testing.js';

const urls = inject('dbUrls');
const owner = createPrismaClient(urls.owner, TEST_CLIENT_OPTIONS);
const app = createPrismaClient(urls.app, TEST_CLIENT_OPTIONS);

const run = randomUUID().slice(0, 8).toUpperCase();
const ids = { admin: randomUUID(), firm: '', active: '', legacy: '' };

const asAdmin = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'admin', adminUserId: ids.admin }, fn);
const asPlatform = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'platform' }, fn);
const asFirm = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(app, { kind: 'business', businessId: ids.firm }, fn);
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

const question = {
  kind: 'FAQ_QUESTION',
  name: 'Sample Visitor',
  email: 'visitor@example.test',
  message: 'Can my team share one workspace?',
};

beforeAll(async () => {
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    await tx.user.create({
      data: {
        id: ids.admin,
        cognitoSub: ids.admin,
        pool: 'ADMIN',
        email: `${ids.admin}@website.test`,
        name: 'Fake',
      },
    });
    await tx.platformAdmin.create({ data: { userId: ids.admin, role: 'SUPER_ADMIN' } });
    ids.firm = (
      await tx.business.create({ data: { slug: `web-${run.toLowerCase()}`, name: 'Firm' } })
    ).id;
    const plan = (code: string, isActive: boolean) =>
      tx.platformPlan.create({
        data: {
          code,
          name: code,
          basePriceCents: 9_900,
          includedSeats: 1,
          displayOrder: 950,
          isActive,
          features: { create: [{ featureKey: 'clients', label: 'Clients & CRM' }] },
        },
      });
    ids.active = (await plan(`WEB_ACTIVE_${run}`, true)).id;
    ids.legacy = (await plan(`WEB_LEGACY_${run}`, false)).id;
  });
});

afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describe('active plans for the signed-out website', () => {
  it('platform scope reads an active plan and its features, never a legacy one', async () => {
    const plans = await asPlatform((tx) =>
      tx.platformPlan.findMany({
        where: { id: { in: [ids.active, ids.legacy] } },
        include: { features: true },
      }),
    );
    expect(plans.map((p) => p.id)).toEqual([ids.active]);
    expect(plans[0]?.features.map((f) => f.label)).toEqual(['Clients & CRM']);
    const legacyFeatures = await asPlatform((tx) =>
      tx.platformPlanFeature.count({ where: { planId: ids.legacy } }),
    );
    expect(legacyFeatures).toBe(0);
  });

  it('platform scope still cannot change a plan', async () => {
    const changed = await asPlatform((tx) =>
      tx.platformPlan.updateMany({ where: { id: ids.active }, data: { basePriceCents: 1 } }),
    );
    expect(changed.count).toBe(0);
  });
});

describe('website inquiries', () => {
  it('the website adds one, always NEW, and cannot change or delete it', async () => {
    const row = await asPlatform((tx) =>
      tx.websiteInquiry.create({ data: { ...question, status: 'HANDLED' } }),
    );
    expect(row.status).toBe('NEW');
    expect(row.handledAt).toBeNull();
    const changed = await asPlatform((tx) =>
      tx.websiteInquiry.updateMany({ where: { id: row.id }, data: { status: 'HANDLED' } }),
    );
    expect(changed.count).toBe(0);
    expect(
      await outcome(asPlatform((tx) => tx.websiteInquiry.delete({ where: { id: row.id } }))),
    ).toMatch(/permission denied|denied/);
  });

  it('no firm sees or adds one', async () => {
    expect(await asFirm((tx) => tx.websiteInquiry.count())).toBe(0);
    expect(await outcome(asFirm((tx) => tx.websiteInquiry.create({ data: question })))).toMatch(
      /row-level security/,
    );
  });

  it('Super Admin reads them and marks one handled; the database records who and when', async () => {
    const row = await asPlatform((tx) => tx.websiteInquiry.create({ data: question }));
    expect(await asAdmin((tx) => tx.websiteInquiry.count({ where: { id: row.id } }))).toBe(1);
    const done = await asAdmin((tx) =>
      tx.websiteInquiry.update({ where: { id: row.id }, data: { status: 'HANDLED' } }),
    );
    expect(done.handledByUserId).toBe(ids.admin);
    expect(done.handledAt).not.toBeNull();
    expect(
      await outcome(
        asAdmin((tx) =>
          tx.websiteInquiry.update({ where: { id: row.id }, data: { message: 'Edited' } }),
        ),
      ),
    ).toMatch(/only the status changes/);
  });

  it('each kind needs its own fields, and the values are checked', async () => {
    const add = (data: Record<string, unknown>) =>
      outcome(asPlatform((tx) => tx.websiteInquiry.create({ data: { ...question, ...data } })));
    expect(await add({ message: null })).toMatch(/website_inquiries_kind_fields/);
    expect(await add({ kind: 'CONTACT' })).toMatch(/website_inquiries_kind_fields/);
    expect(await add({ kind: 'CONTACT', topic: 'pricing' })).toBe('ok');
    expect(await add({ kind: 'CALLBACK', email: null, message: null })).toMatch(
      /website_inquiries_kind_fields/,
    );
    expect(await add({ kind: 'CALLBACK', phone: '555-0100', topic: 'Morning' })).toBe('ok');
    expect(await add({ kind: 'INTEGRATION_REQUEST' })).toMatch(/website_inquiries_kind_fields/);
    expect(
      await add({
        kind: 'INTEGRATION_REQUEST',
        productName: 'Sample Books',
        websiteUrl: 'https://books.example.test',
      }),
    ).toBe('ok');
    expect(await add({ kind: 'OTHER' })).toMatch(/website_inquiries_values/);
    expect(await add({ email: 'not-an-email' })).toMatch(/website_inquiries_values/);
    expect(await add({ message: 'x'.repeat(2001) })).toMatch(/website_inquiries_values/);
    expect(await add({ websiteUrl: 'javascript:alert(1)' })).toMatch(/website_inquiries_values/);
  });
});
