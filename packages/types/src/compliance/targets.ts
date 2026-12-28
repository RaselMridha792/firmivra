import { z } from 'zod';
import {
  ComplianceDay,
  ComplianceDeadlineRow,
  CompliancePage,
  ComplianceTimeOfDay,
} from './schemas.js';

// Compliance & Deadlines Review 3 (firmivra-team #91), P18 / D05: the firm's internal target next
// to a deadline's official due date. The lead times are the firm's (Payroll Settings; Tax Payment
// Settings in the setting policies `tax_payment.*`). A target is worked out on every read and never
// stored, so no setting ever moves an official date.

/**
 * PORTAL, CLIENT, INTAKE and FIRM_DEFAULT: the schedule of the client's service (D01, see
 * ScheduleSource), which counts before the others but is never after FIRM_DATE. FIRM_DATE: the due
 * date the firm chose on this deadline. PAYROLL_LEAD_TIME: the lead time in Payroll Settings
 * (payroll deadlines). TAX_PAYMENT_LEAD_TIME: the one in Tax Payment Settings.
 */
export const ComplianceTargetBasis = z.enum([
  'PORTAL',
  'CLIENT',
  'INTAKE',
  'FIRM_DEFAULT',
  'FIRM_DATE',
  'PAYROLL_LEAD_TIME',
  'TAX_PAYMENT_LEAD_TIME',
]);
export type ComplianceTargetBasis = z.infer<typeof ComplianceTargetBasis>;

export const ComplianceInternalTarget = z.object({
  /** The day the firm aims for. A lead time's day is always a business day. */
  on: ComplianceDay,
  /** The official date it is counted from, unchanged. */
  officialOn: ComplianceDay,
  basis: ComplianceTargetBasis,
  /** Business days before `officialOn` (weekends and US federal holidays skipped); null for FIRM_DATE and a schedule. */
  leadBusinessDays: z.number().int().nullable(),
  /** The time on that day, in the firm's time zone; null when the firm has no cut-off. */
  cutoffTime: ComplianceTimeOfDay.nullable(),
  /** True once the target (its day, or its cut-off that day) has gone by on an open deadline. */
  passed: z.boolean(),
});
export type ComplianceInternalTarget = z.infer<typeof ComplianceInternalTarget>;

/** A row of the deadlines list: the row, its official due date and the firm's targets. */
export const ComplianceDeadlineListItem = ComplianceDeadlineRow.extend({
  officialDueOn: ComplianceDay,
  internalTarget: ComplianceInternalTarget.nullable(),
  paymentTarget: ComplianceInternalTarget.nullable(),
});
export type ComplianceDeadlineListItem = z.infer<typeof ComplianceDeadlineListItem>;

/** GET /business/compliance/deadlines. */
export const ComplianceDeadlinePage = z.object({
  items: z.array(ComplianceDeadlineListItem).max(100),
  ...CompliancePage,
});
export type ComplianceDeadlinePage = z.infer<typeof ComplianceDeadlinePage>;
