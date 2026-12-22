import type { CheckoutDiscount, DiscountProblem, TestOrderDiscount } from '@firmivra/types';
import { discountProblem } from './catalog.shared.js';
import {
  coverageMiss,
  discountOff,
  type PromotionItem,
  type PromotionRules,
} from './promotion-eligibility.js';

/** A promotion that applies by itself: live now, without a code, and covering the item. */
export function automaticFor(
  promotions: (PromotionRules & { promoCode: string | null })[],
  item: PromotionItem,
  now: Date,
): PromotionRules[] {
  return promotions.filter(
    (p) =>
      p.promoCode === null &&
      p.status === 'ACTIVE' &&
      (!p.startsAt || p.startsAt <= now) &&
      (!p.endsAt || p.endsAt > now) &&
      coverageMiss(p, item) === null,
  );
}

export interface AppliedPromotion {
  id: string;
  name: string;
  code: string | null;
  cents: number;
}

/**
 * The promotions an order gets, each worked out on the package's price. With a code that applies,
 * the code and every automatic promotion (the eligibility rule has already refused a code that
 * meets one that does not stack). Without a code, the automatic one worth the most, and with it
 * the others only when both sides stack. Never a double discount.
 */
export function promotionsToApply(
  code: (PromotionRules & { promoCode: string }) | null,
  automatic: PromotionRules[],
  basePriceCents: number,
): AppliedPromotion[] {
  const off = (p: PromotionRules) => discountOff(p, basePriceCents) ?? 0;
  const auto = [...automatic].sort((a, b) => off(b) - off(a) || a.id.localeCompare(b.id));
  const applied = (p: PromotionRules, promoCode: string | null): AppliedPromotion => ({
    id: p.id,
    name: p.name,
    code: promoCode,
    cents: off(p),
  });
  if (code) return [applied(code, code.promoCode), ...auto.map((p) => applied(p, null))];
  const [best, ...rest] = auto;
  if (!best) return [];
  return [
    applied(best, null),
    ...rest.filter((p) => best.allowStacking && p.allowStacking).map((p) => applied(p, null)),
  ];
}

export interface CheckoutTotals {
  subtotalCents: number;
  discounts: CheckoutDiscount[];
  /** The promotions that took something off, with what each took. */
  applied: AppliedPromotion[];
  discountCents: number;
  taxCents: number;
  totalCents: number;
}

/** The amount of a staff discount on a subtotal, or why it cannot work (R3: never below $0). */
export function manualDiscount(
  discount: Pick<TestOrderDiscount, 'type' | 'value'>,
  subtotalCents: number,
): { cents: number } | { problem: DiscountProblem } {
  const problem = discountProblem(discount.type, discount.value, subtotalCents);
  if (problem) return { problem };
  return {
    cents:
      discount.type === 'PERCENTAGE'
        ? Math.round((subtotalCents * discount.value) / 10_000)
        : discount.value,
  };
}

/**
 * R3/R10: the order's totals. Promotions come off the package's price and stop at it; a staff
 * discount comes off the whole subtotal and may be all of it (a full discount makes a $0 order).
 * Tax is the invoice's rule (`invoices_rules`): the rate on what is left of the taxable amount
 * after the discount. The total is never negative.
 */
export function checkoutTotals(input: {
  baseCents: number;
  addOnCents: number[];
  promotions: AppliedPromotion[];
  /** Already checked against the subtotal (`manualDiscount`). */
  manual: { cents: number; reason: string } | null;
  taxable: boolean;
  taxRateBps: number;
}): CheckoutTotals {
  const subtotalCents = input.baseCents + input.addOnCents.reduce((sum, c) => sum + c, 0);
  const discounts: CheckoutDiscount[] = [];
  const applied: AppliedPromotion[] = [];
  if (input.manual) {
    discounts.push({
      kind: 'MANUAL',
      name: input.manual.reason,
      code: null,
      cents: Math.min(input.manual.cents, subtotalCents),
    });
  } else {
    // Each promotion takes what is left of the package's price, so together they stop at it.
    let left = input.baseCents;
    for (const p of input.promotions) {
      const cents = Math.min(p.cents, left);
      left -= cents;
      if (cents > 0) {
        discounts.push({ kind: 'PROMOTION', name: p.name, code: p.code, cents });
        applied.push({ ...p, cents });
      }
    }
  }
  const discountCents = discounts.reduce((sum, d) => sum + d.cents, 0);
  const taxCents =
    input.taxable && subtotalCents > 0
      ? Math.max(0, Math.round(((subtotalCents - discountCents) * input.taxRateBps) / 10_000))
      : 0;
  return {
    subtotalCents,
    discounts,
    applied,
    discountCents,
    taxCents,
    totalCents: subtotalCents - discountCents + taxCents,
  };
}
