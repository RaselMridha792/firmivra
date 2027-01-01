import type { CheckoutDiscount, DiscountProblem, TestOrderDiscount } from '@firmivra/types';
import { discountProblem } from './catalog.shared.js';
import { eligibilityMiss } from './new-client.js';
import {
  coverageMiss,
  discountOff,
  type PromotionItem,
  type PromotionRules,
} from './promotion-eligibility.js';

/**
 * A promotion that applies by itself: live now, without a code, covering the item and, when the
 * client is known (`isNewClient`), meant for them: one for new clients never reaches anyone else.
 */
export function automaticFor(
  promotions: (PromotionRules & { promoCode: string | null })[],
  item: PromotionItem,
  now: Date,
  isNewClient?: boolean,
): PromotionRules[] {
  return promotions.filter(
    (p) =>
      p.promoCode === null &&
      p.status === 'ACTIVE' &&
      (!p.startsAt || p.startsAt <= now) &&
      (!p.endsAt || p.endsAt > now) &&
      coverageMiss(p, item) === null &&
      eligibilityMiss(p.eligibility, isNewClient) === null,
  );
}

/**
 * A package's price shared among its included services in proportion to their list prices, each
 * share rounded to the cent; the last one takes what rounding left, so the shares always add up
 * to the price. Services with no list price at all share it equally.
 */
export function splitByListPrice(priceCents: number, listCents: number[]): number[] {
  if (listCents.length === 0) return [];
  const list = listCents.map((c) => Math.max(0, c));
  const total = list.reduce((sum, c) => sum + c, 0);
  const weights = total > 0 ? list : list.map(() => 1);
  const whole = total > 0 ? total : list.length;
  let left = priceCents;
  return weights.map((w, i) => {
    // Never more than what is left, so rounding up cannot leave the last share below zero.
    const share =
      i === weights.length - 1 ? left : Math.min(left, Math.round((priceCents * w) / whole));
    left -= share;
    return share;
  });
}

export interface CheckoutLine {
  name: string;
  cents: number;
  taxable: boolean;
}

/**
 * The lines of a package's own price for tax (the lead's rule, Dec 23): the taxable part is the
 * taxable services' share of the price. Every service taxable or none: one line for the package,
 * as before. A mixed package: one line for each included service with its share.
 */
export function packageLines(
  packageName: string,
  priceCents: number,
  services: { name: string; listCents: number | null; taxable: boolean }[],
): CheckoutLine[] {
  const all = services.length > 0 && services.every((s) => s.taxable);
  const none = services.every((s) => !s.taxable);
  if (all || none || priceCents === 0) {
    return [{ name: packageName, cents: priceCents, taxable: all }];
  }
  const shares = splitByListPrice(
    priceCents,
    services.map((s) => s.listCents ?? 0),
  );
  return services.map((s, i) => ({
    name: `${packageName}: ${s.name}`,
    cents: shares[i] ?? 0,
    taxable: s.taxable,
  }));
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
 * Tax is the invoice's rule (`invoices_rules`): the rate on the taxable part of the subtotal
 * (`taxableCents`) after the discount's share of it. The total is never negative.
 */
export function checkoutTotals(input: {
  baseCents: number;
  addOnCents: number[];
  promotions: AppliedPromotion[];
  /** Already checked against the subtotal (`manualDiscount`). */
  manual: { cents: number; reason: string } | null;
  /** The taxable part of the subtotal: taxable services' share of the base, taxable add-ons. */
  taxableCents: number;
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
    input.taxableCents > 0 && subtotalCents > 0
      ? Math.max(
          0,
          Math.round(
            (input.taxableCents * (subtotalCents - discountCents) * input.taxRateBps) /
              (subtotalCents * 10_000),
          ),
        )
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
