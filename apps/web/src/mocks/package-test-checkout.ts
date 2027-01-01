import {
  ApiRequestError,
  type PackageCheckoutQuote,
  type PackageOrder,
  PackageOrderKind,
  type PackageTestCheckoutClient,
  parseInput,
  PlaceTestOrderRequest,
  type ServicesPricingClient,
  TestCheckoutRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { mockDelay } from '../lib/mock';

const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);

/**
 * Mock data for `api.packageTestCheckout` (Services & Pricing Review 3 R9), on top of the catalog
 * mock: the same package, add-ons and promo code states, and the API's rules: one discount (a code
 * or the staff member's own), never below $0, one order per key. Orders live until a reload.
 */
export function createPackageTestCheckoutMock(
  catalog: ServicesPricingClient,
  clientName: (id: string) => Promise<string>,
): PackageTestCheckoutClient {
  const orders: (PackageOrder & {
    key: string;
    clientId: string;
    clientName: string;
    promoCode: string | null;
    promotionName: string | null;
  })[] = [];

  const quoteOf = async (
    id: string,
    input: z.output<typeof TestCheckoutRequest>,
  ): Promise<PackageCheckoutQuote> => {
    const pkg = await catalog.package(id);
    if (pkg.status === 'ARCHIVED') {
      throw fail(409, 'PACKAGE_NOT_AVAILABLE', 'An archived package cannot be ordered.');
    }
    const baseCents = pkg.pricing.packagePriceCents;
    if (baseCents === null) throw fail(409, 'QUOTE_REQUIRED', 'This package is priced by quote.');
    const addOns = pkg.addOns
      .filter((a) => a.id && input.addOnIds.includes(a.id))
      .map((a) => ({ id: a.id!, name: a.name, priceCents: a.priceCents }));
    const subtotalCents = baseCents + addOns.reduce((sum, a) => sum + a.priceCents, 0);
    if (input.discount && input.promoCode) {
      throw fail(400, 'DOUBLE_DISCOUNT', 'Use a promo code or your own discount, not both.');
    }
    const discounts: PackageCheckoutQuote['discounts'] = [];
    let promo: PackageCheckoutQuote['promo'] = null;
    if (input.discount) {
      const { type, value, reason } = input.discount;
      const cents = type === 'PERCENTAGE' ? Math.round((subtotalCents * value) / 10_000) : value;
      if (value < 0 || (type === 'PERCENTAGE' && value > 10_000) || cents > subtotalCents) {
        throw fail(400, 'INVALID_DISCOUNT', 'The total cannot go below $0.');
      }
      discounts.push({ kind: 'MANUAL', name: reason, code: null, cents });
    } else if (input.promoCode) {
      const check = await catalog.checkPromotionCode({
        code: input.promoCode,
        itemType: 'PACKAGE',
        itemId: id,
      });
      promo = { ...check, code: input.promoCode };
      if (check.result === 'APPLIES' && check.discountCents) {
        discounts.push({
          kind: 'PROMOTION',
          name: check.promotion?.name ?? input.promoCode,
          code: input.promoCode,
          cents: Math.min(check.discountCents, baseCents),
        });
      }
    }
    const discountCents = discounts.reduce((sum, d) => sum + d.cents, 0);
    return {
      packageId: pkg.id,
      packageName: pkg.name,
      baseCents,
      addOns,
      subtotalCents,
      discounts,
      discountCents,
      taxRateBps: 0,
      taxableCents: 0,
      taxCents: 0,
      totalCents: subtotalCents - discountCents,
      promo,
      paymentRequired: subtotalCents - discountCents > 0,
    };
  };

  return {
    quote: async (id, body) => {
      await mockDelay();
      return quoteOf(id, parseInput(TestCheckoutRequest, body));
    },
    placeOrder: async (id, body) => {
      await mockDelay();
      const input = parseInput(PlaceTestOrderRequest, body);
      const again = orders.find((o) => o.key === input.idempotencyKey);
      if (again) return again;
      const q = await quoteOf(id, input);
      if (q.promo && q.promo.result !== 'APPLIES') {
        throw fail(409, 'PROMO_NOT_APPLICABLE', 'This code does not apply to this order.');
      }
      const now = new Date().toISOString();
      const order = {
        id: crypto.randomUUID(),
        packageId: id,
        packageName: q.packageName,
        addOns: q.addOns.map((a) => ({ name: a.name, priceCents: a.priceCents })),
        subtotalCents: q.subtotalCents,
        discountCents: q.discountCents,
        discountReason: q.discounts.map((d) => d.name).join('; ') || null,
        taxCents: q.taxCents,
        totalCents: q.totalCents,
        status: 'PAID' as const,
        isTest: true,
        invoiceId: null,
        invoiceNumber: null,
        createdAt: now,
        paidAt: now,
        key: input.idempotencyKey,
        clientId: input.clientId,
        clientName: await clientName(input.clientId),
        promoCode: q.promo?.code ?? null,
        promotionName: q.promo?.promotion?.name ?? null,
      };
      orders.unshift(order);
      return order;
    },
    summary: async (id) => {
      await mockDelay();
      const mine = orders.filter((o) => o.packageId === id);
      return {
        // The mock has no real orders: only the API sells.
        real: { count: 0, totalCents: 0, promoUses: 0 },
        test: {
          count: mine.length,
          totalCents: mine.reduce((sum, o) => sum + o.totalCents, 0),
          // Counted here only: a test order is never a redemption.
          promoUses: mine.filter((o) => o.promoCode).length,
        },
        recentTest: mine.slice(0, 5).map(({ key: _key, ...order }) => order),
      };
    },
    // Sales and test orders are never listed together: test orders have their own filter.
    orders: async (id, kind) => {
      await mockDelay();
      const wanted = parseInput(PackageOrderKind, kind);
      const mine = wanted === 'TEST' ? orders.filter((o) => o.packageId === id) : [];
      return {
        kind: wanted,
        total: mine.length,
        items: mine.slice(0, 50).map(({ key: _key, ...order }) => order),
      };
    },
  };
}
