import { z } from 'zod';
import { ComplianceDay } from './schemas.js';

// Compliance & Deadlines Review 3 (firmivra-team #91, part 2): the deadline's four due dates and
// what it shows next to them. Firm routes under /api/v1/business/compliance, with the same reach as
// the deadline itself (Staff only the deadlines of clients assigned to them: 404 otherwise).

// ---------- D05: four separate due dates ----------

/**
 * The date the rule, the library or the person who added it gave: the statutory date when one is
 * on file, otherwise the due date as it was entered. It is never moved by anything below.
 */
export const ComplianceOriginalDueDate = z.object({
  date: ComplianceDay,
  /** STATUTORY: the government or library date on file; ENTERED: the deadline's own due date. */
  basis: z.enum(['STATUTORY', 'ENTERED']),
});
export type ComplianceOriginalDueDate = z.infer<typeof ComplianceOriginalDueDate>;

/**
 * The original date moved to the next business day when it falls on a weekend or a US federal
 * holiday (the IRS rule). `date` and `movedFor` are null when the original date is a business day.
 */
export const ComplianceAdjustedDueDate = z.object({
  date: ComplianceDay.nullable(),
  movedFor: z.enum(['WEEKEND', 'HOLIDAY']).nullable(),
});
export type ComplianceAdjustedDueDate = z.infer<typeof ComplianceAdjustedDueDate>;

/** The extended filing date and the day the extension was filed; both null without an extension. */
export const ComplianceExtendedFilingDate = z.object({
  date: ComplianceDay.nullable(),
  filedOn: ComplianceDay.nullable(),
});
export type ComplianceExtendedFilingDate = z.infer<typeof ComplianceExtendedFilingDate>;

/**
 * The payment due date, kept apart from filing: a filing extension never moves it. `date` is null
 * when the deadline has no payment date on file.
 */
export const CompliancePaymentDueDate = z.object({
  date: ComplianceDay.nullable(),
  /** True when a filing extension was filed and a payment date is on file: the payment stays due. */
  filingExtensionDoesNotApply: z.boolean(),
});
export type CompliancePaymentDueDate = z.infer<typeof CompliancePaymentDueDate>;

export const ComplianceDueDates = z.object({
  original: ComplianceOriginalDueDate,
  adjusted: ComplianceAdjustedDueDate,
  extendedFiling: ComplianceExtendedFilingDate,
  payment: CompliancePaymentDueDate,
});
export type ComplianceDueDates = z.infer<typeof ComplianceDueDates>;

/** GET /business/compliance/deadlines/{id}/overview: the deadline's four due dates. */
export const ComplianceDeadlineOverview = z.object({
  id: z.uuid(),
  dueDates: ComplianceDueDates,
});
export type ComplianceDeadlineOverview = z.infer<typeof ComplianceDeadlineOverview>;
