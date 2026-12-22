// End-to-end: Services & Pricing Review 3, package checkout (R9, R3/R10, R13). A client buys one
// of the firm's LIVE packages: the totals come from the catalog, a $0 order completes with no
// card, the same key twice is one order, and a code that does not apply is named. The firm's test
// order completes with no invoice, charge or notice and is counted apart. Another firm can
// neither see nor place this firm's orders. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { z } from 'zod';
import {
  CatalogService,
  PackageCheckoutQuote,
  PackageOrder,
  PackageOrderSummary,
  Promotion,
  PromotionList,
  PublicPackage,
  ServiceCategory,
  ServicePackage,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t67co-${key}-${run}@t67.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  clientA: person('client-a'),
  otherClientA: person('other-client-a'),
  ownerB: person('owner-b'),
  clientB: person('client-b'),
};
type Who = { email: string };
const ids = {
  firmA: '',
  firmB: '',
  slugA: '',
  slugB: '',
  clientA: '',
  otherClientA: '',
  clientB: '',
};

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => {
  viewers += 1;
  return `198.53.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
};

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

type Method = 'get' | 'post' | 'put';
async function firm(
  method: Method,
  path: string,
  who: Who | undefined,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/catalog${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
async function portal(
  method: Method,
  path: string,
  who: Who | undefined,
  body?: object,
  slug = ids.slugA,
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/portal/${slug}/me${path}`)
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const errorOf = (res: Response) =>
  (res.body as { error?: { code: string; message: string; details?: { path: string }[] } }).error;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, errorOf(res)?.code], JSON.stringify(res.body)).toEqual([status, code]);

/** Parses with the contract and refuses anything the response has beyond it. */
function exact<S extends z.ZodType>(schema: S, res: Response, status = 200): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}

async function asOwner<T>(
  businessId: string,
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, { kind: 'business', businessId }, work);
  } finally {
    await owner.$disconnect();
  }
}

let n = 0;
const name = (what: string) => `Fake ${what} ${run} ${(n += 1)}`;
const code = (what: string) => `${what}-${run}-${(n += 1)}`.toUpperCase();

let categoryId = '';
const mkService = async (body: object = {}) =>
  exact(
    CatalogService,
    await firm('post', '/services', people.ownerA, {
      name: name('service'),
      categoryId,
      shortDescription: 'A fake service',
      pricingType: 'FIXED',
      basePriceCents: 25_000,
      activate: true,
      ...body,
    }),
    201,
  );
/** A LIVE package at $200.00 with two add-ons clients may choose. */
const mkPackage = async (body: object = {}, service?: { id: string }) => {
  const s = service ?? (await mkService());
  return exact(
    ServicePackage,
    await firm('post', '/packages', people.ownerA, {
      name: name('package'),
      categoryId,
      shortDescription: 'A fake package',
      services: [{ serviceId: s.id, included: true }],
      packagePriceCents: 20_000,
      addOns: [
        { name: 'Rush filing', description: null, priceCents: 2_500, offered: true },
        { name: 'Extra review', description: null, priceCents: 1_000, offered: true },
      ],
      visibleToClients: true,
      allowClientAddOns: true,
      displayOnWebsite: true,
      activate: true,
      ...body,
    }),
    201,
  );
};
const mkPromotion = async (body: object = {}) =>
  exact(
    Promotion,
    await firm('post', '/promotions', people.ownerA, {
      name: name('promotion'),
      discountType: 'PERCENTAGE',
      value: 1_000,
      appliesTo: 'ALL',
      stackable: true,
      activate: true,
      ...body,
    }),
    201,
  );
const quote = async (packageId: string, body: object = {}, who: Who = people.clientA) =>
  exact(
    PackageCheckoutQuote,
    await portal('post', `/packages/${packageId}/checkout/quote`, who, body),
  );
const place = (packageId: string, body: object = {}, who: Who = people.clientA) =>
  portal('post', `/packages/${packageId}/orders`, who, {
    idempotencyKey: randomUUID(),
    ...body,
  });
const orderRows = (where: object, businessId = ids.firmA) =>
  asOwner(businessId, (tx) => tx.packageOrder.findMany({ where: { businessId, ...where } }));
const invoiceOf = (id: string) =>
  asOwner(ids.firmA, (tx) =>
    tx.invoice.findFirstOrThrow({
      where: { businessId: ids.firmA, id },
      include: { lines: { orderBy: { sortOrder: 'asc' } }, payments: true },
    }),
  );
/** Everything that could tell a client something: bell items, messages and portal activity. */
const noticeCounts = () =>
  asOwner(ids.firmA, async (tx) => ({
    notifications: await tx.notification.count({ where: { businessId: ids.firmA } }),
    outbound: await tx.outboundMessage.count({ where: { businessId: ids.firmA } }),
  }));
const auditActions = (entityId: string) =>
  asOwner(ids.firmA, async (tx) =>
    (await tx.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } })).map(
      (r) => r.action,
    ),
  );

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key.toLowerCase().includes('client') ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake T67 ${key}`,
        },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `t67co-${key.toLowerCase()}-${run}`;
      if (key === 'firmA') ids.slugA = slug;
      else ids.slugB = slug;
      ids[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  const members = [
    [ids.firmA, people.ownerA.id, 'OWNER'],
    [ids.firmA, people.staffA.id, 'STAFF'],
    [ids.firmB, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(owner, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  const logins = [
    ['clientA', ids.firmA, people.clientA],
    ['otherClientA', ids.firmA, people.otherClientA],
    ['clientB', ids.firmB, people.clientB],
  ] as const;
  for (const [key, businessId, p] of logins) {
    ids[key] = await runInScope(owner, { kind: 'business', businessId }, async (tx) => {
      const client = await tx.client.create({
        data: { businessId, displayName: `Fake checkout ${key} ${run}` },
        select: { id: true },
      });
      await tx.clientAccount.create({
        data: { businessId, userId: p.id, email: p.email, status: 'ACTIVE', clientId: client.id },
      });
      return client.id;
    });
  }
  await owner.$disconnect();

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

  categoryId = exact(
    ServiceCategory,
    await firm('post', '/categories', people.ownerA, { name: name('category') }),
    201,
  ).id;
});

afterAll(async () => {
  await app.close();
});

describe('R3/R10: the checkout totals', () => {
  it('shows the base, add-ons, discounts, tax and the total, from the catalog', async () => {
    const pkg = await mkPackage();
    const [rush, review] = pkg.addOns;
    // The public page gives the add-ons' ids, which is what checkout sends back.
    const page = exact(
      PublicPackage,
      await request(app.getHttpServer()).get(`/api/v1/portal/${ids.slugA}/packages/${pkg.id}`),
    );
    expect(page.details?.addOns.map((a) => a.id)).toEqual([rush!.id, review!.id]);

    const plain = await quote(pkg.id);
    expect(plain).toMatchObject({
      packageId: pkg.id,
      packageName: pkg.name,
      baseCents: 20_000,
      addOns: [],
      subtotalCents: 20_000,
      discounts: [],
      discountCents: 0,
      taxCents: 0,
      totalCents: 20_000,
      promo: null,
      paymentRequired: true,
    });

    const promoCode = code('ten');
    await mkPromotion({ promoCode });
    const withAll = await quote(pkg.id, { addOnIds: [rush!.id, review!.id], promoCode });
    expect(withAll).toMatchObject({
      baseCents: 20_000,
      addOns: [
        { id: rush!.id, name: 'Rush filing', priceCents: 2_500 },
        { id: review!.id, name: 'Extra review', priceCents: 1_000 },
      ],
      subtotalCents: 23_500,
      // 10% of the package's price; the add-ons keep theirs.
      discounts: [
        { kind: 'PROMOTION', name: `Promo code ${promoCode}`, code: promoCode, cents: 2_000 },
      ],
      discountCents: 2_000,
      totalCents: 21_500,
      paymentRequired: true,
    });
    expect(withAll.promo).toMatchObject({
      code: promoCode,
      result: 'APPLIES',
      discountCents: 2_000,
    });
    // A lower-case code is the same code.
    expect((await quote(pkg.id, { promoCode: promoCode.toLowerCase() })).discountCents).toBe(2_000);
    // A quote saves nothing.
    expect(await orderRows({ packageId: pkg.id })).toEqual([]);
  });

  it('adds the default tax rate when every included service is taxable', async () => {
    await asOwner(ids.firmA, (tx) =>
      tx.invoiceTaxRate.create({
        data: { businessId: ids.firmA, name: name('tax'), rateBps: 800, isDefault: true },
      }),
    );
    const taxed = await mkPackage({}, await mkService({ taxable: true }));
    const untaxed = await mkPackage();
    expect(await quote(taxed.id)).toMatchObject({
      subtotalCents: 20_000,
      taxRateBps: 800,
      taxCents: 1_600,
      totalCents: 21_600,
    });
    expect(await quote(untaxed.id)).toMatchObject({ taxRateBps: 0, taxCents: 0 });

    // The order and its invoice carry the same figures.
    const order = exact(PackageOrder, await place(taxed.id));
    expect(order).toMatchObject({ taxCents: 1_600, totalCents: 21_600 });
    expect(await invoiceOf(order.invoiceId!)).toMatchObject({
      subtotalCents: 20_000,
      taxCents: 1_600,
      totalCents: 21_600,
    });
  });

  it('never takes a price, a client or a firm from the request', async () => {
    const pkg = await mkPackage();
    for (const extra of [
      { totalCents: 1 },
      { clientId: ids.otherClientA },
      { businessId: ids.firmB },
      { discount: { type: 'PERCENTAGE', value: 10_000, reason: 'x' } },
      { isTest: true },
    ]) {
      expectError(await place(pkg.id, extra), 400, 'VALIDATION_FAILED');
    }
    expectError(await place(pkg.id, { addOnIds: [randomUUID()] }), 400, 'VALIDATION_FAILED');
    expectError(await place(pkg.id, { idempotencyKey: 'not-a-key' }), 400, 'VALIDATION_FAILED');
    expect(await orderRows({ packageId: pkg.id })).toEqual([]);
  });

  it('sells only a LIVE package with a price', async () => {
    const hidden = await mkPackage({ visibleToClients: false, displayOnWebsite: false });
    expectError(
      await portal('post', `/packages/${hidden.id}/checkout/quote`, people.clientA, {}),
      409,
      'PACKAGE_NOT_AVAILABLE',
    );
    expectError(await place(hidden.id), 409, 'PACKAGE_NOT_AVAILABLE');
    const noAddOns = await mkPackage({ allowClientAddOns: false });
    expectError(
      await place(noAddOns.id, { addOnIds: [noAddOns.addOns[0]!.id] }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await place(randomUUID()), 404, 'NOT_FOUND');
  });
});

describe('a real order with something to pay', () => {
  it('makes one order and its open invoice, charges nothing here and is audited', async () => {
    const pkg = await mkPackage();
    const rush = pkg.addOns[0]!;
    const order = exact(PackageOrder, await place(pkg.id, { addOnIds: [rush.id] }));
    expect(order).toMatchObject({
      packageId: pkg.id,
      packageName: pkg.name,
      addOns: [{ name: 'Rush filing', priceCents: 2_500 }],
      subtotalCents: 22_500,
      discountCents: 0,
      totalCents: 22_500,
      status: 'AWAITING_PAYMENT',
      isTest: false,
      paidAt: null,
    });
    const invoice = await invoiceOf(order.invoiceId!);
    expect(invoice).toMatchObject({
      clientId: ids.clientA,
      number: order.invoiceNumber,
      status: 'OPEN',
      totalCents: 22_500,
      emailClient: false,
      // No payment row: nothing is charged at checkout. The client pays the invoice with Pay Now.
      payments: [],
    });
    expect(invoice.lines.map((l) => [l.description, l.amountCents])).toEqual([
      [pkg.name, 20_000],
      ['Rush filing', 2_500],
    ]);
    expect(await auditActions(order.id)).toEqual(['catalog.package_order.placed']);
    expect(await auditActions(invoice.id)).toEqual(['invoice.created']);

    // The client reads their own order; no one else does.
    expect(
      exact(PackageOrder, await portal('get', `/package-orders/${order.id}`, people.clientA)),
    ).toEqual(order);
    expectError(
      await portal('get', `/package-orders/${order.id}`, people.otherClientA),
      404,
      'NOT_FOUND',
    );
  });

  it('follows its invoice: cancelled when the firm cancels the invoice', async () => {
    const pkg = await mkPackage();
    const order = exact(PackageOrder, await place(pkg.id));
    await asOwner(ids.firmA, (tx) =>
      tx.invoice.update({
        where: { businessId_id: { businessId: ids.firmA, id: order.invoiceId! } },
        data: { status: 'CANCELED', canceledAt: new Date(), cancelReason: 'Fake cancel' },
      }),
    );
    expect(
      exact(PackageOrder, await portal('get', `/package-orders/${order.id}`, people.clientA)),
    ).toMatchObject({ status: 'CANCELLED', paidAt: null });
  });
});

describe('R3/R10: a $0 order', () => {
  it('completes with no card, no payment and nothing to pay, once per key', async () => {
    const pkg = await mkPackage();
    const promoCode = code('free');
    const promotion = await mkPromotion({ promoCode, value: 10_000 });
    const free = await quote(pkg.id, { promoCode });
    expect(free).toMatchObject({
      subtotalCents: 20_000,
      discountCents: 20_000,
      taxCents: 0,
      totalCents: 0,
      paymentRequired: false,
    });

    const idempotencyKey = randomUUID();
    const first = exact(PackageOrder, await place(pkg.id, { promoCode, idempotencyKey }));
    expect(first).toMatchObject({
      subtotalCents: 20_000,
      discountCents: 20_000,
      discountReason: `Promo code ${promoCode}`,
      totalCents: 0,
      status: 'PAID',
      isTest: false,
    });
    expect(first.paidAt).not.toBeNull();
    // Its invoice has nothing to collect: closed, never open, with no payment on it.
    const invoice = await invoiceOf(first.invoiceId!);
    expect(invoice).toMatchObject({
      status: 'CANCELED',
      totalCents: 0,
      discountCents: 20_000,
      cancelReason: 'Nothing to pay: a $0 package order.',
      payments: [],
    });

    // The same key again (a double click, a retry) is the same order: no second order or invoice.
    const again = exact(PackageOrder, await place(pkg.id, { promoCode, idempotencyKey }));
    expect(again).toEqual(first);
    const [a, b] = await Promise.all([
      place(pkg.id, { promoCode, idempotencyKey }),
      place(pkg.id, { promoCode, idempotencyKey }),
    ]);
    expect([exact(PackageOrder, a).id, exact(PackageOrder, b).id]).toEqual([first.id, first.id]);
    expect(await orderRows({ packageId: pkg.id })).toHaveLength(1);
    expect(
      await asOwner(ids.firmA, (tx) =>
        tx.invoice.count({
          where: { businessId: ids.firmA, clientId: ids.clientA, discountCents: 20_000 },
        }),
      ),
    ).toBe(1);
    // The promotion was used once.
    const listed = exact(PromotionList, await firm('get', '/promotions', people.ownerA)).items;
    expect(listed.find((p) => p.id === promotion.id)?.usageCount).toBe(1);

    // The key belongs to that order: another package or another client cannot reuse it.
    const other = await mkPackage();
    expectError(await place(other.id, { idempotencyKey }), 409, 'IDEMPOTENCY_KEY_REUSED');
    expectError(
      await place(pkg.id, { idempotencyKey }, people.otherClientA),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
  });

  it('two keys at once are two orders, and both answers are orders', async () => {
    const pkg = await mkPackage();
    const results = await Promise.all([place(pkg.id), place(pkg.id)]);
    const orders = results.map((r) => exact(PackageOrder, r));
    expect(new Set(orders.map((o) => o.id)).size).toBe(2);
    expect(new Set(orders.map((o) => o.invoiceNumber)).size).toBe(2);
  });
});

describe('R13: every promo state is named and the choice is kept', () => {
  it('names why a code does not apply, keeps the add-ons and totals, and refuses the order', async () => {
    const pkg = await mkPackage();
    const rush = pkg.addOns[0]!;
    const elsewhere = await mkPackage();
    const day = 86_400_000;
    const row = (promoCode: string, data: object) =>
      asOwner(ids.firmA, (tx) =>
        tx.promotion.create({
          data: {
            businessId: ids.firmA,
            name: name('secret promotion'),
            discountType: 'PERCENT',
            discountPercent: 50,
            status: 'ACTIVE',
            allowStacking: true,
            promoCode,
            ...data,
          },
          select: { id: true, name: true },
        }),
      );
    const codes = {
      NOT_ACTIVE: code('draft'),
      NOT_STARTED: code('soon'),
      EXPIRED: code('old'),
      WRONG_PACKAGE: code('other'),
      USAGE_LIMIT_REACHED: code('used'),
    };
    const rows = {
      NOT_ACTIVE: await row(codes.NOT_ACTIVE, { status: 'DRAFT' }),
      NOT_STARTED: await row(codes.NOT_STARTED, { startsAt: new Date(Date.now() + 7 * day) }),
      EXPIRED: await row(codes.EXPIRED, {
        startsAt: new Date(Date.now() - 14 * day),
        endsAt: new Date(Date.now() - 7 * day),
      }),
      WRONG_PACKAGE: await row(codes.WRONG_PACKAGE, { appliesTo: 'PACKAGES' }),
      USAGE_LIMIT_REACHED: await row(codes.USAGE_LIMIT_REACHED, { usageLimit: 1 }),
    };
    await asOwner(ids.firmA, (tx) =>
      tx.promotionTarget.create({
        data: {
          businessId: ids.firmA,
          promotionId: rows.WRONG_PACKAGE.id,
          packageId: elsewhere.id,
        },
      }),
    );
    // The limit's one use is a real order by another client.
    exact(
      PackageOrder,
      await place(elsewhere.id, { promoCode: codes.USAGE_LIMIT_REACHED }, people.otherClientA),
    );

    const states = [
      ['UNKNOWN_CODE', code('nope'), 'No promotion uses this code'],
      ['NOT_ACTIVE', codes.NOT_ACTIVE, 'is not active'],
      ['NOT_STARTED', codes.NOT_STARTED, 'has not started yet'],
      ['EXPIRED', codes.EXPIRED, 'has expired'],
      ['WRONG_PACKAGE', codes.WRONG_PACKAGE, 'is not for this package'],
      ['USAGE_LIMIT_REACHED', codes.USAGE_LIMIT_REACHED, 'has reached its usage limit'],
    ] as const;
    for (const [result, promoCode, words] of states) {
      const q = await quote(pkg.id, { addOnIds: [rush.id], promoCode });
      // Named, with the code as entered; the add-on and the totals stay, without the discount.
      expect(q.promo, result).toMatchObject({ code: promoCode, result, discountCents: null });
      expect(q, result).toMatchObject({
        addOns: [{ id: rush.id }],
        subtotalCents: 22_500,
        discounts: [],
        discountCents: 0,
        totalCents: 22_500,
      });
      // The firm's own name for a promotion is never shown to a client.
      expect(JSON.stringify(q), result).not.toContain('secret promotion');
      expect(JSON.stringify(q), result).not.toContain(elsewhere.name);

      // An order with that code is refused with the same named reason, on the code's field.
      const refused = await place(pkg.id, { addOnIds: [rush.id], promoCode });
      expectError(refused, 409, 'PROMO_NOT_APPLICABLE');
      expect(errorOf(refused)?.message, result).toContain(words);
      expect(errorOf(refused)?.message, result).not.toContain('secret promotion');
      expect(errorOf(refused)?.details?.[0]?.path, result).toBe('promoCode');
    }
    expect(await orderRows({ packageId: pkg.id })).toEqual([]);

    // Without the code the same choice goes through.
    expect(exact(PackageOrder, await place(pkg.id, { addOnIds: [rush.id] })).totalCents).toBe(
      22_500,
    );
  });

  it('refuses a double discount: a code on top of a promotion that does not stack', async () => {
    const only = await mkPackage();
    // The API refuses a live promotion that does not stack over another one, so both rows are
    // written as the database allows them.
    const automatic = await asOwner(ids.firmA, async (tx) => {
      const p = await tx.promotion.create({
        data: {
          businessId: ids.firmA,
          name: name('secret automatic promotion'),
          discountType: 'PERCENT',
          discountPercent: 25,
          status: 'ACTIVE',
          allowStacking: false,
          appliesTo: 'PACKAGES',
        },
        select: { id: true, name: true },
      });
      await tx.promotionTarget.create({
        data: { businessId: ids.firmA, promotionId: p.id, packageId: only.id },
      });
      return p;
    });
    const promoCode = code('extra');
    await asOwner(ids.firmA, (tx) =>
      tx.promotion.create({
        data: {
          businessId: ids.firmA,
          name: name('secret promotion'),
          discountType: 'PERCENT',
          discountPercent: 50,
          status: 'ACTIVE',
          allowStacking: true,
          promoCode,
        },
      }),
    );
    // By itself the automatic promotion applies: 25% of $200.00.
    const alone = await quote(only.id);
    expect(alone).toMatchObject({
      discounts: [{ kind: 'PROMOTION', name: 'Promotion', code: null, cents: 5_000 }],
      totalCents: 15_000,
    });
    expect(JSON.stringify(alone)).not.toContain(automatic.name);

    const both = await quote(only.id, { promoCode });
    expect(both.promo).toMatchObject({
      result: 'DOES_NOT_STACK',
      conflict: { id: automatic.id, name: 'another discount' },
    });
    // Only the one discount stays.
    expect(both).toMatchObject({ discountCents: 5_000, totalCents: 15_000 });
    const refused = await place(only.id, { promoCode });
    expectError(refused, 409, 'PROMO_NOT_APPLICABLE');
    expect(errorOf(refused)?.message).toContain('cannot combine');
    // Ended, so the promotions other tests make through the API do not meet it.
    await asOwner(ids.firmA, (tx) =>
      tx.promotion.update({ where: { id: automatic.id }, data: { status: 'INACTIVE' } }),
    );

    // Two discounts together never go below $0: 25% and a fixed amount larger than what is left.
    const stacking = await mkPackage();
    await mkPromotion({ appliesTo: 'PACKAGES', targetIds: [stacking.id], value: 2_500 });
    const big = code('big');
    await mkPromotion({
      promoCode: big,
      discountType: 'FIXED',
      value: 90_000,
      appliesTo: 'PACKAGES',
      targetIds: [stacking.id],
    });
    const capped = await quote(stacking.id, { addOnIds: [stacking.addOns[0]!.id], promoCode: big });
    expect(capped).toMatchObject({
      subtotalCents: 22_500,
      discountCents: 20_000,
      totalCents: 2_500,
    });
    expect(capped.discounts.map((d) => d.cents)).toEqual([20_000]);
  });
});

describe("R9: the firm's test order", () => {
  it('completes with no invoice, charge, notice or promotion use, and is counted apart', async () => {
    const pkg = await mkPackage();
    const rush = pkg.addOns[0]!;
    const promoCode = code('test');
    const promotion = await mkPromotion({ promoCode, usageLimit: 1 });
    const real = exact(PackageOrder, await place(pkg.id));

    const before = {
      notices: await noticeCounts(),
      invoices: await asOwner(ids.firmA, (tx) =>
        tx.invoice.count({ where: { businessId: ids.firmA } }),
      ),
      payments: await asOwner(ids.firmA, (tx) =>
        tx.payment.count({ where: { businessId: ids.firmA } }),
      ),
    };
    const body = { clientId: ids.clientA, addOnIds: [rush.id], promoCode };
    const q = exact(
      PackageCheckoutQuote,
      await firm('post', `/packages/${pkg.id}/test-checkout/quote`, people.ownerA, body),
    );
    // Staff see the promotion by its own name.
    expect(q).toMatchObject({
      subtotalCents: 22_500,
      discounts: [{ kind: 'PROMOTION', name: promotion.name, code: promoCode, cents: 2_000 }],
      totalCents: 20_500,
    });

    const idempotencyKey = randomUUID();
    const order = exact(
      PackageOrder,
      await firm('post', `/packages/${pkg.id}/test-orders`, people.ownerA, {
        ...body,
        idempotencyKey,
      }),
    );
    expect(order).toMatchObject({
      isTest: true,
      status: 'PAID',
      invoiceId: null,
      invoiceNumber: null,
      subtotalCents: 22_500,
      discountCents: 2_000,
      discountReason: `Promotion: ${promotion.name}`,
      totalCents: 20_500,
    });
    // The same key is the same test order.
    expect(
      exact(
        PackageOrder,
        await firm('post', `/packages/${pkg.id}/test-orders`, people.ownerA, {
          ...body,
          idempotencyKey,
        }),
      ),
    ).toEqual(order);

    // No invoice, no payment, nothing sent to the client.
    expect(await noticeCounts()).toEqual(before.notices);
    expect(
      await asOwner(ids.firmA, (tx) => tx.invoice.count({ where: { businessId: ids.firmA } })),
    ).toBe(before.invoices);
    expect(
      await asOwner(ids.firmA, (tx) => tx.payment.count({ where: { businessId: ids.firmA } })),
    ).toBe(before.payments);
    // The promotion's one use is still free: a client can use the code after the test.
    const listed = exact(PromotionList, await firm('get', '/promotions', people.ownerA)).items;
    expect(listed.find((p) => p.id === promotion.id)?.usageCount).toBe(0);
    expect((await quote(pkg.id, { promoCode })).promo?.result).toBe('APPLIES');
    // The client never sees it among their orders.
    expectError(
      await portal('get', `/package-orders/${order.id}`, people.clientA),
      404,
      'NOT_FOUND',
    );
    expect(await auditActions(order.id)).toEqual(['catalog.package_order.test_placed']);

    // Counted apart: the real order is sales, the test order is not.
    const summary = exact(
      PackageOrderSummary,
      await firm('get', `/packages/${pkg.id}/orders/summary`, people.staffA),
    );
    expect(summary.real).toEqual({ count: 1, totalCents: real.totalCents });
    expect(summary.test).toEqual({ count: 1, totalCents: 20_500 });
    expect(summary.recentTest).toEqual([{ ...order, clientName: `Fake checkout clientA ${run}` }]);
  });

  it('allows a full staff discount, and refuses a negative total and a double discount', async () => {
    const pkg = await mkPackage();
    const rush = pkg.addOns[0]!;
    const promoCode = code('dbl');
    await mkPromotion({ promoCode });
    const test = (body: object) =>
      firm('post', `/packages/${pkg.id}/test-orders`, people.ownerA, {
        clientId: ids.clientA,
        idempotencyKey: randomUUID(),
        ...body,
      });
    const reason = 'Fake test of a free order';

    const free = exact(
      PackageOrder,
      await test({ addOnIds: [rush.id], discount: { type: 'PERCENTAGE', value: 10_000, reason } }),
    );
    expect(free).toMatchObject({
      subtotalCents: 22_500,
      discountCents: 22_500,
      discountReason: reason,
      totalCents: 0,
      status: 'PAID',
      isTest: true,
      invoiceId: null,
    });
    expect(
      exact(PackageOrder, await test({ discount: { type: 'FIXED', value: 20_000, reason } }))
        .totalCents,
    ).toBe(0);

    // More than the order costs would be a negative total.
    const negative = await test({ discount: { type: 'FIXED', value: 20_001, reason } });
    expectError(negative, 400, 'INVALID_DISCOUNT');
    expect(errorOf(negative)?.message).toContain('below $0');
    expectError(
      await test({ discount: { type: 'PERCENTAGE', value: 10_001, reason } }),
      400,
      'INVALID_DISCOUNT',
    );
    expectError(
      await test({ discount: { type: 'FIXED', value: -1, reason } }),
      400,
      'INVALID_DISCOUNT',
    );
    // A code and a staff discount on one order.
    expectError(
      await test({ promoCode, discount: { type: 'FIXED', value: 1_000, reason } }),
      400,
      'DOUBLE_DISCOUNT',
    );
    expectError(
      await firm('post', `/packages/${pkg.id}/test-checkout/quote`, people.ownerA, {
        clientId: ids.clientA,
        promoCode,
        discount: { type: 'FIXED', value: 1_000, reason },
      }),
      400,
      'DOUBLE_DISCOUNT',
    );
    expectError(
      await test({ discount: { type: 'FIXED', value: 1_000 } }),
      400,
      'VALIDATION_FAILED',
    );
    expect(await orderRows({ packageId: pkg.id })).toHaveLength(2);
  });

  it('is for Owner and Admin; a draft package may be tried, an archived one not', async () => {
    const pkg = await mkPackage();
    const body = { clientId: ids.clientA, idempotencyKey: randomUUID() };
    expectError(
      await firm('post', `/packages/${pkg.id}/test-orders`, people.staffA, body),
      403,
      'FORBIDDEN',
    );
    expect(
      (await firm('post', `/packages/${pkg.id}/test-orders`, people.clientA, body)).status,
    ).toBe(403);
    expect((await firm('post', `/packages/${pkg.id}/test-orders`, undefined, body)).status).toBe(
      401,
    );

    const draft = await mkPackage({
      activate: false,
      visibleToClients: false,
      displayOnWebsite: false,
    });
    expect(
      exact(
        PackageOrder,
        await firm('post', `/packages/${draft.id}/test-orders`, people.ownerA, body),
      ).isTest,
    ).toBe(true);
    exact(ServicePackage, await firm('post', `/packages/${pkg.id}/archive`, people.ownerA));
    expectError(
      await firm('post', `/packages/${pkg.id}/test-orders`, people.ownerA, {
        ...body,
        idempotencyKey: randomUUID(),
      }),
      409,
      'PACKAGE_NOT_AVAILABLE',
    );
  });
});

describe('tenant isolation', () => {
  it("another firm cannot see, quote or place this firm's orders", async () => {
    const pkg = await mkPackage();
    const order = exact(PackageOrder, await place(pkg.id));
    const test = exact(
      PackageOrder,
      await firm('post', `/packages/${pkg.id}/test-orders`, people.ownerA, {
        clientId: ids.clientA,
        idempotencyKey: randomUUID(),
      }),
    );

    // Firm B's client on firm B's portal: firm A's package and order do not exist there.
    expectError(
      await portal('post', `/packages/${pkg.id}/checkout/quote`, people.clientB, {}, ids.slugB),
      404,
      'NOT_FOUND',
    );
    expectError(
      await portal(
        'post',
        `/packages/${pkg.id}/orders`,
        people.clientB,
        { idempotencyKey: randomUUID() },
        ids.slugB,
      ),
      404,
      'NOT_FOUND',
    );
    expectError(
      await portal('get', `/package-orders/${order.id}`, people.clientB, undefined, ids.slugB),
      404,
      'NOT_FOUND',
    );
    // Firm B's client has no login at firm A, and firm A's client none at firm B.
    expect(
      (await portal('get', `/package-orders/${order.id}`, people.clientB)).status,
    ).toBeGreaterThanOrEqual(403);
    expect(
      (
        await portal(
          'post',
          `/packages/${pkg.id}/orders`,
          people.clientA,
          { idempotencyKey: randomUUID() },
          ids.slugB,
        )
      ).status,
    ).toBeGreaterThanOrEqual(403);
    // Signed out.
    expect((await portal('post', `/packages/${pkg.id}/orders`, undefined, {})).status).toBe(401);

    // Firm B's owner: not firm A's package, nor firm A's client on a test order, nor its counts.
    const asB = (method: Method, path: string, body?: object) =>
      firm(method, path, people.ownerB, body, ids.firmB);
    expectError(
      await asB('post', `/packages/${pkg.id}/test-orders`, {
        clientId: ids.clientB,
        idempotencyKey: randomUUID(),
      }),
      404,
      'NOT_FOUND',
    );
    expectError(await asB('get', `/packages/${pkg.id}/orders/summary`), 404, 'NOT_FOUND');
    expectError(
      await firm('get', `/packages/${pkg.id}/orders/summary`, people.ownerB),
      404,
      'NOT_FOUND',
    );
    // Firm A cannot place a test order for firm B's client.
    expectError(
      await firm('post', `/packages/${pkg.id}/test-orders`, people.ownerA, {
        clientId: ids.clientB,
        idempotencyKey: randomUUID(),
      }),
      404,
      'NOT_FOUND',
    );
    // A key used at firm A is free at firm B: keys are per firm, and B never meets A's order.
    expect(await orderRows({}, ids.firmB)).toEqual([]);

    // Row-level security: the app's own role, scoped to firm B, finds none of firm A's orders.
    const appClient = createPrismaClient(fx.appUrl, TEST_CLIENT_OPTIONS);
    try {
      const seen = await runInScope(appClient, { kind: 'business', businessId: ids.firmB }, (tx) =>
        tx.packageOrder.findMany({ where: { id: { in: [order.id, test.id] } } }),
      );
      expect(seen).toEqual([]);
    } finally {
      await appClient.$disconnect();
    }
  });
});
