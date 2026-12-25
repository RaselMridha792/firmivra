// Services & Pricing Review 3 (R3/R10): the checkout's totals. Synthetic figures only.
import { describe, expect, it } from 'vitest';
import {
  automaticFor,
  checkoutTotals,
  manualDiscount,
  packageLines,
  promotionsToApply,
  splitByListPrice,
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
const noTax = { taxableCents: 0, taxRateBps: 0 };

describe('checkoutTotals', () => {
  it('adds the base and the add-ons, takes the discount off and adds tax', () => {
    const totals = checkoutTotals({
      baseCents: 20_000,
      addOnCents: [2_500, 1_000],
      promotions: [{ id: 'a', name: 'Ten off', code: 'TEN', cents: 2_000 }],
      manual: null,
      taxableCents: 23_500,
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
      taxableCents: 15_000,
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
      taxableCents: 9_999,
      taxRateBps: 825,
    });
    expect(totals.taxCents).toBe(825);
    expect(totals.totalCents).toBe(10_824);
  });
});

describe('the tax on a package (the taxable services’ share of its price)', () => {
  const taxOf = (lines: { cents: number; taxable: boolean }[], discount = 0) =>
    checkoutTotals({
      baseCents: lines.reduce((sum, l) => sum + l.cents, 0),
      addOnCents: [],
      promotions: discount ? [{ id: 'a', name: 'Off', code: null, cents: discount }] : [],
      manual: null,
      taxableCents: lines.reduce((sum, l) => sum + (l.taxable ? l.cents : 0), 0),
      taxRateBps: 800,
    });

  it('splits the price by list price, to the cent, the last line taking the remainder', () => {
    expect(splitByListPrice(20_000, [30_000, 10_000])).toEqual([15_000, 5_000]);
    // Thirds of $100.00: 33.33, 33.33 and the last takes 33.34.
    expect(splitByListPrice(10_000, [100, 100, 100])).toEqual([3_333, 3_333, 3_334]);
    expect(splitByListPrice(1, [1, 1, 1])).toEqual([0, 0, 1]);
    expect(splitByListPrice(20_000, [25_000])).toEqual([20_000]);
    expect(splitByListPrice(20_000, [])).toEqual([]);
    for (const [price, list] of [
      [9_999, [1, 2, 3, 5, 7]],
      [12_345, [19_900, 4_950, 1]],
      [0, [100, 200]],
      // Four halves of a cent each round up: the shares stop at the price.
      [2, [1, 1, 1, 1]],
    ] as const) {
      const shares = splitByListPrice(price, [...list]);
      expect(shares.reduce((sum, c) => sum + c, 0)).toBe(price);
      expect(shares.every((c) => c >= 0)).toBe(true);
    }
  });

  it('shares the price equally when no service has a list price', () => {
    expect(splitByListPrice(10_000, [0, 0])).toEqual([5_000, 5_000]);
    expect(splitByListPrice(10_001, [0, 0, 0])).toEqual([3_334, 3_334, 3_333]);
  });

  it('taxes only the taxable services of a mixed package', () => {
    // $200.00 package: a taxable service listed at $300.00 and a non-taxable one at $100.00.
    const lines = packageLines('Fake package', 20_000, [
      { name: 'Taxed', listCents: 30_000, taxable: true },
      { name: 'Not taxed', listCents: 10_000, taxable: false },
    ]);
    expect(lines).toEqual([
      { name: 'Fake package: Taxed', cents: 15_000, taxable: true },
      { name: 'Fake package: Not taxed', cents: 5_000, taxable: false },
    ]);
    // 8% of the $150.00 taxable share, not of the whole $200.00.
    expect(taxOf(lines)).toMatchObject({ taxCents: 1_200, totalCents: 21_200 });
    // A discount takes its share of the taxable part first: 10% off leaves $135.00 taxable.
    expect(taxOf(lines, 2_000)).toMatchObject({ taxCents: 1_080, totalCents: 19_080 });
  });

  it('is the whole price when every service is taxable, as before', () => {
    const lines = packageLines('Fake package', 20_000, [
      { name: 'One', listCents: 30_000, taxable: true },
      { name: 'Two', listCents: 10_000, taxable: true },
    ]);
    expect(lines).toEqual([{ name: 'Fake package', cents: 20_000, taxable: true }]);
    expect(taxOf(lines)).toMatchObject({ taxCents: 1_600, totalCents: 21_600 });
  });

  it('is nothing when no service is taxable, or the package has no services', () => {
    const none = packageLines('Fake package', 20_000, [
      { name: 'One', listCents: 30_000, taxable: false },
      { name: 'Two', listCents: 10_000, taxable: false },
    ]);
    expect(none).toEqual([{ name: 'Fake package', cents: 20_000, taxable: false }]);
    expect(taxOf(none)).toMatchObject({ taxCents: 0, totalCents: 20_000 });
    expect(packageLines('Fake package', 20_000, [])).toEqual([
      { name: 'Fake package', cents: 20_000, taxable: false },
    ]);
  });

  it('handles list prices of zero or none, and a $0 package', () => {
    // Only the taxable service has a list price: it carries the whole price.
    const lines = packageLines('Fake package', 10_000, [
      { name: 'Taxed', listCents: 5_000, taxable: true },
      { name: 'Free', listCents: 0, taxable: false },
      { name: 'Quoted', listCents: null, taxable: false },
    ]);
    expect(lines.map((l) => l.cents)).toEqual([10_000, 0, 0]);
    expect(taxOf(lines).taxCents).toBe(800);
    // No list price anywhere: equal shares.
    const equal = packageLines('Fake package', 10_000, [
      { name: 'Taxed', listCents: 0, taxable: true },
      { name: 'Not taxed', listCents: 0, taxable: false },
    ]);
    expect(equal.map((l) => [l.cents, l.taxable])).toEqual([
      [5_000, true],
      [5_000, false],
    ]);
    expect(taxOf(equal).taxCents).toBe(400);
    // A $0 package has nothing to split or tax.
    const free = packageLines('Fake package', 0, [
      { name: 'Taxed', listCents: 100, taxable: true },
      { name: 'Not taxed', listCents: 100, taxable: false },
    ]);
    expect(free).toEqual([{ name: 'Fake package', cents: 0, taxable: false }]);
    expect(taxOf(free)).toMatchObject({ taxCents: 0, totalCents: 0 });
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

describe('automaticFor and who the client is', () => {
  const now = new Date('2026-12-23T12:00:00.000Z');
  const forNew = promotion({ id: 'new', eligibility: 'NEW_CLIENTS' });
  const forOld = promotion({ id: 'old', eligibility: 'EXISTING_CLIENTS' });
  const forAll = promotion({ id: 'all' });

  it('gives a promotion for new clients only to a new client', () => {
    const ids = (isNew?: boolean) =>
      automaticFor([forNew, forOld, forAll], item, now, isNew).map((p) => p.id);
    expect(ids(true)).toEqual(['new', 'all']);
    expect(ids(false)).toEqual(['old', 'all']);
    // No client (staff's Check a Code): nothing is left out.
    expect(ids()).toEqual(['new', 'old', 'all']);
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
