import { z } from 'zod';
import { ApplicabilityDecision, DeadlineSource, DeliveryChannel } from '../db-enums.js';
import {
  ComplianceDay,
  ComplianceDeadlineRow,
  ComplianceReminders,
  CompliancePage,
  compliancePageQuery,
} from './schemas.js';
import { ComplianceInternalTarget } from './targets.js';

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
  /** False when this deadline is never moved: a firm-internal date, or a schedule set not to move. */
  applies: z.boolean(),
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
   * N1 and P18 / D05: the day the firm aims for next to the official due date: its own due date on
   * the deadline when that is another day (never just the original date before it moved off a
   * weekend or holiday), otherwise the firm's lead time before the official date. Null when the
   * firm works to the official date.
   */
  internalTarget: ComplianceInternalTarget.nullable(),
  /** P18 / D05: the same for the tax payment, when it has an official date of its own. */
  paymentTarget: ComplianceInternalTarget.nullable(),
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

// ---------- Red-N3: why a deadline was suggested ----------

/** A client field an applicability rule reads. */
export const ComplianceRuleInputField = z.enum([
  'CLIENT_STATUS',
  'ENTITY_TYPE',
  'STATE',
  'SERVICES',
  'PRIOR_YEAR_LIABILITY',
  'LIABILITY_TAX_YEAR',
  'FISCAL_YEAR_END',
]);
export type ComplianceRuleInputField = z.infer<typeof ComplianceRuleInputField>;

/** One condition of the rule, the client's value for it and where staff update that value. */
export const ComplianceRuleInput = z.object({
  field: ComplianceRuleInputField,
  /** The client field's name as the Edit Client form or the client page shows it. */
  label: z.string(),
  /** What the rule asks for, in words ("One of: S corporation, Partnership"). */
  ruleAsks: z.string(),
  /** The client's recorded value, in words; null when it is not recorded (the field is missing). */
  clientValue: z.string().nullable(),
  /** Where staff update it: the screen and the field, and the firm-app path that opens it. */
  updateAt: z.object({ label: z.string(), href: z.string() }),
});
export type ComplianceRuleInput = z.infer<typeof ComplianceRuleInput>;

/**
 * Where the suggested date came from: a library calendar entry (its calendar, version and official
 * source) or a recurring definition. `fixed` is true when the date is the library entry's own
 * fixed date, false when it was given or calculated when the suggestions were made. `basis` says
 * what a formula date was counted from (R08): the client's saved fiscal year-end, the calendar year
 * for an individual without one, or the calendar year until the client's year-end is known. It is
 * null for any other date, and once a suggestion is dismissed.
 */
export const ComplianceSuggestionDateSource = z.object({
  kind: z.enum(['LIBRARY_ENTRY', 'RECURRENCE']),
  name: z.string(),
  dueOn: ComplianceDay,
  fixed: z.boolean(),
  basis: z.enum(['FISCAL_YEAR', 'CALENDAR_FALLBACK', 'UNKNOWN']).nullable(),
  calendar: z
    .object({
      name: z.string(),
      authority: z.string(),
      effectiveYear: z.number().int(),
      version: z.number().int(),
      sourceUrl: z.string(),
      verifiedAt: z.iso.datetime({ offset: true }).nullable(),
    })
    .nullable(),
});
export type ComplianceSuggestionDateSource = z.infer<typeof ComplianceSuggestionDateSource>;

/** GET /business/compliance/suggestions/{id}/explanation (Staff: suggestions they reach). */
export const ComplianceSuggestionExplanation = z.object({
  id: z.uuid(),
  decision: ApplicabilityDecision,
  /** The decision's own words, as recorded when it was made. */
  reason: z.string(),
  rule: z.object({
    id: z.uuid(),
    name: z.string(),
    /** The rule version that decided; `currentVersion` is newer when the rule changed since. */
    version: z.number().int(),
    currentVersion: z.number().int(),
  }),
  /** Each client field the rule reads, in the order the rule checks them. */
  inputs: z.array(ComplianceRuleInput).max(10),
  /** Conditions this firm's records cannot answer, which staff check by hand. */
  manualChecks: z.array(z.string()).max(20),
  dateSource: ComplianceSuggestionDateSource,
});
export type ComplianceSuggestionExplanation = z.infer<typeof ComplianceSuggestionExplanation>;

// ---------- Red-N4: preview a deadline edit before saving ----------

/**
 * POST /business/compliance/deadlines/{id}/change-preview: what saving these dates and reminders
 * would change on the deadline, before anything is saved. Writes nothing.
 */
export const DeadlineChangePreviewRequest = z.strictObject({
  dueOn: ComplianceDay,
  /** The source the edit saves; left out, the deadline keeps its own. */
  source: DeadlineSource.optional(),
  paymentDueOn: ComplianceDay.nullable(),
  reminders: ComplianceReminders,
});
export type DeadlineChangePreviewRequest = z.input<typeof DeadlineChangePreviewRequest>;

export const ComplianceChangeKind = z.enum(['CHANGES', 'STAYS', 'ADDED', 'REMOVED']);
export type ComplianceChangeKind = z.infer<typeof ComplianceChangeKind>;

export const DeadlineChangePreview = z.object({
  /**
   * The due date, the statutory date and the payment date, each before and after. Moving a
   * government or imported deadline with no statutory date keeps its old due date as one.
   */
  dates: z
    .array(
      z.object({
        field: z.enum(['DUE', 'STATUTORY', 'PAYMENT']),
        before: ComplianceDay.nullable(),
        after: ComplianceDay.nullable(),
        change: ComplianceChangeKind,
      }),
    )
    .length(3),
  /** True when the new due date is after the extended filing date, which the save refuses. */
  dueAfterExtended: z.boolean(),
  /**
   * The date the reminders count back from after saving: the due date, or the extended filing
   * date once an extension is filed (an edit of the due date does not move it then).
   */
  remindersCountFrom: z.object({ field: z.enum(['DUE', 'EXTENDED']), on: ComplianceDay }),
  /** Each reminder by days before, with the day it falls on before and after. */
  reminders: z
    .array(
      z.object({
        daysBefore: z.number().int(),
        before: ComplianceDay.nullable(),
        after: ComplianceDay.nullable(),
        change: ComplianceChangeKind,
      }),
    )
    .max(20),
  /**
   * The open linked tasks and their dates. A task keeps its date unless it is chosen in the
   * linked-task step that follows a due-date change; `followsDueDate` marks the ones due on the
   * current due date (the usual ones to move).
   */
  tasks: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        dueOn: ComplianceDay.nullable(),
        followsDueDate: z.boolean(),
      }),
    )
    .max(100),
  /**
   * The recurring deadline this one was made from: the edit changes this occurrence only; the
   * recurring definition and its future occurrences keep their schedule. Null for a one-off.
   */
  recurrence: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export type DeadlineChangePreview = z.infer<typeof DeadlineChangePreview>;
