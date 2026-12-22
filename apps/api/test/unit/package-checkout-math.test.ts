// Services & Pricing Review 3 (R3/R10): the checkout's totals. Synthetic figures only.
import { describe, expect, it } from 'vitest';
import {
  automaticFor,
  checkoutTotals,
  manualDiscount,
  promotionsToApply,
} from '../../src/catalog/package-checkout-math.js';
import type { PromotionRules } from '../../src/catalog/promotion-eligibility.js';

const promotion = (over: Partial<PromotionRules> & { promoCode?: string | null } = {}) => ({
  id: over.id ?? '0199c0e0-0000-7000-8000-000000000001',
  name: 'Fake promotion',
  status: 'ACTIVE' as const,
  startsAt: null,
  endsAt: null,
  appliesTo: 'ALL' as const,
  targets: [],
  allowStacking: false,
  discountType: 'PERCENT' as const,
  discountPercent: 10,
  discountCents: null,
  promoCode: null,
  ...over,
});
const item = { kind: 'PACKAGE' as const, id: 'p1', categoryId: null, priceCents: 20_000 };
const noTax = { taxable: false, taxRateBps: 0 };

describe('checkoutTotals', () => {
  it('adds the base and the add-ons, takes the discount off and adds tax', () => {
    const totals = checkoutTotals({
      baseCents: 20_000,
      addOnCents: [2_500, 1_000],
      promotions: [{ id: 'a', name: 'Ten off', code: 'TEN', cents: 2_000 }],
      manual: null,
      taxable: true,
      taxRateBps: 800,
    });
    expect(totals).toMatchObject({
      subtotalCents: 23_500,
      discountCents: 2_000,
      // 8% of the $215.00 left after the discount.
      taxCents: 1_720,
      totalCents: 23_220,
    });
    expect(totals.discounts).toEqual([
      { kind: 'PROMOTION', name: 'Ten off', code: 'TEN', cents: 2_000 },
    ]);
  });

  it('lets a full discount make a $0 order with no tax', () => {
    const totals = checkoutTotals({
      baseCents: 15_000,
      addOnCents: [],
      promotions: [{ id: 'a', name: 'Free', code: 'FREE', cents: 15_000 }],
      manual: null,
      taxable: true,
      taxRateBps: 800,
    });
    expect(totals).toMatchObject({ discountCents: 15_000, taxCents: 0, totalCents: 0 });
  });

  it('never lets promotions take more than the package price', () => {
    const totals = checkoutTotals({
      baseCents: 10_000,
      addOnCents: [3_000],
      promotions: [
        { id: 'a', name: 'Big', code: 'BIG', cents: 8_000 },
        { id: 'b', name: 'Also', code: null, cents: 8_000 },
      ],
      manual: null,
      ...noTax,
    });
    // The second takes only the $20.00 left of the package; the add-on stays at its price.
    expect(totals.discounts.map((d) => d.cents)).toEqual([8_000, 2_000]);
    expect(totals.applied.map((p) => [p.id, p.cents])).toEqual([
      ['a', 8_000],
      ['b', 2_000],
    ]);
    expect(totals).toMatchObject({ discountCents: 10_000, totalCents: 3_000 });
  });

  it('uses a staff discount alone, on the whole subtotal', () => {
    const totals = checkoutTotals({
      baseCents: 10_000,
      addOnCents: [2_000],
      promotions: [{ id: 'a', name: 'Ignored', code: null, cents: 5_000 }],
      manual: { cents: 12_000, reason: 'Test of a free order' },
      ...noTax,
    });
    expect(totals.discounts).toEqual([
      { kind: 'MANUAL', name: 'Test of a free order', code: null, cents: 12_000 },
    ]);
    expect(totals.applied).toEqual([]);
    expect(totals.totalCents).toBe(0);
  });

  it('rounds tax to the cent as the invoice does', () => {
    const totals = checkoutTotals({
      baseCents: 9_999,
      addOnCents: [],
      promotions: [],
      manual: null,
      taxable: true,
      taxRateBps: 825,
    });
    expect(totals.taxCents).toBe(825);
    expect(totals.totalCents).toBe(10_824);
  });
});

describe('manualDiscount', () => {
  it('works out a percentage and a fixed amount', () => {
    expect(manualDiscount({ type: 'PERCENTAGE', value: 2_500 }, 12_000)).toEqual({ cents: 3_000 });
    expect(manualDiscount({ type: 'PERCENTAGE', value: 10_000 }, 12_000)).toEqual({
      cents: 12_000,
    });
    expect(manualDiscount({ type: 'FIXED', value: 12_000 }, 12_000)).toEqual({ cents: 12_000 });
  });

  it('refuses a negative total, a negative discount and more than 100%', () => {
    expect(manualDiscount({ type: 'FIXED', value: 12_001 }, 12_000)).toEqual({
      problem: 'MORE_THAN_TOTAL',
    });
    expect(manualDiscount({ type: 'FIXED', value: -1 }, 12_000)).toEqual({ problem: 'NEGATIVE' });
    expect(manualDiscount({ type: 'PERCENTAGE', value: 10_001 }, 12_000)).toEqual({
      problem: 'OVER_100',
    });
  });
});

describe('promotionsToApply', () => {
  const now = new Date('2026-12-22T12:00:00.000Z');

  it('finds only live promotions without a code that cover the package', () => {
    const found = automaticFor(
      [
        promotion({ id: 'live' }),
        promotion({ id: 'coded', promoCode: 'CODE' }),
        promotion({ id: 'draft', status: 'DRAFT' }),
        promotion({ id: 'later', startsAt: new Date('2027-01-01T00:00:00.000Z') }),
        promotion({ id: 'ended', endsAt: new Date('2026-12-01T00:00:00.000Z') }),
        promotion({
          id: 'other',
          appliesTo: 'PACKAGES',
          targets: [{ categoryId: null, serviceId: null, packageId: 'p2' }],
        }),
      ],
      item,
      now,
    );
    expect(found.map((p) => p.id)).toEqual(['live']);
  });

  it('applies one automatic promotion, the largest, when they do not stack', () => {
    const applied = promotionsToApply(
      null,
      [
        promotion({ id: 'small', discountPercent: 5 }),
        promotion({ id: 'large', discountPercent: 20 }),
      ],
      20_000,
    );
    expect(applied.map((p) => [p.id, p.cents])).toEqual([['large', 4_000]]);
  });

  it('adds automatic promotions together only when both stack', () => {
    const applied = promotionsToApply(
      null,
      [
        promotion({ id: 'a', discountPercent: 5, allowStacking: true }),
        promotion({ id: 'b', discountPercent: 20, allowStacking: true }),
        promotion({ id: 'c', discountPercent: 10 }),
      ],
      20_000,
    );
    expect(applied.map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('puts an accepted code first, with the automatic promotions it stacks with', () => {
    const applied = promotionsToApply(
      { ...promotion({ id: 'code', allowStacking: true }), promoCode: 'SAVE10' },
      [promotion({ id: 'auto', discountPercent: 5, allowStacking: true })],
      20_000,
    );
    expect(applied).toEqual([
      { id: 'code', name: 'Fake promotion', code: 'SAVE10', cents: 2_000 },
      { id: 'auto', name: 'Fake promotion', code: null, cents: 1_000 },
    ]);
  });
});
