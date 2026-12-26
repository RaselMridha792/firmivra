import { z } from 'zod';

/**
 * The public website's Packages & Pricing (FIR-70 H05): one active plan as a signed-out visitor
 * may see it. Only the price ladder and its feature lines, never firms, subscriptions or counts.
 */
export const PublicPlan = z.object({
  code: z.string(),
  name: z.string(),
  /** Base price per billing cycle, in cents. */
  priceCents: z.number().int().nonnegative(),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL']),
  includedSeats: z.number().int().nonnegative(),
  /** Null: no fixed ceiling. */
  maxSeats: z.number().int().nonnegative().nullable(),
  /** Price of a seat beyond the included ones, in cents; null when extra seats are not sold. */
  seatPriceCents: z.number().int().nonnegative().nullable(),
  includedLocations: z.number().int().nonnegative(),
  /** Every feature line of the plan (cumulative), in display order. */
  features: z.array(z.string()),
});
export type PublicPlan = z.infer<typeof PublicPlan>;

export const PublicPlanList = z.object({ items: z.array(PublicPlan) });
export type PublicPlanList = z.infer<typeof PublicPlanList>;
