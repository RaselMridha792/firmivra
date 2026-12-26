import type { PublicPlan } from '@firmivra/types';

/**
 * The website's Packages & Pricing cards (FIR-70 H05), from the plans the API returns. Nothing
 * here holds a price: names, prices, users and feature lines all come from the plan, so a change
 * in Super Admin > Sales > Edit Plan shows on the website with no code change.
 */

export interface PlanCard {
  code: string;
  name: string;
  /** "$59", or "$10.99" when the price has cents. */
  price: string;
  /** "/ month" or "/ year". */
  period: string;
  /** "1 user", "2 users", "5 included users". */
  users: string;
  /** "Extra users: $39 each / month beyond 5", when extra seats are sold. */
  extraUsers: string | null;
  /** "Core features for your practice" for the first plan, else "Everything in X, plus". */
  inherits: string;
  /** The feature lines this plan adds to the one before it (all of them for the first plan). */
  added: string[];
}

export function formatDollars(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function usersLabel(plan: PublicPlan): string {
  const n = plan.includedSeats;
  const noun = n === 1 ? 'user' : 'users';
  return plan.maxSeats === n ? `${n} ${noun}` : `${n} included ${noun}`;
}

export function planCards(plans: readonly PublicPlan[]): PlanCard[] {
  return plans.map((plan, i) => {
    const previous = i > 0 ? plans[i - 1] : undefined;
    const before = new Set(previous?.features ?? []);
    const period = plan.billingCycle === 'ANNUAL' ? '/ year' : '/ month';
    return {
      code: plan.code,
      name: plan.name,
      price: formatDollars(plan.priceCents),
      period,
      users: usersLabel(plan),
      extraUsers:
        plan.seatPriceCents === null
          ? null
          : `Extra users: ${formatDollars(plan.seatPriceCents)} each ${period} beyond ${plan.includedSeats}`,
      inherits: previous
        ? `Everything in ${previous.name}, plus`
        : 'Core features for your practice',
      added: plan.features.filter((f) => !before.has(f)),
    };
  });
}
