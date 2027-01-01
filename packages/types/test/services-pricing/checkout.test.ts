import { describe, expect, it } from 'vitest';
import {
  createPackageCheckoutClient,
  createPackageTestCheckoutClient,
  createRequest,
  PackageCheckoutRequest,
  PackageOrderListQuery,
  PackageOrderSummary,
  PlacePackageOrderRequest,
  PlaceTestOrderRequest,
  PromotionCodeCheck,
} from '../../src/index.js';

function fakeFetch(body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const pkg = '0199c0e0-0f00-7000-8000-000000000001';
const key = '0199c0e0-0c00-7000-8000-000000000009';
const client = '0199c0e0-0b00-7000-8000-000000000001';
const order = {
  id: '0199c0e0-0c00-7000-8000-000000000001',
  packageId: pkg,
  packageName: 'Fake package',
  addOns: [],
  subtotalCents: 20_000,
  discountCents: 20_000,
  discountReason: 'Promo code FREE100',
  taxCents: 0,
  totalCents: 0,
  status: 'PAID',
  isTest: false,
  invoiceId: '0199c0e0-0b00-7000-8000-000000000071',
  invoiceNumber: 'INV-2026-0001',
  createdAt: '2026-12-22T10:00:00.000Z',
  paidAt: '2026-12-22T10:00:00.000Z',
};

describe('package checkout contract', () => {
  it('takes the choice and a key, never a price, a client or a test flag', () => {
    expect(PackageCheckoutRequest.parse({})).toEqual({ addOnIds: [] });
    expect(PackageCheckoutRequest.parse({ promoCode: ' save10 ' }).promoCode).toBe('SAVE10');
    expect(PackageCheckoutRequest.parse({ promoCode: null }).promoCode).toBeNull();
    for (const extra of [
      { totalCents: 0 },
      { clientId: client },
      { isTest: true },
      { discount: {} },
    ]) {
      expect(PlacePackageOrderRequest.safeParse({ idempotencyKey: key, ...extra }).success).toBe(
        false,
      );
    }
    expect(PlacePackageOrderRequest.safeParse({}).success).toBe(false);
    expect(PlacePackageOrderRequest.safeParse({ idempotencyKey: 'again' }).success).toBe(false);
  });

  it("a test order names one of the firm's clients and gives a staff discount its reason", () => {
    const body = { clientId: client, idempotencyKey: key };
    expect(PlaceTestOrderRequest.safeParse(body).success).toBe(true);
    expect(PlaceTestOrderRequest.safeParse({ idempotencyKey: key }).success).toBe(false);
    const discount = { type: 'PERCENTAGE', value: 10_000 };
    expect(PlaceTestOrderRequest.safeParse({ ...body, discount }).success).toBe(false);
    expect(
      PlaceTestOrderRequest.safeParse({ ...body, discount: { ...discount, reason: 'Fake test' } })
        .success,
    ).toBe(true);
  });

  it("sends the client's order to their own portal path", async () => {
    const { fn, calls } = fakeFetch(order);
    const api = createPackageCheckoutClient(
      createRequest({ baseUrl: '/api/v1', fetch: fn }),
      'lvp',
    );
    await api.placeOrder(pkg, { promoCode: 'free100', idempotencyKey: key });
    expect(calls[0]?.url).toBe(`/api/v1/portal/lvp/me/packages/${pkg}/orders`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      addOnIds: [],
      promoCode: 'FREE100',
      idempotencyKey: key,
    });
    await api.order(order.id);
    expect(calls[1]?.url).toBe(`/api/v1/portal/lvp/me/package-orders/${order.id}`);
    await expect(api.placeOrder('not-an-id', { idempotencyKey: key })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it("sends the firm's test order to the catalog", async () => {
    const { fn, calls } = fakeFetch({
      ...order,
      isTest: true,
      invoiceId: null,
      invoiceNumber: null,
    });
    const api = createPackageTestCheckoutClient(createRequest({ baseUrl: '/api/v1', fetch: fn }));
    const placed = await api.placeOrder(pkg, { clientId: client, idempotencyKey: key });
    expect(placed.isTest).toBe(true);
    expect(calls[0]?.url).toBe(`/api/v1/business/catalog/packages/${pkg}/test-orders`);
  });

  it('lists one kind of order at a time, and reads an older API without the new counts', async () => {
    const row = {
      ...order,
      isTest: true,
      invoiceId: null,
      invoiceNumber: null,
      clientId: client,
      clientName: 'Fake client',
      promoCode: 'FREE100',
      promotionName: 'Fake promotion',
    };
    const { fn, calls } = fakeFetch({ kind: 'TEST', total: 1, items: [row] });
    const api = createPackageTestCheckoutClient(createRequest({ baseUrl: '/api/v1', fetch: fn }));
    const listed = await api.orders(pkg, 'TEST');
    expect(calls[0]?.url).toBe(`/api/v1/business/catalog/packages/${pkg}/orders?kind=TEST`);
    expect(listed.items[0]).toMatchObject({ isTest: true, promoCode: 'FREE100' });
    // Sales are the default; there is no list of both kinds together.
    expect(PackageOrderListQuery.parse({})).toEqual({ kind: 'REAL' });
    expect(PackageOrderListQuery.safeParse({ kind: 'ALL' }).success).toBe(false);
    expect(PackageOrderListQuery.safeParse({ kind: 'TEST', clientId: client }).success).toBe(false);
    // A rolling deploy: an older API server sends no promotion uses, test uses or exact times.
    const count = { count: 1, totalCents: 500 };
    expect(PackageOrderSummary.parse({ real: count, test: count, recentTest: [] })).toMatchObject({
      real: { promoUses: 0 },
      test: { promoUses: 0 },
    });
    const check = PromotionCodeCheck.parse({
      result: 'NOT_STARTED',
      promotion: {
        id: pkg,
        name: 'Fake promotion',
        startsOn: '2030-01-15',
        endsOn: null,
        eligibility: 'ALL_CLIENTS',
      },
      priceCents: 100,
      discountCents: null,
      conflict: null,
      scope: [],
    });
    expect(check).toMatchObject({
      timeZone: null,
      promotion: { startsAt: null, endsAt: null },
    });
  });
});
