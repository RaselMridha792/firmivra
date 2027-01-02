import { z } from 'zod';
import { MemberRef } from '../clients/schemas.js';
import { IntegrationNextStep, IntegrationReadiness } from '../integrations/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import {
  AccountingBasis,
  BookkeepingAccountType,
  BookkeepingActivityKind,
  BookkeepingPeriodKind,
  BookkeepingPeriodStatus,
  BookkeepingReportType,
  BookkeepingStatus,
  ConnectionStatus,
  FiguresSource,
  BookkeepingPnlSource,
  ReconciliationStatus,
  ReportCadence,
  ReportReviewStatus,
  ReviewRouting,
  StatusSource,
  SyncOutcome,
  SyncTrigger,
} from '../db-enums.js';

// Bookkeeping (R38 Bookkeeping API): the firm's recurring bookkeeping work for its clients. One
// module, one client list: the status tabs are filters of it. Firmivra keeps no ledger: the
// income, expense and uncategorized figures of a period are null until a preparer enters them or
// an import supplies them, and every total says what it summed. Nothing is estimated or invented.
// Firm routes: /api/v1/business/bookkeeping.
// - Owner and Admin reach every bookkeeping client; Staff (and the five newer roles) only those
//   whose client is assigned to them (404 NOT_FOUND otherwise), like client records.
// - STAFF+ prepares: activity, status, accounts, periods and their checklist, reconciliations
//   (save, ready for review), reports (start, send for review), syncs, the client's portal
//   defaults and alerts. MGR (Owner, Admin) adds clients, changes cadence, assignment and
//   reviewer, pauses, archives, edits settings, approves and reopens reconciliations, approves,
//   closes and reopens periods, and approves and delivers reports (403 FORBIDDEN).
// - Tasks, notes, documents and document requests are the shared modules' (`api.tasks`, notes,
//   `api.documents` with the workspace's `engagementId`), not copies. Transactions, refunds,
//   settlements and the Terms pages need tables that do not exist yet (see the PR's Schema request).
// Responses are plain objects; requests are strict. Money is in cents, days are `YYYY-MM-DD`.

export {
  AccountingBasis,
  BookkeepingAccountType,
  BookkeepingActivityKind,
  BookkeepingPeriodKind,
  BookkeepingPeriodStatus,
  BookkeepingReportType,
  BookkeepingStatus,
  ConnectionStatus,
  FiguresSource,
  ReconciliationStatus,
  ReportCadence,
  ReportReviewStatus,
  ReviewRouting,
  StatusSource,
  SyncOutcome,
  SyncTrigger,
};

const DateTime = z.iso.datetime({ offset: true });
const CalendarDate = z.iso.date();
const Int = z.number().int();
/** Whole cents, up to a trillion dollars either way (a credit card balance is negative). */
const Cents = z.number().int('Use whole cents').min(-100_000_000_000_000).max(100_000_000_000_000);
const optionalText = (max: number, lines: 'one' | 'many' = 'one') => clearable(text(max, lines));

export const BookkeepingClientId = z.uuid();
export const BookkeepingConnectionId = z.uuid();
export const BookkeepingAccountId = z.uuid();
export const BookkeepingPeriodId = z.uuid();
export const BookkeepingCloseItemId = z.uuid();
export const BookkeepingReconciliationId = z.uuid();
export const BookkeepingReportId = z.uuid();

export const BookkeepingErrorCode = z.enum([
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'FORBIDDEN',
  'ALREADY_BOOKKEEPING_CLIENT',
  'NO_BOOKKEEPING_SERVICE',
  'CLIENT_STATE',
  'NOT_A_MEMBER',
  'CLIENT_NOT_ASSIGNED',
  'NOT_CONNECTED',
  'CONNECTION_EXISTS',
  'COMPANY_ALREADY_CONNECTED',
  'DUPLICATE',
  'PERIOD_STATE',
  'PERIOD_LOCKED',
  'CLOSE_ITEMS_OPEN',
  'RECON_STATE',
  'RECON_DIFFERENCE',
  'REPORT_STATE',
  // Review 3 (Flow-N4): the reviewer chosen is the work's preparer.
  'REVIEWER_IS_PREPARER',
  'REPORT_NOT_PUBLISHED',
  'NOT_THIS_CLIENTS',
  // BK-T01 engines.
  'SPLIT_TOTAL',
  'NOT_A_TRANSFER',
  'CATEGORY_INACTIVE',
  // BK-RPT part 1.
  'REPORT_NOT_SUPPORTED',
  'NO_PERIOD',
  // BK-RPT part 2.
  'STATEMENTS_MISSING',
  'RECON_OPEN',
  // Review 2 (RP03): a P&L waits for its source, and a MANUAL one for the period's figures.
  'PNL_SOURCE_NOT_SET',
  'PNL_FIGURES_MISSING',
  // Review 3 (I01): the provider is not set up in Firmivra yet, so no client of it can sync.
  'PROVIDER_SETUP_PENDING',
  // Review 3 (Flow-N10): a draft with no figures, or a P&L from entered figures.
  'NOT_ADJUSTABLE',
  // Review 3 (Flow-N11): a definition sent for a report that is not a Custom one.
  'NOT_CUSTOM',
]);
export type BookkeepingErrorCode = z.infer<typeof BookkeepingErrorCode>;

export const BookkeepingOk = z.object({ ok: z.literal(true) });
export type BookkeepingOk = z.infer<typeof BookkeepingOk>;

// ---------- Shared pieces ----------

export const BookkeepingClientRef = z.object({
  id: z.uuid(),
  displayName: z.string(),
  clientNumber: Int,
  accountType: z.enum(['INDIVIDUAL', 'BUSINESS']),
});
export type BookkeepingClientRef = z.infer<typeof BookkeepingClientRef>;

/** Named providers show their name; any other provider key shows itself. Providers are codes, never a fixed list. */
export const BOOKKEEPING_PROVIDERS = {
  quickbooks: 'QuickBooks Online',
  xero: 'Xero',
  freshbooks: 'FreshBooks',
  zoho_books: 'Zoho Books',
} as const;
export const BookkeepingProviderKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use a provider key such as quickbooks');

export const BookkeepingSoftware = z.object({
  key: z.string(),
  label: z.string(),
  status: ConnectionStatus,
});
export type BookkeepingSoftware = z.infer<typeof BookkeepingSoftware>;

/** From the live connection and the last successful sync against the firm's staleSyncHours; never guessed. */
export const BookkeepingSyncStatus = z.enum(['SYNCED', 'STALE', 'NEVER', 'ERROR', 'NOT_CONNECTED']);
export type BookkeepingSyncStatus = z.infer<typeof BookkeepingSyncStatus>;

const Page = { total: Int, page: Int, pageSize: Int };
const pageQuery = (defaultSize: number) => ({
  page: z.coerce.number().int().min(1).max(100_000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(defaultSize),
});
const Direction = z.enum(['asc', 'desc']);

/** GET list queries that only page. */
export const BookkeepingListQuery = z.strictObject({ ...pageQuery(25) });
export type BookkeepingListQuery = z.input<typeof BookkeepingListQuery>;

// ---------- Settings ----------

export const BookkeepingChannel = z.enum(['EMAIL', 'SMS', 'PORTAL']);
export type BookkeepingChannel = z.infer<typeof BookkeepingChannel>;

export const ReportDelivery = z.enum(['PORTAL', 'EMAIL', 'PORTAL_AND_EMAIL']);
export type ReportDelivery = z.infer<typeof ReportDelivery>;

export const StatusRules = z.strictObject({
  /** A requested document outstanding this many days makes the client MISSING_DOCUMENTS. */
  missingDocumentsAfterDays: z.number().int().min(0).max(90).optional(),
  /** A close or report this many days past due makes the client OVERDUE. */
  overdueAfterDays: z.number().int().min(0).max(90).optional(),
});
export type StatusRules = z.infer<typeof StatusRules>;

export const ReminderDefault = z.strictObject({
  daysBefore: z.number().int().min(0).max(60),
  channels: z.array(BookkeepingChannel).min(1).max(3),
});
export type ReminderDefault = z.infer<typeof ReminderDefault>;

export const ReportScheduleItem = z.strictObject({
  report: BookkeepingReportType,
  cadence: ReportCadence,
  /** The day of the month after the period when the report is due. */
  dueDay: z.number().int().min(1).max(28),
  delivery: ReportDelivery,
});
export type ReportScheduleItem = z.infer<typeof ReportScheduleItem>;

export const DocumentChecklistItem = z.strictObject({
  label: text(120),
  cadence: ReportCadence,
});
export type DocumentChecklistItem = z.infer<typeof DocumentChecklistItem>;

export const CloseChecklistItem = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use a key such as categorization'),
  label: text(120),
  required: z.boolean(),
});
export type CloseChecklistItem = z.infer<typeof CloseChecklistItem>;

/** What a firm that has set no close checklist gets for each new period (Close Checklist). */
export const DEFAULT_CLOSE_CHECKLIST: readonly CloseChecklistItem[] = [
  { key: 'categorization', label: 'Categorization complete', required: true },
  { key: 'reconciliations', label: 'Reconciliations approved', required: true },
  { key: 'refunds', label: 'Refunds reviewed', required: false },
  { key: 'settlements', label: 'Settlements reviewed', required: false },
  { key: 'documents', label: 'Documents received', required: true },
  { key: 'adjustments', label: 'Adjustments posted', required: false },
  { key: 'profit_loss', label: 'Profit & Loss reviewed', required: true },
  { key: 'balance_sheet', label: 'Balance Sheet reviewed', required: true },
  { key: 'open_items', label: 'Open items resolved', required: false },
  { key: 'reports', label: 'Reports generated', required: true },
  { key: 'reviewer_approval', label: 'Reviewer approval', required: true },
  { key: 'client_delivery', label: 'Delivered to the client', required: false },
];

const unique = <T extends { key?: string; label?: string }>(items: T[]) =>
  new Set(items.map((i) => (i.key ?? i.label ?? '').toLowerCase())).size === items.length;

/** GET and PUT /business/bookkeeping/settings (Owner and Admin). */
export const BookkeepingSettings = z.object({
  defaultCadence: ReportCadence,
  closeTargetDay: Int,
  upcomingReportDays: Int,
  staleSyncHours: Int,
  reconToleranceCents: Int,
  statusRules: StatusRules,
  reminderDefaults: z.array(ReminderDefault),
  reportSchedule: z.array(ReportScheduleItem),
  documentChecklist: z.array(DocumentChecklistItem),
  closeChecklist: z.array(CloseChecklistItem),
  updatedAt: DateTime.nullable(),
});
export type BookkeepingSettings = z.infer<typeof BookkeepingSettings>;

export const SaveBookkeepingSettingsRequest = z.strictObject({
  defaultCadence: ReportCadence.optional().default('MONTHLY'),
  closeTargetDay: z.number().int().min(1).max(28).optional().default(10),
  upcomingReportDays: z.number().int().min(1).max(90).optional().default(14),
  staleSyncHours: z.number().int().min(1).max(720).optional().default(48),
  reconToleranceCents: z.number().int().min(0).max(100_000).optional().default(0),
  statusRules: StatusRules.optional().default({}),
  reminderDefaults: z.array(ReminderDefault).max(10).optional().default([]),
  reportSchedule: z.array(ReportScheduleItem).max(30).optional().default([]),
  documentChecklist: z
    .array(DocumentChecklistItem)
    .max(50)
    .refine(unique, 'Each document is listed once')
    .optional()
    .default([]),
  closeChecklist: z
    .array(CloseChecklistItem)
    .max(30)
    .refine(unique, 'Each step has its own key')
    .optional()
    .default([]),
});
export type SaveBookkeepingSettingsRequest = z.input<typeof SaveBookkeepingSettingsRequest>;

// ---------- Overview ----------

export const BookkeepingOverviewPeriod = z.enum([
  'THIS_MONTH',
  'LAST_MONTH',
  'THIS_QUARTER',
  'THIS_YEAR',
]);
export type BookkeepingOverviewPeriod = z.infer<typeof BookkeepingOverviewPeriod>;

/** A KPI card: the value, the same figure for the period before and the change (null when there is nothing to compare). */
export const BookkeepingKpi = z.object({
  value: Int,
  previous: Int.nullable(),
  changePercent: z.number().nullable(),
});
export type BookkeepingKpi = z.infer<typeof BookkeepingKpi>;

export const BookkeepingStatusCount = z.object({ status: BookkeepingStatus, count: Int });

export const BookkeepingOverview = z.object({
  period: z.object({ key: BookkeepingOverviewPeriod, from: CalendarDate, to: CalendarDate }),
  kpis: z.object({
    /** Bookkeeping clients that are not paused or archived. */
    activeClients: BookkeepingKpi,
    /**
     * The three money cards sum the period figures that preparers entered or imported for the
     * active clients, or with the list's `tab` the clients the list shows: periods inside the overview's dates with both income and expenses known,
     * the shortest period first so a quarter never counts on top of its months. A client with no
     * such period adds nothing; `clientsWithFigures` says how many did.
     */
    totalIncomeCents: BookkeepingKpi,
    totalExpensesCents: BookkeepingKpi,
    netProfitCents: BookkeepingKpi,
    clientsWithFigures: Int,
    /** Active clients with a report due within the firm's upcoming window. */
    clientsWithUpcomingReports: BookkeepingKpi,
  }),
  statusBreakdown: z.object({ total: Int, items: z.array(BookkeepingStatusCount) }),
  /** The year of `period.to`, month by month: only periods of kind MONTH with figures count. */
  monthly: z.array(z.object({ month: z.string(), incomeCents: Int, expensesCents: Int })),
  software: z.array(
    z.object({
      /** null: clients with no live accounting connection. */
      key: z.string().nullable(),
      label: z.string(),
      clientCount: Int,
      /** At least one of the clients' connections is CONNECTED. */
      connected: z.boolean(),
    }),
  ),
  upcomingReports: z.array(
    z.object({
      reportId: z.uuid(),
      bookkeepingClientId: z.uuid(),
      clientName: z.string(),
      reportType: BookkeepingReportType,
      reportName: z.string(),
      periodLabel: z.string(),
      dueOn: CalendarDate,
      status: ReportReviewStatus,
    }),
  ),
});
export type BookkeepingOverview = z.infer<typeof BookkeepingOverview>;

// ---------- Client list ----------

/**
 * The list's cohorts. ACTIVE is the Active Bookkeeping Clients card's cohort: not paused, with an
 * active or pending service (Review 2, D01), the same clients the card counts.
 */
export const BookkeepingClientTab = z.enum([
  'ALL',
  'ACTIVE',
  'ON_TRACK',
  'NEEDS_ATTENTION',
  'MISSING_DOCUMENTS',
  'OVERDUE',
  'NOT_STARTED',
  'UPCOMING',
]);
export type BookkeepingClientTab = z.infer<typeof BookkeepingClientTab>;

export const BookkeepingClientSort = z.enum(['clientName', 'plan', 'status', 'nextReportDueOn']);

/**
 * GET /business/bookkeeping/clients (and /clients/export without the paging). Archived clients are
 * left out, unless `archived=true` (Review 3, L02: Owner and Admin find an archived client to
 * restore), which lists only the archived ones.
 */
export const BookkeepingClientsQuery = z.strictObject({
  tab: BookkeepingClientTab.optional().default('ALL'),
  /** On top of the tab; a tab and a different status together find nothing. */
  status: BookkeepingStatus.optional(),
  search: SearchText.optional(),
  clientType: z.enum(['INDIVIDUAL', 'BUSINESS']).optional(),
  /** The plan (package) of the Bookkeeping service. */
  plan: text(80).optional(),
  /** A provider key, or `NOT_CONNECTED`. */
  software: z.union([BookkeepingProviderKey, z.literal('NOT_CONNECTED')]).optional(),
  assignedUserId: z.uuid().optional(),
  paused: z.enum(['true', 'false']).optional(),
  archived: z.enum(['true', 'false']).optional(),
  reportDueFrom: CalendarDate.optional(),
  reportDueTo: CalendarDate.optional(),
  sort: BookkeepingClientSort.optional().default('clientName'),
  direction: Direction.optional().default('asc'),
  ...pageQuery(25),
});
export type BookkeepingClientsQuery = z.input<typeof BookkeepingClientsQuery>;

/**
 * GET /business/bookkeeping/overview. Review 2 (D01, D02): with the list's `tab` and filters, the
 * Income, Expense and Net cards and the monthly chart total only the clients the list shows (one
 * cohort for cards, charts and rows). Without a tab they total the active clients.
 */
export const BookkeepingOverviewQuery = BookkeepingClientsQuery.omit({
  tab: true,
  sort: true,
  direction: true,
  page: true,
  pageSize: true,
}).extend({
  period: BookkeepingOverviewPeriod.optional().default('THIS_MONTH'),
  tab: BookkeepingClientTab.optional(),
});
export type BookkeepingOverviewQuery = z.input<typeof BookkeepingOverviewQuery>;

export const BookkeepingClientRow = z.object({
  /** The bookkeeping client's id (the profile), used by every /clients/{id} route. */
  id: z.uuid(),
  client: BookkeepingClientRef,
  engagementId: z.uuid(),
  plan: z.string().nullable(),
  assignedTo: MemberRef.nullable(),
  software: BookkeepingSoftware.nullable(),
  status: BookkeepingStatus,
  statusSource: StatusSource,
  /** Why: "3 documents outstanding", "Sync failed Oct 12". */
  statusReason: z.string().nullable(),
  cadence: ReportCadence,
  syncStatus: BookkeepingSyncStatus,
  lastSyncedAt: DateTime.nullable(),
  nextReportDueOn: CalendarDate.nullable(),
  paused: z.boolean(),
});
export type BookkeepingClientRow = z.infer<typeof BookkeepingClientRow>;

export const BookkeepingClientPage = z.object({
  items: z.array(BookkeepingClientRow),
  ...Page,
  /** Counts for the tabs, under the other filters. */
  tabCounts: z.record(BookkeepingClientTab, Int),
  /**
   * Review 2 (D01, D02): the statuses of the selected cohort (tab ALL, ACTIVE or UPCOMING) under the
   * other filters, so the status chart counts the same clients the list shows.
   */
  cohortStatus: z.array(z.object({ status: BookkeepingStatus, count: Int })).optional(),
});
export type BookkeepingClientPage = z.infer<typeof BookkeepingClientPage>;

// ---------- Client workspace ----------

/**
 * "Shown in the client portal" (Settings): what the portal shows of this Bookkeeping service
 * (Client Portal BK-CP4). Reports: its published reports, their files and the new-report notice;
 * Tasks: its tasks in the portal's task list; Documents: the firm's documents of the service (the
 * client's own uploads always show); Notes: Share with Client of a note of the service. A default
 * never saved is shown; the workspace returns all four as they apply.
 */
export const PortalDefaults = z.strictObject({
  reports: z.boolean().optional(),
  tasks: z.boolean().optional(),
  documents: z.boolean().optional(),
  notes: z.boolean().optional(),
});
export type PortalDefaults = z.infer<typeof PortalDefaults>;

export const BookkeepingAlerts = z.strictObject({
  missingDocuments: z.boolean().optional(),
  staleSync: z.boolean().optional(),
  overdueClose: z.boolean().optional(),
  failedIntegration: z.boolean().optional(),
});
export type BookkeepingAlerts = z.infer<typeof BookkeepingAlerts>;

export const CategorizationRule = z.strictObject({
  /** Text a transaction description contains. */
  match: text(120),
  category: text(120),
});
export type CategorizationRule = z.infer<typeof CategorizationRule>;

export const BookkeepingConnection = z.object({
  id: z.uuid(),
  provider: z.string(),
  label: z.string(),
  providerCompanyId: z.string(),
  companyName: z.string().nullable(),
  status: ConnectionStatus,
  syncStatus: BookkeepingSyncStatus,
  lastSyncAt: DateTime.nullable(),
  lastSuccessfulSyncAt: DateTime.nullable(),
  /** A safe code (EXPIRED_TOKEN, RATE_LIMITED), never a message from the provider. */
  lastErrorCode: z.string().nullable(),
  connectedAt: DateTime,
  disconnectedAt: DateTime.nullable(),
});
export type BookkeepingConnection = z.infer<typeof BookkeepingConnection>;

export const BookkeepingAccount = z.object({
  id: z.uuid(),
  name: z.string(),
  type: BookkeepingAccountType,
  institution: z.string().nullable(),
  /** The last 2 to 4 characters of the account number; the number itself is never stored. */
  mask: z.string().nullable(),
  connectionId: z.uuid().nullable(),
  currency: z.string(),
  balanceCents: Int.nullable(),
  balanceAsOf: DateTime.nullable(),
  status: ConnectionStatus,
  /** A period's reconciliation needs this account. */
  reconcile: z.boolean(),
  archived: z.boolean(),
});
export type BookkeepingAccount = z.infer<typeof BookkeepingAccount>;

export const CloseProgress = z.object({
  done: Int,
  total: Int,
  requiredDone: Int,
  requiredTotal: Int,
});
export type CloseProgress = z.infer<typeof CloseProgress>;

export const BookkeepingPeriodSummary = z.object({
  id: z.uuid(),
  kind: BookkeepingPeriodKind,
  periodStart: CalendarDate,
  periodEnd: CalendarDate,
  label: z.string(),
  status: BookkeepingPeriodStatus,
  closeByOn: CalendarDate.nullable(),
  closeVersion: Int,
  /** The close is past its date and not closed. */
  overdue: z.boolean(),
  incomeCents: Int.nullable(),
  expensesCents: Int.nullable(),
  /** Income less expenses; null unless both are known. */
  netProfitCents: Int.nullable(),
  figuresSource: FiguresSource.nullable(),
  figuresAsOf: DateTime.nullable(),
  uncategorizedCount: Int.nullable(),
  progress: CloseProgress,
});
export type BookkeepingPeriodSummary = z.infer<typeof BookkeepingPeriodSummary>;

/**
 * Review 3 (Flow-N11, option B, approved by Rasel Dec 17): what a Custom report shows, from the
 * client's ledger lines for its period.
 * - INCOME, COST_OF_GOODS, EXPENSES: the P&L's sections (each with its total);
 * - BY_CATEGORY: every line by category (Transaction Detail);
 * - BY_ACCOUNT: money in and out per bank or card account;
 * - UNCATEGORIZED: the lines still waiting for a category.
 */
export const BookkeepingCustomSection = z.enum([
  'INCOME',
  'COST_OF_GOODS',
  'EXPENSES',
  'BY_CATEGORY',
  'BY_ACCOUNT',
  'UNCATEGORIZED',
]);
export type BookkeepingCustomSection = z.infer<typeof BookkeepingCustomSection>;

/**
 * A Custom report's definition: its sections in order, filters (no ids = every account or
 * category) and notes printed with the figures. Saved on the report; generating stores a new
 * version from it.
 */
export const BookkeepingCustomDefinition = z.object({
  sections: z
    .array(BookkeepingCustomSection)
    .min(1, 'Choose at least one section')
    .refine((s) => new Set(s).size === s.length, 'Choose each section once'),
  filters: z.object({
    accountIds: z.array(z.uuid()).max(50).default([]),
    categoryIds: z.array(z.uuid()).max(200).default([]),
  }),
  notes: z.string().nullable().default(null),
});
export type BookkeepingCustomDefinition = z.infer<typeof BookkeepingCustomDefinition>;

/**
 * PUT /business/bookkeeping/reports/{id}/definition (Flow-N11): a Custom report's title, sections,
 * filters and notes. Only a Custom report, and only before it goes for review (409 REPORT_STATE in
 * review, approved or delivered; 409 NOT_CUSTOM for another type). Every account and category is
 * the report's client's (404 when not this firm's, 409 NOT_THIS_CLIENTS for another client's);
 * 409 DUPLICATE when the client already has a Custom report of that title for the period.
 */
export const SaveBookkeepingCustomDefinitionRequest = z.strictObject({
  name: text(120, 'one', 'Enter a title'),
  sections: BookkeepingCustomDefinition.shape.sections,
  filters: z.strictObject({
    accountIds: z
      .array(z.uuid())
      .max(50)
      .refine((a) => new Set(a).size === a.length, 'Choose each account once')
      .default([]),
    categoryIds: z
      .array(z.uuid())
      .max(200)
      .refine((a) => new Set(a).size === a.length, 'Choose each category once')
      .default([]),
  }),
  notes: optionalText(2000, 'many'),
});
export type SaveBookkeepingCustomDefinitionRequest = z.input<
  typeof SaveBookkeepingCustomDefinitionRequest
>;

export const BookkeepingReportRow = z.object({
  id: z.uuid(),
  bookkeepingClientId: z.uuid(),
  client: BookkeepingClientRef,
  periodId: z.uuid().nullable(),
  reportType: BookkeepingReportType,
  /** The type's name, or the firm's own name for a CUSTOM one. */
  name: z.string(),
  customName: z.string().nullable(),
  periodLabel: z.string(),
  basis: AccountingBasis.nullable(),
  dueOn: CalendarDate.nullable(),
  /** Past its due date and not delivered. */
  overdue: z.boolean(),
  status: ReportReviewStatus,
  generatedAt: DateTime.nullable(),
  generatedBy: MemberRef.nullable(),
  reviewedAt: DateTime.nullable(),
  reviewedBy: MemberRef.nullable(),
  /** The reviewer's reason the last time the report was sent back. */
  reviewNote: z.string().nullable(),
  /** Review 3 (Flow-N4): the preparer's own note for the reviewer, kept apart from the reason. */
  preparerNote: z.string().nullable().default(null),
  /**
   * Review 3 (Flow-N4): set while a report that was sent back is being worked again: who sent it
   * back, when, and why. Null once it goes for review again.
   */
  sentBack: z
    .object({ by: MemberRef.nullable(), at: DateTime, reason: z.string() })
    .nullable()
    .default(null),
  /** Review 3 (Flow-N11): a Custom report's definition; null for other types or before setup. */
  customDefinition: BookkeepingCustomDefinition.nullable().default(null),
  deliveredAt: DateTime.nullable(),
  deliveredBy: MemberRef.nullable(),
  /** The published engagement report the client sees. */
  engagementReportId: z.uuid().nullable(),
  /** Review 3 (Flow-N4): who reviews it (see SetBookkeepingReviewRequest). */
  reviewRouting: ReviewRouting.nullable().default(null),
  reviewer: MemberRef.nullable().default(null),
});
export type BookkeepingReportRow = z.infer<typeof BookkeepingReportRow>;

export const BookkeepingActivity = z.object({
  id: z.uuid(),
  kind: BookkeepingActivityKind,
  summary: z.string(),
  actor: MemberRef.nullable(),
  createdAt: DateTime,
});
export type BookkeepingActivity = z.infer<typeof BookkeepingActivity>;

export const BookkeepingClientWorkspace = z.object({
  id: z.uuid(),
  client: BookkeepingClientRef.extend({
    email: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  engagementId: z.uuid(),
  engagementStatus: z.enum(['PENDING', 'ACTIVE', 'COMPLETED', 'CANCELLED']),
  plan: z.string().nullable(),
  /** SH9: the plan as a Services & Pricing service, by id; null when chosen by name only. */
  catalogServiceId: z.uuid().nullable(),
  /** When the Bookkeeping engagement began. */
  clientSince: DateTime,
  assignedTo: MemberRef.nullable(),
  reviewer: MemberRef.nullable(),
  status: BookkeepingStatus,
  statusSource: StatusSource,
  statusReason: z.string().nullable(),
  statusChangedAt: DateTime,
  cadence: ReportCadence,
  cadenceMonths: Int.nullable(),
  /** The client's own day, else the firm's. */
  closeTargetDay: Int,
  /** Whether `closeTargetDay` was set for this client; false while it follows the firm's. */
  closeTargetDayOwn: z.boolean(),
  nextReportDueOn: CalendarDate.nullable(),
  /**
   * Review 2 (RP03): where this client's P&L comes from: ACCOUNTING_SOFTWARE (the ledger synced
   * from QuickBooks...) or MANUAL (the income and expenses entered per period). Null until staff
   * choose; a P&L waits for the choice. The two are never added together.
   */
  pnlSource: BookkeepingPnlSource.nullable().default(null),
  paused: z.boolean(),
  pausedAt: DateTime.nullable(),
  pauseReason: z.string().nullable(),
  archived: z.boolean(),
  portalDefaults: PortalDefaults,
  alerts: BookkeepingAlerts,
  /** null: the firm's schedule and checklist apply. */
  reportSchedule: z.array(ReportScheduleItem).nullable(),
  documentChecklist: z.array(DocumentChecklistItem).nullable(),
  categorizationRules: z.array(CategorizationRule),
  connections: z.array(BookkeepingConnection),
  /**
   * Bookkeeping Review 3 (I01): each connected provider's setup in Firmivra, by provider key, as
   * Integrations shows it. A client's connection is usable only while its provider is READY.
   */
  providerSetup: z
    .record(
      z.string(),
      z.object({ readiness: IntegrationReadiness, nextStep: IntegrationNextStep }),
    )
    .default({}),
  accounts: z.array(BookkeepingAccount),
  /** The period being worked: the newest one not closed, else the newest. null before the first. */
  currentPeriod: BookkeepingPeriodSummary.nullable(),
  /** The latest period's figures, as entered or imported; null where none were. */
  kpis: z.object({
    incomeCents: Int.nullable(),
    expensesCents: Int.nullable(),
    netProfitCents: Int.nullable(),
    uncategorizedCount: Int.nullable(),
  }),
  /** The year to date from the periods of this year with figures; null when none have. */
  yearToDate: z
    .object({
      incomeCents: Int,
      expensesCents: Int,
      netProfitCents: Int,
      /** Expenses as a share of income to one decimal; null with no income. */
      expenseRatioPercent: z.number().nullable(),
    })
    .nullable(),
  /** The last twelve MONTH periods with figures, oldest first. */
  trend: z.array(
    z.object({ label: z.string(), month: z.string(), incomeCents: Int, expensesCents: Int }),
  ),
  upcomingReports: z.array(BookkeepingReportRow),
  /** Counts of what lives in the shared modules, with the engagementId to list them by. */
  shared: z.object({
    openTasks: Int,
    overdueTasks: Int,
    documents: Int,
    outstandingDocumentRequests: Int,
    notes: Int,
  }),
  recentActivity: z.array(BookkeepingActivity),
});
export type BookkeepingClientWorkspace = z.infer<typeof BookkeepingClientWorkspace>;

// ---------- Client requests ----------

export const AddBookkeepingClientRequest = z.strictObject({
  clientId: z.uuid(),
  plan: optionalText(80),
  /** SH9: a BOOKKEEPING service of Services & Pricing, by id; its name becomes the plan. */
  catalogServiceId: z.uuid().optional(),
  cadence: ReportCadence.optional(),
  cadenceMonths: z.number().int().min(1).max(24).nullable().optional(),
  assignedUserId: z.uuid().nullable().optional(),
  reviewerUserId: z.uuid().nullable().optional(),
});
export type AddBookkeepingClientRequest = z.input<typeof AddBookkeepingClientRequest>;

export const UpdateBookkeepingClientRequest = z
  .strictObject({
    // Owner and Admin:
    cadence: ReportCadence.optional(),
    cadenceMonths: z.number().int().min(1).max(24).nullable().optional(),
    closeTargetDay: z.number().int().min(1).max(28).nullable().optional(),
    reviewerUserId: z.uuid().nullable().optional(),
    nextReportDueOn: CalendarDate.nullable().optional(),
    reportSchedule: z.array(ReportScheduleItem).max(30).nullable().optional(),
    documentChecklist: z.array(DocumentChecklistItem).max(50).nullable().optional(),
    // Staff too:
    /** Review 2 (RP03): where this client's P&L comes from; the two are never blended. */
    pnlSource: BookkeepingPnlSource.optional(),
    portalDefaults: PortalDefaults.optional(),
    alerts: BookkeepingAlerts.optional(),
    categorizationRules: z.array(CategorizationRule).max(200).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one field');
export type UpdateBookkeepingClientRequest = z.input<typeof UpdateBookkeepingClientRequest>;

/** `AUTOMATIC` hands the status back to the rules; anything else is set by hand. */
export const BookkeepingStatusRequest = z.strictObject({
  status: z.union([BookkeepingStatus, z.literal('AUTOMATIC')]),
  reason: optionalText(300),
});
export type BookkeepingStatusRequest = z.input<typeof BookkeepingStatusRequest>;

export const BookkeepingPauseRequest = z.strictObject({ reason: text(500) });
export type BookkeepingPauseRequest = z.input<typeof BookkeepingPauseRequest>;

export const BookkeepingReasonRequest = z.strictObject({ reason: optionalText(500) });
export type BookkeepingReasonRequest = z.input<typeof BookkeepingReasonRequest>;

export const BookkeepingAssignRequest = z.strictObject({ assignedUserId: z.uuid().nullable() });
export type BookkeepingAssignRequest = z.input<typeof BookkeepingAssignRequest>;

export const LogBookkeepingActivityRequest = z.strictObject({
  kind: z.enum(['NOTE', 'CONTACT', 'OTHER']).optional().default('NOTE'),
  summary: text(300),
});
export type LogBookkeepingActivityRequest = z.input<typeof LogBookkeepingActivityRequest>;

export const BookkeepingActivityList = z.object({
  items: z.array(BookkeepingActivity),
  ...Page,
});
export type BookkeepingActivityList = z.infer<typeof BookkeepingActivityList>;

/** What a request to sync did: the runs are finished by the integration worker, never here. */
export const BookkeepingSyncQueued = z.object({
  queued: Int,
  requestedAt: DateTime,
});
export type BookkeepingSyncQueued = z.infer<typeof BookkeepingSyncQueued>;

export const BookkeepingStatusRefreshed = z.object({ checked: Int, changed: Int });
export type BookkeepingStatusRefreshed = z.infer<typeof BookkeepingStatusRefreshed>;

// ---------- Connections and accounts ----------

export const BookkeepingConnectionList = z.object({ items: z.array(BookkeepingConnection) });
export type BookkeepingConnectionList = z.infer<typeof BookkeepingConnectionList>;

/**
 * Maps a provider's company to this client. The provider's own sign-in (and the token it
 * returns) happens outside this API and is kept in the secret store; no token comes through here.
 */
export const ConnectBookkeepingRequest = z.strictObject({
  provider: BookkeepingProviderKey,
  /** The company's id at the provider (a realm id, an organisation id). */
  providerCompany: text(120),
  companyName: optionalText(200),
});
export type ConnectBookkeepingRequest = z.input<typeof ConnectBookkeepingRequest>;

export const UpdateBookkeepingConnectionRequest = z.strictObject({
  companyName: optionalText(200),
});
export type UpdateBookkeepingConnectionRequest = z.input<typeof UpdateBookkeepingConnectionRequest>;

export const BookkeepingSyncRun = z.object({
  id: z.uuid(),
  trigger: SyncTrigger,
  outcome: SyncOutcome,
  startedAt: DateTime,
  finishedAt: DateTime.nullable(),
  errorCode: z.string().nullable(),
  message: z.string().nullable(),
  counts: z.record(z.string(), z.number()),
  requestedBy: MemberRef.nullable(),
});
export type BookkeepingSyncRun = z.infer<typeof BookkeepingSyncRun>;

export const BookkeepingSyncRunList = z.object({ items: z.array(BookkeepingSyncRun), ...Page });
export type BookkeepingSyncRunList = z.infer<typeof BookkeepingSyncRunList>;

export const BookkeepingAccountList = z.object({ items: z.array(BookkeepingAccount) });
export type BookkeepingAccountList = z.infer<typeof BookkeepingAccountList>;

const Mask = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z]{2,4}$/, 'Use the last 2 to 4 characters');

/** An account added by hand; connected accounts come from their provider's sync. */
export const AddBookkeepingAccountRequest = z
  .strictObject({
    name: text(120),
    type: BookkeepingAccountType,
    institution: optionalText(120),
    mask: Mask.nullable().optional(),
    balanceCents: Cents.nullable().optional(),
    balanceAsOf: DateTime.nullable().optional(),
    reconcile: z.boolean().optional().default(true),
  })
  .refine((b) => (b.balanceCents === undefined || b.balanceCents === null) === !b.balanceAsOf, {
    message: 'A balance needs its date, and a date its balance',
    path: ['balanceAsOf'],
  });
export type AddBookkeepingAccountRequest = z.input<typeof AddBookkeepingAccountRequest>;

export const UpdateBookkeepingAccountRequest = z
  .strictObject({
    name: text(120).optional(),
    institution: optionalText(120),
    mask: Mask.nullable().optional(),
    balanceCents: Cents.nullable().optional(),
    balanceAsOf: DateTime.nullable().optional(),
    reconcile: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one field')
  .refine((b) => b.balanceAsOf === undefined || b.balanceCents !== undefined, {
    message: 'Send the balance with its date',
    path: ['balanceAsOf'],
  });
export type UpdateBookkeepingAccountRequest = z.input<typeof UpdateBookkeepingAccountRequest>;

// ---------- Periods and the close ----------

export const BookkeepingPeriodsQuery = z.strictObject({
  status: BookkeepingPeriodStatus.optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  ...pageQuery(24),
});
export type BookkeepingPeriodsQuery = z.input<typeof BookkeepingPeriodsQuery>;

export const BookkeepingPeriodList = z.object({
  items: z.array(BookkeepingPeriodSummary),
  ...Page,
});
export type BookkeepingPeriodList = z.infer<typeof BookkeepingPeriodList>;

/** A start and end day, a kind and, for CUSTOM, a label; the others are named from the dates. */
export const CreateBookkeepingPeriodRequest = z
  .strictObject({
    kind: BookkeepingPeriodKind.optional().default('MONTH'),
    periodStart: CalendarDate,
    periodEnd: CalendarDate,
    label: optionalText(60),
    closeByOn: CalendarDate.nullable().optional(),
  })
  .refine((b) => b.periodEnd >= b.periodStart, {
    message: 'The period cannot end before it starts',
    path: ['periodEnd'],
  })
  .refine((b) => b.kind !== 'CUSTOM' || !!b.label, {
    message: 'Name a custom period',
    path: ['label'],
  });
export type CreateBookkeepingPeriodRequest = z.input<typeof CreateBookkeepingPeriodRequest>;

const PeriodCents = z.number().int('Use whole cents').min(0).max(100_000_000_000_000);

/**
 * Figures are entered by hand (figuresSource MANUAL). Income and expenses always come together:
 * send both, or one when the other is already known; null clears both.
 */
export const UpdateBookkeepingPeriodRequest = z
  .strictObject({
    closeByOn: CalendarDate.nullable().optional(),
    incomeCents: PeriodCents.nullable().optional(),
    expensesCents: PeriodCents.nullable().optional(),
    uncategorizedCount: z.number().int().min(0).max(10_000_000).nullable().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one field');
export type UpdateBookkeepingPeriodRequest = z.input<typeof UpdateBookkeepingPeriodRequest>;

export const BookkeepingCloseItem = z.object({
  id: z.uuid(),
  itemKey: z.string(),
  label: z.string(),
  required: z.boolean(),
  position: Int,
  completed: z.boolean(),
  completedAt: DateTime.nullable(),
  completedBy: MemberRef.nullable(),
  note: z.string().nullable(),
});
export type BookkeepingCloseItem = z.infer<typeof BookkeepingCloseItem>;

export const BookkeepingReconciliation = z.object({
  id: z.uuid(),
  periodId: z.uuid(),
  account: z.object({
    id: z.uuid(),
    name: z.string(),
    type: BookkeepingAccountType,
    mask: z.string().nullable(),
  }),
  statementStart: CalendarDate,
  statementEnd: CalendarDate,
  beginningBalanceCents: Int,
  endingBalanceCents: Int,
  clearedBalanceCents: Int,
  clearedCount: Int,
  /** Ending less cleared; zero when the account is reconciled. */
  differenceCents: Int,
  toleranceCents: Int,
  /** The difference is within the tolerance: the reconciliation may be approved. */
  withinTolerance: z.boolean(),
  exceptionsCount: Int,
  statementDocumentId: z.uuid().nullable(),
  status: ReconciliationStatus,
  readyForReviewAt: DateTime.nullable(),
  approvedAt: DateTime.nullable(),
  approvedBy: MemberRef.nullable(),
  reopenedAt: DateTime.nullable(),
  reopenReason: z.string().nullable(),
  /**
   * Review 2 (R01, Octavia): the note on the difference for this account and period, who wrote it
   * and when, shown to the reviewer. It never waives the zero difference or the statement.
   */
  discrepancyNote: z
    .object({ text: z.string(), by: MemberRef.nullable(), at: DateTime })
    .nullable()
    .default(null),
  /** Review 3 (Flow-N4): who reviews it (see SetBookkeepingReviewRequest). */
  reviewRouting: ReviewRouting.nullable().default(null),
  reviewer: MemberRef.nullable().default(null),
  updatedAt: DateTime,
});
export type BookkeepingReconciliation = z.infer<typeof BookkeepingReconciliation>;

export const BookkeepingPeriod = BookkeepingPeriodSummary.extend({
  bookkeepingClientId: z.uuid(),
  client: BookkeepingClientRef,
  readyForReviewAt: DateTime.nullable(),
  readyForReviewBy: MemberRef.nullable(),
  approvedAt: DateTime.nullable(),
  approvedBy: MemberRef.nullable(),
  closedAt: DateTime.nullable(),
  closedBy: MemberRef.nullable(),
  reopenedAt: DateTime.nullable(),
  reopenedBy: MemberRef.nullable(),
  reopenReason: z.string().nullable(),
  /**
   * Review 3 (Flow-N4): set while a period sent back from review is being worked again: who sent
   * it back, when, and why. Null once it goes for review again.
   */
  sentBack: z
    .object({ by: MemberRef.nullable(), at: DateTime, reason: z.string() })
    .nullable()
    .default(null),
  /** The period's checklist, in order. */
  closeItems: z.array(BookkeepingCloseItem),
  reconciliations: z.array(BookkeepingReconciliation),
  /** Accounts marked reconcile with no reconciliation in this period yet. */
  accountsWithoutReconciliation: z.array(z.object({ id: z.uuid(), name: z.string() })),
  reports: z.array(BookkeepingReportRow),
});
export type BookkeepingPeriod = z.infer<typeof BookkeepingPeriod>;

export const UpdateBookkeepingCloseItemRequest = z
  .strictObject({
    completed: z.boolean().optional(),
    note: optionalText(500),
  })
  .refine((b) => b.completed !== undefined || b.note !== undefined, 'Send at least one field');
export type UpdateBookkeepingCloseItemRequest = z.input<typeof UpdateBookkeepingCloseItemRequest>;

export const BookkeepingReopenRequest = z.strictObject({ reason: text(500) });
export type BookkeepingReopenRequest = z.input<typeof BookkeepingReopenRequest>;

/**
 * Review 3 (Flow-N4): sending a report back needs its reason (Octavia: "return with reason"). The
 * reason is the reviewer's own and never overwrites the preparer's note.
 */
export const BookkeepingSendBackRequest = z.strictObject({
  note: text(1000, 'many', 'Say why the report goes back'),
});
export type BookkeepingSendBackRequest = z.input<typeof BookkeepingSendBackRequest>;

/** Review 3 (Flow-N4): a period sent back from review needs its reason too. */
export const SendBookkeepingPeriodBackRequest = z.strictObject({
  reason: text(500, 'many', 'Say why the period goes back'),
});
export type SendBookkeepingPeriodBackRequest = z.input<typeof SendBookkeepingPeriodBackRequest>;

// ---------- Reconciliations ----------

export const BookkeepingReconciliationList = z.object({
  items: z.array(BookkeepingReconciliation),
});
export type BookkeepingReconciliationList = z.infer<typeof BookkeepingReconciliationList>;

export const CreateBookkeepingReconciliationRequest = z
  .strictObject({
    accountId: z.uuid(),
    statementStart: CalendarDate,
    statementEnd: CalendarDate,
    beginningBalanceCents: Cents,
    endingBalanceCents: Cents,
    clearedBalanceCents: Cents.optional(),
    clearedCount: z.number().int().min(0).max(10_000_000).optional(),
    exceptionsCount: z.number().int().min(0).max(10_000_000).optional(),
    statementDocumentId: z.uuid().nullable().optional(),
  })
  .refine((b) => b.statementEnd >= b.statementStart, {
    message: 'The statement cannot end before it starts',
    path: ['statementEnd'],
  });
export type CreateBookkeepingReconciliationRequest = z.input<
  typeof CreateBookkeepingReconciliationRequest
>;

/** Save progress: whatever is sent changes; the difference is worked out, never sent. */
export const UpdateBookkeepingReconciliationRequest = z
  .strictObject({
    statementStart: CalendarDate.optional(),
    statementEnd: CalendarDate.optional(),
    beginningBalanceCents: Cents.optional(),
    endingBalanceCents: Cents.optional(),
    clearedBalanceCents: Cents.optional(),
    clearedCount: z.number().int().min(0).max(10_000_000).optional(),
    exceptionsCount: z.number().int().min(0).max(10_000_000).optional(),
    statementDocumentId: z.uuid().nullable().optional(),
    /** Review 2 (R01): the note on the difference; null clears it. */
    discrepancyNote: optionalText(2_000, 'many'),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one field');
export type UpdateBookkeepingReconciliationRequest = z.input<
  typeof UpdateBookkeepingReconciliationRequest
>;

// ---------- Reports ----------

export const BookkeepingReportsQuery = z.strictObject({
  status: ReportReviewStatus.optional(),
  reportType: BookkeepingReportType.optional(),
  bookkeepingClientId: z.uuid().optional(),
  periodId: z.uuid().optional(),
  dueFrom: CalendarDate.optional(),
  dueTo: CalendarDate.optional(),
  /** Not delivered yet and due within the firm's upcoming window (the Upcoming Reports tab). */
  upcoming: z.enum(['true', 'false']).optional(),
  overdue: z.enum(['true', 'false']).optional(),
  search: SearchText.optional(),
  ...pageQuery(25),
});
export type BookkeepingReportsQuery = z.input<typeof BookkeepingReportsQuery>;

export const BookkeepingReportPage = z.object({ items: z.array(BookkeepingReportRow), ...Page });
export type BookkeepingReportPage = z.infer<typeof BookkeepingReportPage>;

export const AddBookkeepingReportRequest = z
  .strictObject({
    reportType: BookkeepingReportType,
    customName: optionalText(120),
    periodLabel: text(60),
    periodId: z.uuid().nullable().optional(),
    basis: AccountingBasis.nullable().optional(),
    dueOn: CalendarDate.nullable().optional(),
    /**
     * Review 3 (Flow-N3): who reviews it, chosen when it is set up, with the rules of
     * SetBookkeepingReviewRequest. Left out: the client's reviewer, or no review without one.
     */
    reviewRouting: ReviewRouting.optional(),
    reviewerUserId: z.uuid().nullable().optional(),
  })
  .refine((b) => (b.reportType === 'CUSTOM') === !!b.customName, {
    message: 'Only a custom report has a name of its own, and it needs one',
    path: ['customName'],
  })
  .refine(
    (b) =>
      b.reviewRouting === undefined
        ? b.reviewerUserId === undefined
        : (b.reviewRouting === 'ASSIGNED') === (b.reviewerUserId != null),
    {
      message: 'Choose a reviewer for an assigned review, and none otherwise',
      path: ['reviewerUserId'],
    },
  );
export type AddBookkeepingReportRequest = z.input<typeof AddBookkeepingReportRequest>;

export const UpdateBookkeepingReportRequest = z
  .strictObject({
    dueOn: CalendarDate.nullable().optional(),
    basis: AccountingBasis.nullable().optional(),
    /** Review 3 (Flow-N4): the preparer's own note for the reviewer. */
    preparerNote: optionalText(1000, 'many'),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one field');
export type UpdateBookkeepingReportRequest = z.input<typeof UpdateBookkeepingReportRequest>;

/**
 * Review 3 (Flow-N4): who reviews a report or reconciliation, chosen before it is sent for review.
 * PUT .../reports/{id}/review and .../reconciliations/{id}/review.
 * - ASSIGNED: an active, joined member whose role may review (not Read Only or Client Support), who
 *   is not the preparer and who can open the client's work: an Owner or Admin, or the member the
 *   client is assigned to. That reviewer, or an Owner or Admin, approves or sends it back.
 * - SELF: the preparer approves their own work. Owner and Admin only.
 * - NONE: no review step: sending it for review approves it. Owner and Admin only (the preparer and
 *   a report's sender alike), audited as approved too.
 * 403 FORBIDDEN for SELF or NONE from Staff; 409 REVIEWER_IS_PREPARER (also when Staff work is
 * sent with SELF or NONE); 409 NOT_A_MEMBER for a reviewer who is not an active member;
 * 409 CLIENT_NOT_ASSIGNED for a reviewer who can't open the client's work (checked again when it
 * is sent for review); 409 REPORT_STATE / RECON_STATE once it is in review or approved.
 */
export const SetBookkeepingReviewRequest = z
  .strictObject({
    reviewRouting: ReviewRouting,
    reviewerUserId: z.uuid().nullable(),
  })
  .refine((b) => (b.reviewRouting === 'ASSIGNED') === (b.reviewerUserId !== null), {
    message: 'Choose a reviewer for an assigned review, and none otherwise',
    path: ['reviewerUserId'],
  });
export type SetBookkeepingReviewRequest = z.input<typeof SetBookkeepingReviewRequest>;

/**
 * GET /business/bookkeeping/reviewers: the members Choose Reviewer offers, by name. Active, joined
 * members except Read Only and Client Support (view-only on Bookkeeping), the same rule the
 * reviewer endpoints and the client's reviewer check (409 NOT_A_MEMBER otherwise). With
 * `clientId` (a bookkeeping client), only those who can open that client's work: Owners, Admins
 * and the member the client is assigned to. Any member reads it.
 */
export const BookkeepingReviewersQuery = z.object({ clientId: z.uuid().optional() });
export type BookkeepingReviewersQuery = z.input<typeof BookkeepingReviewersQuery>;

export const BookkeepingReviewerList = z.object({ items: z.array(MemberRef) });
export type BookkeepingReviewerList = z.infer<typeof BookkeepingReviewerList>;

/** Delivery links the published engagement report the client sees (`api.workspaces` reports). */
export const DeliverBookkeepingReportRequest = z.strictObject({ engagementReportId: z.uuid() });
export type DeliverBookkeepingReportRequest = z.input<typeof DeliverBookkeepingReportRequest>;
