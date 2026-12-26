import { z } from 'zod';
import { DeliveryChannel } from '../db-enums.js';
import {
  ComplianceDay,
  ComplianceDeadlineRow,
  CompliancePage,
  compliancePageQuery,
} from './schemas.js';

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

// ---------- Red-N1: the deadline header ----------

/**
 * What to do next on an open deadline, most urgent first: an overdue one is filed or extended, one
 * waiting on the client is followed up, one with no owner is assigned, an upcoming one is started
 * and one in progress is finished. NONE for a closed deadline.
 */
export const ComplianceNextAction = z.enum([
  'FILE_OR_EXTEND',
  'FOLLOW_UP_CLIENT',
  'ASSIGN_OWNER',
  'START_WORK',
  'FINISH_WORK',
  'NONE',
]);
export type ComplianceNextAction = z.infer<typeof ComplianceNextAction>;

/**
 * The next reminder still to come on an open deadline: the day it is due (`daysBefore` the date
 * the firm works to, in the firm's time zone) and how it is sent.
 */
export const ComplianceNextReminder = z.object({
  on: ComplianceDay,
  daysBefore: z.number().int(),
  inApp: z.boolean(),
  channels: z.array(DeliveryChannel),
});
export type ComplianceNextReminder = z.infer<typeof ComplianceNextReminder>;

/** GET /business/compliance/deadlines/{id}/overview: the deadline header and its four due dates. */
export const ComplianceDeadlineOverview = z.object({
  id: z.uuid(),
  /**
   * N1: the date the obligation is officially due now: the extended filing date when an extension
   * was filed, otherwise the weekend/holiday-adjusted date, otherwise the original date.
   */
  officialDueOn: ComplianceDay,
  /**
   * N1: the firm's own working date (the deadline's due date) when it is not the official due
   * date; null when they are the same day.
   */
  internalTargetOn: ComplianceDay.nullable(),
  nextAction: ComplianceNextAction,
  /** N1: null when the deadline is closed or no reminder is still to come. */
  nextReminder: ComplianceNextReminder.nullable(),
  dueDates: ComplianceDueDates,
});
export type ComplianceDeadlineOverview = z.infer<typeof ComplianceDeadlineOverview>;

// ---------- Red-N2: the At Risk work queue ----------

/**
 * Why an open deadline is at risk: OVERDUE (its date has passed), BLOCKED (waiting on the client),
 * UNASSIGNED (nobody owns it) or HIGH_PRIORITY. Every reason but OVERDUE counts only when the
 * deadline is due within the firm's At Risk window (settings `atRiskDays`).
 */
export const ComplianceRiskReason = z.enum(['OVERDUE', 'BLOCKED', 'UNASSIGNED', 'HIGH_PRIORITY']);
export type ComplianceRiskReason = z.infer<typeof ComplianceRiskReason>;

export const ComplianceWorkQueueFilter = z.enum(['ALL', 'UNASSIGNED', 'OVERDUE', 'BLOCKED']);
export type ComplianceWorkQueueFilter = z.infer<typeof ComplianceWorkQueueFilter>;

/** GET /business/compliance/work-queue: the at-risk deadlines, soonest first. */
export const ComplianceWorkQueueQuery = z.strictObject({
  filter: ComplianceWorkQueueFilter.optional().default('ALL'),
  ...compliancePageQuery(10),
});
export type ComplianceWorkQueueQuery = z.input<typeof ComplianceWorkQueueQuery>;

export const ComplianceWorkQueueItem = z.object({
  /** The deadline as the list shows it (its owner is `assignedTo`, null when unassigned). */
  deadline: ComplianceDeadlineRow,
  /** Most urgent first; never empty. */
  reasons: z.array(ComplianceRiskReason).min(1),
  nextAction: ComplianceNextAction,
});
export type ComplianceWorkQueueItem = z.infer<typeof ComplianceWorkQueueItem>;

export const ComplianceWorkQueue = z.object({
  items: z.array(ComplianceWorkQueueItem).max(100),
  /** How many at-risk deadlines each filter has, so a filter shows its count before it is chosen. */
  counts: z.object({
    all: z.number().int(),
    unassigned: z.number().int(),
    overdue: z.number().int(),
    blocked: z.number().int(),
  }),
  /** The firm's At Risk window in days (settings `atRiskDays`). */
  atRiskDays: z.number().int(),
  ...CompliancePage,
});
export type ComplianceWorkQueue = z.infer<typeof ComplianceWorkQueue>;
