import { z } from 'zod';
import { CalendarDate, MemberRef, TaxYear } from '../clients/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import {
  ClientAccountType,
  EsignRequestStatus,
  TaxAckStatus,
  TaxAmountRounding,
  TaxAmountSource,
  TaxAmountStatus,
  TaxApprovalStatus,
  TaxAuthorizationKind,
  TaxChecklistSection,
  TaxCheckResult,
  TaxEstimateStatus,
  TaxFilingMethod,
  TaxFilingType,
  TaxIssueSeverity,
  TaxJurisdictionStatus,
  TaxpayerFilingStatus,
  TaxReturnDocumentKind,
  TaxReturnStatus,
  TaxReturnWorkflowStatus,
} from '../db-enums.js';

// The Tax Returns workspace (R55 contract, for R56's screens): Frame 1 the overview (tabs, KPI
// cards, table, Create New Return), Frame 2 a client's return workspace (header, stepper, tabs),
// Frame 3 Review, E-File & Filing Status (validation, approvals, Form 8879 and state
// authorizations, filings per jurisdiction with their transmissions). Guide:
// docs/mockups/firm-workspace/tax-return/source/. API brief: docs/work/briefs/r37-intake-docs-tax-api.md.
// It adds to R10's contract (schemas.ts, client.ts), which stays as it is.
//
// The database keeps the rules: `status` follows `workflowStatus` (never written), going back a
// step needs a reason, nothing moves on to Ready to File while validation, approvals or required
// authorizations block it, an e-file filing's status follows its newest transmission, and filed
// returns, transmissions and decided approvals never change. Firmivra tracks filing; it does not
// transmit. Routes under /api/v1/business, `@Access('TAX_RETURNS', capability)`; Staff reach only
// their own clients (others 404). Every change is audited (ids and field names only).

const DateTime = z.iso.datetime({ offset: true });
const Page = { total: z.number().int(), page: z.number().int(), pageSize: z.number().int() };
const Cents = z.number().int().min(0).max(99_999_999_999);
const Jurisdiction = z.string().regex(/^(US|[A-Z]{2})$/, 'Use US or a two-letter state code');
const State = z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter state code');
const DocumentRef = z.object({ id: z.uuid(), fileName: z.string() });

export const TaxFilingId = z.uuid();
export const TaxFilingAttemptId = z.uuid();
export const TaxChecklistItemId = z.uuid();
export const TaxApprovalId = z.uuid();
export const TaxAuthorizationId = z.uuid();
export const TaxValidationIssueId = z.uuid();

// ---------- Overview (Frame 1) ----------

/** The tax-type tabs: views of one dataset (Amended: amends a filed return; Prior Year: older). */
export const TaxReturnTab = z.enum([
  'all',
  'personal',
  'business',
  'quarterly',
  'amended',
  'prior_year',
]);
export type TaxReturnTab = z.infer<typeof TaxReturnTab>;

const ClientCell = z.object({
  id: z.uuid(),
  name: z.string(),
  accountType: ClientAccountType,
  /** "***-**-1234" or "**-***1234": the last four only. */
  maskedId: z.string().nullable(),
});

/** One row of the overview table. */
export const TaxReturnRow = z.object({
  id: z.uuid(),
  client: ClientCell,
  taxYear: z.number().int(),
  filingType: TaxFilingType,
  /** 1 to 4 for a quarterly estimate; null for an annual return. */
  quarter: z.number().int().nullable(),
  /** "1040", "1120S", "941"... */
  formType: z.string().nullable(),
  workflowStatus: TaxReturnWorkflowStatus,
  /** R10's coarse status (In progress, Filed, Accepted, Rejected, Completed), derived. */
  status: TaxReturnStatus,
  preparer: MemberRef.nullable(),
  reviewer: MemberRef.nullable(),
  dueOn: CalendarDate.nullable(),
  /**
   * Review 3 Correction-N1: the federal extension's new deadline, when one is recorded. Overdue
   * counts from it; the due date itself never moves.
   */
  extendedDueOn: CalendarDate.nullable().default(null),
  amendsReturnId: z.uuid().nullable(),
  /** Quarterly: the estimate (Overdue is computed: unpaid after the due date). */
  estimate: z
    .object({
      amountCents: z.number().int().nullable(),
      status: TaxEstimateStatus.nullable(),
      paidOn: CalendarDate.nullable(),
      overdue: z.boolean(),
    })
    .nullable(),
  archivedAt: DateTime.nullable(),
  updatedAt: DateTime,
  /**
   * Tax Returns Review 3 Missing 04: what the return waits on, shown with its next action and
   * owner: DOCUMENTS (a request to the client still open), SIGNATURE (a required authorization
   * not signed), ERRORS (an open Error validation issue), AGENCY (a filing transmitted and not
   * answered yet).
   */
  waitingOn: z.array(z.enum(['DOCUMENTS', 'SIGNATURE', 'ERRORS', 'AGENCY'])).default([]),
});
export type TaxReturnRow = z.infer<typeof TaxReturnRow>;

/**
 * The workflow statuses that count as in progress (Octavia's K4: In Preparation, Waiting on Client
 * and Ready for Review/Signature/File); `workflowGroup: 'IN_PROGRESS'` filters to them.
 */
export const TAX_RETURN_IN_PROGRESS_STATUSES = [
  'IN_PREPARATION',
  'WAITING_ON_CLIENT',
  'READY_FOR_REVIEW',
  'READY_FOR_SIGNATURE',
  'READY_TO_FILE',
  // Tax Returns Review 2: corrected after a rejection, on the way back to review.
  'IN_CORRECTION',
] as const satisfies readonly z.infer<typeof TaxReturnWorkflowStatus>[];

/**
 * The Tax Returns KPI cards' workflow statuses (the summary counts them; a card filters the list
 * to them). Shared so Settings > Tax statuses explains exactly what each lists (Review 2, TX-F36).
 */
export const TAX_RETURN_KPI_STATUSES = {
  inPreparation: ['IN_PREPARATION'],
  waitingOnClient: ['WAITING_ON_CLIENT'],
  readyForReviewOrFile: ['READY_FOR_REVIEW', 'READY_FOR_SIGNATURE', 'READY_TO_FILE'],
  transmitted: ['TRANSMITTED'],
  accepted: ['ACCEPTED'],
  rejected: ['REJECTED'],
} as const satisfies Record<string, readonly z.infer<typeof TaxReturnWorkflowStatus>[]>;

/** GET /business/tax-returns. Search: client name, business name, SSN/EIN last 4, form, id. */
export const TaxReturnsQuery = z.strictObject({
  tab: TaxReturnTab.optional().default('all'),
  workflowStatus: TaxReturnWorkflowStatus.optional(),
  /** A group of statuses: IN_PROGRESS = TAX_RETURN_IN_PROGRESS_STATUSES. */
  workflowGroup: z.enum(['IN_PROGRESS']).optional(),
  taxYear: z.coerce.number().int().min(2000).max(2100).optional(),
  formType: text(20).optional(),
  clientType: ClientAccountType.optional(),
  /** Preparer or reviewer. */
  assignedUserId: z.uuid().optional(),
  updatedFrom: CalendarDate.optional(),
  updatedTo: CalendarDate.optional(),
  /**
   * Accepted between these days, both inclusive, in the firm's time zone (the status history): with
   * workflowStatus ACCEPTED, the dashboard's Accepted Returns.
   */
  acceptedFrom: CalendarDate.optional(),
  acceptedTo: CalendarDate.optional(),
  /**
   * As returns stood at the end of this day (the firm's calendar), as a dashboard card of a past
   * period counts them (Dashboard Review 2, K4 and V1): made by then, with workflowStatus or
   * workflowGroup read from the status history at that moment instead of today.
   */
  asOf: CalendarDate.optional(),
  /** Returns prepared in an engagement of this service (D4, a dashboard card of a tax service). */
  serviceId: z.uuid().optional(),
  /**
   * Tax Returns Review 3 Missing 04, the daily work queues, over every page: due_soon has its
   * deadline (the extended one when extended) in the next 14 days of the firm's calendar, overdue
   * has it before today, both while not Accepted or Closed; unassigned has no preparer and no
   * reviewer.
   */
  queue: z.enum(['due_soon', 'overdue', 'unassigned']).optional(),
  archived: z.union([z.boolean(), z.stringbool()]).optional().default(false),
  search: SearchText.optional(),
  sort: z.enum(['updated', 'client', 'due', 'year', 'status']).optional().default('updated'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(10),
});
export type TaxReturnsQuery = z.input<typeof TaxReturnsQuery>;

export const TaxReturnPage = z.object({ items: z.array(TaxReturnRow).max(100), ...Page });
export type TaxReturnPage = z.infer<typeof TaxReturnPage>;

const Count = z.object({
  value: z.number().int(),
  /** The same count at the start of this month (from the return history). */
  previous: z.number().int().nullable(),
});

/** GET /business/tax-returns/summary?taxYear=: the KPI cards and Tax Season Progress. */
export const TaxReturnSummaryQuery = z.strictObject({
  taxYear: z.coerce.number().int().min(2000).max(2100).optional(),
});
export type TaxReturnSummaryQuery = z.input<typeof TaxReturnSummaryQuery>;

export const TaxReturnSummary = z.object({
  taxYear: z.number().int(),
  total: Count,
  inPreparation: Count,
  waitingOnClient: Count,
  /** Ready for Review, Ready for Signature and Ready to File. */
  readyForReviewOrFile: Count,
  transmitted: Count,
  accepted: Count,
  rejected: Count,
  /** Tax Season Progress: the year's returns by workflow status (sums to total). */
  progress: z.array(z.object({ workflowStatus: TaxReturnWorkflowStatus, count: z.number().int() })),
});
export type TaxReturnSummary = z.infer<typeof TaxReturnSummary>;

// ---------- One return (Frames 2 and 3) ----------

/** What stops the return from moving on (Next Steps), as the database checks it. */
export const TaxReturnBlocker = z.enum([
  /** Validation items exist and Run Final Validation has not been recorded. */
  'VALIDATION_NOT_RUN',
  /** A validation item is an ERROR. */
  'VALIDATION_ERRORS',
  /** A WARNING is not acknowledged. */
  'WARNINGS_NOT_ACKNOWLEDGED',
  'APPROVAL_PENDING',
  /** A reviewer returned it: fix and ask again. */
  'APPROVAL_RETURNED',
  /** A required authorization (8879, state, consent) is not signed. */
  'AUTHORIZATION_UNSIGNED',
  /** Transmitted needs a required filing transmitted, accepted or paper filed. */
  'NO_FILING_TRANSMITTED',
  /** Accepted or Closed needs every required filing accepted or paper filed. */
  'FILINGS_NOT_ACCEPTED',
  /** An amendment's original return was never filed. */
  'ORIGINAL_NOT_FILED',
  /**
   * TX-F20: an Error validation issue is not resolved. It blocks Ready to File and every filing
   * (a transmission or a paper filing) until it is; Manual Warning and Info issues never block.
   */
  'VALIDATION_ISSUES_OPEN',
]);
export type TaxReturnBlocker = z.infer<typeof TaxReturnBlocker>;

/** GET /business/tax-returns/{id}: the workspace header, people, dates and Next Steps. */
/**
 * A business return's own copy of the business (Octavia's TX-F31, F32; R1's #1176): name, EIN and
 * address, copied from the client's profile when the return was created, so later profile edits
 * never rewrite it. The EIN stays sealed; only its last 4 come back.
 */
export const TaxReturnBusinessIdentity = z.object({
  name: z.string().nullable(),
  einLast4: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  /** Until the return is first filed; after that the database keeps it as filed. */
  correctable: z.boolean(),
});
export type TaxReturnBusinessIdentity = z.infer<typeof TaxReturnBusinessIdentity>;

export const TaxReturnDetail = TaxReturnRow.extend({
  client: ClientCell.extend({ email: z.string().nullable(), phone: z.string().nullable() }),
  /**
   * Tax Returns F31/F32: the signed-in member may see the business return's full EIN, one view at
   * a time (POST .../business-ein/reveal; TAX_ID_FULL_VIEW_ROLES). Absent (an older API) is false.
   */
  taxIdFullViewAllowed: z.boolean().optional(),
  engagement: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  statusReason: z.string().nullable(),
  /** Individual returns only. */
  filingStatus: TaxpayerFilingStatus.nullable(),
  amends: z
    .object({ id: z.uuid(), taxYear: z.number().int(), formType: z.string().nullable() })
    .nullable(),
  amendReason: z.string().nullable(),
  amendedBy: z.array(z.object({ id: z.uuid(), workflowStatus: TaxReturnWorkflowStatus })),
  finalValidatedAt: DateTime.nullable(),
  finalValidatedBy: MemberRef.nullable(),
  importSource: z.string().nullable(),
  importedAt: DateTime.nullable(),
  filedOn: CalendarDate.nullable(),
  firstFiledAt: DateTime.nullable(),
  /**
   * Review 2 (TX-F16): the tax year it was first filed under (the database stamps it at the first
   * filing and never changes it); differs from `taxYear` after a Correct Tax Year.
   */
  filedTaxYear: z.number().int().nullable(),
  /**
   * Review 2 (File Extension): the day the extension was filed and the new deadline, set
   * together by Record Extension (the event only; nothing is submitted). Missing reads as null.
   */
  extensionFiledOn: CalendarDate.nullable().default(null),
  extendedDueOn: CalendarDate.nullable().default(null),
  /** The filed return's PDF (R10). */
  document: DocumentRef.nullable(),
  /** The workflow statuses it can move to now (the stepper's buttons). */
  canMoveTo: z.array(TaxReturnWorkflowStatus),
  /**
   * TX-F18: whether this member may move it to Ready to File or Closed: the return's reviewer, or
   * an Owner or Admin with APPROVE as the override.
   */
  canFinalize: z.boolean(),
  /** Why it cannot move on to Ready to File, Transmitted or Accepted yet. */
  blockers: z.array(TaxReturnBlocker),
  /** Business returns only (null for an individual return). */
  businessIdentity: TaxReturnBusinessIdentity.nullable(),
  /**
   * Review 3 F29: how the firm keeps amounts (Settings › Tax Statuses), so the amount dialogs say
   * it. EXACT keeps dollars and cents as entered; ROUND_TO_DOLLAR takes any cents up to the next
   * whole dollar.
   */
  amountRounding: TaxAmountRounding.default('EXACT'),
  createdAt: DateTime,
});
export type TaxReturnDetail = z.infer<typeof TaxReturnDetail>;

/**
 * PUT /business/tax-returns/{id}/business-identity: corrects a business return's own copy until
 * its first filing (409 RETURN_LOCKED after; 400 for an individual return). A field left out
 * stays as it is and an empty one clears. The EIN is 9 digits (dashes allowed), sealed with the
 * firm's key; only its last 4 ever come back. The client's profile is not changed.
 */
export const CorrectTaxReturnBusinessIdentityRequest = z
  .strictObject({
    name: clearable(text(200)),
    ein: clearable(
      z
        .string()
        .transform((v) => v.replace(/[\s-]/g, ''))
        .pipe(z.string().regex(/^\d{9}$/, 'Enter the 9-digit EIN')),
    ),
    addressLine1: clearable(text(200)),
    addressLine2: clearable(text(200)),
    city: clearable(text(100)),
    state: clearable(text(50)),
    postalCode: clearable(z.string().regex(/^[A-Za-z0-9 -]{3,10}$/, 'Enter a valid ZIP code')),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Change something first');
export type CorrectTaxReturnBusinessIdentityRequest = z.input<
  typeof CorrectTaxReturnBusinessIdentityRequest
>;

/**
 * POST /business/tax-returns (Create New Return). Quarterly needs `quarter`; Amended needs
 * `amendsReturnId` (a filed return of the same client) and `amendReason`. The same client, year,
 * form and quarter again is 409 DUPLICATE_RETURN unless `allowDuplicate`.
 */
export const CreateWorkspaceTaxReturnRequest = z
  .strictObject({
    clientId: z.uuid(),
    taxYear: TaxYear,
    filingType: TaxFilingType,
    quarter: z.number().int().min(1).max(4).nullable().optional(),
    formType: clearable(text(20)),
    engagementId: z.uuid().nullable().optional(),
    filingStatus: TaxpayerFilingStatus.nullable().optional(),
    preparerUserId: z.uuid().nullable().optional(),
    reviewerUserId: z.uuid().nullable().optional(),
    dueOn: CalendarDate.nullable().optional(),
    /** The states it is filed in besides the federal return (one filing each). */
    states: z.array(State).max(10).optional(),
    amendsReturnId: z.uuid().nullable().optional(),
    amendReason: clearable(text(2000, 'many')),
    allowDuplicate: z.boolean().optional().default(false),
  })
  .refine((b) => !b.amendsReturnId === !b.amendReason, {
    path: ['amendReason'],
    message: 'An amended return needs the original return and a reason',
  })
  .refine((b) => !b.filingStatus || b.filingType === 'INDIVIDUAL', {
    path: ['filingStatus'],
    message: 'A filing status is for individual returns',
  });
export type CreateWorkspaceTaxReturnRequest = z.input<typeof CreateWorkspaceTaxReturnRequest>;

/**
 * PATCH /business/tax-returns/{id}/details (Edit Return Details, Assign/Reassign, quarterly
 * estimate). R10's PATCH /business/tax-returns/{id} keeps its older fields.
 */
export const UpdateTaxReturnDetailsRequest = z
  .strictObject({
    formType: clearable(text(20)),
    filingStatus: TaxpayerFilingStatus.nullable(),
    preparerUserId: z.uuid().nullable(),
    reviewerUserId: z.uuid().nullable(),
    dueOn: CalendarDate.nullable(),
    engagementId: z.uuid().nullable(),
    estimateAmountCents: Cents.nullable(),
    estimateStatus: TaxEstimateStatus.nullable(),
    /** Set exactly when the estimate is PAID. */
    estimatePaidOn: CalendarDate.nullable(),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Change something first');
export type UpdateTaxReturnDetailsRequest = z.input<typeof UpdateTaxReturnDetailsRequest>;

/**
 * POST /business/tax-returns/{id}/status (Change Status, Ready for Review, Mark Ready to File,
 * Close). Going back a step needs a reason; Ready to File and Close need APPROVE or the
 * reviewer. 409 STATUS_BLOCKED with the blockers when the database refuses it. Rejected needs an
 * agency's rejection recorded on a transmission first: 409 REJECTION_NOT_RECORDED (TX-F22).
 */
export const ChangeTaxReturnStatusRequest = z.strictObject({
  workflowStatus: TaxReturnWorkflowStatus,
  reason: clearable(text(500, 'many')),
  /**
   * Tax Returns Review 3 Missing 07, with REJECTED only. Left out or false: the rejection stays
   * staff-only; the return goes straight on to In Correction (the client's portal shows In
   * progress) and the client is sent nothing. True: it stays Rejected, which the client's portal
   * shows, and the client gets a notice on their portal bell.
   */
  notifyClient: z.boolean().optional(),
});
export type ChangeTaxReturnStatusRequest = z.input<typeof ChangeTaxReturnStatusRequest>;

/** GET /business/tax-returns/{id}/history: status and assignment changes, newest first. */
export const TaxReturnHistoryList = z.object({
  items: z.array(
    z.object({
      at: DateTime,
      workflowStatus: TaxReturnWorkflowStatus,
      preparer: MemberRef.nullable(),
      reviewer: MemberRef.nullable(),
      reason: z.string().nullable(),
      by: MemberRef.nullable(),
    }),
  ),
});
export type TaxReturnHistoryList = z.infer<typeof TaxReturnHistoryList>;

/** GET /business/tax-returns/{id}/activity: the Activity tab (from the audit log, never values). */
export const TaxReturnActivityList = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid(),
        at: DateTime,
        kind: z.enum([
          'CREATED',
          'UPDATED',
          'STATUS',
          'ASSIGNED',
          'CHECKLIST',
          'VALIDATION',
          'APPROVAL',
          'AUTHORIZATION',
          'FILING',
          'TRANSMISSION',
          'DOCUMENT',
          'ARCHIVED',
          'RESTORED',
          'OTHER',
        ]),
        label: z.string(),
        by: z.string().nullable(),
      }),
    )
    .max(200),
});
export type TaxReturnActivityList = z.infer<typeof TaxReturnActivityList>;

/** POST /business/tax-returns/{id}/amend: a new return amending a filed one. */
export const AmendTaxReturnRequest = z.strictObject({ reason: text(2000, 'many') });
export type AmendTaxReturnRequest = z.input<typeof AmendTaxReturnRequest>;

/**
 * GET /business/tax-returns/{id}/filings/{filingId}/amount-history (Review 2, amount history):
 * each saved version of a jurisdiction's amount, newest first, from the audit (what was saved,
 * where it came from, who and when). Read only.
 */
export const TaxAmountHistory = z.object({
  items: z
    .array(
      z.object({
        version: z.number().int().nullable(),
        refundCents: z.number().int().nullable(),
        amountDueCents: z.number().int().nullable(),
        amountStatus: TaxAmountStatus.nullable(),
        amountSource: TaxAmountSource.nullable(),
        by: MemberRef.nullable(),
        at: DateTime,
      }),
    )
    .max(200),
});
export type TaxAmountHistory = z.infer<typeof TaxAmountHistory>;

/**
 * POST /business/tax-returns/{id}/carry-forward: next year's return for the same client and
 * form, with its people, states, approval steps and checklist labels; never amounts or answers.
 */
export const CarryForwardTaxReturnRequest = z.strictObject({ taxYear: TaxYear });
export type CarryForwardTaxReturnRequest = z.input<typeof CarryForwardTaxReturnRequest>;

// ---------- Filings and transmissions (Frame 3, E-File) ----------

export const TaxFilingAttempt = z.object({
  id: z.uuid(),
  submissionId: z.string(),
  transmittedAt: DateTime,
  ackStatus: TaxAckStatus,
  acknowledgedAt: DateTime.nullable(),
  rejectCode: z.string().nullable(),
  rejectDescription: z.string().nullable(),
  /** The agency that rejected it; null on an answer recorded before Oct 26. */
  rejectingAgency: z.string().nullable(),
  correctiveAction: z.string().nullable(),
  recordedBy: MemberRef.nullable(),
  /** Review 2 (TX-F24): the corrective task made when the rejection was recorded, and its owner. */
  correctiveTask: z
    .object({
      id: z.uuid(),
      title: z.string(),
      status: z.string(),
      owner: MemberRef.nullable(),
    })
    .nullable(),
  createdAt: DateTime,
});
export type TaxFilingAttempt = z.infer<typeof TaxFilingAttempt>;

/**
 * POST /business/tax-returns/{id}/tax-year (Review 2, TX-F16): Correct Tax Year, with the reason.
 * 409 DUPLICATE_RETURN when the client has this return for that year (named, never overwritten);
 * 400 for the same year. A filed return: only its reviewer, or an Owner or Admin with APPROVE
 * (403 otherwise); its filed records keep `filedTaxYear`.
 */
export const CorrectTaxYearRequest = z.strictObject({
  taxYear: TaxYear,
  reason: text(500, 'many', 'Say why the year is corrected'),
});
export type CorrectTaxYearRequest = z.input<typeof CorrectTaxYearRequest>;

/**
 * POST /business/tax-returns/{id}/extension (Review 2, File Extension): records that an extension
 * was filed and the new deadline. The event only: nothing is sent to an agency. The deadline is
 * after the return's due date (400 otherwise); the filing day is not in the future. A filed
 * return is 409 RETURN_FILED; an archived one 409 RETURN_LOCKED. Recording again replaces it.
 */
export const RecordTaxExtensionRequest = z.strictObject({
  extensionFiledOn: CalendarDate,
  extendedDueOn: CalendarDate,
  /**
   * Review 3 Correction-N1: the jurisdiction it was filed with, one of the return's filings (400
   * otherwise); federal ("US") when left out. The federal one is also the return's deadline.
   */
  jurisdiction: Jurisdiction.optional(),
  /** The agency's confirmation number, one line of up to 64 characters; optional (a mailed form). */
  confirmationNumber: z
    .string()
    .trim()
    .min(1, 'Enter the confirmation number or leave it empty')
    .max(64, 'Up to 64 characters')
    .regex(/^[^\r\n]*$/, 'One line only')
    .nullable()
    .optional(),
});
export type RecordTaxExtensionRequest = z.input<typeof RecordTaxExtensionRequest>;

/** One jurisdiction's filing (federal "US" or a state), with its transmissions, newest first. */
export const TaxReturnFiling = z.object({
  id: z.uuid(),
  jurisdiction: z.string(),
  filingMethod: TaxFilingMethod,
  required: z.boolean(),
  status: TaxJurisdictionStatus,
  paperFiledOn: CalendarDate.nullable(),
  /** Never both above zero. */
  refundCents: z.number().int().nullable(),
  amountDueCents: z.number().int().nullable(),
  /** ESTIMATED until the return is final. */
  amountStatus: TaxAmountStatus.nullable(),
  /** What staff copied the amount from (Octavia's TX-F28); null without an amount. */
  amountSource: TaxAmountSource.nullable(),
  /** 1 for the first amount, one more for each change; null without an amount. */
  amountVersion: z.number().int().nullable(),
  /** A paper filing's Mail Tracking Number (TX-F26); null for e-file and for older records. */
  mailTrackingNumber: z.string().nullable(),
  /**
   * Review 3 Correction-N1: this jurisdiction's extension, filed outside Firmivra (the day, the
   * agency's confirmation number and the new deadline); null when none was recorded.
   */
  extensionFiledOn: CalendarDate.nullable().default(null),
  extendedDueOn: CalendarDate.nullable().default(null),
  extensionConfirmation: z.string().nullable().default(null),
  attempts: z.array(TaxFilingAttempt),
});
export type TaxReturnFiling = z.infer<typeof TaxReturnFiling>;
export const TaxReturnFilingList = z.object({ items: z.array(TaxReturnFiling) });
export type TaxReturnFilingList = z.infer<typeof TaxReturnFilingList>;

/**
 * PUT /business/tax-returns/{id}/filings: the jurisdictions it is filed in. A jurisdiction left
 * out that has a transmission is kept as not required (409 FILING_IN_USE if asked to drop it).
 */
export const SetTaxReturnFilingsRequest = z.strictObject({
  filings: z
    .array(
      z.strictObject({
        jurisdiction: Jurisdiction,
        filingMethod: TaxFilingMethod.optional().default('EFILE'),
        required: z.boolean().optional().default(true),
      }),
    )
    .min(1)
    .max(20),
});
export type SetTaxReturnFilingsRequest = z.input<typeof SetTaxReturnFilingsRequest>;

/**
 * PATCH /business/tax-returns/{id}/filings/{filingId}: refund or amount due, method, required. An
 * amount says where it came from (`amountSource`, 400 without one); each change of the amount
 * raises its version, and clearing it clears both (TX-F28).
 */
export const UpdateTaxReturnFilingRequest = z
  .strictObject({
    required: z.boolean(),
    /** Only before the first transmission. */
    filingMethod: TaxFilingMethod,
    refundCents: Cents.nullable(),
    amountDueCents: Cents.nullable(),
    amountStatus: TaxAmountStatus.nullable(),
    amountSource: TaxAmountSource.nullable(),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Change something first');
export type UpdateTaxReturnFilingRequest = z.input<typeof UpdateTaxReturnFilingRequest>;

/** POST .../filings/{filingId}/attempts: record a transmission (a retransmit after a reject). */
export const RecordTaxFilingAttemptRequest = z.strictObject({
  submissionId: text(50),
  /** Not in the future. */
  transmittedAt: DateTime,
});
export type RecordTaxFilingAttemptRequest = z.input<typeof RecordTaxFilingAttemptRequest>;

/**
 * PATCH /business/tax-returns/{id}/attempts/{attemptId}: the acknowledgment, or the fix note. A
 * rejection names the agency, its code or description, and the corrective action (Octavia's
 * TX-F22); the API answers 400 when both the code and the description are missing.
 */
export const UpdateTaxFilingAttemptRequest = z.discriminatedUnion('ackStatus', [
  z.strictObject({ ackStatus: z.literal('ACCEPTED'), acknowledgedAt: DateTime }),
  z.strictObject({
    ackStatus: z.literal('REJECTED'),
    acknowledgedAt: DateTime,
    rejectingAgency: text(100, 'one', 'Enter the agency that rejected it'),
    rejectCode: clearable(text(50)),
    rejectDescription: clearable(text(2000, 'many')),
    correctiveAction: text(2000, 'many', 'Say what the firm will do about it'),
  }),
  /** After the answer, only the corrective action changes. */
  z.strictObject({ ackStatus: z.literal('NOTE'), correctiveAction: clearable(text(2000, 'many')) }),
]);
export type UpdateTaxFilingAttemptRequest = z.input<typeof UpdateTaxFilingAttemptRequest>;

/**
 * POST .../filings/{filingId}/paper-filed: a paper filing's mailed date and its Mail Tracking
 * Number, required (Octavia's TX-F26: no untracked exception). Tracking proves neither delivery
 * nor the agency's acceptance.
 */
export const PaperFiledRequest = z.strictObject({
  paperFiledOn: CalendarDate,
  mailTrackingNumber: text(100, 'one', 'Enter the mail tracking number'),
});
export type PaperFiledRequest = z.input<typeof PaperFiledRequest>;

// ---------- Checklists and validation (Frames 2 and 3) ----------

export const TaxChecklistItem = z.object({
  id: z.uuid(),
  section: TaxChecklistSection,
  label: z.string(),
  sortOrder: z.number().int(),
  /** PREPARATION and REVIEW: OPEN or DONE. VALIDATION: VALID, INFO, WARNING or ERROR. */
  result: TaxCheckResult,
  note: z.string().nullable(),
  acknowledgedAt: DateTime.nullable(),
  acknowledgedBy: MemberRef.nullable(),
  updatedAt: DateTime,
});
export type TaxChecklistItem = z.infer<typeof TaxChecklistItem>;
export const TaxChecklist = z.object({ items: z.array(TaxChecklistItem) });
export type TaxChecklist = z.infer<typeof TaxChecklist>;

/** POST /business/tax-returns/{id}/checklist. */
export const CreateTaxChecklistItemRequest = z.strictObject({
  section: TaxChecklistSection,
  label: text(200),
  result: TaxCheckResult.optional(),
  note: clearable(text(1000, 'many')),
});
export type CreateTaxChecklistItemRequest = z.input<typeof CreateTaxChecklistItemRequest>;

/** The most lines one template puts on a return's checklist. */
export const TAX_CHECKLIST_STEPS_MAX = 50;

/**
 * POST /business/tax-returns/{id}/checklist/from-template (Templates Review 3 M10): the steps staff
 * reviewed, from one of the firm's active Tax Workflow or Task templates, as open lines of the
 * return's own preparation or review checklist. A line the list already has is not added again.
 */
export const AddTaxChecklistFromTemplateRequest = z.strictObject({
  section: z.enum(['PREPARATION', 'REVIEW']),
  templateId: z.uuid(),
  labels: z.array(text(200)).min(1, 'Add at least one step').max(TAX_CHECKLIST_STEPS_MAX),
});
export type AddTaxChecklistFromTemplateRequest = z.input<typeof AddTaxChecklistFromTemplateRequest>;

/**
 * PATCH /business/tax-returns/{id}/checklist/{itemId}. `acknowledge` records the reviewer's
 * acknowledgment of a WARNING; a new result clears it.
 */
export const UpdateTaxChecklistItemRequest = z
  .strictObject({
    label: text(200),
    result: TaxCheckResult,
    note: clearable(text(1000, 'many')),
    sortOrder: z.number().int().min(0).max(10_000),
    acknowledge: z.boolean(),
    /**
     * Review 2 (TX-F21): why a validation line's result changes (marked Valid, or its severity
     * changed). Required for that change (400 otherwise) and kept in the return's history.
     */
    reason: text(500, 'many').optional(),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Change something first');
export type UpdateTaxChecklistItemRequest = z.input<typeof UpdateTaxChecklistItemRequest>;

// ---------- Approvals (Frame 3) ----------

export const TaxApproval = z.object({
  id: z.uuid(),
  step: z.string(),
  sortOrder: z.number().int(),
  assignedTo: MemberRef.nullable(),
  status: TaxApprovalStatus,
  decidedAt: DateTime.nullable(),
  decidedBy: MemberRef.nullable(),
  /** The version approved (a document of the return's client). */
  approvedDocument: DocumentRef.nullable(),
  note: z.string().nullable(),
  createdAt: DateTime,
  /**
   * TX-F18: whether the member reading it may approve or return it now: its assignee (a step with
   * no assignee: the return's reviewer), or an Owner or Admin with APPROVE as the override.
   */
  canDecide: z.boolean(),
});
export type TaxApproval = z.infer<typeof TaxApproval>;
export const TaxApprovalList = z.object({ items: z.array(TaxApproval) });
export type TaxApprovalList = z.infer<typeof TaxApprovalList>;

/** POST /business/tax-returns/{id}/approvals: a step ("Preparer Review", "Final Review"). */
export const CreateTaxApprovalRequest = z.strictObject({
  step: text(100),
  assignedUserId: z.uuid().nullable().optional(),
});
export type CreateTaxApprovalRequest = z.input<typeof CreateTaxApprovalRequest>;

/** POST .../approvals/{approvalId}/approve (the assignee, or APPROVE). */
export const ApproveTaxApprovalRequest = z.strictObject({
  approvedDocumentId: z.uuid().nullable().optional(),
  note: clearable(text(2000, 'many')),
});
export type ApproveTaxApprovalRequest = z.input<typeof ApproveTaxApprovalRequest>;

// ---------- Validation issues (TX-F19, F20) ----------

/**
 * A problem the reviewer found and handed to someone (Octavia's TX-F19). Severity (TX-F20): an
 * ERROR blocks Ready to File and filing until it is resolved; a MANUAL_WARNING needs review but
 * never blocks; INFO never blocks. Resolved, never deleted. A line marked Valid on the checklist
 * does not resolve an issue, and nothing here is a provider's or the IRS's validation.
 */
export const TaxValidationIssue = z.object({
  id: z.uuid(),
  severity: TaxIssueSeverity,
  note: z.string(),
  /** Who must resolve it; empty until someone is assigned. */
  responsible: MemberRef.nullable(),
  /** The return's version it was found in: one of the return's draft returns. */
  draft: DocumentRef.nullable(),
  /** The checklist line (review step) it belongs to. */
  step: z.object({ id: z.uuid(), label: z.string() }).nullable(),
  raisedBy: MemberRef.nullable(),
  createdAt: DateTime,
  resolvedAt: DateTime.nullable(),
  resolvedBy: MemberRef.nullable(),
  /**
   * Whether the member reading it may resolve or reopen it (Review 2, TX-F21): the return's
   * preparer or reviewer, or an Owner or Admin with APPROVE as the override (recorded).
   */
  canResolve: z.boolean(),
});
export type TaxValidationIssue = z.infer<typeof TaxValidationIssue>;
export const TaxValidationIssueList = z.object({ items: z.array(TaxValidationIssue) });
export type TaxValidationIssueList = z.infer<typeof TaxValidationIssueList>;

/** POST /business/tax-returns/{id}/issues (EDIT): raise a validation issue on the return. */
export const CreateTaxValidationIssueRequest = z.strictObject({
  severity: TaxIssueSeverity,
  note: text(2000, 'many', 'Describe the issue'),
  /** An active member of the firm. */
  responsibleUserId: z.uuid().nullable().optional(),
  /** One of this return's draft returns (its documents of kind DRAFT_RETURN). */
  draftDocumentId: z.uuid().nullable().optional(),
  /** One of this return's checklist lines. */
  checklistItemId: z.uuid().nullable().optional(),
});
export type CreateTaxValidationIssueRequest = z.input<typeof CreateTaxValidationIssueRequest>;

/**
 * PATCH /business/tax-returns/{id}/issues/{issueId} (EDIT): resolve or reopen it (see
 * `canResolve`), or hand it to someone else. Its severity and note never change.
 */
/**
 * Review 2 (TX-F21): resolving needs a reason, kept in the return's history, and says how it was
 * resolved: FIXED (corrected), or VALID (checked; it needs no change). Resolving an Error on a
 * return past Ready for Review sends the return back to Ready for Review.
 */
export const TaxIssueResolution = z.enum(['FIXED', 'VALID']);
export type TaxIssueResolution = z.infer<typeof TaxIssueResolution>;

export const UpdateTaxValidationIssueRequest = z
  .strictObject({
    resolved: z.boolean(),
    responsibleUserId: z.uuid().nullable(),
    reason: text(500, 'many'),
    resolution: TaxIssueResolution,
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Change something first')
  .refine((b) => b.resolved !== true || !!b.reason, {
    message: 'Say why it is resolved',
    path: ['reason'],
  });
export type UpdateTaxValidationIssueRequest = z.input<typeof UpdateTaxValidationIssueRequest>;

/**
 * POST .../approvals/{approvalId}/return: back to the preparer, with the review note. TX-F19:
 * with it, the reviewer may raise a validation issue (`issue`) or name the return's open issues
 * the preparer must fix (`issueIds`); both are recorded on the decision.
 */
export const ReturnTaxApprovalRequest = z.strictObject({
  note: text(2000, 'many'),
  issue: CreateTaxValidationIssueRequest.optional(),
  issueIds: z.array(z.uuid()).max(20).optional(),
});
export type ReturnTaxApprovalRequest = z.input<typeof ReturnTaxApprovalRequest>;

// ---------- Authorizations: Form 8879, state, consent (Frame 3) ----------

export const TaxAuthorization = z.object({
  id: z.uuid(),
  kind: TaxAuthorizationKind,
  /** STATE_EFILE only. */
  jurisdiction: z.string().nullable(),
  required: z.boolean(),
  /**
   * Not Sent (no request and no wet signature), the Firm Sign request's status, or SIGNED for a
   * wet signature.
   */
  status: z.union([z.literal('NOT_SENT'), z.literal('SIGNED'), EsignRequestStatus]),
  esignRequestId: z.uuid().nullable(),
  signedOn: CalendarDate.nullable(),
  /** The signed form, for a wet signature. */
  document: DocumentRef.nullable(),
  updatedAt: DateTime,
});
export type TaxAuthorization = z.infer<typeof TaxAuthorization>;
export const TaxAuthorizationList = z.object({ items: z.array(TaxAuthorization) });
export type TaxAuthorizationList = z.infer<typeof TaxAuthorizationList>;

/**
 * PUT /business/tax-returns/{id}/authorizations: the authorizations the return needs. Sending is
 * Firm Sign's (esign requests); `link` ties a request to a line.
 */
export const SetTaxAuthorizationsRequest = z.strictObject({
  items: z
    .array(
      z
        .strictObject({
          kind: TaxAuthorizationKind,
          jurisdiction: State.nullable().optional(),
          required: z.boolean().optional().default(true),
        })
        .refine((a) => (a.kind === 'STATE_EFILE') === Boolean(a.jurisdiction), {
          path: ['jurisdiction'],
          message: 'A state authorization names its state, and only it does',
        }),
    )
    .max(20),
});
export type SetTaxAuthorizationsRequest = z.input<typeof SetTaxAuthorizationsRequest>;

/** POST .../authorizations/{authorizationId}/link: a Firm Sign request of the return's client. */
export const LinkTaxAuthorizationRequest = z.strictObject({ esignRequestId: z.uuid() });
export type LinkTaxAuthorizationRequest = z.input<typeof LinkTaxAuthorizationRequest>;

/** POST .../authorizations/{authorizationId}/wet-signature: signed on paper, with the scan. */
export const WetSignatureRequest = z.strictObject({
  signedOn: CalendarDate,
  documentId: z.uuid(),
});
export type WetSignatureRequest = z.input<typeof WetSignatureRequest>;

// ---------- Return documents (Frame 3) ----------

export const TaxReturnDocument = z.object({
  id: z.uuid(),
  kind: TaxReturnDocumentKind,
  jurisdiction: z.string().nullable(),
  document: DocumentRef.extend({
    scanStatus: z.enum(['PENDING', 'CLEAN', 'INFECTED', 'FAILED']),
    /**
     * Client Portal Review 3 R09: a staff-only file, which can't be released to the client as the
     * return's copy (share it in the client's Documents first). Missing reads as not internal.
     */
    internal: z.boolean().optional(),
  }),
  addedBy: MemberRef.nullable(),
  createdAt: DateTime,
});
export type TaxReturnDocument = z.infer<typeof TaxReturnDocument>;

/**
 * Client Portal Review 3 R09: a file the client uploaded for this return (they picked the return
 * in the portal) that no member linked to it yet. It has no role in the return until it is linked.
 */
export const TaxReturnClientUpload = z.object({
  id: z.uuid(),
  fileName: z.string(),
  scanStatus: z.enum(['PENDING', 'CLEAN', 'INFECTED', 'FAILED']),
  createdAt: DateTime,
});
export type TaxReturnClientUpload = z.infer<typeof TaxReturnClientUpload>;

export const TaxReturnDocumentList = z.object({
  items: z.array(TaxReturnDocument),
  /** R09: the client's own uploads for this return, not linked yet, oldest first. */
  clientUploads: z.array(TaxReturnClientUpload).default([]),
});
export type TaxReturnDocumentList = z.infer<typeof TaxReturnDocumentList>;

/**
 * POST /business/tax-returns/{id}/documents: link one of the client's documents (upload it with
 * Documents first). Filed returns and acknowledgments are never unlinked (409 DOCUMENT_LOCKED).
 */
export const LinkTaxReturnDocumentRequest = z.strictObject({
  documentId: z.uuid(),
  kind: TaxReturnDocumentKind,
  jurisdiction: Jurisdiction.nullable().optional(),
});
export type LinkTaxReturnDocumentRequest = z.input<typeof LinkTaxReturnDocumentRequest>;

// ---------- Reports ----------

/** GET /business/tax-returns/reports/efile?taxYear=: Generate E-File Reports. */
export const EfileReportQuery = z.strictObject({
  taxYear: z.coerce.number().int().min(2000).max(2100).optional(),
});
export type EfileReportQuery = z.input<typeof EfileReportQuery>;

export const EfileReport = z.object({
  taxYear: z.number().int(),
  byJurisdiction: z.array(
    z.object({
      jurisdiction: z.string(),
      notFiled: z.number().int(),
      transmitted: z.number().int(),
      accepted: z.number().int(),
      rejected: z.number().int(),
      paperFiled: z.number().int(),
    }),
  ),
  /** Open rejections: the return, jurisdiction and reject code, newest first. */
  rejections: z
    .array(
      z.object({
        taxReturnId: z.uuid(),
        clientName: z.string(),
        jurisdiction: z.string(),
        rejectCode: z.string().nullable(),
        acknowledgedAt: DateTime,
      }),
    )
    .max(200),
});
export type EfileReport = z.infer<typeof EfileReport>;

/**
 * GET /business/tax-returns/reports/mailing?taxYear=: TX-F27's Mailing Report, one row per paper
 * filing of the year (the return, jurisdiction, date mailed, tracking and status), newest mailed
 * first; filings set to paper and not yet mailed come last with no date. Same reach as the list.
 */
export const MailingReport = z.object({
  taxYear: z.number().int(),
  rows: z
    .array(
      z.object({
        taxReturnId: z.uuid(),
        clientName: z.string(),
        filingType: TaxFilingType,
        jurisdiction: z.string(),
        status: TaxJurisdictionStatus,
        paperFiledOn: CalendarDate.nullable(),
        mailTrackingNumber: z.string().nullable(),
      }),
    )
    .max(1000),
});
export type MailingReport = z.infer<typeof MailingReport>;

/** POST /business/tax-returns/export (EXPORT): the filtered list as CSV, masked, audited. */
export const TaxReturnExportLink = z.object({
  url: z.string(),
  expiresAt: DateTime,
  fileName: z.string(),
  rowCount: z.number().int(),
});
export type TaxReturnExportLink = z.infer<typeof TaxReturnExportLink>;

export const TaxReturnWorkspaceErrorCode = z.enum([
  /** 409: the same client, year, form and quarter exists; send allowDuplicate to go on. */
  'DUPLICATE_RETURN',
  /** 409: the database refused the move; `details.blockers` says why. */
  'STATUS_BLOCKED',
  /** 400: going back a step needs a reason. */
  'REASON_REQUIRED',
  /** 409: Rejected needs the agency's rejection recorded on a transmission first. */
  'REJECTION_NOT_RECORDED',
  /** 409: a filed return, a transmission or a decided approval does not change. */
  'RETURN_LOCKED',
  /** 409: a new transmission only after the last one was rejected; one waiting at a time. */
  'ATTEMPT_PENDING',
  /** 409: a jurisdiction with transmissions is not removed. */
  'FILING_IN_USE',
  /** 409: a filed return or acknowledgment stays linked. */
  'DOCUMENT_LOCKED',
  /** 409: the document or esign request is not the return's client's. */
  'INVALID_DOCUMENT',
  /** 409: the preparer, reviewer or approver is not an active member. */
  'NOT_A_MEMBER',
  /** 409: an amendment's original must have been filed. */
  'ORIGINAL_NOT_FILED',
]);
export type TaxReturnWorkspaceErrorCode = z.infer<typeof TaxReturnWorkspaceErrorCode>;
