import { z } from 'zod';
import { CalendarDate, MemberRef } from '../clients/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import {
  ClientAccountType,
  OpportunityEventKind,
  OpportunitySource,
  OpportunityStatus,
  PlanInputKind,
  PlanningGoal,
  PlanStrategyStatus,
  PlanVersionEvent,
  StrategyCategory,
  TaskPriority,
  TaxFilingStatus,
  TaxPlanApprovalManualMethod,
  TaxPlanEventKind,
  TaxPlanStatus,
  TaxPlanType,
} from '../db-enums.js';

// Tax Planning & Strategy (R55 contract, for the Tax Planning screens): the overview (KPIs, recent
// planning clients, top opportunities, deadlines, resources, quick actions), the Clients tab,
// Create / Edit Planning Plan (client and plan details, financial overview, goals and strategies,
// implementation plan, review and save), the strategy library, the opportunity queue and Planning
// Opportunity Details, the Tax Savings Calculator, the Tax Calendar and Resources. Designs:
// docs/mockups/firm-workspace/tax-planning/source/ and its developer guide.
//
// An estimate is an estimate, never a guarantee: it carries the tax year of the data it used, when
// it was calculated and its basis, and an unavailable estimate is null, never invented. An
// opportunity is not a recommendation until staff review it, and nothing here implements a
// strategy or changes a tax return. A finalized or sent plan keeps an immutable version snapshot.
// Overrides of an estimate need the permission and a reason, and Not Applicable and Dismissed need
// a reason. Firm routes under /api/v1/business (`@Access('TAX_PLANNING')`): Owner and Admin reach
// every client's planning; Staff only their assigned clients' (any other is 404); the grid's
// capabilities decide the rest (Create/Edit plans, Review opportunities, Manage strategies,
// Override estimates, Send plans and resources, View financial inputs, Planning Admin). Money is in
// cents. Responses are plain objects; requests are strict. Audited with ids, statuses and field
// names only, never figures or notes.

const DateTime = z.iso.datetime({ offset: true });
const Page = { total: z.number().int(), page: z.number().int(), pageSize: z.number().int() };
const Cents = z.number().int().min(0).max(100_000_000_000);
const PlanYear = z.number().int().min(2000).max(2100);
/** A plan year in a query string. */
const QueryYear = z.coerce.number().int().min(2000).max(2100);

export const TaxPlanId = z.uuid();

/**
 * Review 3 R13: a plan's custom goals, the client's own goals in their own words. Any number up to
 * 20, each 1 to 200 characters on one line, no two the same ignoring case (the database checks the
 * same). They are kept in the order given.
 */
export const MAX_CUSTOM_GOALS = 20;
export const CUSTOM_GOAL_MAX_LENGTH = 200;
export const CustomGoals = z
  .array(text(CUSTOM_GOAL_MAX_LENGTH, 'one', 'Write the goal'))
  .max(MAX_CUSTOM_GOALS, `A plan takes at most ${MAX_CUSTOM_GOALS} custom goals`)
  .superRefine((goals, ctx) => {
    const seen = new Set<string>();
    goals.forEach((goal, index) => {
      const key = goal.trim().toLowerCase();
      if (seen.has(key))
        ctx.addIssue({
          code: 'custom',
          path: [index],
          message: 'This goal is already on the plan',
        });
      seen.add(key);
    });
  });

/** Review 3 R11-R12: how a manual approval reached the firm, in words. */
export const TAX_PLAN_APPROVAL_METHOD_LABELS: Record<TaxPlanApprovalManualMethod, string> = {
  EMAIL: 'Email',
  PHONE: 'Phone',
  IN_PERSON: 'In person',
  SIGNED_DOCUMENT: 'Signed document',
  OTHER: 'Other',
};
export const PlanStrategyId = z.uuid();
export const PlanDocumentId = z.uuid();
export const PlanningStrategyId = z.uuid();
export const TaxOpportunityId = z.uuid();
export const TaxScenarioId = z.uuid();
export const PlanVersionNumber = z.number().int().min(1);
/** A resource of the approved catalog (`year-end-planning-checklist`). */
export const PlanningResourceKey = z.string().regex(/^[a-z][a-z0-9-]{1,79}$/, 'Use a resource key');

const ClientRef = z.object({
  id: z.uuid(),
  name: z.string(),
  accountType: ClientAccountType,
  email: z.string().nullable(),
  phone: z.string().nullable(),
});
export type PlanningClientRef = z.infer<typeof ClientRef>;

/**
 * A savings estimate: `cents` is the model's figure (null: unavailable, with `unavailableReason`),
 * `dataYear` the tax year of the data it used, `basis` plain words ("Based on current year data"),
 * `overridden` when an authorized person replaced it (then `modelCents` is what the model said).
 */
export const SavingsEstimate = z.object({
  cents: z.number().int().nullable(),
  modelCents: z.number().int().nullable(),
  overridden: z.boolean(),
  dataYear: z.number().int().nullable(),
  calculatedAt: DateTime.nullable(),
  basis: z.string().nullable(),
  unavailableReason: z.string().nullable(),
});
export type SavingsEstimate = z.infer<typeof SavingsEstimate>;

/** Shown wherever an estimate is, and on every client-facing output. */
export const TAX_PLANNING_DISCLAIMER =
  'Estimates are based on the information provided and current tax law. Actual results may vary.';

// ---------- Overview ----------

export const PlanningKpi = z.object({
  value: z.number().int(),
  /** Percent change against the comparison period; null when it cannot be told. */
  deltaPercent: z.number().nullable(),
  /** "vs last quarter". */
  comparedTo: z.string().nullable(),
});
export type PlanningKpi = z.infer<typeof PlanningKpi>;

/** C22 (Review 3 R05): one of the client's own plans, so a row can open the exact one. */
export const PlanningClientPlan = z.object({
  id: TaxPlanId,
  name: z.string(),
  planYear: PlanYear,
  status: TaxPlanStatus,
  /** The newest kept version (0 before any is kept). */
  version: z.number().int(),
  /** Review 3 R10: the same conflict the plan itself shows (TaxPlanRow.statusConflict), or null. */
  statusConflict: z.string().nullable().optional(),
});
export type PlanningClientPlan = z.infer<typeof PlanningClientPlan>;

/** A client in planning: the Recent Planning Clients rows and the Clients tab. */
export const PlanningClientRow = z.object({
  client: ClientRef,
  /** "Individual", "Small Business", "Corporate"...: the client's entity type as the screen shows it. */
  entityLabel: z.string().nullable(),
  /**
   * C22 (Review 3 R05): the plan the row stands for. Searching by a plan's name makes the
   * matching plan the row's plan, so opening the row opens that exact plan, never the client's
   * default one.
   */
  planId: z.uuid().nullable(),
  planName: z.string().nullable(),
  planYear: z.number().int().nullable(),
  status: TaxPlanStatus.nullable(),
  /**
   * Review 3 R10: the row's plan's status set against its record: the same note the plan and the
   * Reports list show ("Check status"), or null when they agree (or there is no plan).
   */
  statusConflict: z.string().nullable().optional(),
  /**
   * Review 3 R13: the Tax Planning entity preset the client's own entity type in Clients maps to
   * one-to-one (`entityPresetFor`), to prefill a new plan. Null when it maps to none: the staff
   * member picks it.
   */
  entityPreset: z.string().nullable().optional(),
  nextAppointmentAt: DateTime.nullable(),
  /** Labelled "estimated" in the screen. */
  potentialSavingsCents: z.number().int().nullable(),
  assignedTo: MemberRef.nullable(),
  openOpportunities: z.number().int(),
  /**
   * C22 (Review 3 R05): every plan of the client, newest year first (the 20 newest), each with
   * its year, status and version, so the Clients tab lists them and opens any one exactly.
   */
  plans: z.array(PlanningClientPlan).max(20).optional(),
});
export type PlanningClientRow = z.infer<typeof PlanningClientRow>;

/** The Top Planning Opportunities rows: one per library strategy, over the caller's clients. */
export const TopOpportunityRow = z.object({
  strategyId: PlanningStrategyId.nullable(),
  name: z.string(),
  category: StrategyCategory,
  clientCount: z.number().int(),
  estimatedSavingsCents: z.number().int().nullable(),
  /** The id of the first opportunity in the queue for this strategy ("Review"). */
  firstOpportunityId: TaxOpportunityId,
});
export type TopOpportunityRow = z.infer<typeof TopOpportunityRow>;

export const PlanningDeadline = z.object({
  /** Opens the deadline's detail (a compliance deadline or a planning milestone). */
  id: z.string(),
  date: CalendarDate,
  title: z.string(),
  description: z.string().nullable(),
  /** The clients it affects, for the scope line ("Individual & Business Clients"). */
  scope: z.string().nullable(),
  kind: z.enum(['TAX_DEADLINE', 'PLANNING_MILESTONE']),
  /**
   * C04 (Review 2): the clients it affects, first 50 by name, each with its own compliance
   * deadline (a tax deadline) or plan (a milestone), for the deadline's details.
   */
  clients: z
    .array(
      z.object({
        client: ClientRef,
        deadlineId: z.uuid().nullable(),
        planId: z.uuid().nullable(),
      }),
    )
    .max(50),
  /** How many clients it affects in all. */
  clientCount: z.number().int(),
});
export type PlanningDeadline = z.infer<typeof PlanningDeadline>;

export const PlanningResource = z.object({
  key: PlanningResourceKey,
  title: z.string(),
  category: z.string(),
  kind: z.enum(['PDF', 'CHECKLIST', 'GUIDE', 'VIDEO', 'ARTICLE']),
  /** Safe to send to a client. */
  clientFacing: z.boolean(),
  /** Where it opens (a file, a page or a video); null when it only sends. */
  url: z.string().nullable(),
  /** C17 (Review 2): what it says, as View shows it and as it is sent to a client. */
  summary: z.string().optional(),
  /** C17: the firm edited this built-in resource (its own words show instead of the built-in's). */
  edited: z.boolean().optional(),
  /**
   * C17 (Review 2): a staff reference (the screening rules): never client-facing, whatever the
   * firm edits. Manage Strategies shows no client-facing switch for it; the API refuses one (400
   * at `clientFacing`).
   */
  staffOnly: z.boolean().optional(),
  /**
   * Tax Planning resources (audit, Nov 20): what it contains, one item per line for a checklist;
   * Download and Print use it with the title and summary, and Send adds it after the summary.
   */
  body: z.string().nullable().optional(),
  /** The firm's own resource (Add Resource, Create Checklist); its key is `firm-<id>`. */
  own: z.boolean().optional(),
});
export type PlanningResource = z.infer<typeof PlanningResource>;

/**
 * C17 (Review 2): PUT .../resources/{key}: the firm's own words for a built-in resource (Manage
 * Strategies). Its title, category, kind, summary (what a client is sent) and whether it may go
 * to a client. Saved again, it replaces the firm's copy; the built-in one never changes.
 */
export const UpdatePlanningResourceRequest = z.strictObject({
  title: text(200),
  category: text(100),
  kind: z.enum(['PDF', 'CHECKLIST', 'GUIDE', 'VIDEO', 'ARTICLE']),
  summary: clearable(text(1_000, 'many')),
  /** What it contains (8,000 characters, so it always fits in the message Send makes). */
  body: clearable(text(8_000, 'many')),
  clientFacing: z.boolean(),
});
export type UpdatePlanningResourceRequest = z.input<typeof UpdatePlanningResourceRequest>;

/**
 * Tax Planning resources (audit, Nov 20): POST .../resources: the firm's own resource (Add
 * Resource; Create Checklist is the same with kind CHECKLIST), with the fields Edit takes. Owner,
 * Admin and those who manage strategies (403 otherwise).
 */
export const CreatePlanningResourceRequest = UpdatePlanningResourceRequest;
export type CreatePlanningResourceRequest = z.input<typeof CreatePlanningResourceRequest>;

/** GET /business/tax-planning/overview: Frame 1. Counts open the matching filtered lists. */
export const TaxPlanningOverview = z.object({
  activePlanningClients: PlanningKpi,
  upcomingAppointments: PlanningKpi,
  strategiesInProgress: PlanningKpi,
  /** Aggregate of documented estimates (cents); open the savings report with the disclaimer. */
  projectedSavings: PlanningKpi,
  recentClients: z.array(PlanningClientRow).max(5),
  topOpportunities: z.array(TopOpportunityRow).max(5),
  deadlines: z.array(PlanningDeadline).max(5),
  resources: z.array(PlanningResource).max(5),
  disclaimer: z.string(),
  canCreatePlan: z.boolean(),
  canSend: z.boolean(),
  /**
   * C02 (Review 2): the firm's active Tax Planning service, so Schedule a Planning Consultation
   * opens New Appointment with it chosen; null when the firm has none.
   */
  planningServiceId: z.uuid().nullable(),
});
export type TaxPlanningOverview = z.infer<typeof TaxPlanningOverview>;

/** GET .../clients (the Clients tab). `status` is the plan's; `hasPlan` false lists clients with none. */
export const PlanningClientsQuery = z.strictObject({
  search: SearchText.optional(),
  status: TaxPlanStatus.optional(),
  planYear: QueryYear.optional(),
  assignedUserId: z.uuid().optional(),
  entityType: z.string().max(60).optional(),
  hasPlan: z.union([z.boolean(), z.stringbool()]).optional(),
  /** C01: clients whose current plan is active (Draft to Needs Review), as the KPI counts them. */
  active: z.union([z.boolean(), z.stringbool()]).optional(),
  /** C01: clients with a scheduled appointment in the next 30 days. */
  upcomingAppointment: z.union([z.boolean(), z.stringbool()]).optional(),
  /** C01: clients whose current plan has a selected strategy in this status. */
  strategyStatus: PlanStrategyStatus.optional(),
  sort: z.enum(['name', 'status', 'nextAppointment', 'savings']).optional().default('name'),
  direction: z.enum(['asc', 'desc']).optional().default('asc'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type PlanningClientsQuery = z.input<typeof PlanningClientsQuery>;
export const PlanningClientPage = z.object({ items: z.array(PlanningClientRow).max(100), ...Page });
export type PlanningClientPage = z.infer<typeof PlanningClientPage>;

// ---------- Plans ----------

export const PlanInput = z.object({
  key: z.string(),
  label: z.string(),
  kind: PlanInputKind,
  taxYear: z.number().int(),
  amountCents: z.number().int().nullable(),
  textValue: z.string().nullable(),
  /** "Tax return 2025", "Client estimate", "Manual entry". */
  source: z.string(),
  asOf: DateTime.nullable(),
  note: z.string().nullable(),
});
export type PlanInput = z.infer<typeof PlanInput>;

export const PlanStrategy = z.object({
  id: PlanStrategyId,
  /** The library strategy, or null for a custom one for this client. */
  strategyId: PlanningStrategyId.nullable(),
  name: z.string(),
  category: StrategyCategory,
  custom: z.boolean(),
  selected: z.boolean(),
  priority: TaskPriority,
  status: PlanStrategyStatus,
  estimate: SavingsEstimate,
  /** The reason a person gave when they overrode the estimate. */
  overrideReason: z.string().nullable(),
  overriddenBy: MemberRef.nullable(),
  assumptions: z.string().nullable(),
  implementedOn: CalendarDate.nullable(),
  position: z.number().int(),
});
export type PlanStrategy = z.infer<typeof PlanStrategy>;

export const PlanDocument = z.object({
  /** The documents module's id (open and download there). */
  documentId: z.uuid(),
  fileName: z.string(),
  category: z.string().nullable(),
  planStrategyId: PlanStrategyId.nullable(),
  /**
   * Review 3 R04: the client sees this file with the plan. Off until staff share it; a version
   * sent to the client keeps the files shared at that moment.
   */
  sharedWithClient: z.boolean(),
  /** False for a firm-only (internal) document: it is never shown to a client. */
  shareable: z.boolean(),
  /**
   * The newest version of a file that was replaced in Documents: the client is no longer shown
   * the one on the plan. Null when it was not replaced. Optional for older readers.
   */
  newerVersion: z
    .object({ documentId: z.uuid(), fileName: z.string(), versionNo: z.number().int() })
    .nullable()
    .optional(),
  addedBy: MemberRef.nullable(),
  addedAt: DateTime,
});
export type PlanDocument = z.infer<typeof PlanDocument>;

/**
 * The actions a plan offers now (Review 2, context-relevant actions), in the order shown. The API
 * refuses any other with 409 INVALID_STATUS.
 */
export const PlanAction = z.enum([
  'START_WORK',
  'SEND_FOR_REVIEW',
  'RETURN_TO_WORK',
  'FINALIZE',
  'SEND_TO_CLIENT',
  'REQUEST_INFORMATION',
  'RECORD_CLIENT_REQUEST',
  'START_REVISION',
  'RECORD_APPROVAL',
  'STAFF_SIGN_OFF',
  'MARK_IMPLEMENTED',
  'DELIVER',
  // Review 3 R10: a plan sent before, left in an earlier status, is recorded as sent.
  'CONFIRM_SENT',
  'REVISE',
  'CLOSE',
  'REOPEN',
  'DUPLICATE',
]);
export type PlanAction = z.infer<typeof PlanAction>;

/** One line of the readiness checklist: done or missing, and how to fix it. */
export const PlanReadinessItem = z.object({
  key: z.string(),
  label: z.string(),
  done: z.boolean(),
  /** Where and how to fix it; null once done. */
  fix: z.string().nullable(),
});
export type PlanReadinessItem = z.infer<typeof PlanReadinessItem>;

/** The client's approval of one exact version (tax_plan_approvals). */
export const PlanApproval = z.object({
  id: z.uuid(),
  version: z.number().int(),
  method: z.enum(['PORTAL', 'MANUAL']),
  /** Review 3 R11-R12: how a manual approval reached the firm; null for the client's own (PORTAL). */
  manualMethod: TaxPlanApprovalManualMethod.nullable(),
  approvedOn: CalendarDate,
  /** How a manual approval was documented. */
  note: z.string().nullable(),
  documentId: z.uuid().nullable(),
  recordedBy: MemberRef.nullable(),
  createdAt: DateTime,
});
export type PlanApproval = z.infer<typeof PlanApproval>;

export const PlanStaffApproval = z.object({
  version: z.number().int().min(1),
  approvedBy: MemberRef.nullable(),
  approvedAt: DateTime,
});
export type PlanStaffApproval = z.infer<typeof PlanStaffApproval>;

export const PlanRequestKind = z.enum([
  'INFORMATION',
  'DOCUMENT',
  'QUESTION',
  'REVISION',
  'MEETING',
]);
export type PlanRequestKind = z.infer<typeof PlanRequestKind>;

/** A request on a plan, either way (tax_plan_requests). */
export const PlanRequest = z.object({
  id: z.uuid(),
  direction: z.enum(['FIRM_TO_CLIENT', 'CLIENT_TO_FIRM']),
  kind: PlanRequestKind,
  body: z.string(),
  status: z.enum(['OPEN', 'ANSWERED', 'CLOSED']),
  response: z.string().nullable(),
  documentId: z.uuid().nullable(),
  requestedBy: MemberRef.nullable(),
  answeredAt: DateTime.nullable(),
  closedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type PlanRequest = z.infer<typeof PlanRequest>;

export const PlanWorkflow = z.object({
  /** What to do next, in words, and whose it is (null: the client's, or nobody's). */
  nextAction: z.string(),
  /**
   * Review 3 R10: the status and the plan's record disagree (a status with no finalized version,
   * send or approval behind it, or a send the status missed), in words; null when they agree.
   */
  conflict: z.string().nullable(),
  owner: MemberRef.nullable(),
  /** The client is the one to act (Awaiting Client Review). */
  waitingOnClient: z.boolean(),
  actions: z.array(PlanAction),
  readiness: z.array(PlanReadinessItem),
  reviewer: MemberRef.nullable(),
  reviewRequestedAt: DateTime.nullable(),
  finalizedVersion: z.number().int().nullable(),
  staffApproved: z.boolean(),
  staffApprovals: z.array(PlanStaffApproval),
  /** The newest version sent for the client's review, and the version the client approved. */
  sentVersion: z.number().int().nullable(),
  approvedVersion: z.number().int().nullable(),
  approvals: z.array(PlanApproval),
  delivered: z.object({ at: DateTime, version: z.number().int() }).nullable(),
  requests: z.array(PlanRequest),
});
export type PlanWorkflow = z.infer<typeof PlanWorkflow>;

/** A row of the plan list and the "Select an existing plan" picker. */
export const TaxPlanRow = z.object({
  id: TaxPlanId,
  client: ClientRef,
  name: z.string(),
  planYear: z.number().int(),
  planType: TaxPlanType,
  status: TaxPlanStatus,
  entityLabel: z.string().nullable(),
  assignedTo: MemberRef.nullable(),
  targetCompletionOn: CalendarDate.nullable(),
  nextDiscussionOn: CalendarDate.nullable(),
  /** Sum of the selected strategies' estimates (cents); never counts overlapping savings twice. */
  projectedSavingsCents: z.number().int().nullable(),
  strategyCount: z.number().int(),
  version: z.number().int(),
  /** Review 3 R10: the same conflict the plan itself shows (PlanWorkflow.conflict), or null. */
  statusConflict: z.string().nullable(),
  archived: z.boolean(),
  updatedAt: DateTime,
});
export type TaxPlanRow = z.infer<typeof TaxPlanRow>;

export const TaxPlanDetail = TaxPlanRow.extend({
  filingStatus: TaxFilingStatus.nullable(),
  entityType: z.string().nullable(),
  goals: z.array(PlanningGoal),
  /** The first custom goal, as plans kept it before Review 3 R13 (one "Other" goal). */
  otherGoal: z.string().nullable(),
  /** Review 3 R13: the client's own goals, in the order staff gave them (at most 20). */
  customGoals: z.array(z.string()),
  /** Internal notes: staff only. */
  notes: z.string().nullable(),
  /** Shown to the client only when set. */
  clientNotes: z.string().nullable(),
  /** The financial overview: each figure with its year, kind and source. Null without the permission. */
  inputs: z.array(PlanInput).nullable(),
  strategies: z.array(PlanStrategy),
  documents: z.array(PlanDocument),
  /** Notes the overlap rules applied so savings are not double-counted. */
  overlapNotes: z.array(z.string()),
  /** The client's data is older than a period the firm sets: prompt to review. */
  staleData: z.boolean(),
  disclaimer: z.string(),
  /**
   * C12 (Review 2): the plan's client discussions (Appointments linked to this plan), soonest
   * first, with the firm's time zone; each opens in Appointments.
   */
  discussions: z
    .array(
      z.object({
        id: z.uuid(),
        startsAt: DateTime,
        endsAt: DateTime,
        timeZone: z.string().nullable(),
        status: z.string(),
        staff: MemberRef.nullable(),
      }),
    )
    .max(50),
  /**
   * C15 (Review 2): the plan's implementation tasks (Tasks, linked to this plan), due first; each
   * opens in Tasks.
   */
  tasks: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        status: z.string(),
        dueOn: CalendarDate.nullable(),
        assignedTo: MemberRef.nullable(),
      }),
    )
    .max(100),
  /**
   * Tax Planning Review 2's approved workflow: where the plan stands, what comes next and whose
   * it is, the readiness checklist, the actions that fit now, the internal reviewer, the
   * client's approvals of exact versions, the delivery, and the requests either way.
   */
  workflow: PlanWorkflow,
  /**
   * The plan's content may change (C27): false once it is Closed (Reopen), and from Finalized on
   * (Finalized, Awaiting Client Review, Needs Review, Client Approved, Implemented), where it
   * changes only through Revise (Start Revision for Needs Review).
   */
  canEdit: z.boolean(),
  /**
   * C27: the implementation may be tracked: a strategy's status and date (not a decline),
   * documents, discussions, tasks, internal notes, the assignee and the dates. False once Closed.
   */
  canTrack: z.boolean(),
  /** C27: may change the plan's status, reopen, revise, archive and restore it. */
  canChangeStatus: z.boolean(),
  canOverride: z.boolean(),
  canSend: z.boolean(),
  createdAt: DateTime,
  /** Send it back on a change: 409 SAVE_CONFLICT when someone saved after it was loaded. */
  etag: z.string(),
});
export type TaxPlanDetail = z.infer<typeof TaxPlanDetail>;

export const TaxPlansQuery = z.strictObject({
  clientId: z.uuid().optional(),
  status: TaxPlanStatus.optional(),
  planYear: QueryYear.optional(),
  assignedUserId: z.uuid().optional(),
  search: SearchText.optional(),
  includeArchived: z.union([z.boolean(), z.stringbool()]).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type TaxPlansQuery = z.input<typeof TaxPlansQuery>;
export const TaxPlanPage = z.object({ items: z.array(TaxPlanRow).max(100), ...Page });
export type TaxPlanPage = z.infer<typeof TaxPlanPage>;

/**
 * POST /business/tax-planning/plans: stage 1 (Client & Plan Details) saves a DRAFT; nothing is
 * sent. One live plan per client, year and name: another is 409 DUPLICATE_PLAN unless
 * `allowDuplicate` (Owner, Admin or Planning Admin). The client must be one the caller reaches.
 */
export const CreateTaxPlanRequest = z.strictObject({
  clientId: z.uuid(),
  planYear: PlanYear,
  name: text(200),
  planType: TaxPlanType.optional().default('COMPREHENSIVE'),
  /** Null for a business-only plan. */
  filingStatus: TaxFilingStatus.nullable().optional(),
  entityType: clearable(text(60)),
  goals: z.array(PlanningGoal).max(10).optional().default([]),
  /** The single "Other" goal of before R13: alone, it is the plan's one custom goal. */
  otherGoal: clearable(text(300)),
  /** Review 3 R13: the custom goals. With any, the plan's goals include OTHER. */
  customGoals: CustomGoals.optional(),
  /** Internal notes, as the plan update takes them: never shown to the client. */
  notes: clearable(text(5_000, 'many')),
  assignedUserId: z.uuid().nullable().optional(),
  targetCompletionOn: CalendarDate.nullable().optional(),
  nextDiscussionOn: CalendarDate.nullable().optional(),
  allowDuplicate: z.boolean().optional().default(false),
});
export type CreateTaxPlanRequest = z.input<typeof CreateTaxPlanRequest>;

/**
 * PATCH .../plans/{id}: the sections of the plan (every stage's own fields); only the fields sent
 * change. `etag` guards a concurrent save. The client never changes. A change of status follows
 * the rules of POST .../status.
 */
export const UpdateTaxPlanRequest = z
  .strictObject({
    name: text(200).optional(),
    planYear: PlanYear.optional(),
    planType: TaxPlanType.optional(),
    filingStatus: TaxFilingStatus.nullable().optional(),
    entityType: clearable(text(60)),
    goals: z.array(PlanningGoal).max(10).optional(),
    /** The single "Other" goal of before R13: alone, it replaces the plan's custom goals. */
    otherGoal: clearable(text(300)),
    /** Review 3 R13: the whole list, replacing the one kept. OTHER follows it in `goals`. */
    customGoals: CustomGoals.optional(),
    notes: clearable(text(5_000, 'many')),
    clientNotes: clearable(text(5_000, 'many')),
    assignedUserId: z.uuid().nullable().optional(),
    targetCompletionOn: CalendarDate.nullable().optional(),
    nextDiscussionOn: CalendarDate.nullable().optional(),
    etag: z.string().min(1).max(100),
  })
  .refine(
    (o) => Object.keys(o).filter((k) => k !== 'etag').length > 0,
    'Change at least one field',
  );
export type UpdateTaxPlanRequest = z.input<typeof UpdateTaxPlanRequest>;

/**
 * PUT .../plans/{id}/inputs (stage 2, Financial Overview): the figures of the plan, replacing the
 * rows of the keys sent. A historical figure is a prior year's, a projected one is for the plan
 * year, and an adjustment needs a note and the permission to enter one. A missing figure has no
 * row: nothing is invented. Needs "View Financial Inputs" and Edit.
 */
export const SavePlanInputsRequest = z.strictObject({
  inputs: z
    .array(
      z
        .strictObject({
          key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
          kind: PlanInputKind,
          taxYear: PlanYear,
          amountCents: z
            .number()
            .int()
            .min(-100_000_000_000)
            .max(100_000_000_000)
            .nullable()
            .optional(),
          textValue: clearable(text(200)),
          source: text(100),
          asOf: DateTime.nullable().optional(),
          note: clearable(text(500, 'many')),
        })
        .refine((i) => i.amountCents != null || i.textValue != null, 'Enter an amount or a value')
        .refine((i) => i.kind !== 'ADJUSTMENT' || !!i.note, 'A manual adjustment needs a note'),
    )
    .min(1)
    .max(100),
  etag: z.string().min(1).max(100),
});
export type SavePlanInputsRequest = z.input<typeof SavePlanInputsRequest>;

/** The inputs the model reads, for the screen's labels (GET .../input-catalog). */
export const PlanInputCatalog = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      type: z.enum(['MONEY', 'TEXT']),
      group: z.string(),
    }),
  ),
});
export type PlanInputCatalog = z.infer<typeof PlanInputCatalog>;

/**
 * POST .../plans/{id}/strategies (stage 3): adds a library strategy (`strategyId`) or a custom
 * one for this client (a name, category and assumptions). A strategy once in the plan is 409
 * DUPLICATE_STRATEGY. The estimate comes from the model; a custom one may be given an estimate
 * with its basis by someone who can override.
 */
export const AddPlanStrategyRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('LIBRARY'),
    strategyId: PlanningStrategyId,
    priority: TaskPriority.optional(),
  }),
  z.strictObject({
    kind: z.literal('CUSTOM'),
    name: text(200),
    category: StrategyCategory,
    priority: TaskPriority.optional().default('MEDIUM'),
    assumptions: clearable(text(2_000, 'many')),
    estimatedSavingsCents: Cents.nullable().optional(),
  }),
]);
export type AddPlanStrategyRequest = z.input<typeof AddPlanStrategyRequest>;

/**
 * PATCH .../plans/{id}/strategies/{strategyId}: include or drop it, priority, status, assumptions,
 * the day it was implemented, or an override of the estimate (`overrideSavingsCents` with
 * `overrideReason`, both required together; 403 OVERRIDE_NOT_ALLOWED without the permission;
 * `null` clears an override back to the model's figure).
 */
export const UpdatePlanStrategyRequest = z
  .strictObject({
    selected: z.boolean().optional(),
    priority: TaskPriority.optional(),
    status: PlanStrategyStatus.optional(),
    assumptions: clearable(text(2_000, 'many')),
    implementedOn: CalendarDate.nullable().optional(),
    overrideSavingsCents: Cents.nullable().optional(),
    overrideReason: clearable(text(500, 'many')),
    etag: z.string().min(1).max(100),
  })
  .refine((o) => Object.keys(o).filter((k) => k !== 'etag').length > 0, 'Change at least one field')
  .refine(
    (o) => typeof o.overrideSavingsCents !== 'number' || !!o.overrideReason,
    'An override needs a reason',
  );
export type UpdatePlanStrategyRequest = z.input<typeof UpdatePlanStrategyRequest>;

/** PUT .../plans/{id}/strategies/order: the plan strategies in their new order. */
export const ReorderPlanStrategiesRequest = z.strictObject({
  ids: z.array(PlanStrategyId).min(1).max(100),
  etag: z.string().min(1).max(100),
});
export type ReorderPlanStrategiesRequest = z.input<typeof ReorderPlanStrategiesRequest>;

/**
 * POST .../plans/{id}/documents (stage 4): links a document of the plan's client (uploaded in
 * Documents). With `replacesDocumentId` it takes the place of that file of the plan, whose
 * `newerVersion` it must be; the category and strategy are kept, and it stays internal until
 * staff share it.
 */
export const AttachPlanDocumentRequest = z.strictObject({
  documentId: z.uuid(),
  category: clearable(text(60)),
  planStrategyId: PlanStrategyId.nullable().optional(),
  replacesDocumentId: z.uuid().optional(),
});
export type AttachPlanDocumentRequest = z.input<typeof AttachPlanDocumentRequest>;

/**
 * Review 3 R04: PATCH .../plans/{id}/documents/{documentId}. Staff decide, file by file, whether
 * the client sees a file attached to the plan. A firm-only (internal) document is never shared:
 * 409 DOCUMENT_NOT_ALLOWED. The client sees the files shared when the version they have was sent;
 * unsharing takes a file away from them at once.
 */
export const SharePlanDocumentRequest = z.strictObject({ sharedWithClient: z.boolean() });
export type SharePlanDocumentRequest = z.input<typeof SharePlanDocumentRequest>;

/** A file the client gets with a plan (Review 3 R04). */
export const PlanClientFile = z.object({
  documentId: z.uuid(),
  fileName: z.string(),
  category: z.string().nullable(),
  /** In the portal: the firm shared this file with this login to view only (403 VIEW_ONLY). */
  viewOnly: z.boolean().optional(),
  /** In the portal: a type no browser tab shows (Word, Excel), so there is nothing to View. */
  downloadOnly: z.boolean().optional(),
  /** In the Client Plan: shared with the plan, but the client's access to the file was ended. */
  accessEnded: z.boolean().optional(),
});
export type PlanClientFile = z.infer<typeof PlanClientFile>;

/**
 * Review 3 R04: GET .../plans/{id}/client-view, the Client Plan: exactly what the client is given
 * if the plan is sent as it stands (the same content the PDF and the portal show), next to what
 * they have now. Never the internal notes, the figures, the assumptions or an unshared file.
 */
export const TaxPlanClientView = z.object({
  planName: z.string(),
  planYear: z.number().int(),
  clientName: z.string(),
  /** The note written for the client; null when there is none. */
  clientNotes: z.string().nullable(),
  strategies: z.array(
    z.object({
      name: z.string(),
      category: StrategyCategory,
      /** Null: no estimate could be made. */
      estimatedSavingsCents: z.number().int().nullable(),
    }),
  ),
  projectedSavingsCents: z.number().int().nullable(),
  disclaimer: z.string(),
  /** The files shared with the client now: they go with the next version sent. */
  documents: z.array(PlanClientFile),
  /**
   * What the client has in the portal now: the newest version sent or delivered and the files they
   * can open with it (never one whose access was ended). Null when the plan was never sent.
   */
  sent: z
    .object({
      version: z.number().int().min(1),
      sentAt: DateTime,
      documents: z.array(PlanClientFile),
      /** The plan as it stands differs from that version (content, note or shared files). */
      changedSince: z.boolean(),
    })
    .nullable(),
});
export type TaxPlanClientView = z.infer<typeof TaxPlanClientView>;

/**
 * POST .../plans/{id}/status: moves the plan along. IMPLEMENTED needs a strategy in progress or
 * done, CLOSED stops further work; going back to DRAFT is for a plan never finalized. 409
 * INVALID_STATUS otherwise.
 */
export const SetPlanStatusRequest = z.strictObject({
  status: TaxPlanStatus,
  etag: z.string().min(1).max(100),
});
export type SetPlanStatusRequest = z.input<typeof SetPlanStatusRequest>;

/**
 * POST .../plans/{id}/finalize (stage 5) and POST .../plans/{id}/send: each keeps a version
 * snapshot (the strategies with names, priorities, estimates, overrides and assumptions, the
 * inputs, and when the data came from). Send also delivers the client-facing plan by the channel
 * (needs "Send Plans"); the plan must have been finalized and the client's notes are the only
 * notes sent. 409 PLAN_NOT_READY with the missing pieces (no strategy selected, an unavailable
 * estimate shown as such, a stale input).
 */
export const FinalizePlanRequest = z.strictObject({ etag: z.string().min(1).max(100) });

/**
 * C27 (Review 2): POST .../plans/{id}/reopen (a Closed plan back to In Progress) and
 * POST .../plans/{id}/revise (a Finalized, sent or Implemented plan back to In Progress, to be
 * finalized again as a new version). Each needs its reason, kept in the plan's history. 409
 * INVALID_STATUS when the plan's status does not fit; SAVE_CONFLICT on a stale etag.
 */
export const PlanReasonRequest = z.strictObject({
  reason: text(1_000, 'many'),
  etag: z.string().min(1).max(100),
});
export type PlanReasonRequest = z.input<typeof PlanReasonRequest>;

/**
 * Review 2 workflow: POST .../plans/{id}/review, Send for Internal Review to a chosen reviewer (a
 * member of the firm): Under Review. 409 INVALID_STATUS from a status it does not fit.
 */
export const PlanReviewRequest = z.strictObject({
  reviewerUserId: z.uuid(),
  etag: z.string().min(1).max(100),
});
export type PlanReviewRequest = z.input<typeof PlanReviewRequest>;

/** Q13: staff sign-off of the current finalized snapshot. Actor/time come from the server. */
export const StaffApprovePlanRequest = z.strictObject({
  version: z.number().int().min(1),
  etag: z.string().min(1).max(100),
});
export type StaffApprovePlanRequest = z.input<typeof StaffApprovePlanRequest>;

/**
 * Review 2 workflow: POST .../plans/{id}/approvals records the client's documented approval of an
 * exact version sent for review (the newest by default), with its date (never after today) and how
 * it was documented, optionally with the proof (a document of the client's): Client Approved.
 * `manualMethod` is how the approval reached the firm (Review 3 R11-R12): staff choose it, it has
 * no default.
 */
export const RecordPlanApprovalRequest = z.strictObject({
  version: z.number().int().min(1).optional(),
  manualMethod: TaxPlanApprovalManualMethod,
  approvedOn: CalendarDate,
  note: text(2_000, 'many'),
  documentId: z.uuid().nullable().optional(),
  etag: z.string().min(1).max(100),
});
export type RecordPlanApprovalRequest = z.input<typeof RecordPlanApprovalRequest>;

/**
 * Review 2 workflow: POST .../plans/{id}/requests. The firm asks for INFORMATION or a DOCUMENT (the
 * client is told by a portal message); or staff record what the client asked (QUESTION,
 * INFORMATION, REVISION, MEETING), which moves a plan waiting on the client to Needs Review.
 */
export const CreatePlanRequestRequest = z.discriminatedUnion('direction', [
  z.strictObject({
    direction: z.literal('FIRM_TO_CLIENT'),
    kind: z.enum(['INFORMATION', 'DOCUMENT']),
    body: text(4_000, 'many'),
  }),
  z.strictObject({
    direction: z.literal('CLIENT_TO_FIRM'),
    kind: z.enum(['QUESTION', 'INFORMATION', 'REVISION', 'MEETING']),
    body: text(4_000, 'many'),
  }),
]);
export type CreatePlanRequestRequest = z.input<typeof CreatePlanRequestRequest>;

/** PATCH .../plans/{id}/requests/{requestId}: answered (with the answer or document) or closed. */
export const UpdatePlanRequestRequest = z.strictObject({
  status: z.enum(['ANSWERED', 'CLOSED']),
  response: clearable(text(4_000, 'many')),
  documentId: z.uuid().nullable().optional(),
});
export type UpdatePlanRequestRequest = z.input<typeof UpdatePlanRequestRequest>;

/**
 * Review 2 approved addition: POST .../plans/{id}/duplicate, an editable copy (a new Draft) of the
 * plan's setup, figures and strategies under a new name; the original is unchanged. Documents,
 * tasks, discussions, versions, approvals, requests and history are not copied.
 */
export const DuplicatePlanRequest = z.strictObject({ name: text(200).optional() });
export type DuplicatePlanRequest = z.input<typeof DuplicatePlanRequest>;

/** C27 (Review 2): one entry of a plan's history (GET .../plans/{id}/events), newest first. */
export const TaxPlanEvent = z.object({
  id: z.uuid(),
  kind: TaxPlanEventKind,
  fromStatus: TaxPlanStatus.nullable(),
  toStatus: TaxPlanStatus.nullable(),
  version: z.number().int().nullable(),
  reason: z.string().nullable(),
  actor: MemberRef.nullable(),
  createdAt: DateTime,
});
export type TaxPlanEvent = z.infer<typeof TaxPlanEvent>;
export const TaxPlanEventList = z.object({ items: z.array(TaxPlanEvent) });
export type TaxPlanEventList = z.infer<typeof TaxPlanEventList>;
export type FinalizePlanRequest = z.input<typeof FinalizePlanRequest>;
export const SendPlanRequest = z.strictObject({
  channel: z.enum(['PORTAL_MESSAGE', 'EMAIL']),
  message: clearable(text(2_000, 'many')),
  /**
   * Review 2 workflow: REVIEW (the default) asks the client to review and approve it (Awaiting
   * Client Review); DELIVERY delivers the approved plan (Deliver to Client): it records the
   * delivered version and leaves the status as it is.
   */
  purpose: z.enum(['REVIEW', 'DELIVERY']).optional().default('REVIEW'),
});
export type SendPlanRequest = z.input<typeof SendPlanRequest>;

export const PlanVersionRow = z.object({
  version: z.number().int(),
  event: PlanVersionEvent,
  taxYear: z.number().int(),
  sourceDataAsOf: DateTime.nullable(),
  createdBy: MemberRef.nullable(),
  createdAt: DateTime,
});
export type PlanVersionRow = z.infer<typeof PlanVersionRow>;
export const PlanVersionList = z.object({ items: z.array(PlanVersionRow) });
export type PlanVersionList = z.infer<typeof PlanVersionList>;

/** One snapshot, exactly as it was kept: later edits never change it. */
export const PlanVersionDetail = PlanVersionRow.extend({
  planName: z.string(),
  strategies: z.array(
    z.object({
      name: z.string(),
      category: StrategyCategory,
      priority: TaskPriority,
      estimate: SavingsEstimate,
      assumptions: z.string().nullable(),
    }),
  ),
  inputs: z.array(PlanInput).nullable(),
  projectedSavingsCents: z.number().int().nullable(),
  disclaimer: z.string(),
  /**
   * Review 3 R04: the note written for the client and the files shared with them when the version
   * was kept. A version kept before R04 has no files on record.
   */
  clientNotes: z.string().nullable(),
  sharedDocuments: z.array(PlanClientFile),
});
export type PlanVersionDetail = z.infer<typeof PlanVersionDetail>;

/**
 * Review 3 (R01): a plan's PDF, shown (`preview`, the default) or saved as a file (`download`).
 * Either way it is made for the staff member who asked: nothing is sent to the client.
 */
export const PlanPdfQuery = z.strictObject({
  mode: z.enum(['preview', 'download']).default('preview'),
});
export type PlanPdfQuery = z.input<typeof PlanPdfQuery>;
export type PlanPdfMode = z.output<typeof PlanPdfQuery>['mode'];

/**
 * Review 3 (R02): the plan's Word-style document view. Its sections are the plan's client-facing
 * content, read from the plan (or from a kept version's own snapshot), never typed again: the
 * same sections as its PDF. Staff notes, figures, assumptions and files are never in it.
 */
export const PlanWordDocument = z.object({
  firmName: z.string(),
  clientName: z.string(),
  planName: z.string(),
  taxYear: z.number().int(),
  /** The kept version shown; null for the plan as it is now, while it is being worked on. */
  version: z.number().int().nullable(),
  /** Not a kept version: marked Draft (or Working copy for a closed plan). */
  draft: z.boolean(),
  workingCopy: z.boolean(),
  /** A closed plan's final kept version (the newest sent, else the newest kept). */
  finalVersion: z.number().int().nullable(),
  /** The day the version was kept, or today in the firm's zone for a draft (YYYY-MM-DD). */
  date: z.string(),
  clientNotes: z.string().nullable(),
  strategies: z.array(
    z.object({
      name: z.string(),
      category: z.string(),
      estimateCents: z.number().int().nullable(),
    }),
  ),
  projectedSavingsCents: z.number().int().nullable(),
  disclaimer: z.string(),
  /** The firm's brand colour (`#rrggbb`), or null. */
  brandColor: z.string().nullable(),
  /** The firm's logo for a white page (PNG or JPEG) as a data URL, or null when it has none. */
  logo: z.string().nullable(),
});
export type PlanWordDocument = z.infer<typeof PlanWordDocument>;

/** R02: where the firm's logo sits on the page, or hidden. */
export const PlanDocumentLogo = z.enum(['left', 'center', 'right', 'none']);
export type PlanDocumentLogo = z.infer<typeof PlanDocumentLogo>;
/** R02: the page margins: 0.5, 1 or 1.5 inches. */
export const PlanDocumentMargins = z.enum(['narrow', 'normal', 'wide']);
export type PlanDocumentMargins = z.infer<typeof PlanDocumentMargins>;
/**
 * R02: the plan as an editable Word file (.docx) takes no choices: it uses the layout saved with
 * the plan (or with the kept version). Anything in the query is refused.
 */
export const PlanDocxQuery = z.strictObject({});

// ---------- R02: the document's layout (tax_plan_layouts) ----------
//
// The plan's document as staff lay it out in Document View, one layout per plan for every staff
// member: where the logo sits, the margins, the text they changed (anything left out is the
// plan's own text), and text boxes and pictures placed on a page. The working copy is the one
// they change; when a version is kept (finalized, sent or delivered) the working copy is frozen
// with it and never changes. Download Word and the PDF use it. Positions are in points (1/72
// inch) from the top left corner of a US Letter page.

/** A US Letter page, in points. */
export const PLAN_PAGE_POINTS = { width: 612, height: 792 } as const;
export const PLAN_LAYOUT_LIMITS = {
  /** The whole layout as JSON, in UTF-8 bytes (the API answers 413 LAYOUT_TOO_LARGE above it). */
  maxBytes: 262_144,
  titleChars: 300,
  headingChars: 120,
  boxes: 40,
  boxChars: 2_000,
  pictures: 12,
  /** The last page a box or a picture can be placed on. */
  pages: 40,
  /** The narrowest text box and the smallest picture side, in points. */
  minBoxWidth: 72,
  minPictureSide: 18,
  /** A text box's first line needs this much room above the page's bottom edge. */
  boxLineRoom: 18,
  /** A picture file, in bytes (5 MB). */
  pictureMaxBytes: 5 * 1024 * 1024,
} as const;
/** The picture files Word and the PDF can both hold. */
export const PLAN_LAYOUT_PICTURE_TYPES = ['image/png', 'image/jpeg'] as const;
export const PlanLayoutPictureType = z.enum(PLAN_LAYOUT_PICTURE_TYPES);
export type PlanLayoutPictureType = z.infer<typeof PlanLayoutPictureType>;

/** A position or size on the page, kept to a tenth of a point. */
const points = (min: number, max: number) =>
  z
    .number()
    .finite()
    .min(min)
    .max(max)
    .transform((n) => Math.round(n * 10) / 10);
const LayoutPage = z
  .number()
  .int()
  .min(1)
  .max(PLAN_LAYOUT_LIMITS.pages, `Place it on page ${PLAN_LAYOUT_LIMITS.pages} or before`);
/** Half a point of give for positions rounded on the way in. */
const EDGE = 0.5;

/**
 * The headings and the "Prepared for" line staff changed in the document. A key left out is the
 * document's own text (see `planDocumentTexts`). The title and the notes are not here: they are the
 * plan's own name and note for the client, one source for the document, the Client Plan and the
 * client's portal (a save changes them in the plan: `SavePlanLayoutRequest.plan`).
 */
export const PlanLayoutTexts = z.strictObject({
  preparedFor: text(PLAN_LAYOUT_LIMITS.titleChars, 'one', 'Write who the plan is for').optional(),
  notesHeading: text(PLAN_LAYOUT_LIMITS.headingChars, 'one', 'Write the heading').optional(),
  strategiesHeading: text(PLAN_LAYOUT_LIMITS.headingChars, 'one', 'Write the heading').optional(),
  importantHeading: text(PLAN_LAYOUT_LIMITS.headingChars, 'one', 'Write the heading').optional(),
});
export type PlanLayoutTexts = z.infer<typeof PlanLayoutTexts>;
export type PlanLayoutTextKey = keyof PlanLayoutTexts;
export const PLAN_LAYOUT_TEXT_KEYS = [
  'preparedFor',
  'notesHeading',
  'strategiesHeading',
  'importantHeading',
] as const satisfies readonly PlanLayoutTextKey[];

/** A text box on a page: its top left corner, its width and its text (it is as tall as that). */
export const PlanLayoutBox = z
  .strictObject({
    id: z.uuid(),
    page: LayoutPage,
    x: points(0, PLAN_PAGE_POINTS.width - PLAN_LAYOUT_LIMITS.minBoxWidth),
    y: points(0, PLAN_PAGE_POINTS.height - PLAN_LAYOUT_LIMITS.boxLineRoom),
    width: points(PLAN_LAYOUT_LIMITS.minBoxWidth, PLAN_PAGE_POINTS.width),
    text: text(PLAN_LAYOUT_LIMITS.boxChars, 'many', 'Write the text, or delete the text box'),
  })
  .refine((b) => b.x + b.width <= PLAN_PAGE_POINTS.width + EDGE, {
    path: ['width'],
    message: 'Keep the text box on the page',
  });
export type PlanLayoutBox = z.infer<typeof PlanLayoutBox>;

/** A picture on a page: the file's id (uploaded under the firm's own storage), place and size. */
export const PlanLayoutPicture = z
  .strictObject({
    id: z.uuid(),
    type: PlanLayoutPictureType,
    page: LayoutPage,
    x: points(0, PLAN_PAGE_POINTS.width - PLAN_LAYOUT_LIMITS.minPictureSide),
    y: points(0, PLAN_PAGE_POINTS.height - PLAN_LAYOUT_LIMITS.minPictureSide),
    width: points(PLAN_LAYOUT_LIMITS.minPictureSide, PLAN_PAGE_POINTS.width),
    height: points(PLAN_LAYOUT_LIMITS.minPictureSide, PLAN_PAGE_POINTS.height),
  })
  .refine(
    (p) =>
      p.x + p.width <= PLAN_PAGE_POINTS.width + EDGE &&
      p.y + p.height <= PLAN_PAGE_POINTS.height + EDGE,
    { path: ['width'], message: 'Keep the picture on the page' },
  );
export type PlanLayoutPicture = z.infer<typeof PlanLayoutPicture>;

export const PlanLayout = z
  .strictObject({
    logo: PlanDocumentLogo,
    margins: PlanDocumentMargins,
    texts: PlanLayoutTexts,
    boxes: z
      .array(PlanLayoutBox)
      .max(
        PLAN_LAYOUT_LIMITS.boxes,
        `A document takes at most ${PLAN_LAYOUT_LIMITS.boxes} text boxes`,
      ),
    pictures: z
      .array(PlanLayoutPicture)
      .max(
        PLAN_LAYOUT_LIMITS.pictures,
        `A document takes at most ${PLAN_LAYOUT_LIMITS.pictures} pictures`,
      ),
  })
  .superRefine((layout, ctx) => {
    const seen = new Set<string>();
    for (const [list, items] of [
      ['boxes', layout.boxes],
      ['pictures', layout.pictures],
    ] as const) {
      items.forEach((item, index) => {
        if (seen.has(item.id))
          ctx.addIssue({ code: 'custom', path: [list, index, 'id'], message: 'Used twice' });
        seen.add(item.id);
      });
    }
  });
export type PlanLayout = z.infer<typeof PlanLayout>;
export type PlanLayoutInput = z.input<typeof PlanLayout>;

/** A plan nobody laid out yet: the logo on the left, 1 inch margins, the plan's own text. */
export const DEFAULT_PLAN_LAYOUT: PlanLayout = {
  logo: 'left',
  margins: 'normal',
  texts: {},
  boxes: [],
  pictures: [],
};

/** The layout's size as the API counts it: its JSON in UTF-8 bytes. */
export const planLayoutBytes = (layout: PlanLayoutInput): number =>
  new TextEncoder().encode(JSON.stringify(layout)).byteLength;

/** The document's own headings, when staff have not changed them. */
export const PLAN_DOCUMENT_HEADINGS = {
  notesHeading: 'Notes for you',
  strategiesHeading: 'Recommended strategies',
  importantHeading: 'Important',
} as const;

/** Every changeable text of the document: the plan's own, and staff's changed headings. */
export type PlanDocumentTexts = Record<PlanLayoutTextKey | 'title' | 'notes', string>;
export function planDocumentTexts(
  doc: { planName: string; clientName: string; clientNotes: string | null },
  texts: PlanLayoutTexts = {},
): PlanDocumentTexts {
  return {
    title: doc.planName,
    preparedFor: texts.preparedFor ?? `Prepared for ${doc.clientName}`,
    notesHeading: texts.notesHeading ?? PLAN_DOCUMENT_HEADINGS.notesHeading,
    notes: doc.clientNotes ?? '',
    strategiesHeading: texts.strategiesHeading ?? PLAN_DOCUMENT_HEADINGS.strategiesHeading,
    importantHeading: texts.importantHeading ?? PLAN_DOCUMENT_HEADINGS.importantHeading,
  };
}

/**
 * GET .../plans/{id}/layout (the working copy) and .../plans/{id}/versions/{version}/layout (the
 * layout kept with that version; a version kept with none has the default one).
 */
export const PlanLayoutView = z.object({
  layout: PlanLayout,
  /** Null: the working copy. */
  version: z.number().int().nullable(),
  /** False until someone saves it (the defaults are shown). */
  saved: z.boolean(),
  /** Send it back with a save: someone else's save in between is 409 SAVE_CONFLICT. */
  etag: z.string().nullable(),
  updatedAt: DateTime.nullable(),
  /** Who saved it last, by name; null when nobody has (or the member left the firm). */
  updatedByName: z.string().nullable(),
  /**
   * The viewer may change it now: the working copy of a plan whose content can be changed (not
   * archived, closed or finalized), for staff who may edit plans. A kept version's never changes.
   */
  canEdit: z.boolean(),
  /** Why the plan's document cannot be changed now, in words; null when it can (or for a version). */
  lockedReason: z.string().nullable(),
  /** The title and the note, as the plan has them now; null for a kept version. */
  plan: z
    .object({ name: z.string(), clientNotes: z.string().nullable(), etag: z.string() })
    .nullable(),
});
export type PlanLayoutView = z.infer<typeof PlanLayoutView>;

/**
 * PUT .../plans/{id}/layout: saves the working copy for every staff member. `etag` is the one read
 * (null when it was never saved). 413 LAYOUT_TOO_LARGE above `PLAN_LAYOUT_LIMITS.maxBytes`; a
 * picture that was not uploaded for this plan is 400. `plan` changes the plan's own name (the
 * document's title) or note for the client in the same save, with the plan's etag as it was read.
 * From Finalized on it is 409 like any other change of the plan's content.
 */
export const SavePlanLayoutRequest = z.strictObject({
  etag: z.string().max(64).nullable(),
  layout: PlanLayout,
  plan: z
    .strictObject({
      etag: z.string().min(1).max(100),
      name: text(200).optional(),
      clientNotes: clearable(text(5_000, 'many')),
    })
    .optional(),
});
export type SavePlanLayoutRequest = z.input<typeof SavePlanLayoutRequest>;

/** POST .../plans/{id}/layout/pictures/upload: step 1, a PUT ticket for a PNG or JPEG picture. */
export const CreatePlanPictureUploadRequest = z.strictObject({
  contentType: PlanLayoutPictureType,
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(PLAN_LAYOUT_LIMITS.pictureMaxBytes, 'Use a picture of at most 5 MB'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Not a SHA-256'),
});
export type CreatePlanPictureUploadRequest = z.input<typeof CreatePlanPictureUploadRequest>;

/** POST .../plans/{id}/layout/pictures: step 3, the stored file checked and ready to place. */
export const ConfirmPlanPictureUploadRequest = z.strictObject({
  uploadToken: z.string().min(1).max(8_000),
});
export type ConfirmPlanPictureUploadRequest = z.input<typeof ConfirmPlanPictureUploadRequest>;

/** A picture ready to place: its id, its real type and its size in pixels. */
export const PlanPictureFile = z.object({
  id: z.uuid(),
  type: PlanLayoutPictureType,
  widthPx: z.number().int().positive(),
  heightPx: z.number().int().positive(),
});
export type PlanPictureFile = z.infer<typeof PlanPictureFile>;
export const PlanPictureId = z.uuid();

// ---------- Strategy library ----------

export const PlanningStrategy = z.object({
  id: PlanningStrategyId,
  name: z.string(),
  category: StrategyCategory,
  description: z.string().nullable(),
  defaultPriority: TaskPriority,
  /** The criteria the screening reads, in plain sentences. */
  eligibility: z.array(z.string()),
  requiredInputs: z.array(z.string()),
  requiredDocuments: z.array(z.string()),
  implementationChecklist: z.array(z.string()),
  active: z.boolean(),
  archived: z.boolean(),
  /** Plans and open opportunities that use it. */
  planCount: z.number().int(),
  openOpportunityCount: z.number().int(),
  updatedAt: DateTime,
});
export type PlanningStrategy = z.infer<typeof PlanningStrategy>;

export const PlanningStrategiesQuery = z.strictObject({
  category: StrategyCategory.optional(),
  active: z.union([z.boolean(), z.stringbool()]).optional(),
  includeArchived: z.union([z.boolean(), z.stringbool()]).optional(),
  search: SearchText.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type PlanningStrategiesQuery = z.input<typeof PlanningStrategiesQuery>;
export const PlanningStrategyPage = z.object({
  items: z.array(PlanningStrategy).max(100),
  ...Page,
});
export type PlanningStrategyPage = z.infer<typeof PlanningStrategyPage>;

const Lines = (max: number) => z.array(text(300)).max(max);

/** Needs "Manage Strategies". Names are unique in the firm ignoring case (409 DUPLICATE_NAME). */
export const CreatePlanningStrategyRequest = z.strictObject({
  name: text(200),
  category: StrategyCategory,
  description: clearable(text(2_000, 'many')),
  defaultPriority: TaskPriority.optional().default('MEDIUM'),
  eligibility: Lines(30).optional().default([]),
  requiredInputs: z
    .array(z.string().regex(/^[a-z][a-z0-9_]{1,59}$/))
    .max(30)
    .optional()
    .default([]),
  requiredDocuments: Lines(30).optional().default([]),
  implementationChecklist: Lines(50).optional().default([]),
});
export type CreatePlanningStrategyRequest = z.input<typeof CreatePlanningStrategyRequest>;
export const UpdatePlanningStrategyRequest = z
  .strictObject({
    name: text(200).optional(),
    category: StrategyCategory.optional(),
    description: clearable(text(2_000, 'many')),
    defaultPriority: TaskPriority.optional(),
    eligibility: Lines(30).optional(),
    requiredInputs: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{1,59}$/))
      .max(30)
      .optional(),
    requiredDocuments: Lines(30).optional(),
    implementationChecklist: Lines(50).optional(),
    active: z.boolean().optional(),
  })
  .refine((o) => Object.keys(o).length > 0, 'Change at least one field');
export type UpdatePlanningStrategyRequest = z.input<typeof UpdatePlanningStrategyRequest>;

// ---------- Opportunities ----------

export const OpportunityDataPoint = z.object({
  label: z.string(),
  amountCents: z.number().int().nullable(),
  text: z.string().nullable(),
});
export type OpportunityDataPoint = z.infer<typeof OpportunityDataPoint>;

/** A row of the opportunity queue. */
export const TaxOpportunityRow = z.object({
  id: TaxOpportunityId,
  client: ClientRef,
  strategyId: PlanningStrategyId.nullable(),
  name: z.string(),
  category: StrategyCategory,
  priority: TaskPriority,
  status: OpportunityStatus,
  source: OpportunitySource,
  taxYear: z.number().int(),
  estimatedSavingsCents: z.number().int().nullable(),
  assignedTo: MemberRef.nullable(),
  /** The data was too thin to be sure. */
  dataComplete: z.boolean(),
  planId: TaxPlanId.nullable(),
  lastEvaluatedAt: DateTime.nullable(),
  updatedAt: DateTime,
});
export type TaxOpportunityRow = z.infer<typeof TaxOpportunityRow>;

/** Frame 3. Reading an opportunity never changes it. */
export const TaxOpportunityDetail = TaxOpportunityRow.extend({
  description: z.string().nullable(),
  /** The screening rule's id and its plain-language explanation ("Why this opportunity?"). */
  ruleId: z.string().nullable(),
  whyExplanation: z.string().nullable(),
  missingData: z.array(z.string()),
  /** The client's data the screening used, with the tax year in `taxYear`. Null without "View Financial Inputs". */
  clientDataUsed: z.array(OpportunityDataPoint).nullable(),
  estimate: SavingsEstimate,
  /** Estimated Impact: the suggested action amount and the modeled result. */
  impact: z.object({
    suggestedActionCents: z.number().int().nullable(),
    newTaxableIncomeCents: z.number().int().nullable(),
    effectiveRateBeforeBp: z.number().int().nullable(),
    effectiveRateAfterBp: z.number().int().nullable(),
  }),
  recommendedActions: z.array(z.string()),
  /** R13 (Review 3): each check with the reason staff gave for it (null: none given). */
  eligibility: z.array(
    z.object({ text: z.string(), met: z.boolean(), reason: z.string().nullable() }),
  ),
  documentsNeeded: z.array(
    z.object({ index: z.number().int(), label: z.string(), received: z.boolean() }),
  ),
  /**
   * R13 (Review 3): the library strategy this opportunity was made from (its template), by the
   * name the library has now; null for a custom opportunity.
   */
  strategy: z.object({ id: PlanningStrategyId, name: z.string() }).nullable(),
  plan: z.object({ id: TaxPlanId, name: z.string() }).nullable(),
  discussionOn: CalendarDate.nullable(),
  reviewed: z.boolean(),
  reviewedBy: MemberRef.nullable(),
  dispositionReason: z.string().nullable(),
  suppressedUntil: CalendarDate.nullable(),
  implementedOn: CalendarDate.nullable(),
  /** The neighbours in the queue the caller came from, for Previous and Next. */
  previousId: TaxOpportunityId.nullable(),
  nextId: TaxOpportunityId.nullable(),
  /** Plans of this client that this can be added to (the picker). */
  candidatePlans: z.array(
    z.object({ id: TaxPlanId, name: z.string(), planYear: z.number().int() }),
  ),
  disclaimer: z.string(),
  canReview: z.boolean(),
  createdAt: DateTime,
  /** Send it back on an action: 409 SAVE_CONFLICT when someone acted after it was loaded. */
  etag: z.string(),
});
export type TaxOpportunityDetail = z.infer<typeof TaxOpportunityDetail>;

export const TaxOpportunitiesQuery = z.strictObject({
  status: OpportunityStatus.optional(),
  /** `open`: NEW, UNDER_REVIEW, ASSIGNED, DISCUSSION_SCHEDULED, NEEDS_DOCUMENTS and ADDED_TO_PLAN. */
  group: z.enum(['open', 'closed']).optional(),
  category: StrategyCategory.optional(),
  priority: TaskPriority.optional(),
  source: OpportunitySource.optional(),
  clientId: z.uuid().optional(),
  strategyId: PlanningStrategyId.optional(),
  taxYear: QueryYear.optional(),
  assignedUserId: z.uuid().optional(),
  search: SearchText.optional(),
  sort: z.enum(['savings', 'priority', 'client', 'updated']).optional().default('savings'),
  direction: z.enum(['asc', 'desc']).optional().default('desc'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type TaxOpportunitiesQuery = z.input<typeof TaxOpportunitiesQuery>;
export const TaxOpportunityPage = z.object({ items: z.array(TaxOpportunityRow).max(100), ...Page });
export type TaxOpportunityPage = z.infer<typeof TaxOpportunityPage>;

/**
 * POST .../opportunities (a custom opportunity by authorized staff, source STAFF or MANUAL). A
 * client has one open opportunity per library strategy and year: another is 409
 * DUPLICATE_OPPORTUNITY with the existing id.
 */
/** C10 (Review 2): a figure the opportunity rests on, as staff enter it: an amount or a value. */
export const OpportunityDataPointInput = z
  .strictObject({
    label: text(200),
    amountCents: Cents.nullable().optional(),
    text: clearable(text(200)),
  })
  .refine((d) => d.amountCents != null || d.text != null, 'Enter an amount or a value');
/**
 * C10 (Review 2): an eligibility check or assumption, and whether the client meets it. R13
 * (Review 3): `reason` says why it is met or not for this client, and is kept with the check.
 */
export const OpportunityEligibilityInput = z.strictObject({
  text: text(300),
  met: z.boolean(),
  reason: clearable(text(300)),
});

export const CreateTaxOpportunityRequest = z.strictObject({
  clientId: z.uuid(),
  strategyId: PlanningStrategyId.nullable().optional(),
  name: text(200),
  category: StrategyCategory,
  priority: TaskPriority.optional().default('MEDIUM'),
  description: clearable(text(2_000, 'many')),
  taxYear: PlanYear,
  estimatedSavingsCents: Cents.nullable().optional(),
  estimateBasis: clearable(text(500, 'many')),
  recommendedActions: z.array(text(500, 'many')).max(20).optional().default([]),
  documentsNeeded: z.array(text(200)).max(20).optional().default([]),
  /** C10 (Review 2): why it applies to this client (Why This Opportunity). */
  whyExplanation: clearable(text(2_000, 'many')),
  /** C10: the client's figures it rests on (needs "View Financial Inputs"). */
  clientDataUsed: z.array(OpportunityDataPointInput).max(20).optional().default([]),
  /** C10: the eligibility checks and assumptions. */
  eligibility: z.array(OpportunityEligibilityInput).max(20).optional().default([]),
});
export type CreateTaxOpportunityRequest = z.input<typeof CreateTaxOpportunityRequest>;

/**
 * PATCH .../opportunities/{id} (C10, Review 2): an open opportunity's details, edited by staff
 * with Review Opportunities: its name, priority, description, why, the figures it rests on (needs
 * "View Financial Inputs"), the estimate and its basis, the recommended actions, the eligibility
 * checks and the documents needed (a document kept by name keeps its received mark). Its history
 * records the edit. 409 INVALID_STATUS once it is closed, implemented or set aside; `etag` is the
 * detail's `updatedAt` (409 SAVE_CONFLICT when it changed).
 */
export const UpdateTaxOpportunityRequest = z
  .strictObject({
    name: text(200).optional(),
    priority: TaskPriority.optional(),
    description: clearable(text(2_000, 'many')),
    whyExplanation: clearable(text(2_000, 'many')),
    estimatedSavingsCents: Cents.nullable().optional(),
    estimateBasis: clearable(text(500, 'many')),
    clientDataUsed: z.array(OpportunityDataPointInput).max(20).optional(),
    recommendedActions: z.array(text(500, 'many')).max(20).optional(),
    eligibility: z.array(OpportunityEligibilityInput).max(20).optional(),
    documentsNeeded: z.array(text(200)).max(20).optional(),
    etag: z.string().max(100).optional(),
  })
  .refine(
    ({ etag: _etag, ...o }) => Object.values(o).some((v) => v !== undefined),
    'Change at least one field',
  );
export type UpdateTaxOpportunityRequest = z.input<typeof UpdateTaxOpportunityRequest>;

/**
 * POST .../opportunities/{id}/actions (Frame 3 and the row menu). Each action is audited and is
 * a review, not an implementation: nothing changes a tax return. NOT_APPLICABLE and DISMISS need a
 * reason (and may suppress screening until a date); REOPEN needs the Review permission.
 * ADD_TO_PLAN links to the plan (or makes a new draft plan for the client) without a duplicate.
 * 409 INVALID_STATUS when the action does not fit the status.
 */
export const OpportunityActionRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('START_REVIEW'), etag: z.string().max(100).optional() }),
  z.strictObject({
    action: z.literal('ADD_TO_PLAN'),
    /** An existing plan of this client, or omit it to start a draft plan. */
    planId: TaxPlanId.optional(),
    etag: z.string().max(100).optional(),
  }),
  z.strictObject({
    action: z.literal('ASSIGN'),
    userId: z.uuid().nullable(),
    etag: z.string().max(100).optional(),
  }),
  z.strictObject({
    action: z.literal('SCHEDULE_DISCUSSION'),
    on: CalendarDate,
    /** An appointment made in Appointments (tagged Tax Planning). */
    appointmentId: z.uuid().optional(),
    etag: z.string().max(100).optional(),
  }),
  z.strictObject({
    action: z.literal('SET_DOCUMENT'),
    index: z.number().int().min(0).max(19),
    received: z.boolean(),
    etag: z.string().max(100).optional(),
  }),
  z.strictObject({
    action: z.enum(['MARK_NOT_APPLICABLE', 'DISMISS']),
    reason: text(500, 'many'),
    suppressedUntil: CalendarDate.nullable().optional(),
    etag: z.string().max(100).optional(),
  }),
  z.strictObject({
    action: z.literal('MARK_IMPLEMENTED'),
    on: CalendarDate,
    note: clearable(text(500, 'many')),
    etag: z.string().max(100).optional(),
  }),
  z.strictObject({
    action: z.enum(['CLOSE', 'REOPEN']),
    note: clearable(text(500, 'many')),
    etag: z.string().max(100).optional(),
  }),
  z.strictObject({
    action: z.literal('ADD_NOTE'),
    note: text(1_000, 'many'),
    etag: z.string().max(100).optional(),
  }),
]);
export type OpportunityActionRequest = z.input<typeof OpportunityActionRequest>;

export const TaxOpportunityEvent = z.object({
  id: z.uuid(),
  kind: OpportunityEventKind,
  fromStatus: OpportunityStatus.nullable(),
  toStatus: OpportunityStatus.nullable(),
  reason: z.string().nullable(),
  actor: MemberRef.nullable(),
  createdAt: DateTime,
});
export type TaxOpportunityEvent = z.infer<typeof TaxOpportunityEvent>;
export const TaxOpportunityEventList = z.object({ items: z.array(TaxOpportunityEvent) });
export type TaxOpportunityEventList = z.infer<typeof TaxOpportunityEventList>;

/**
 * POST .../screening/run (Owner, Admin or Planning Admin): re-screens one client or all the firm's
 * clients for a tax year under the documented rules. It never overrides a Not Applicable or
 * Dismissed opportunity before its suppression date or without a material change, and leaves an
 * opportunity a person reviewed as it is. Runs in the background for many clients: the answer
 * says how many were found and updated so far. With no tax year it screens the newest year that has
 * tax tables; a year without them is 400.
 */
export const RunScreeningRequest = z.strictObject({
  clientId: z.uuid().optional(),
  taxYear: PlanYear.optional(),
});
export type RunScreeningRequest = z.input<typeof RunScreeningRequest>;
export const RunScreeningResult = z.object({
  /** The tax year screened. */
  taxYear: z.number().int(),
  clientsScreened: z.number().int(),
  created: z.number().int(),
  updated: z.number().int(),
  skippedSuppressed: z.number().int(),
  /** More clients remain: the run continues in the background. */
  queued: z.boolean(),
});
export type RunScreeningResult = z.infer<typeof RunScreeningResult>;

// ---------- Tax Savings Calculator ----------

/**
 * The baseline a scenario starts from (cents, the plan or scenario year). Only fields sent are
 * used; a figure the model needs and lacks makes the result unavailable (with the reason), never
 * a guess.
 */
export const CalculatorBaseline = z.strictObject({
  wagesCents: Cents.optional(),
  selfEmploymentIncomeCents: Cents.optional(),
  businessIncomeCents: Cents.optional(),
  interestDividendsCents: Cents.optional(),
  capitalGainsCents: Cents.optional(),
  otherIncomeCents: Cents.optional(),
  adjustmentsCents: Cents.optional(),
  itemizedDeductionsCents: Cents.optional(),
  creditsCents: Cents.optional(),
  age: z.number().int().min(0).max(120).optional(),
  dependents: z.number().int().min(0).max(30).optional(),
  /** A US state code; only supported states are modelled (the result says when not). */
  state: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
});
export type CalculatorBaseline = z.input<typeof CalculatorBaseline>;

/** What the scenario adds. */
export const CalculatorStrategy = z.strictObject({
  retirementContributionCents: Cents.optional(),
  hsaContributionCents: Cents.optional(),
  section179Cents: Cents.optional(),
  homeOfficeCents: Cents.optional(),
  otherDeductionCents: Cents.optional(),
  additionalCreditCents: Cents.optional(),
});
export type CalculatorStrategy = z.input<typeof CalculatorStrategy>;

/** POST .../calculator/calculate: nothing is saved. `clientId` links a client (a reachable one). */
export const CalculateSavingsRequest = z.strictObject({
  clientId: z.uuid().optional(),
  taxYear: PlanYear,
  filingStatus: TaxFilingStatus.optional(),
  baseline: CalculatorBaseline,
  strategy: CalculatorStrategy,
});
export type CalculateSavingsRequest = z.input<typeof CalculateSavingsRequest>;

export const CalculatorResult = z.object({
  baselineTaxCents: z.number().int().nullable(),
  modeledTaxCents: z.number().int().nullable(),
  /** Baseline minus modeled: the projected saving. Null when unavailable. */
  differenceCents: z.number().int().nullable(),
  /** Why the result is unavailable, or what it could not include. */
  unavailableReason: z.string().nullable(),
  /** The limitations and assumptions the result rests on, always shown. */
  assumptions: z.array(z.string()),
  disclaimer: z.string(),
});
export type CalculatorResult = z.infer<typeof CalculatorResult>;

/**
 * POST .../calculator/scenarios (Save): keeps the inputs and the result as calculated now. With
 * `planId` (needs Edit on plans) it is saved to that plan as a snapshot that never changes.
 */
export const SaveScenarioRequest = z.strictObject({
  name: clearable(text(200)),
  planId: TaxPlanId.optional(),
  calculation: CalculateSavingsRequest,
});
export type SaveScenarioRequest = z.input<typeof SaveScenarioRequest>;

export const TaxScenario = z.object({
  id: TaxScenarioId,
  name: z.string().nullable(),
  client: ClientRef.nullable(),
  plan: z.object({ id: TaxPlanId, name: z.string() }).nullable(),
  taxYear: z.number().int(),
  filingStatus: TaxFilingStatus.nullable(),
  baseline: CalculatorBaseline,
  strategy: CalculatorStrategy,
  result: CalculatorResult,
  savedToPlanAt: DateTime.nullable(),
  createdBy: MemberRef.nullable(),
  createdAt: DateTime,
});
export type TaxScenario = z.infer<typeof TaxScenario>;

export const TaxScenariosQuery = z.strictObject({
  clientId: z.uuid().optional(),
  planId: TaxPlanId.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type TaxScenariosQuery = z.input<typeof TaxScenariosQuery>;
export const TaxScenarioPage = z.object({ items: z.array(TaxScenario).max(100), ...Page });
export type TaxScenarioPage = z.infer<typeof TaxScenarioPage>;

// ---------- Tax Calendar and Resources ----------

/** GET .../calendar: tax deadlines (from Compliance & Deadlines) and planning milestones in a range. */
export const PlanningCalendarQuery = z
  .strictObject({
    from: CalendarDate,
    to: CalendarDate,
    clientId: z.uuid().optional(),
  })
  .refine((q) => q.from <= q.to, 'The start date must be on or before the end date')
  .refine(
    (q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 400,
    'Ask for at most 400 days',
  );
export type PlanningCalendarQuery = z.input<typeof PlanningCalendarQuery>;
export const PlanningCalendar = z.object({ items: z.array(PlanningDeadline) });
export type PlanningCalendar = z.infer<typeof PlanningCalendar>;

export const PlanningResourcesQuery = z.strictObject({
  search: SearchText.optional(),
  category: z.string().max(60).optional(),
  kind: PlanningResource.shape.kind.optional(),
});
export type PlanningResourcesQuery = z.input<typeof PlanningResourcesQuery>;
export const PlanningResourceList = z.object({ items: z.array(PlanningResource) });
export type PlanningResourceList = z.infer<typeof PlanningResourceList>;

/** POST .../resources/{key}/send (Send Client Resource): to a client the caller reaches. Needs "Send Plans/Resources". */
export const SendPlanningResourceRequest = z.strictObject({
  clientId: z.uuid(),
  channel: z.enum(['PORTAL_MESSAGE', 'EMAIL']),
  message: clearable(text(2_000, 'many')),
});
export type SendPlanningResourceRequest = z.input<typeof SendPlanningResourceRequest>;

// ---------- Errors ----------

export const TaxPlanningErrorCode = z.enum([
  /** 409: a live plan of this client, year and name exists (Owner or Admin may allow a duplicate). */
  'DUPLICATE_PLAN',
  /** 409: the strategy is in the plan already. */
  'DUPLICATE_STRATEGY',
  /** 409: the client already has an open opportunity for this strategy and year. */
  'DUPLICATE_OPPORTUNITY',
  /** 409: a library strategy has this name. */
  'DUPLICATE_NAME',
  /** 409: someone saved after it was loaded. */
  'SAVE_CONFLICT',
  /** 403: overriding an estimate needs the permission. */
  'OVERRIDE_NOT_ALLOWED',
  /** 403: the figures are restricted (View Financial Inputs). */
  'FINANCIAL_INPUTS_RESTRICTED',
  /** 409: the status change or opportunity action does not fit the current status. */
  'INVALID_STATUS',
  /** 409: the plan cannot be finalized or sent yet; the details name what is missing. */
  'PLAN_NOT_READY',
  /** 409: the person is not an active member of the firm. */
  'NOT_A_MEMBER',
  /** 409: the plan is archived. */
  'PLAN_ARCHIVED',
  /** 409: the document is not one of the plan client's. */
  'DOCUMENT_NOT_ALLOWED',
  /** 503: the estimate could not be calculated now; the plan is saved without one. */
  'CALCULATION_UNAVAILABLE',
  /** 413: R02, the document's layout is larger than `PLAN_LAYOUT_LIMITS.maxBytes`. */
  'LAYOUT_TOO_LARGE',
]);
export type TaxPlanningErrorCode = z.infer<typeof TaxPlanningErrorCode>;
