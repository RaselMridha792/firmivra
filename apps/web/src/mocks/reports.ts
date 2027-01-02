import {
  ApiRequestError,
  BookkeepingStatus,
  BookkeepingSyncStatus,
  ClientStatus,
  CommunicationChannel,
  ComplianceDisplayStatus,
  CancelReportRunRequest,
  CreateReportScheduleRequest,
  DeadlineType,
  DuplicateSavedReportRequest,
  EngagementStatus,
  ExportReportRequest,
  PayrollRunStatus,
  RecentReportsQuery,
  ReportLookupQuery,
  ReportsDashboardQuery,
  RunReportRequest,
  SaveReportRequest,
  SaveReportSettingsRequest,
  SavedReportsQuery,
  ReportRecipientsQuery,
  ReportRunHistoryQuery,
  ReportSchedulesQuery,
  ReportVersionsQuery,
  RestoreReportVersionRequest,
  UpdateReportScheduleRequest,
  UpdateSavedReportRequest,
  describeSchedule,
  reportRunOutcome,
  reportRunReason,
  nextRun,
  parseInput,
  type RecentReportRow,
  type ReportCatalogItem,
  type ReportChart,
  type ReportDataSource,
  type ReportDefinitionView,
  type ReportField,
  type ReportInsight,
  type ReportKpi,
  type ReportRange,
  type ReportRecipient,
  type ReportResult,
  type ReportRowLink,
  type ReportRunHistoryRow,
  type ReportRunStatusView,
  type ReportVersionDetail,
  type ReportScheduleDetail,
  type ReportSettingsView,
  type ReportsClient,
  type SavedReportDetail,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { mockMe } from './appointments';
import { displayStatusOf, seedDeadlines } from './compliance-base';
import { teamFixtures } from './team';

/**
 * Mock data for `api.reports` (R55 contract, Reports). Synthetic firms only, dated around today.
 * One small engine runs every report: nine data sources of made-up rows, the contract's
 * definition (columns, filters, grouping, sort, totals, comparison) and one result shape, so the
 * cards, charts and tables reconcile as the contract says. Nothing is ever sent or written: an
 * export only answers a ready run. `empty: true` (NEXT_PUBLIC_API_MOCK_EMPTY=reports) starts with
 * no source rows, so every card is 0 or N/A and no insight is made up.
 */
type MockRole = 'OWNER' | 'ADMIN' | 'STAFF';
interface Options {
  role?: MockRole;
  empty?: boolean;
}
type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
type Category = ReportCatalogItem['category'];
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const copy = <T>(v: T): T => structuredClone(v);
const nowIso = () => new Date().toISOString();
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const uuid = (block: string, n: number) =>
  `0199c0f0-${block}-7000-8000-${String(n).padStart(12, '0')}`;
const CATEGORY_LABEL: Record<Category, string> = {
  FINANCIAL: 'Financial Reports',
  CLIENT: 'Client Reports',
  TAX: 'Tax Reports',
  BOOKKEEPING: 'Bookkeeping Reports',
  PAYROLL: 'Payroll Reports',
  LEADS: 'Lead Reports',
  COMMUNICATIONS: 'Communications Reports',
  TEAM_PRODUCTIVITY: 'Team Productivity',
  ADVISORY: 'Advisory Reports',
};
const PRESET_LABEL: Record<string, string> = {
  today: 'Today',
  last_7_days: 'Last 7 Days',
  last_30_days: 'Last 30 Days',
  this_month: 'This Month',
  last_month: 'Last Month',
  this_quarter: 'This Quarter',
  last_quarter: 'Last Quarter',
  this_year: 'This Year',
  last_year: 'Last Year',
};

const fld = (
  key: string,
  label: string,
  type: ReportField['type'],
  more: Partial<ReportField> = {},
): ReportField => ({
  key,
  label,
  type,
  options: [],
  groupable: type === 'TEXT' || type === 'STATUS',
  sortable: true,
  filterable: true,
  aggregatable: type === 'MONEY' || type === 'NUMBER',
  locked: false,
  sensitive: false,
  ...more,
});
const opts = (...v: string[]) => v.map((x) => ({ value: x, label: x }));

interface SourceDef {
  meta: ReportDataSource;
  /** The numeric field the main chart sums (or null: count rows). */
  metric: string | null;
  breakdown: string;
  countLabel: string;
  kpis: {
    key: string;
    label: string;
    type: ReportField['type'];
    of: (rows: Row[]) => number | null;
    definition: string;
  }[];
}

const SERVICES = [
  'Tax Preparation',
  'Bookkeeping',
  'Payroll',
  'Advisory & Consulting',
  'Other Services',
];
const NAMES = [
  'Anderson LLC',
  'Brown Consulting',
  'Carter Group',
  'Davis Holdings',
  'Evans Enterprises',
  'Foster Solutions',
  'Green Tech',
  'Harris Retail',
  'Jackson & Co',
  'King Properties',
  'Lopez Bakery',
  'Martin Dental',
];
const STAFF = ['Alex Rivera', 'Sam Staff', 'Mock User', 'Dana Cole'];

/** As the API's receivables source (sources.ts): aged from the due date, never the invoice date. */
const AGING_BUCKETS = ['Current', '1-30 days', '31-60 days', '61-90 days', '91+ days'];
const daysPastDue = (dueOn: string, today: string) =>
  dueOn < today ? Math.round((Date.parse(today) - Date.parse(dueOn)) / DAY) : 0;
const agingBucketOf = (days: number) =>
  AGING_BUCKETS[days === 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4]!;
const AGING_BASIS =
  'All unpaid balances as of today, aged from each invoice’s due date. Not yet due, or with no due date, is Current.';

const TASK_AGE_BASIS =
  'Task Age is whole days from the day a task is created: to today while it is open, or to the day it is completed. A reopened task counts from its creation again; a canceled task has no age.';

const STAGES: string[] = [...ClientStatus.options, 'ARCHIVED'];
const CLIENT_BASIS: Record<string, string> = {
  client_retention:
    'Clients who joined in the range, by the month they joined: Client Since, or the day they were added when it is blank. Retained means still a client today: not archived and not Inactive. Archived clients are counted as left.',
  client_lifecycle:
    'Every client as of today, archived ones too. The stage is the client’s own status today, or Archived. It is not limited to a date range.',
  client_services:
    'Clients who have each service as of today. A client with two services counts once in each, so the total can be more than your number of clients. Archived clients are left out.',
};
const PAYROLL_BASIS =
  'Pay runs by pay date. Amounts are the confirmed figures of submitted runs only: a run not confirmed yet has none.';
const CAMPAIGN_BASIS: Record<string, string> = {
  delivered: 'Delivered counts only the deliveries the channel confirmed.',
  opened: 'Opened is blank when the channel reported none.',
  clicked: 'Clicked is blank when the channel reported none.',
};
/** R03: as the API's connections.ts, by the firm's own connections. */
const CONNECTIONS: Partial<Record<Category, { connected: boolean; message: string }>> = {
  BOOKKEEPING: {
    connected: false,
    message:
      'No client’s accounting software is connected yet, so there is no sync to report. Statuses and report dates are the firm’s own. Connect it on the client’s Bookkeeping page.',
  },
  PAYROLL: {
    connected: false,
    message:
      'No payroll provider is connected yet. Pay runs your firm prepares still show here. Connect a provider in Integrations.',
  },
  COMMUNICATIONS: { connected: true, message: 'An email or text channel is connected.' },
};

const DEADLINE_BASIS =
  'Deadlines as of today. Status and days left are by the effective due date: the extended date when an extension was filed, otherwise the due date (an official date on a weekend or holiday moves to the next business day).';
const OPEN_DEADLINES = ['OVERDUE', 'DUE_SOON', 'UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'];

function buildRows(empty: boolean) {
  const rows: Record<string, Row[]> = {
    invoices_payments: [],
    receivables: [],
    payments_received: [],
    clients: [],
    client_retention: [],
    client_lifecycle: [],
    client_services: [],
    returns: [],
    bookkeeping_clients: [],
    payroll_runs: [],
    leads: [],
    campaigns: [],
    team: [],
    team_members: [],
    tasks: [],
    compliance_deadlines: [],
    advisory: [],
    tax_plans: [],
  };
  if (empty) return rows;
  const today = Date.now();
  const at = (daysAgo: number) => iso(new Date(today - daysAgo * DAY));
  for (let i = 0; i < 72; i += 1) {
    const amount = (300 + ((i * 137) % 1800)) * 100;
    const state = i % 7;
    const paid = state === 5 ? Math.round(amount / 2) : state === 6 || state === 4 ? 0 : amount;
    // Net 14 and Net 30 in turn, so some unpaid invoices are not due yet.
    const dueDate = at(Math.round(i * 4.1) - (i % 2 ? 14 : 30));
    rows.invoices_payments!.push({
      invoiceNumber: `INV-${1001 + i}`,
      clientName: NAMES[i % NAMES.length]!,
      serviceCategory: SERVICES[i % SERVICES.length]!,
      invoiceDate: at(Math.round(i * 4.1)),
      dueDate,
      amount,
      amountPaid: paid,
      balanceDue: amount - paid,
      paymentStatus:
        paid === amount ? 'Paid' : paid === 0 ? (state === 6 ? 'Unpaid' : 'Overdue') : 'Partial',
    });
    if (paid < amount) {
      const days = daysPastDue(dueDate, iso(new Date(today)));
      const discount = i % 5 === 0 ? 5_000 : 0;
      rows.receivables!.push({
        number: `INV-${1001 + i}`,
        client: NAMES[i % NAMES.length]!,
        agingBucket: agingBucketOf(days),
        // As billed, before the discount; `total` already has it off, so it counts once.
        originalTotal: amount + discount,
        discount,
        balanceDue: amount - paid,
        total: amount,
        paid,
        dueOn: dueDate,
        daysOverdue: days || null,
        issuedOn: at(Math.round(i * 4.1)),
        assignedTo: STAFF[i % STAFF.length]!,
      });
    }
    // IP-F22: the payment of that invoice, Stripe's (card, ACH) or recorded by hand (cash, check).
    if (paid > 0) {
      const method = (['Card', 'ACH', 'Cash', 'Check'] as const)[i % 4]!;
      rows.payments_received!.push({
        invoice: `INV-${1001 + i}`,
        client: NAMES[i % NAMES.length]!,
        service: SERVICES[i % SERVICES.length]!,
        status: 'SUCCEEDED',
        amount: paid,
        tip: 0,
        method,
        processor: method === 'Card' || method === 'ACH' ? 'STRIPE' : 'MANUAL',
        paidOn: at(Math.round(i * 4.1)),
      });
    }
  }
  for (let i = 0; i < 25; i += 1) {
    rows.clients!.push({
      clientName: `${NAMES[i % NAMES.length]} ${i < 12 ? '' : i}`.trim(),
      clientType: i % 3 === 0 ? 'Individual' : 'Business',
      status: i % 9 === 0 ? 'Inactive' : i < 10 ? 'New' : 'Active',
      createdAt: at(i * 7),
      assignedTo: STAFF[i % STAFF.length]!,
      services: 1 + (i % 3),
    });
    // R04, Item 11: the same clients by when they joined, their stage and their services.
    const client = `${NAMES[i % NAMES.length]} ${i < 12 ? '' : i}`.trim();
    const joinedOn = at(i * 11);
    const stage =
      i % 9 === 4
        ? 'ARCHIVED'
        : i % 9 === 0
          ? 'INACTIVE'
          : i < 4
            ? 'NEW'
            : i % 5
              ? 'ACTIVE'
              : 'ON_HOLD';
    const kept = stage !== 'ARCHIVED' && stage !== 'INACTIVE';
    const life = {
      client,
      cohort: joinedOn.slice(0, 7),
      joinedOn,
      stage,
      stageSince: at(i * 5),
      assignedTo: STAFF[i % STAFF.length]!,
      retained: kept ? 1 : 0,
      left: kept ? 0 : 1,
      retentionRate: null,
    };
    rows.client_retention!.push(life);
    rows.client_lifecycle!.push(life);
    if (stage !== 'ARCHIVED')
      for (let s = 0; s <= i % 3; s += 1)
        rows.client_services!.push({
          client,
          service: SERVICES[(i + s) % SERVICES.length]!,
          serviceStatus: i % 6 === 5 ? 'COMPLETED' : 'ACTIVE',
          addedOn: joinedOn,
          assignedTo: STAFF[i % STAFF.length]!,
        });
  }
  const ST = ['Filed', 'Accepted', 'Pending', 'Rejected'];
  for (let i = 0; i < 40; i += 1) {
    rows.returns!.push({
      clientName: NAMES[i % NAMES.length]!,
      taxYear: 2025,
      formType: i % 3 ? '1040' : '1120-S',
      status: ST[(i * 5) % 4 === 3 && i % 5 ? 3 : i % 3]!,
      filedDate: at(i * 6),
      refund: ((i * 211) % 4000) * 100,
    });
  }
  // R03: no accounting software is connected, but the firm's own bookkeeping clients still show;
  // no payroll provider and no runs; an email channel, whose campaigns show what it reported.
  for (let i = 0; i < 4; i += 1)
    rows.bookkeeping_clients!.push({
      client: NAMES[i]!,
      status: (['ON_TRACK', 'NEEDS_ATTENTION', 'MISSING_DOCUMENTS', 'ON_TRACK'] as const)[i]!,
      software: 'Not connected',
      syncStatus: 'NOT_CONNECTED',
      lastSyncOn: null,
      nextReportDueOn: at(-7 * (i + 1)),
      assignedTo: STAFF[i]!,
    });
  for (let i = 0; i < 4; i += 1)
    rows.campaigns!.push({
      campaign: ['Year-end checklist', 'Office hours', 'Document reminder', 'Welcome'][i]!,
      channel: i === 1 ? 'ANNOUNCEMENT' : 'EMAIL',
      sentOn: at(i * 9),
      sent: 40 - i * 6,
      delivered: 38 - i * 6,
      failed: 2,
      opened: i === 1 ? 17 : null,
      clicked: null,
    });
  const SRC = ['Website', 'Referral', 'Social Media', 'Event', 'Google Ads'];
  for (let i = 0; i < 60; i += 1) {
    rows.leads!.push({
      leadName: `Lead ${i + 1}`,
      source: SRC[(i * 3) % 5]!,
      status: ['New', 'Contacted', 'Appointment', 'Converted'][i % 4]!,
      createdAt: at(i * 3),
      value: (500 + (i % 7) * 300) * 100,
    });
  }
  // SM3: the team as it stands (the API's Staff & Team source).
  STAFF.forEach((s, i) =>
    rows.team_members!.push({
      name: s,
      role: ['ADMIN', 'STAFF', 'OWNER', 'STAFF'][i]!,
      status: i === 3 ? 'LOCKED' : 'ACTIVE',
      jobTitle: ['Senior Accountant', 'Bookkeeper', 'Owner', 'Tax Preparer'][i]!,
      joinedOn: at(400 + i * 90),
      clients: 3 + i * 2,
      openTasks: 4 + i,
      overdueTasks: i % 2,
      completedTasks: 40 + i * 17,
    }),
  );
  STAFF.forEach((s, i) =>
    rows.team!.push({
      staffName: s,
      tasksCompleted: 40 + i * 17,
      workload: 60 + i * 9,
      hours: 120 + i * 11,
      date: at(i * 10),
    }),
  );
  // The Compliance mock's own deadlines, as the API's compliance_deadlines source.
  for (const d of seedDeadlines().filter((x) => !x.archived)) {
    const status = displayStatusOf(d, 14);
    const due = d.effectiveDueOn;
    rows.compliance_deadlines!.push({
      id: d.id,
      deadline: d.name,
      client: d.client.displayName,
      type: d.type,
      status,
      effectiveDue: due,
      daysLeft: OPEN_DEADLINES.includes(status)
        ? Math.round((Date.parse(due) - Date.parse(at(0))) / DAY)
        : null,
      dueOn: d.dueOn,
      extendedDueOn: d.extendedDueOn,
      completedOn: d.completedAt?.slice(0, 10) ?? null,
      agency: d.agency,
      priority: d.priority,
      assignedTo: d.assignedTo?.name ?? null,
    });
  }
  // As the API's tasks source: open, completed and canceled ones, with their age.
  for (let i = 0; i < 16; i += 1) {
    const status = (['OPEN', 'DONE', 'OPEN', 'CANCELLED'] as const)[i % 4]!;
    const created = i * 3;
    const took = Math.min(created, 2 + (i % 5));
    const dueIn = 10 - created;
    rows.tasks!.push({
      title: `${['Collect documents', 'Review return', 'Call client', 'Send reminder'][i % 4]} ${i + 1}`,
      client: NAMES[i % NAMES.length]!,
      status,
      priority: ['HIGH', 'MEDIUM', 'LOW'][i % 3]!,
      assignedTo: STAFF[i % STAFF.length]!,
      createdOn: at(created),
      dueOn: at(-dueIn),
      completedOn: status === 'DONE' ? at(created - took) : null,
      overdue: status === 'OPEN' && dueIn < 0,
      taskAge: status === 'OPEN' ? created : status === 'DONE' ? took : null,
    });
  }
  // Business Advisory Review 3 BA-02: the firm's business plans, as the API's advisory source,
  // with the client approval apart from finalizing.
  for (let i = 0; i < 12; i += 1) {
    const status =
      i === 9
        ? 'CHANGES_REQUESTED'
        : ['SENT', 'AWAITING_CLIENT_APPROVAL', 'DRAFT', 'IN_PROGRESS'][i % 4]!;
    const version = status === 'DRAFT' ? null : 1 + (i % 2);
    const approved = status === 'SENT' || status === 'IN_PROGRESS';
    rows.advisory!.push({
      client: NAMES[i % NAMES.length]!,
      plan: ['Growth Plan', 'Exit Plan', 'Cash Flow Plan'][i % 3]!,
      planType: ['Regular', 'Comprehensive'][i % 2]!,
      targetYear: new Date().getUTCFullYear(),
      status,
      version,
      clientApproval: approved
        ? 'APPROVED'
        : status === 'AWAITING_CLIENT_APPROVAL'
          ? 'PENDING_APPROVAL'
          : status === 'CHANGES_REQUESTED'
            ? status
            : 'NOT_REQUESTED',
      approvedVersion: approved ? version : null,
      advisor: STAFF[i % STAFF.length]!,
      openGoals: 2 + (i % 4),
      updatedOn: at(i * 9),
    });
  }
  // C18 (Tax Planning Review 2): the Tax Planning service area's plans, as the API's tax_plans.
  for (let i = 0; i < 8; i += 1) {
    rows.tax_plans!.push({
      client: NAMES[i % NAMES.length]!,
      plan: `${new Date().getUTCFullYear()} Tax Plan`,
      planYear: new Date().getUTCFullYear(),
      status: ['IN_PROGRESS', 'AWAITING_CLIENT', 'CLIENT_APPROVED', 'DRAFT'][i % 4]!,
      assignedTo: STAFF[i % STAFF.length]!,
      projectedSavings: (2000 + i * 750) * 100,
      updatedOn: at(i * 9),
    });
  }
  return rows;
}

const sum = (rows: Row[], key: string) =>
  rows.reduce((n, r) => n + (typeof r[key] === 'number' ? (r[key] as number) : 0), 0);
const pctOf = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
const distinct = (rows: Row[], key: string) => new Set(rows.map((r) => r[key])).size;

function sources(): Record<string, SourceDef> {
  const def = (
    key: string,
    category: Category,
    label: string,
    description: string,
    fields: ReportField[],
    defaultColumns: string[],
    dateField: string,
    metric: string | null,
    breakdown: string,
    countLabel: string,
    kpis: SourceDef['kpis'],
    extra: Partial<ReportDataSource> = {},
  ): SourceDef => ({
    meta: {
      key,
      category,
      label,
      description,
      fields,
      defaultColumns,
      dateField,
      supportsComparison: true,
      supportsTaxToggle: false,
      // As the API's sources: money and team data.
      restricted: category === 'FINANCIAL' || category === 'TEAM_PRODUCTIVITY',
      ...extra,
    },
    metric,
    breakdown,
    countLabel,
    kpis,
  });
  const m = (
    key: string,
    label: string,
    of: (r: Row[]) => number | null,
    type: ReportField['type'] = 'NUMBER',
    definition = '',
  ): SourceDef['kpis'][number] => ({ key, label, type, of, definition });
  const lifeFields = () => [
    fld('client', 'Client', 'TEXT', { locked: true, groupable: false }),
    fld('cohort', 'Joined Month', 'TEXT'),
    fld('joinedOn', 'Joined', 'DATE', { groupable: false }),
    fld('stage', 'Lifecycle Stage', 'STATUS', {
      options: opts(...STAGES),
    }),
    fld('stageSince', 'In Stage Since', 'DATE', { groupable: false }),
    fld('assignedTo', 'Assigned To', 'TEXT'),
    fld('retained', 'Retained', 'NUMBER'),
    fld('left', 'Left', 'NUMBER'),
    fld('retentionRate', 'Retention Rate', 'PERCENT', { sortable: false, filterable: false }),
  ];
  return {
    // IP-F22: as the API's payments_received source (sources.ts).
    payments_received: def(
      'payments_received',
      'FINANCIAL',
      'Payments',
      'Payments received, by day, method and client.',
      [
        fld('invoice', 'Invoice', 'TEXT', { locked: true, groupable: false }),
        fld('client', 'Client', 'TEXT'),
        fld('service', 'Service', 'TEXT'),
        fld('status', 'Status', 'STATUS', {
          options: opts('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'),
        }),
        // RP-F21: payments are collected, as the API labels them.
        fld('amount', 'Amount Collected', 'MONEY'),
        fld('tip', 'Tips Collected', 'MONEY'),
        fld('method', 'Payment Method', 'TEXT'),
        fld('processor', 'Processor', 'TEXT'),
        fld('paidOn', 'Paid Date', 'DATE', { groupable: false }),
        fld('refunds', 'Refunds', 'MONEY'),
        fld('fees', 'Processing Fees', 'MONEY'),
        fld('discounts', 'Discounts', 'MONEY'),
        fld('taxAllocation', 'Tax Allocation', 'MONEY'),
        fld('recognizedRevenue', 'Recognized Revenue', 'MONEY'),
      ],
      ['invoice', 'client', 'amount', 'method', 'paidOn'],
      'paidOn',
      'amount',
      'method',
      '# of Payments',
      [
        m(
          'count',
          'Total Payments',
          (r) => r.length,
          'NUMBER',
          'Rows of Payments in the range that match the filters.',
        ),
        m(
          'amount',
          'Total Amount Collected',
          (r) => sum(r, 'amount'),
          'MONEY',
          'Collected: payments received in the range, by paid date, including any tax they paid; tips are apart.',
        ),
      ],
    ),
    // R04: as the API's receivables source, the unpaid balances as of today.
    receivables: def(
      'receivables',
      'FINANCIAL',
      'Unpaid Invoices',
      'Open invoices with a balance due today, aged from their due date.',
      [
        fld('number', 'Invoice Number', 'TEXT', { locked: true, groupable: false }),
        fld('client', 'Client', 'TEXT'),
        fld('agingBucket', 'Aging Bucket', 'STATUS', { options: opts(...AGING_BUCKETS) }),
        fld('originalTotal', 'Original Invoice Total', 'MONEY'),
        fld('discount', 'Discount', 'MONEY'),
        fld('balanceDue', 'Balance Due', 'MONEY'),
        fld('total', 'Invoice Total', 'MONEY'),
        fld('paid', 'Amount Paid', 'MONEY'),
        fld('dueOn', 'Due Date', 'DATE', { groupable: false }),
        fld('daysOverdue', 'Days Overdue', 'NUMBER', { aggregatable: false }),
        fld('issuedOn', 'Invoice Date', 'DATE', { groupable: false }),
        fld('assignedTo', 'Assigned To', 'TEXT'),
      ],
      ['number', 'client', 'dueOn', 'agingBucket', 'total', 'paid', 'balanceDue'],
      'issuedOn',
      'balanceDue',
      'agingBucket',
      '# of Invoices',
      [
        m('count', 'Total Unpaid Invoices', (r) => r.length, 'NUMBER'),
        m(
          'balanceDue',
          'Total Balance Due',
          (r) => sum(r, 'balanceDue'),
          'MONEY',
          'Still owed today: the invoice total, tax included, less the payments received on it.',
        ),
        m('originalTotal', 'Original Invoice Total', (r) => sum(r, 'originalTotal'), 'MONEY'),
        m('discount', 'Total Discount', (r) => sum(r, 'discount'), 'MONEY'),
        m('total', 'Invoice Total', (r) => sum(r, 'total'), 'MONEY'),
        m('paid', 'Total Amount Paid', (r) => sum(r, 'paid'), 'MONEY'),
      ],
      { dateField: null, supportsComparison: false },
    ),
    invoices_payments: def(
      'invoices_payments',
      'FINANCIAL',
      'Invoices & Payments',
      'Invoices with what was paid and what is still due.',
      [
        fld('invoiceNumber', 'Invoice Number', 'TEXT', { locked: true, groupable: false }),
        fld('clientName', 'Client Name', 'TEXT'),
        fld('serviceCategory', 'Service Category', 'STATUS', { options: opts(...SERVICES) }),
        fld('invoiceDate', 'Invoice Date', 'DATE'),
        fld('dueDate', 'Due Date', 'DATE'),
        fld('amount', 'Amount', 'MONEY'),
        fld('amountPaid', 'Amount Paid', 'MONEY'),
        fld('balanceDue', 'Balance Due', 'MONEY'),
        fld('paymentStatus', 'Payment Status', 'STATUS', {
          options: opts('Paid', 'Partial', 'Unpaid', 'Overdue'),
        }),
        fld('refunds', 'Refunds', 'MONEY'),
        fld('fees', 'Processing Fees', 'MONEY'),
        fld('discounts', 'Discounts', 'MONEY'),
        fld('taxAllocation', 'Tax Allocation', 'MONEY'),
        fld('recognizedRevenue', 'Recognized Revenue', 'MONEY'),
      ],
      [
        'clientName',
        'invoiceNumber',
        'invoiceDate',
        'serviceCategory',
        'amount',
        'amountPaid',
        'balanceDue',
        'paymentStatus',
      ],
      'invoiceDate',
      'amountPaid',
      'serviceCategory',
      '# of Invoices',
      [
        m(
          'total-revenue',
          'Total Revenue',
          (r) => sum(r, 'amountPaid'),
          'MONEY',
          'Money collected on invoices dated in the range.',
        ),
        m(
          'total-payments',
          'Total Payments',
          (r) => sum(r, 'amountPaid'),
          'MONEY',
          'Payments received.',
        ),
        m(
          'outstanding',
          'Outstanding Invoices',
          (r) => sum(r, 'balanceDue'),
          'MONEY',
          'Balance still due.',
        ),
        m(
          'total-clients',
          'Total Clients',
          (r) => distinct(r, 'clientName'),
          'NUMBER',
          'Clients invoiced in the range.',
        ),
      ],
      { supportsTaxToggle: true },
    ),
    clients: def(
      'clients',
      'CLIENT',
      'Clients',
      'Client records and when they joined.',
      [
        fld('clientName', 'Client Name', 'TEXT', { locked: true, groupable: false }),
        fld('clientType', 'Client Type', 'STATUS', { options: opts('Individual', 'Business') }),
        fld('status', 'Status', 'STATUS', { options: opts('New', 'Active', 'Inactive') }),
        fld('createdAt', 'Client Since', 'DATE'),
        fld('assignedTo', 'Assigned To', 'STATUS', { options: opts(...STAFF) }),
        fld('services', 'Services', 'NUMBER'),
      ],
      ['clientName', 'clientType', 'status', 'createdAt', 'assignedTo'],
      'createdAt',
      null,
      'status',
      '# of Clients',
      [
        m(
          'total-clients',
          'Total Clients',
          (r) => r.length,
          'NUMBER',
          'Clients added in the range.',
        ),
        m(
          'new-clients',
          'New Clients',
          (r) => r.filter((x) => x['status'] === 'New').length,
          'NUMBER',
          'Clients marked new.',
        ),
        m(
          'active-clients',
          'Active Clients',
          (r) => r.filter((x) => x['status'] === 'Active').length,
          'NUMBER',
          'Clients with an active service.',
        ),
      ],
    ),
    // R04, Item 11: as the API's client_retention, client_lifecycle and client_services sources.
    client_retention: def(
      'client_retention',
      'CLIENT',
      'Client Retention',
      'Clients by the month they joined, and how many are still clients today.',
      lifeFields(),
      ['client', 'joinedOn', 'stage', 'retained', 'left'],
      'joinedOn',
      null,
      'stage',
      '# of Clients',
      [
        m('count', 'Total Clients Joined', (r) => r.length, 'NUMBER'),
        m('retained', 'Total Retained', (r) => sum(r, 'retained'), 'NUMBER'),
        m('left', 'Total Left', (r) => sum(r, 'left'), 'NUMBER'),
        m('retentionRate', 'Retention Rate', (r) => pctOf(sum(r, 'retained'), r.length), 'PERCENT'),
      ],
    ),
    client_lifecycle: def(
      'client_lifecycle',
      'CLIENT',
      'Client Lifecycle',
      'Every client at the stage they are in today, and since when.',
      lifeFields(),
      ['client', 'stage', 'stageSince', 'joinedOn', 'assignedTo'],
      'joinedOn',
      null,
      'stage',
      '# of Clients',
      [m('count', 'Total Clients', (r) => r.length, 'NUMBER')],
      { dateField: null, supportsComparison: false },
    ),
    client_services: def(
      'client_services',
      'CLIENT',
      'Client Services',
      'Each client’s services, with their status and when they were added.',
      [
        fld('client', 'Client', 'TEXT', { locked: true, groupable: false }),
        fld('service', 'Service', 'TEXT'),
        fld('serviceStatus', 'Service Status', 'STATUS', {
          options: opts(...EngagementStatus.options),
        }),
        fld('addedOn', 'Service Added', 'DATE', { groupable: false }),
        fld('assignedTo', 'Assigned To', 'TEXT'),
      ],
      ['client', 'service', 'serviceStatus', 'addedOn', 'assignedTo'],
      'addedOn',
      null,
      'service',
      '# of Clients',
      [m('count', 'Total Client Services', (r) => r.length, 'NUMBER')],
      { dateField: null, supportsComparison: false },
    ),
    returns: def(
      'returns',
      'TAX',
      'Tax Returns',
      'Returns by filing status.',
      [
        fld('clientName', 'Client Name', 'TEXT', { locked: true }),
        fld('taxYear', 'Tax Year', 'NUMBER', { aggregatable: false, groupable: true }),
        fld('formType', 'Form', 'STATUS', { options: opts('1040', '1120-S') }),
        fld('status', 'Filing Status', 'STATUS', {
          options: opts(...['Filed', 'Accepted', 'Pending', 'Rejected']),
        }),
        fld('filedDate', 'Filed On', 'DATE'),
        fld('refund', 'Refund', 'MONEY'),
      ],
      ['clientName', 'taxYear', 'formType', 'status', 'filedDate', 'refund'],
      'filedDate',
      null,
      'status',
      '# of Returns',
      [
        m(
          'returns-filed',
          'Returns Filed',
          (r) => r.length,
          'NUMBER',
          'Returns filed in the range.',
        ),
        m(
          'accepted',
          'Accepted',
          (r) => r.filter((x) => x['status'] === 'Accepted').length,
          'NUMBER',
          'Accepted by the agency.',
        ),
        m(
          'refunds',
          'Refund Amount',
          (r) => sum(r, 'refund'),
          'MONEY',
          'Refunds on filed returns.',
        ),
      ],
    ),
    // R03: as the API's bookkeeping_clients, payroll_runs and campaigns sources.
    bookkeeping_clients: def(
      'bookkeeping_clients',
      'BOOKKEEPING',
      'Bookkeeping Clients',
      'Bookkeeping clients with their status, accounting software, sync and next report.',
      [
        fld('client', 'Client', 'TEXT', { locked: true, groupable: false }),
        fld('status', 'Status', 'STATUS', { options: opts(...BookkeepingStatus.options) }),
        fld('software', 'Accounting Software', 'TEXT'),
        fld('syncStatus', 'Sync Status', 'STATUS', {
          options: opts(...BookkeepingSyncStatus.options),
        }),
        fld('lastSyncOn', 'Last Synced', 'DATE'),
        fld('nextReportDueOn', 'Next Report Due', 'DATE'),
        fld('assignedTo', 'Assigned To', 'TEXT'),
      ],
      ['client', 'status', 'software', 'syncStatus', 'lastSyncOn', 'nextReportDueOn'],
      'nextReportDueOn',
      null,
      'status',
      '# of Clients',
      [m('count', 'Total Bookkeeping Clients', (r) => r.length, 'NUMBER')],
      { dateField: null, supportsComparison: false },
    ),
    payroll_runs: def(
      'payroll_runs',
      'PAYROLL',
      'Payroll Runs',
      'Pay runs by pay date, with their status and confirmed amounts.',
      [
        fld('client', 'Client', 'TEXT', { locked: true }),
        fld('payDate', 'Pay Date', 'DATE'),
        fld('status', 'Status', 'STATUS', { options: opts(...PayrollRunStatus.options) }),
        fld('employees', 'Employees', 'NUMBER', { aggregatable: false }),
        fld('grossPay', 'Gross Pay', 'MONEY'),
        fld('netPay', 'Net Pay', 'MONEY'),
        fld('totalCost', 'Total Cost', 'MONEY'),
      ],
      ['client', 'payDate', 'status', 'employees', 'grossPay', 'netPay', 'totalCost'],
      'payDate',
      'grossPay',
      'status',
      '# of Runs',
      [m('count', 'Total Payroll Runs', (r) => r.length, 'NUMBER')],
      { restricted: true },
    ),
    leads: def(
      'leads',
      'LEADS',
      'Leads',
      'Leads by source and stage.',
      [
        fld('leadName', 'Lead', 'TEXT', { locked: true, groupable: false }),
        fld('source', 'Source', 'STATUS', {
          options: opts('Website', 'Referral', 'Social Media', 'Event', 'Google Ads'),
        }),
        fld('status', 'Stage', 'STATUS', {
          options: opts('New', 'Contacted', 'Appointment', 'Converted'),
        }),
        fld('createdAt', 'Created', 'DATE'),
        fld('value', 'Value', 'MONEY'),
      ],
      ['leadName', 'source', 'status', 'createdAt', 'value'],
      'createdAt',
      null,
      'source',
      '# of Leads',
      [
        m('new-leads', 'New Leads', (r) => r.filter((x) => x['status'] === 'New').length, 'NUMBER'),
        m(
          'converted',
          'Converted',
          (r) => r.filter((x) => x['status'] === 'Converted').length,
          'NUMBER',
        ),
      ],
    ),
    campaigns: def(
      'campaigns',
      'COMMUNICATIONS',
      'Campaigns',
      'Emails, texts and announcements sent, with their delivery results.',
      [
        fld('campaign', 'Campaign', 'TEXT', { locked: true, groupable: false }),
        fld('channel', 'Channel', 'STATUS', { options: opts(...CommunicationChannel.options) }),
        fld('sentOn', 'Sent On', 'DATE'),
        fld('sent', 'Sent', 'NUMBER'),
        fld('delivered', 'Delivered', 'NUMBER'),
        fld('failed', 'Failed', 'NUMBER'),
        fld('opened', 'Opened', 'NUMBER', { aggregatable: false }),
        fld('clicked', 'Clicked', 'NUMBER', { aggregatable: false }),
      ],
      ['campaign', 'channel', 'sentOn', 'sent', 'delivered', 'failed', 'opened'],
      'sentOn',
      'sent',
      'channel',
      '# of Campaigns',
      [
        m('count', 'Total Campaigns', (r) => r.length, 'NUMBER'),
        m('sent', 'Total Sent', (r) => sum(r, 'sent'), 'NUMBER'),
        m('delivered', 'Total Delivered', (r) => sum(r, 'delivered'), 'NUMBER'),
        m('failed', 'Total Failed', (r) => sum(r, 'failed'), 'NUMBER'),
      ],
    ),
    team: def(
      'team',
      'TEAM_PRODUCTIVITY',
      'Team Productivity',
      'Staff tasks, workload and hours.',
      [
        fld('staffName', 'Staff', 'TEXT', { locked: true }),
        fld('tasksCompleted', 'Tasks Completed', 'NUMBER'),
        fld('workload', 'Workload %', 'PERCENT', { aggregatable: false }),
        fld('hours', 'Hours', 'NUMBER'),
        fld('date', 'Date', 'DATE'),
      ],
      ['staffName', 'tasksCompleted', 'workload', 'hours'],
      'date',
      'tasksCompleted',
      'staffName',
      '# of Staff',
      [
        m('tasks', 'Tasks Completed', (r) => sum(r, 'tasksCompleted'), 'NUMBER'),
        m('hours', 'Hours', (r) => sum(r, 'hours'), 'NUMBER'),
      ],
    ),
    team_members: def(
      'team_members',
      'TEAM_PRODUCTIVITY',
      'Staff & Team',
      'The team: role, status, job title, assigned clients and open work per person.',
      [
        fld('name', 'Name', 'TEXT', { locked: true }),
        fld('role', 'Role', 'STATUS', { options: opts('OWNER', 'ADMIN', 'STAFF') }),
        fld('status', 'Status', 'STATUS', { options: opts('ACTIVE', 'LOCKED', 'DEACTIVATED') }),
        fld('jobTitle', 'Job Title', 'TEXT'),
        fld('joinedOn', 'Joined', 'DATE'),
        fld('clients', 'Assigned Clients', 'NUMBER'),
        fld('openTasks', 'Open Tasks', 'NUMBER'),
        fld('overdueTasks', 'Overdue Tasks', 'NUMBER'),
        fld('completedTasks', 'Completed Tasks', 'NUMBER'),
      ],
      ['name', 'role', 'jobTitle', 'status', 'clients', 'openTasks', 'overdueTasks'],
      'joinedOn',
      'openTasks',
      'role',
      '# of Staff',
      [
        m('staff-open', 'Open Tasks', (r) => sum(r, 'openTasks'), 'NUMBER'),
        m('staff-overdue', 'Overdue Tasks', (r) => sum(r, 'overdueTasks'), 'NUMBER'),
      ],
      // A roster, not a period: no date to range by (as the API).
      { dateField: null, supportsComparison: false },
    ),
    // R-N02: as the API's tasks source.
    tasks: def(
      'tasks',
      'TEAM_PRODUCTIVITY',
      'Tasks',
      'Task workload by person, status and priority.',
      [
        fld('title', 'Task', 'TEXT', { locked: true, groupable: false }),
        fld('client', 'Client', 'TEXT'),
        fld('status', 'Status', 'STATUS', { options: opts('OPEN', 'DONE', 'CANCELLED') }),
        fld('priority', 'Priority', 'STATUS', { options: opts('LOW', 'MEDIUM', 'HIGH') }),
        fld('assignedTo', 'Assigned To', 'TEXT'),
        fld('createdOn', 'Created', 'DATE', { groupable: false }),
        fld('dueOn', 'Due Date', 'DATE', { groupable: false }),
        fld('completedOn', 'Completed', 'DATE', { groupable: false }),
        fld('overdue', 'Overdue', 'BOOLEAN', { groupable: true }),
        fld('taskAge', 'Task Age (days)', 'NUMBER', { aggregatable: false }),
      ],
      ['title', 'client', 'status', 'priority', 'assignedTo', 'dueOn'],
      'createdOn',
      null,
      'status',
      '# of Tasks',
      [m('count', 'Total Tasks', (r) => r.length, 'NUMBER')],
    ),
    tax_plans: def(
      'tax_plans',
      'TAX',
      'Tax planning plans',
      'Planning plans by status, year and staff, with their projected (estimated) savings.',
      [
        fld('client', 'Client', 'TEXT', { locked: true }),
        fld('plan', 'Plan', 'TEXT'),
        fld('planYear', 'Plan Year', 'NUMBER', { aggregatable: false, groupable: true }),
        fld('status', 'Status', 'STATUS', {
          options: opts('DRAFT', 'IN_PROGRESS', 'AWAITING_CLIENT', 'CLIENT_APPROVED'),
        }),
        fld('assignedTo', 'Assigned To', 'TEXT'),
        fld('projectedSavings', 'Projected Savings (estimated)', 'MONEY'),
        fld('updatedOn', 'Last Changed', 'DATE'),
      ],
      ['client', 'plan', 'planYear', 'status', 'assignedTo', 'projectedSavings'],
      'updatedOn',
      'projectedSavings',
      'status',
      '# of Plans',
      [m('tp-savings', 'Projected Savings', (r) => sum(r, 'projectedSavings'), 'MONEY')],
      { supportsComparison: false },
    ),
    // R-N02: as the API's compliance_deadlines source.
    compliance_deadlines: def(
      'compliance_deadlines',
      'TAX',
      'Compliance & Deadlines',
      'Every deadline with its status and effective due date.',
      [
        fld('deadline', 'Deadline', 'TEXT', { locked: true, groupable: false }),
        fld('client', 'Client', 'TEXT'),
        fld('type', 'Type', 'STATUS', { options: opts(...DeadlineType.options) }),
        fld('status', 'Status', 'STATUS', { options: opts(...ComplianceDisplayStatus.options) }),
        fld('effectiveDue', 'Effective Due Date', 'DATE', { groupable: false }),
        fld('daysLeft', 'Days Left', 'NUMBER', { aggregatable: false }),
        fld('dueOn', 'Due Date', 'DATE', { groupable: false }),
        fld('extendedDueOn', 'Extended Due Date', 'DATE', { groupable: false }),
        fld('completedOn', 'Completed', 'DATE', { groupable: false }),
        fld('agency', 'Agency', 'TEXT'),
        fld('priority', 'Priority', 'STATUS', { options: opts('LOW', 'MEDIUM', 'HIGH') }),
        fld('assignedTo', 'Assigned To', 'TEXT'),
      ],
      ['deadline', 'client', 'type', 'status', 'effectiveDue', 'assignedTo'],
      'effectiveDue',
      null,
      'status',
      '# of Deadlines',
      [m('count', 'Total Deadlines', (r) => r.length, 'NUMBER')],
      { dateField: null, supportsComparison: false },
    ),
    // BA-02: as the API's advisory source (a list of plans, no date to range by).
    advisory: def(
      'advisory',
      'ADVISORY',
      'Advisory plans',
      'Business plans by client, status and advisor, with the current version and the client approval.',
      [
        fld('client', 'Client', 'TEXT', { locked: true }),
        fld('plan', 'Plan', 'TEXT'),
        fld('planType', 'Plan Type', 'TEXT'),
        fld('targetYear', 'Target Year', 'NUMBER', { aggregatable: false, groupable: true }),
        fld('status', 'Status', 'STATUS', {
          options: opts(
            'DRAFT',
            'AWAITING_CLIENT_APPROVAL',
            'CHANGES_REQUESTED',
            'SENT',
            'IN_PROGRESS',
          ),
        }),
        fld('version', 'Current Version', 'NUMBER', { aggregatable: false }),
        fld('clientApproval', 'Client Approval', 'STATUS', {
          options: opts('APPROVED', 'PENDING_APPROVAL', 'CHANGES_REQUESTED', 'NOT_REQUESTED'),
        }),
        fld('approvedVersion', 'Approved Version', 'NUMBER', { aggregatable: false }),
        fld('advisor', 'Advisor', 'TEXT'),
        fld('openGoals', 'Open Goals', 'NUMBER'),
        fld('updatedOn', 'Last Changed', 'DATE'),
      ],
      ['client', 'plan', 'status', 'version', 'clientApproval', 'advisor', 'openGoals'],
      'updatedOn',
      'openGoals',
      'clientApproval',
      '# of Plans',
      [
        m('adv-clients', 'Advisory Clients', (r) => distinct(r, 'client'), 'NUMBER'),
        m('goals', 'Open Goals', (r) => sum(r, 'openGoals'), 'NUMBER'),
      ],
      { dateField: null, supportsComparison: false },
    ),
  };
}

const SYSTEM: {
  key: string;
  name: string;
  description: string;
  category: Category;
  source: string;
  groupBy: string | null;
  columns?: string[];
  /** A totals row without a grouping (the API's showTotals). */
  showTotals?: boolean;
  /** Only these statuses, by the effective due date (the API's own filter and sort). */
  statuses?: string[];
}[] = [
  {
    key: 'revenue-summary',
    name: 'Revenue Summary',
    description: 'Payments received in the period, with totals.',
    category: 'FINANCIAL',
    source: 'payments_received',
    groupBy: null,
    columns: ['invoice', 'client', 'amount', 'method', 'paidOn'],
    showTotals: true,
  },
  {
    key: 'outstanding-invoices',
    name: 'Outstanding Invoices',
    description:
      'What is left to pay on each open invoice: the original total, discount, payments and balance due.',
    category: 'FINANCIAL',
    source: 'receivables',
    groupBy: null,
    columns: [
      'number',
      'client',
      'originalTotal',
      'discount',
      'paid',
      'balanceDue',
      'dueOn',
      'daysOverdue',
    ],
    showTotals: true,
  },
  {
    key: 'revenue-by-service',
    name: 'Revenue by Service',
    description: 'Revenue grouped by service category.',
    category: 'FINANCIAL',
    source: 'invoices_payments',
    groupBy: 'serviceCategory',
    columns: ['serviceCategory', 'amount', 'amountPaid'],
    showTotals: true,
  },
  {
    key: 'ar-aging',
    name: 'AR Aging',
    description:
      'What clients still owe, by days past the due date: Current, 1-30, 31-60, 61-90 and 91+ days.',
    category: 'FINANCIAL',
    source: 'receivables',
    groupBy: 'agingBucket',
    columns: ['balanceDue', 'total', 'paid'],
    showTotals: true,
  },
  {
    key: 'new-clients-month',
    name: 'New Clients This Month',
    description: 'Clients added in the range.',
    category: 'CLIENT',
    source: 'clients',
    groupBy: null,
  },
  {
    key: 'clients-by-status',
    name: 'Clients by Status',
    description: 'How many clients are in each status.',
    category: 'CLIENT',
    source: 'clients',
    groupBy: 'status',
    columns: ['status', 'services'],
  },
  {
    key: 'client-retention',
    name: 'Client Retention',
    description: 'Of the clients who joined each month, how many are still clients today.',
    category: 'CLIENT',
    source: 'client_retention',
    groupBy: 'cohort',
    columns: ['retained', 'left', 'retentionRate'],
    showTotals: true,
  },
  {
    key: 'clients-by-service',
    name: 'Clients by Service',
    description: 'How many clients have each service today.',
    category: 'CLIENT',
    source: 'client_services',
    groupBy: 'service',
    columns: [],
    showTotals: true,
  },
  {
    key: 'client-lifecycle',
    name: 'Client Lifecycle',
    description: 'How many clients are at each stage today, from new to archived.',
    category: 'CLIENT',
    source: 'client_lifecycle',
    groupBy: 'stage',
    columns: [],
    showTotals: true,
  },
  {
    key: 'returns-by-filing-status',
    name: 'Returns by Filing Status',
    description: 'Filed, accepted, pending and rejected returns.',
    category: 'TAX',
    source: 'returns',
    groupBy: 'status',
    columns: ['status', 'refund'],
  },
  // C18 (Tax Planning Review 2): the Tax Planning service area's quick reports.
  {
    key: 'tax_plan_savings',
    name: 'Projected Savings by Plan',
    description: 'Each planning plan with its status and projected (estimated) savings.',
    category: 'TAX',
    source: 'tax_plans',
    groupBy: null,
    columns: ['client', 'plan', 'planYear', 'status', 'assignedTo', 'projectedSavings'],
    showTotals: true,
  },
  {
    key: 'tax_plans_by_status',
    name: 'Planning Plans by Status',
    description: 'Planning plans by status, with their projected savings.',
    category: 'TAX',
    source: 'tax_plans',
    groupBy: 'status',
  },
  {
    key: 'compliance_deadlines',
    name: 'Compliance & Deadlines',
    description: 'Open deadlines by effective due date, with their status and days left.',
    category: 'TAX',
    source: 'compliance_deadlines',
    groupBy: null,
    columns: [
      'deadline',
      'client',
      'type',
      'status',
      'effectiveDue',
      'daysLeft',
      'extendedDueOn',
      'assignedTo',
    ],
    statuses: OPEN_DEADLINES,
  },
  {
    key: 'deadlines_by_status',
    name: 'Deadlines by Status',
    description: 'Every deadline by status: overdue, due soon, upcoming, completed and the rest.',
    category: 'TAX',
    source: 'compliance_deadlines',
    groupBy: 'status',
    columns: [],
  },
  {
    key: 'bookkeeping-status',
    name: 'Bookkeeping Status',
    description: 'Each bookkeeping client with its status, accounting software and last sync.',
    category: 'BOOKKEEPING',
    source: 'bookkeeping_clients',
    groupBy: null,
    columns: ['client', 'status', 'software', 'syncStatus', 'lastSyncOn', 'nextReportDueOn'],
  },
  {
    key: 'payroll-summary',
    name: 'Payroll Summary',
    description: 'Pay runs in the period, with their status and confirmed amounts.',
    category: 'PAYROLL',
    source: 'payroll_runs',
    groupBy: null,
    columns: ['client', 'payDate', 'status', 'employees', 'grossPay', 'netPay', 'totalCost'],
    showTotals: true,
  },
  {
    key: 'top-lead-sources',
    name: 'Top Lead Sources',
    description: 'Leads by source.',
    category: 'LEADS',
    source: 'leads',
    groupBy: 'source',
    columns: ['source', 'value'],
  },
  {
    key: 'communication-performance',
    name: 'Communication Performance',
    description: 'Campaigns sent in the period, with their delivery results.',
    category: 'COMMUNICATIONS',
    source: 'campaigns',
    groupBy: null,
    columns: ['campaign', 'channel', 'sentOn', 'sent', 'delivered', 'failed', 'opened', 'clicked'],
    showTotals: true,
  },
  {
    key: 'staff-activity',
    name: 'Staff Activity',
    description: 'Tasks completed and hours by staff member.',
    category: 'TEAM_PRODUCTIVITY',
    source: 'team',
    groupBy: 'staffName',
    columns: ['staffName', 'tasksCompleted', 'hours'],
  },
  {
    // SM3: Staff Management's Reports tile opens this one.
    key: 'staff_team',
    name: 'Staff & Team',
    description: 'The team: role, status, job title, assigned clients and open work per person.',
    category: 'TEAM_PRODUCTIVITY',
    source: 'team_members',
    groupBy: null,
    columns: ['name', 'role', 'jobTitle', 'status', 'clients', 'openTasks', 'overdueTasks'],
  },
  // BA-02: as the API's Advisory quick reports.
  {
    key: 'advisory_plans',
    name: 'Advisory Plans and Approvals',
    description:
      'Each business plan with its status, current version and whether the client approved it.',
    category: 'ADVISORY',
    source: 'advisory',
    groupBy: null,
    columns: [
      'client',
      'plan',
      'status',
      'version',
      'clientApproval',
      'approvedVersion',
      'advisor',
    ],
  },
  {
    key: 'advisory_plans_by_approval',
    name: 'Plans by Client Approval',
    description: 'Business plans approved by the client, pending approval, or not yet sent for it.',
    category: 'ADVISORY',
    source: 'advisory',
    groupBy: 'clientApproval',
    showTotals: true,
  },
];

function resolveRange(
  spec: { rule: 'ROLLING'; preset: string } | { rule: 'FIXED'; from: string; to: string },
): ReportRange {
  const t = new Date();
  const y = t.getUTCFullYear();
  const mo = t.getUTCMonth();
  const u = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd));
  if (spec.rule === 'FIXED')
    return {
      from: spec.from,
      to: spec.to,
      timezone: 'America/New_York',
      label: `${spec.from} – ${spec.to}`,
    };
  const p = spec.preset;
  const label = PRESET_LABEL[p] ?? p;
  const r = (from: Date, to: Date) => ({
    from: iso(from),
    to: iso(to),
    timezone: 'America/New_York',
    label,
  });
  if (p === 'today') return r(t, t);
  if (p === 'last_7_days') return r(new Date(t.getTime() - 6 * DAY), t);
  if (p === 'last_30_days') return r(new Date(t.getTime() - 29 * DAY), t);
  if (p === 'last_month') return r(u(y, mo - 1, 1), u(y, mo, 0));
  if (p === 'this_quarter') {
    const q = Math.floor(mo / 3) * 3;
    return r(u(y, q, 1), t);
  }
  if (p === 'last_quarter') {
    const q = Math.floor(mo / 3) * 3;
    return r(u(y, q - 3, 1), u(y, q, 0));
  }
  if (p === 'last_year') return r(u(y - 1, 0, 1), u(y - 1, 11, 31));
  if (p === 'this_year') return r(u(y, 0, 1), t);
  return r(u(y, mo, 1), t);
}
const shiftRange = (
  r: ReportRange,
  how: 'PREVIOUS_PERIOD' | 'SAME_PERIOD_LAST_YEAR',
): ReportRange => {
  const from = new Date(`${r.from}T00:00:00Z`);
  const to = new Date(`${r.to}T00:00:00Z`);
  if (how === 'SAME_PERIOD_LAST_YEAR') {
    return {
      ...r,
      from: iso(
        new Date(Date.UTC(from.getUTCFullYear() - 1, from.getUTCMonth(), from.getUTCDate())),
      ),
      to: iso(new Date(Date.UTC(to.getUTCFullYear() - 1, to.getUTCMonth(), to.getUTCDate()))),
      label: 'Same period last year',
    };
  }
  const len = to.getTime() - from.getTime() + DAY;
  return {
    ...r,
    from: iso(new Date(from.getTime() - len)),
    to: iso(new Date(from.getTime() - DAY)),
    label: 'Previous period',
  };
};
const delta = (a: number | null, b: number | null) =>
  a === null || b === null || b === 0 ? null : Math.round(((a - b) / Math.abs(b)) * 1000) / 10;

const SAVED_STORAGE_KEY = 'firmivra-mock:saved-reports';
const loadSavedReports = (): SavedReportDetail[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(SAVED_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedReportDetail[]) : [];
  } catch {
    return [];
  }
};
const persistSavedReports = (list: SavedReportDetail[]) => {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
};

export function createReportsMock({ role = 'OWNER', empty = false }: Options = {}): ReportsClient {
  let next = 4000;
  const id = (block: string) => uuid(block, next++);
  const run = async <T>(work: () => T): Promise<T> => {
    await mockDelay();
    return copy(work());
  };
  const manage = () => {
    if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'This action is not permitted');
  };
  const rows = buildRows(empty);
  const srcs = sources();
  let settings: ReportSettingsView = {
    revenueBasis: 'COLLECTED',
    includeTaxDefault: false,
    defaultDatePreset: 'this_year',
    staleAfterMinutes: 60,
    timezone: 'America/New_York',
    updatedAt: null,
  };
  if (empty) persistSavedReports([]);
  const savedReports: SavedReportDetail[] = empty ? [] : loadSavedReports();
  // Reports kept over a reload keep their ids: a new one never takes one of them.
  for (const r of savedReports) next = Math.max(next, Number(r.id.slice(-12)) + 1 || 0);
  const schedules: ReportScheduleDetail[] = [];
  const recent: RecentReportRow[] = [];
  const runs = new Map<string, ReportRunStatusView>();
  /** Run history (Reports Review 3 rows 02 and 03), newest first, by schedule. */
  const history = new Map<string, ReportRunHistoryRow[]>();
  const targetIds = (t: { kind: string; id?: string; key?: string }) => ({
    savedReportId: t.kind === 'SAVED' ? t.id! : null,
    systemKey: t.kind === 'SYSTEM' ? t.key! : null,
  });
  const person = { userId: mockMe.userId, name: mockMe.name };

  /** Staff see their own and the shared reports, as the API's visibility rule. */
  const visible = (r: SavedReportDetail) =>
    role !== 'STAFF' ||
    r.owner.userId === person.userId ||
    r.visibility === 'COMPANY' ||
    (r.visibility === 'SELECTED' &&
      (r.sharedRoles.includes('STAFF') || r.sharedWith.some((p) => p.userId === person.userId)));
  /** R05: a shared report of money or team data is refused to Staff, and not listed for them. */
  const refused = (r: SavedReportDetail) =>
    role === 'STAFF' && !!srcs[r.definition.dataSource]?.meta.restricted;

  const defOf = (key: string): ReportDefinitionView => {
    const s = SYSTEM.find((x) => x.key === key);
    if (!s) throw fail(404, 'NOT_FOUND', 'That report was not found.');
    const src = srcs[s.source]!;
    return {
      category: s.category,
      dataSource: s.source,
      columns: s.columns ?? src.meta.defaultColumns,
      filters: {
        logic: 'AND',
        conditions: s.statuses
          ? [{ field: 'status', op: 'IS_ANY_OF' as const, value: s.statuses }]
          : [],
        groups: [],
      },
      groupBy: s.groupBy,
      sortBy:
        s.groupBy && ['agingBucket', 'cohort', 'stage'].includes(s.groupBy)
          ? s.groupBy
          : key === 'outstanding-invoices'
            ? 'dueOn'
            : s.statuses
              ? 'effectiveDue'
              : null,
      sortDescending: false,
      showTotals: !!s.groupBy || !!s.showTotals,
      showPercentage: !!s.groupBy && key !== 'ar-aging',
      compareTo: 'NONE',
      date: { rule: 'ROLLING', preset: settings.defaultDatePreset },
      chartType: 'AUTO',
      showDataLabels: false,
      showLegend: true,
      includeTaxRevenue: settings.includeTaxDefault,
    };
  };
  const viewOf = (b: Record<string, unknown>): ReportDefinitionView => {
    const d = b as Partial<ReportDefinitionView> &
      Pick<ReportDefinitionView, 'category' | 'dataSource' | 'columns' | 'date'>;
    return {
      category: d.category,
      dataSource: d.dataSource,
      columns: d.columns,
      filters: {
        logic: d.filters?.logic ?? 'AND',
        conditions: d.filters?.conditions ?? [],
        groups: d.filters?.groups ?? [],
      },
      groupBy: d.groupBy ?? null,
      sortBy: d.sortBy ?? null,
      sortDescending: d.sortDescending ?? false,
      showTotals: d.showTotals ?? false,
      showPercentage: d.showPercentage ?? false,
      compareTo: d.compareTo ?? 'NONE',
      date: d.date,
      chartType: d.chartType ?? 'AUTO',
      showDataLabels: d.showDataLabels ?? false,
      showLegend: d.showLegend ?? true,
      includeTaxRevenue: d.includeTaxRevenue ?? false,
    };
  };
  const check = (d: ReportDefinitionView) => {
    const src = srcs[d.dataSource];
    if (!src) throw fail(400, 'INVALID_DEFINITION', 'That data source does not exist.');
    for (const c of d.columns)
      if (!src.meta.fields.some((f) => f.key === c))
        throw fail(400, 'INVALID_DEFINITION', `${c} is not a field of ${src.meta.label}.`);
    if (d.groupBy && !src.meta.fields.find((f) => f.key === d.groupBy)?.groupable)
      throw fail(400, 'INVALID_DEFINITION', 'That field cannot be grouped.');
  };
  // RP-F02, F10 (Octavia, Oct 28): as the API, an operator the field's type does not take or a
  // value that does not fit is 400 with the condition's path; money values are in cents.
  const OPS_OF: Record<string, readonly string[]> = {
    TEXT: ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'NOT_CONTAINS', 'STARTS_WITH'],
    NUMBER: ['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'BETWEEN'],
    MONEY: ['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'BETWEEN'],
    PERCENT: ['EQUALS', 'NOT_EQUALS', 'GREATER_THAN', 'LESS_THAN', 'BETWEEN'],
    DATE: ['ON', 'BEFORE', 'AFTER', 'BETWEEN', 'RELATIVE'],
    DATETIME: ['ON', 'BEFORE', 'AFTER', 'BETWEEN', 'RELATIVE'],
    STATUS: ['IS', 'IS_NOT', 'IS_ANY_OF', 'IS_NONE_OF'],
    BOOLEAN: ['IS', 'IS_NOT'],
  };
  const checkConditions = (
    src: SourceDef,
    conditions: readonly { field: string; op: string; value?: unknown }[],
  ) =>
    conditions.forEach((c, i) => {
      const f = src.meta.fields.find((x) => x.key === c.field);
      const path = `filters.conditions.${i}`;
      const bad = (where: string, message: string) =>
        new ApiRequestError(
          400,
          'INVALID_DEFINITION',
          'The report is not valid for its data source',
          undefined,
          undefined,
          [{ path: `${path}.${where}`, message }],
        );
      if (!f) throw bad('field', `“${c.field}” is not a field of ${src.meta.label}`);
      if (c.op === 'IS_EMPTY' || c.op === 'IS_NOT_EMPTY') return;
      if (!(OPS_OF[f.type] ?? []).includes(c.op))
        throw bad('op', `${f.label} does not take “${c.op.toLowerCase().replace(/_/g, ' ')}”`);
      const nums = (v: unknown) =>
        v && typeof v === 'object' && 'from' in v && 'to' in v
          ? [(v as { from: unknown }).from, (v as { to: unknown }).to]
          : [v];
      if (
        ['NUMBER', 'MONEY', 'PERCENT'].includes(f.type) &&
        nums(c.value).some((v) => Number.isNaN(Number(v)))
      )
        throw bad('value', `Enter a valid value for ${f.label}`);
    });
  const matches = (r: Row, c: { field: string; op: string; value?: unknown }) => {
    const v = r[c.field];
    const s = String(v ?? '').toLowerCase();
    const x = String(c.value ?? '').toLowerCase();
    switch (c.op) {
      case 'EQUALS':
      case 'IS':
        return s === x;
      case 'NOT_EQUALS':
      case 'IS_NOT':
        return s !== x;
      case 'CONTAINS':
        return s.includes(x);
      case 'NOT_CONTAINS':
        return !s.includes(x);
      case 'STARTS_WITH':
        return s.startsWith(x);
      case 'IS_EMPTY':
        return v === null || v === '';
      case 'IS_NOT_EMPTY':
        return v !== null && v !== '';
      case 'GREATER_THAN':
        return v !== null && v !== '' && Number(v) > Number(c.value);
      case 'LESS_THAN':
        return v !== null && v !== '' && Number(v) < Number(c.value);
      case 'BETWEEN': {
        const p = c.value as { from: string | number; to: string | number };
        if (v === null || v === '') return false;
        return typeof p.from === 'number'
          ? Number(v) >= Number(p.from) && Number(v) <= Number(p.to)
          : String(v).slice(0, 10) >= String(p.from) && String(v).slice(0, 10) <= String(p.to);
      }
      case 'ON':
        return String(v ?? '').slice(0, 10) === String(c.value);
      case 'BEFORE':
        return v !== null && v !== '' && String(v).slice(0, 10) < String(c.value);
      case 'AFTER':
        return v !== null && v !== '' && String(v).slice(0, 10) > String(c.value);
      case 'RELATIVE': {
        const b = resolveRange({ rule: 'ROLLING', preset: String(c.value) });
        const d = String(v ?? '').slice(0, 10);
        return d >= b.from && d <= b.to;
      }
      case 'IS_ANY_OF':
        return Array.isArray(c.value) && c.value.map((q) => String(q).toLowerCase()).includes(s);
      case 'IS_NONE_OF':
        return Array.isArray(c.value) && !c.value.map((q) => String(q).toLowerCase()).includes(s);
      default:
        return true;
    }
  };
  const inRange = (src: SourceDef, r: Row, range: ReportRange) => {
    const f = src.meta.dateField;
    if (!f) return true;
    const d = String(r[f] ?? '');
    return d >= range.from && d <= range.to;
  };
  const apply = (
    src: SourceDef,
    d: ReportDefinitionView,
    range: ReportRange,
    extra: { conditions?: { field: string; op: string; value?: unknown }[] } = {},
  ) => {
    const all = [...d.filters.conditions, ...(extra.conditions ?? [])];
    return (rows[src.meta.key] ?? [])
      .filter((r) => inRange(src, r, range))
      .filter((r) =>
        d.filters.logic === 'OR' && d.filters.conditions.length
          ? d.filters.conditions.some((c) => matches(r, c)) &&
            (extra.conditions ?? []).every((c) => matches(r, c))
          : all.every((c) => matches(r, c)),
      );
  };
  const monthLabels = (range: ReportRange) => {
    const out: string[] = [];
    const from = new Date(`${range.from}T00:00:00Z`);
    const to = new Date(`${range.to}T00:00:00Z`);
    for (
      let t = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
      t <= to;
      t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1))
    )
      out.push(`${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`);
    return out.slice(-12);
  };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthly = (src: SourceDef, rs: Row[], labels: string[], shiftYear = 0): (number | null)[] =>
    labels.map((l) => {
      const key = `${Number(l.slice(0, 4)) - shiftYear}-${l.slice(5)}`;
      const part = rs.filter((r) => String(r[src.meta.dateField ?? ''] ?? '').startsWith(key));
      return part.length === 0 ? null : src.metric ? sum(part, src.metric) : part.length;
    });
  const kpisOf = (src: SourceDef, cur: Row[], prev: Row[] | null): ReportKpi[] =>
    src.kpis.map((k) => {
      const value = cur.length || k.of(cur) ? k.of(cur) : empty ? null : k.of(cur);
      const previous = prev ? k.of(prev) : null;
      return {
        key: k.key,
        label: k.label,
        type: k.type,
        value: cur.length === 0 ? (k.type === 'MONEY' || k.type === 'NUMBER' ? 0 : null) : value,
        previous: prev ? previous : null,
        deltaPercent: prev && cur.length ? delta(value, previous) : null,
        definition: k.definition || null,
      };
    });
  const breakdownChart = (src: SourceDef, rs: Row[], by?: string): ReportChart | null => {
    if (rs.length === 0) return null;
    const field =
      src.meta.fields.find((f) => f.key === by && f.groupable) ??
      src.meta.fields.find((f) => f.key === src.breakdown);
    const key = field?.key ?? src.breakdown;
    const groups = new Map<string, number>();
    for (const r of rs)
      groups.set(
        String(r[key]),
        (groups.get(String(r[key])) ?? 0) + (src.metric ? Number(r[src.metric] ?? 0) : 1),
      );
    if (key === 'agingBucket') {
      const inOrder = [...groups].sort(
        ([a], [b]) => AGING_BUCKETS.indexOf(a) - AGING_BUCKETS.indexOf(b),
      );
      groups.clear();
      for (const [k, v] of inOrder) groups.set(k, v);
    }
    return {
      type: 'DONUT',
      labels: [...groups.keys()],
      series: [
        {
          key: 'value',
          label: field?.label ?? src.meta.label,
          comparison: false,
          values: [...groups.values()],
        },
      ],
      money: src.meta.fields.find((f) => f.key === src.metric)?.type === 'MONEY',
    };
  };
  const insightsOf = (
    src: SourceDef,
    cur: Row[],
    kpis: ReportKpi[],
    range: ReportRange,
  ): ReportInsight[] => {
    if (cur.length === 0) return [];
    const out: ReportInsight[] = [];
    const k = kpis[0];
    const sys = SYSTEM.find((s) => s.source === src.meta.key)?.key ?? 'revenue-summary';
    if (k && k.deltaPercent !== null)
      out.push({
        key: `${src.meta.key}-${k.key}-change`,
        message: `${k.label} is ${k.deltaPercent >= 0 ? 'up' : 'down'} ${Math.abs(k.deltaPercent)}% compared to the previous period.`,
        metric: k.key,
        value: k.deltaPercent,
        threshold: null,
        range,
        target: { kind: 'REPORT', reportKey: sys },
      });
    const bd = breakdownChart(src, cur);
    if (bd) {
      const vals = bd.series[0]!.values.map((v) => v ?? 0);
      const total = vals.reduce((a, b) => a + b, 0);
      const top = vals.indexOf(Math.max(...vals));
      if (total > 0)
        out.push({
          key: `top-group-${src.meta.key}`,
          message: `${bd.labels[top]} makes up ${Math.round((vals[top]! / total) * 100)}% of ${src.meta.label.toLowerCase()} this period.`,
          metric: 'share',
          value: Math.round((vals[top]! / total) * 100),
          threshold: null,
          range,
          target: { kind: 'REPORT', reportKey: sys },
        });
    }
    return out;
  };

  const runDef = (
    d: ReportDefinitionView,
    title: string,
    target: ReportResult['target'],
    q: {
      date?: ReportDefinitionView['date'];
      compareTo?: ReportDefinitionView['compareTo'];
      search?: string;
      sort?: { field: string; descending: boolean };
      breakdownBy?: string;
      page: number;
      pageSize: number;
      preview?: boolean;
      quick?: { clientType?: string };
      extra?: { conditions?: { field: string; op: string; value?: unknown }[] };
    },
  ): ReportResult => {
    check(d);
    const src = srcs[d.dataSource]!;
    checkConditions(src, [...d.filters.conditions, ...(q.extra?.conditions ?? [])]);
    const dateSpec = q.date ?? d.date;
    // As the API: a list with no date to range by is as of today.
    const ranged = resolveRange(dateSpec as never);
    const now = iso(new Date());
    const range = src.meta.dateField
      ? ranged
      : { ...ranged, from: now, to: now, label: `As of ${now}` };
    const compare = q.compareTo ?? d.compareTo;
    // C18: as the API (engine.ts), a source that cannot be compared refuses a comparison.
    if (compare !== 'NONE' && !src.meta.supportsComparison)
      throw new ApiRequestError(
        400,
        'INVALID_DEFINITION',
        'The report is not valid for its data source',
        undefined,
        undefined,
        [{ path: 'compareTo', message: `${src.meta.label} cannot be compared` }],
      );
    const cmpRange = compare === 'NONE' ? null : shiftRange(range, compare);
    // RP-F20: the search narrows the cards and the chart with the table (one dataset).
    const needle = q.search?.toLowerCase();
    const searched = (rs: Row[]) =>
      needle
        ? rs.filter((r) =>
            // As the API (engine.ts): any text field, and the statuses the report shows, these
            // from the start of a word ("paid" does not find "Unpaid").
            src.meta.fields.some((f) => {
              const v = String(r[f.key] ?? '').toLowerCase();
              if (f.type === 'TEXT') return !f.sensitive && v.includes(needle);
              return (
                f.type === 'STATUS' &&
                (d.columns.includes(f.key) || d.groupBy === f.key) &&
                ` ${v.replace(/_/g, ' ')}`.includes(` ${needle.trim().replace(/_/g, ' ')}`)
              );
            }),
          )
        : rs;
    const cur = searched(apply(src, d, range, q.extra));
    const prev = cmpRange ? searched(apply(src, d, cmpRange, q.extra)) : null;
    const labels = monthLabels(range);
    const money = src.meta.fields.find((f) => f.key === src.metric)?.type === 'MONEY';
    const chart: ReportChart | null =
      cur.length === 0 || !src.meta.dateField
        ? null
        : {
            type: d.chartType === 'AUTO' ? 'BAR' : d.chartType,
            labels: labels.map((l) => MON[Number(l.slice(5)) - 1]!),
            series: [
              {
                key: 'this',
                label: 'This period',
                comparison: false,
                values: monthly(src, cur, labels),
              },
              ...(cmpRange
                ? [
                    {
                      key: 'last',
                      label: cmpRange.label,
                      comparison: true,
                      values: monthly(src, prev ?? [], labels, 1),
                    },
                  ]
                : []),
            ],
            money,
          };
    // As the API: the cards are the count and the first three money columns the report shows.
    const kpis = kpisOf(src, cur, prev)
      .filter(
        (k) => d.dataSource !== 'receivables' || k.key === 'count' || d.columns.includes(k.key),
      )
      .slice(0, d.dataSource === 'receivables' ? 4 : undefined);
    let list = cur;
    const fieldsOf = (keys: string[]) =>
      keys.map((k) => src.meta.fields.find((f) => f.key === k)!).filter(Boolean);
    let columns;
    let tableRows: { cells: Row; links: ReportRowLink[] }[];
    // RP-F17: a row with an invoice opens it (the mock's invoice ids follow its numbers).
    const linksOf = (r: Row): ReportRowLink[] => {
      if (d.dataSource === 'compliance_deadlines')
        return [{ kind: 'DEADLINE', id: String(r['id']) }];
      const n = /^INV-(\d+)$/.exec(
        String(r['invoice'] ?? r['invoiceNumber'] ?? r['number'] ?? ''),
      )?.[1];
      return n ? [{ kind: 'INVOICE', id: `0199c3a0-0000-7000-8000-${n.padStart(12, '0')}` }] : [];
    };
    let totals: Record<string, number> | null = null;
    if (d.groupBy) {
      const g = d.groupBy;
      const numeric = fieldsOf(d.columns).filter((f) => f.aggregatable && f.key !== g);
      const rates = d.columns.includes('retentionRate')
        ? fieldsOf(d.columns).filter((f) => f.key === 'retentionRate')
        : [];
      const groups = new Map<string, Row[]>();
      for (const r of list) groups.set(String(r[g]), [...(groups.get(String(r[g])) ?? []), r]);
      const base = [...groups].map(([k, rs]) => {
        const cells: Row = { [g]: k };
        for (const f of numeric) cells[f.key] = sum(rs, f.key);
        for (const f of rates) cells[f.key] = pctOf(sum(rs, 'retained'), rs.length);
        cells['_count'] = rs.length;
        return cells;
      });
      columns = [
        {
          key: g,
          label: src.meta.fields.find((f) => f.key === g)!.label,
          type: src.meta.fields.find((f) => f.key === g)!.type,
          locked: true,
          sortable: true,
        },
        ...[...numeric, ...rates].map((f) => ({
          key: f.key,
          label: f.label,
          type: f.type,
          locked: f.locked,
          sortable: true,
        })),
        {
          key: '_count',
          label: src.countLabel,
          type: 'NUMBER' as const,
          locked: false,
          sortable: true,
        },
      ];
      const totalCount = base.reduce((n, c) => n + Number(c['_count']), 0);
      if (d.showPercentage) {
        columns.push({
          key: '_pct',
          label: '% of Total',
          type: 'PERCENT' as const,
          locked: false,
          sortable: true,
        });
        for (const c of base)
          c['_pct'] = totalCount ? Math.round((Number(c['_count']) / totalCount) * 100) : 0;
      }
      if (d.showTotals)
        totals = Object.fromEntries([
          ...numeric.map((f) => [f.key, base.reduce((n, c) => n + Number(c[f.key]), 0)]),
          ...rates.map((f) => [f.key, pctOf(sum(list, 'retained'), list.length)]),
          ['_count', totalCount],
        ]);
      tableRows = base.map((cells) => ({ cells, links: [] }));
    } else {
      const flds = fieldsOf(d.columns);
      columns = flds.map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        locked: f.locked,
        sortable: f.sortable,
      }));
      tableRows = list.map((r) => ({
        cells: Object.fromEntries(flds.map((f) => [f.key, r[f.key] ?? null])),
        links: linksOf(r),
      }));
      if (d.showTotals)
        totals = Object.fromEntries(
          flds.filter((f) => f.aggregatable).map((f) => [f.key, sum(list, f.key)]),
        );
    }
    const sortKey = q.sort?.field ?? d.sortBy;
    const desc = q.sort ? q.sort.descending : d.sortDescending;
    if (sortKey)
      tableRows.sort(
        (a, b) =>
          (sortKey === 'agingBucket' || sortKey === 'stage'
            ? (sortKey === 'stage' ? STAGES : AGING_BUCKETS).indexOf(String(a.cells[sortKey])) -
              (sortKey === 'stage' ? STAGES : AGING_BUCKETS).indexOf(String(b.cells[sortKey]))
            : String(a.cells[sortKey] ?? '').localeCompare(
                String(b.cells[sortKey] ?? ''),
                undefined,
                { numeric: true },
              )) * (desc ? -1 : 1),
      );
    list = [];
    const total = tableRows.length;
    const maxPage = Math.max(1, Math.ceil(total / q.pageSize));
    const effectivePage = !q.preview && total > 0 && q.page > maxPage ? 1 : q.page;
    const pageRows = q.preview
      ? tableRows.slice(0, 10)
      : tableRows.slice((effectivePage - 1) * q.pageSize, effectivePage * q.pageSize);
    // As the API words them (RP-F09): money in dollars, a range as "between A and B".
    const chips = [
      ...(d.filters.conditions as { field: string; op: string; value?: unknown }[]),
      ...(q.extra?.conditions ?? []),
    ].map((c) => {
      const f = src.meta.fields.find((x) => x.key === c.field);
      const one = (v: unknown) =>
        f?.type === 'MONEY'
          ? `$${(Number(v) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
          : String(v ?? '');
      const v: unknown = c.value;
      const range = v && typeof v === 'object' && 'from' in v && 'to' in v ? v : null;
      const shown = range
        ? `${one(range.from)} and ${one(range.to)}`
        : Array.isArray(v)
          ? v.join(', ')
          : one(v);
      return {
        field: c.field,
        label: f?.label ?? c.field,
        value: `${c.op.toLowerCase().replace(/_/g, ' ')} ${shown}`.trim(),
      };
    });
    const runId = q.preview ? null : id('c900');
    if (runId)
      recent.unshift({
        runId,
        name: title,
        category: d.category,
        kind: 'VIEW',
        savedReportId: target.kind === 'SAVED' ? target.id : null,
        systemKey: target.kind === 'SYSTEM' ? target.key : null,
        saved: target.kind === 'SAVED',
        owner: person,
        at: nowIso(),
      });
    const notices: string[] = d.dataSource === 'receivables' ? [AGING_BASIS] : [];
    if (d.dataSource === 'compliance_deadlines') notices.push(DEADLINE_BASIS);
    if (d.dataSource === 'tasks' && !d.groupBy && d.columns.includes('taskAge'))
      notices.push(TASK_AGE_BASIS);
    if (CLIENT_BASIS[d.dataSource]) notices.push(CLIENT_BASIS[d.dataSource]!);
    if (d.dataSource === 'bookkeeping_clients')
      notices.push('Bookkeeping clients as of today, as the Bookkeeping page lists them.');
    if (d.dataSource === 'payroll_runs') notices.push(PAYROLL_BASIS);
    if (d.dataSource === 'campaigns' && !d.groupBy)
      for (const k of d.columns) if (CAMPAIGN_BASIS[k]) notices.push(CAMPAIGN_BASIS[k]);
    if (d.dataSource === 'clients' && d.groupBy === 'status') {
      const allClients = rows['clients'] ?? [];
      if (cur.length < allClients.length) {
        notices.push(
          `Date Filtered: Showing ${cur.length} clients created in this date range (of ${allClients.length} total active clients).`,
        );
      } else {
        notices.push(
          `All Active Clients: Showing all ${allClients.length} active clients across all statuses (matches overview Total Clients).`,
        );
      }
    }
    return {
      title,
      target,
      category: d.category,
      definition: d,
      range,
      comparisonRange: cmpRange,
      notices,
      connection: CONNECTIONS[d.category] ?? null,
      kpis,
      chart,
      breakdown: breakdownChart(src, cur, q.breakdownBy ?? d.groupBy ?? undefined),
      chips,
      table: { columns, rows: pageRows, totals, total, page: effectivePage, pageSize: q.pageSize },
      insights: insightsOf(src, cur, kpis, range),
      preview: !!q.preview,
      generatedAt: nowIso(),
      stale: false,
      runId,
    };
  };

  const resolveTarget = (t: ReturnType<typeof parseInput<typeof RunReportRequest>>['target']) => {
    if (t.kind === 'SYSTEM') {
      const s = SYSTEM.find((x) => x.key === t.key);
      if (!s) throw fail(404, 'NOT_FOUND', 'That report was not found.');
      return { d: defOf(t.key), title: s.name, target: { kind: 'SYSTEM' as const, key: t.key } };
    }
    if (t.kind === 'SAVED') {
      const r = savedReports.find((x) => x.id === t.id);
      if (!r || !visible(r)) throw fail(404, 'NOT_FOUND', 'That report was not found.');
      if (refused(r))
        throw fail(403, 'FIELD_NOT_ALLOWED', 'You do not have access to some of these fields');
      return { d: r.definition, title: r.name, target: { kind: 'SAVED' as const, id: t.id } };
    }
    return {
      d: viewOf(t.definition as never),
      title: 'Custom Report',
      target: { kind: 'DEFINITION' as const },
    };
  };
  const scheduleRow = (s: ReportScheduleDetail) => {
    const {
      target: _t,
      dataSource: _ds,
      weekday: _w,
      dayOfMonth: _d,
      monthOfYear: _m,
      intervalCount: _ic,
      intervalUnit: _iu,
      startsOn: _so,
      runTime: _r,
      timezone: _z,
      datePreset: _p,
      recipientUsers: _u,
      recipientEmails: _e,
      deliverEmail: _de,
      deliverInApp: _di,
      consecutiveFailures: _c,
      createdAt: _ca,
      ...row
    } = s;
    void [_t, _ds, _w, _d, _m, _ic, _iu, _so, _r, _z, _p, _u, _e, _de, _di, _c, _ca];
    return row;
  };
  const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const describe = (s: {
    frequency: string;
    weekday?: number | null;
    dayOfMonth?: number | null;
    intervalCount?: number | null;
    intervalUnit?: ReportScheduleDetail['intervalUnit'];
    startsOn?: string | null;
    runTime: string;
  }) => {
    if (s.frequency === 'CUSTOM')
      return describeSchedule({
        frequency: 'CUSTOM',
        weekday: null,
        dayOfMonth: null,
        monthOfYear: null,
        intervalCount: s.intervalCount,
        intervalUnit: s.intervalUnit,
        startsOn: s.startsOn,
        runTime: s.runTime,
      });
    const [h, m] = s.runTime.split(':').map(Number);
    const time = `${((h! + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h! >= 12 ? 'PM' : 'AM'}`;
    if (s.frequency === 'DAILY') return `Every day at ${time}`;
    if (s.frequency === 'WEEKLY') return `Every ${DOW[s.weekday ?? 1]} at ${time}`;
    return `${s.dayOfMonth ?? 1}${['th', 'st', 'nd', 'rd'][(s.dayOfMonth ?? 1) % 10 > 3 ? 0 : (s.dayOfMonth ?? 1) % 10] ?? 'th'} of each ${s.frequency === 'MONTHLY' ? 'month' : s.frequency === 'QUARTERLY' ? 'quarter' : 'year'} at ${time}`;
  };

  if (!empty) {
    for (const [n, name, desc, key, freq, wd, dom] of [
      [0, 'Weekly Revenue Report', 'revenue-summary', 'revenue-summary', 'WEEKLY', 1, null],
      [1, 'Monthly Client Report', 'client-retention', 'client-retention', 'MONTHLY', null, 1],
      [2, 'Payroll Summary', 'payroll-summary', 'payroll-summary', 'MONTHLY', null, 1],
      [
        3,
        'Quarterly Tax Report',
        'returns-by-filing-status',
        'returns-by-filing-status',
        'QUARTERLY',
        null,
        1,
      ],
    ] as const) {
      const s = SYSTEM.find((x) => x.key === key)!;
      void desc;
      schedules.push({
        id: id('c800'),
        name,
        reportName: s.name,
        category: s.category,
        frequency: freq,
        description: describe({ frequency: freq, weekday: wd, dayOfMonth: dom, runTime: '08:00' }),
        nextRunAt: new Date(Date.now() + (n + 1) * 2 * DAY).toISOString(),
        lastRunAt: new Date(Date.now() - 5 * DAY).toISOString(),
        lastStatus: 'SUCCEEDED',
        recipientCount: 2,
        formats: ['PDF'],
        owner: person,
        active: n !== 3,
        target: { kind: 'SYSTEM', key },
        dataSource: s.source,
        weekday: wd,
        dayOfMonth: dom,
        monthOfYear: null,
        intervalCount: null,
        intervalUnit: null,
        startsOn: null,
        runTime: '08:00',
        timezone: 'America/New_York',
        datePreset: 'this_month',
        recipientUsers: [person],
        recipientEmails: [],
        deliverEmail: true,
        deliverInApp: false,
        consecutiveFailures: 0,
        createdAt: nowIso(),
      });
      // The first has a past: one run sent (an email, not confirmed, and a delivered notice), one
      // with a recipient who lost access, and one skipped while reports were not running.
      if (n !== 0) continue;
      const adam = { userId: 'c1000000-0000-4000-8000-0000000000ad', name: 'Adam Admin' };
      const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
      const made = (days: number, deliveries: ReportRunHistoryRow['deliveries']) =>
        ranRow({
          runId: id('c600'),
          scheduledFor: ago(days),
          createdAt: ago(days),
          finishedAt: ago(days),
          deliveries,
        });
      history.set(schedules[0]!.id, [
        made(5, [
          { recipient: person, channel: 'IN_APP', status: 'DELIVERED', at: ago(5), reason: null },
          { recipient: adam, channel: 'EMAIL', status: 'SENT', at: ago(5), reason: null },
        ]),
        made(12, [
          { recipient: person, channel: 'IN_APP', status: 'DELIVERED', at: ago(12), reason: null },
          {
            recipient: adam,
            channel: 'EMAIL',
            status: 'FAILED',
            at: ago(12),
            reason: reportRunReason('recipient_not_allowed'),
          },
        ]),
        ranRow({
          runId: id('c600'),
          scheduledFor: ago(19),
          status: 'FAILED',
          createdAt: ago(18),
          finishedAt: ago(18),
          reason: reportRunReason('missed'),
        }),
      ]);
    }
    for (const [i, key] of (
      [
        'revenue-summary',
        'new-clients-month',
        'returns-by-filing-status',
        'top-lead-sources',
      ] as const
    ).entries()) {
      const s = SYSTEM.find((x) => x.key === key)!;
      recent.push({
        runId: id('c900'),
        name: s.name,
        category: s.category,
        kind: 'VIEW',
        savedReportId: null,
        systemKey: key,
        saved: false,
        owner: person,
        at: new Date(Date.now() - (i + 1) * DAY * 2).toISOString(),
      });
    }
  }

  const saveFrom = (
    b: ReturnType<typeof parseInput<typeof SaveReportRequest>>,
  ): SavedReportDetail => {
    const d = viewOf(b.definition as never);
    check(d);
    if (savedReports.some((r) => !r.archived && r.name.toLowerCase() === b.name.toLowerCase()))
      throw fail(409, 'DUPLICATE_NAME', 'A report with this name already exists.');
    const at = nowIso();
    const r: SavedReportDetail = {
      id: id('c700'),
      name: b.name,
      description: b.description ?? null,
      category: d.category,
      dataSource: d.dataSource,
      visibility: b.visibility,
      owner: person,
      favorite: b.favorite,
      archived: false,
      lastRunAt: null,
      scheduleCount: 0,
      updatedAt: at,
      definition: d,
      sharedRoles: b.sharedRoles,
      sharedWith: [],
      canEdit: true,
      createdAt: at,
      etag: `e${next++}`,
    };
    savedReports.unshift(r);
    persistSavedReports(savedReports);
    return r;
  };
  /** Row 14: each saved report's definitions, newest first; a report's first is made when asked. */
  const versionsOf = new Map<string, ReportVersionDetail[]>();
  const keptOf = (r: SavedReportDetail) => {
    if (!versionsOf.has(r.id))
      versionsOf.set(r.id, [
        {
          version: 1,
          savedAt: r.updatedAt,
          savedBy: r.owner,
          restoredFrom: null,
          current: true,
          definition: copy(r.definition),
        },
      ]);
    return versionsOf.get(r.id)!;
  };
  /** Changes a report's definition, keeping what it was; the same one again keeps nothing new. */
  const redefine = (r: SavedReportDetail, d: ReportDefinitionView, restoredFrom: number | null) => {
    const kept = keptOf(r);
    if (JSON.stringify(d) === JSON.stringify(r.definition)) return;
    r.definition = copy(d);
    versionsOf.set(r.id, [
      {
        version: kept[0]!.version + 1,
        savedAt: nowIso(),
        savedBy: person,
        restoredFrom,
        current: true,
        definition: copy(d),
      },
      ...kept.map((v) => ({ ...v, current: false })),
    ]);
  };
  const versionOf = (r: SavedReportDetail, version: number) => {
    const v = keptOf(r).find((x) => x.version === version);
    if (!v) throw fail(404, 'NOT_FOUND', 'That version was not found.');
    return v;
  };
  const findSaved = (sid: string) => {
    const r = savedReports.find((x) => x.id === sid);
    if (!r) throw fail(404, 'NOT_FOUND', 'That report was not found.');
    return r;
  };
  /** Row 05: the API's rule: active members, and money or team data to Owners and Admins only. */
  const recipientsOf = (sourceKey: string) => {
    const restricted = srcs[sourceKey]?.meta.restricted ?? false;
    const items: ReportRecipient[] = teamFixtures()
      .filter((m) => m.status !== 'INVITED')
      .map((m) => ({
        userId: m.role === 'OWNER' ? person.userId : m.user.id,
        name: m.role === 'OWNER' ? person.name : m.user.name,
        reason:
          m.status !== 'ACTIVE'
            ? 'NOT_ACTIVE'
            : restricted && m.role === 'STAFF'
              ? 'DATA_NOT_ALLOWED'
              : null,
      }));
    return {
      restricted,
      items: items.sort((a, b) => Number(!!a.reason) - Number(!!b.reason)),
    };
  };
  /** The chosen members, by id or sign-in email; anyone else is refused, as on the server. */
  const recipientsOk = (sourceKey: string, userIds: string[], emails: string[]) => {
    const { items } = recipientsOf(sourceKey);
    const ids = new Set(userIds);
    for (const e of emails) {
      const m = teamFixtures().find(
        (x) => x.status !== 'INVITED' && x.user.email === e.toLowerCase(),
      );
      if (!m) throw fail(409, 'RECIPIENT_NOT_ALLOWED', 'Reports go only to people in your firm.');
      ids.add(m.role === 'OWNER' ? person.userId : m.user.id);
    }
    return [...ids].map((userId) => {
      const m = items.find((x) => x.userId === userId);
      if (!m) throw fail(409, 'NOT_A_MEMBER', 'That person is not a member of the firm');
      if (m.reason) throw fail(409, 'RECIPIENT_NOT_ALLOWED', 'That person may not receive it.');
      return { userId, name: m.name };
    });
  };
  /** The API's next run, in the firm's zone. */
  const nextOf = (
    s: {
      frequency: ReportScheduleDetail['frequency'];
      weekday?: number | null;
      dayOfMonth?: number | null;
      monthOfYear?: number | null;
      intervalCount?: number | null;
      intervalUnit?: ReportScheduleDetail['intervalUnit'];
      startsOn?: string | null;
      runTime: string;
    },
    after = new Date(),
  ) =>
    nextRun(
      {
        frequency: s.frequency,
        weekday: s.weekday ?? null,
        dayOfMonth: s.dayOfMonth ?? null,
        monthOfYear: s.monthOfYear ?? null,
        intervalCount: s.intervalCount ?? null,
        intervalUnit: s.intervalUnit ?? null,
        startsOn: s.startsOn ?? null,
        runTime: s.runTime,
      },
      'America/New_York',
      after,
    ).toISOString();
  /** One history row; what is left out is empty. */
  function ranRow(over: Partial<ReportRunHistoryRow>): ReportRunHistoryRow {
    const r = {
      runId: null,
      scheduledFor: null,
      status: 'SUCCEEDED' as const,
      createdAt: null,
      finishedAt: null,
      reason: null,
      canceledBy: null,
      formats: [],
      deliveries: [],
      canCancel: false,
      ...over,
    };
    return {
      ...r,
      outcome: reportRunOutcome(
        r.status,
        r.deliveries.map((d) => d.status),
      ),
    };
  }
  const findSchedule = (sid: string) => {
    const r = schedules.find((x) => x.id === sid);
    if (!r) throw fail(404, 'NOT_FOUND', 'That schedule was not found.');
    return r;
  };
  const page = <T>(items: T[], p: number, size: number) => ({
    items: items.slice((p - 1) * size, p * size),
    total: items.length,
    page: p,
    pageSize: size,
  });

  return {
    dashboard: (q = {}) =>
      run(() => {
        const query = parseInput(ReportsDashboardQuery, q);
        const spec =
          query.from && query.to
            ? { rule: 'FIXED' as const, from: query.from, to: query.to }
            : { rule: 'ROLLING' as const, preset: query.preset ?? settings.defaultDatePreset };
        const range = resolveRange(spec);
        const cmpMode = query.compareTo ?? 'SAME_PERIOD_LAST_YEAR';
        const cmp = cmpMode === 'NONE' ? null : shiftRange(range, cmpMode);
        const card = (key: string, source: string, kpiKey: string, label: string) => {
          const src = srcs[source]!;
          const isTotalClients = kpiKey === 'total-clients' || kpiKey === 'total_clients';
          const cur = isTotalClients ? (rows['clients'] ?? []) : apply(src, defOf(key), range);
          const prev = isTotalClients ? null : cmp ? apply(src, defOf(key), cmp) : null;
          const k = kpisOf(src, cur, prev).find((x) => x.key === kpiKey)!;
          return {
            ...k,
            label,
            reportKey: key,
            definition: isTotalClients
              ? 'All non-archived clients (all-time roster).'
              : k.definition,
          };
        };
        const kpis = [
          card('clients-by-status', 'clients', 'total-clients', 'Total Clients'),
          card('new-clients-month', 'clients', 'new-clients', 'New Clients'),
          card('revenue-summary', 'invoices_payments', 'total-revenue', 'Total Revenue'),
          card('returns-by-filing-status', 'returns', 'returns-filed', 'Returns Filed'),
        ];
        const categories = (Object.keys(CATEGORY_LABEL) as Category[]).map((category) => {
          const s = SYSTEM.find((x) => x.category === category)!;
          const src = srcs[s.source]!;
          const cur = apply(src, defOf(s.key), range);
          const hk = kpisOf(src, cur, null)[0] ?? null;
          return {
            category,
            label: CATEGORY_LABEL[category],
            headline: hk,
            chart: breakdownChart(src, cur),
            reportKey: s.key,
            connection: CONNECTIONS[category] ?? null,
            allowed: !(
              role === 'STAFF' && ['TEAM_PRODUCTIVITY', 'FINANCIAL', 'PAYROLL'].includes(category)
            ),
          };
        });
        const insights: ReportInsight[] = [];
        for (const s of SYSTEM.slice(0, 3)) {
          const src = srcs[s.source]!;
          const cur = apply(src, defOf(s.key), range);
          const prev = cmp ? apply(src, defOf(s.key), cmp) : null;
          insights.push(...insightsOf(src, cur, kpisOf(src, cur, prev), range).slice(0, 2));
        }
        return {
          range,
          comparisonRange: cmp,
          kpis,
          categories,
          quickReports: SYSTEM.map((s) => ({
            key: s.key,
            name: s.name,
            description: s.description,
            category: s.category,
            dataSource: s.source,
          })),
          recent: recent.slice(0, 5),
          scheduled: schedules.slice(0, 5).map(scheduleRow),
          insights: insights.slice(0, 5),
          generatedAt: nowIso(),
          stale: false,
          canCreate: role !== 'STAFF',
          canExport: role !== 'STAFF',
        };
      }),
    catalog: () =>
      run(() => ({
        categories: (Object.keys(CATEGORY_LABEL) as Category[]).map((category) => ({
          category,
          label: CATEGORY_LABEL[category],
          reports: SYSTEM.filter((s) => s.category === category).map((s) => ({
            key: s.key,
            name: s.name,
            description: s.description,
            category: s.category,
            dataSource: s.source,
          })),
        })),
      })),
    sources: () =>
      run(() =>
        Object.values(srcs).map((s) => ({
          ...s.meta,
          connection: CONNECTIONS[s.meta.category] ?? null,
        })),
      ),
    lookups: (q) =>
      run(() => {
        const query = parseInput(ReportLookupQuery, q);
        const term = query.search?.toLowerCase();
        const items =
          query.kind === 'SERVICE' || query.kind === 'SERVICE_CATEGORY'
            ? SERVICES
            : query.kind === 'CLIENT'
              ? NAMES
              : query.kind === 'TEAM_MEMBER'
                ? STAFF
                : ['Website', 'Referral', 'Social Media', 'Event', 'Google Ads'];
        return items
          .filter((x) => !term || x.toLowerCase().includes(term))
          .slice(0, query.limit)
          .map((label) => ({ id: label, label }));
      }),
    run: (body) =>
      run(() => {
        const input = parseInput(RunReportRequest, body);
        const t = resolveTarget(input.target);
        const extra = [...(input.extraFilters?.conditions ?? [])];
        if (
          input.quick?.clientType &&
          input.quick.clientType !== 'ALL' &&
          t.d.dataSource === 'clients'
        )
          extra.push({
            field: 'status',
            op: 'IS',
            value:
              input.quick.clientType === 'NEW'
                ? 'New'
                : input.quick.clientType === 'INACTIVE'
                  ? 'Inactive'
                  : 'Active',
          });
        if (input.quick?.serviceCategoryId && t.d.dataSource === 'invoices_payments')
          extra.push({ field: 'serviceCategory', op: 'IS', value: input.quick.serviceCategoryId });
        const d = {
          ...t.d,
          chartType: input.chartType ?? t.d.chartType,
          showDataLabels: input.showDataLabels ?? t.d.showDataLabels,
          showLegend: input.showLegend ?? t.d.showLegend,
        };
        return runDef(d, t.title, t.target, {
          ...(input.date ? { date: input.date as never } : {}),
          ...(input.compareTo ? { compareTo: input.compareTo } : {}),
          ...(input.search ? { search: input.search } : {}),
          ...(input.sort ? { sort: input.sort } : {}),
          ...(input.breakdownBy ? { breakdownBy: input.breakdownBy } : {}),
          page: input.page,
          pageSize: input.pageSize,
          preview: input.preview,
          extra: { conditions: extra },
        });
      }),
    recent: (q = {}) =>
      run(() => {
        const query = parseInput(RecentReportsQuery, q);
        const term = query.search?.toLowerCase();
        const list = recent
          .filter(
            (r) =>
              (!query.category || r.category === query.category) &&
              // C18: one service area's runs, by their report's data source.
              (!query.dataSource ||
                (r.systemKey
                  ? SYSTEM.find((x) => x.key === r.systemKey)?.source
                  : savedReports.find((x) => x.id === r.savedReportId)?.dataSource) ===
                  query.dataSource) &&
              (!query.kind || r.kind === query.kind) &&
              (!term || r.name.toLowerCase().includes(term)),
          )
          .sort(
            (a, b) =>
              (query.sort === 'name'
                ? a.name.localeCompare(b.name)
                : query.sort === 'category'
                  ? a.category.localeCompare(b.category)
                  : a.at.localeCompare(b.at)) * (query.direction === 'asc' ? 1 : -1),
          );
        return page(list, query.page, query.pageSize);
      }),
    saved: (q = {}) =>
      run(() => {
        const query = parseInput(SavedReportsQuery, q);
        const term = query.search?.toLowerCase();
        const list = savedReports
          .filter(
            (r) =>
              visible(r) &&
              !refused(r) &&
              (!query.visibility || r.visibility === query.visibility) &&
              (query.tab !== 'mine' || r.owner.userId === person.userId) &&
              (query.tab !== 'shared' || r.owner.userId !== person.userId) &&
              (query.includeArchived ? true : !r.archived) &&
              (!query.category || r.category === query.category) &&
              (!query.dataSource || r.dataSource === query.dataSource) &&
              (query.tab !== 'favorites' || r.favorite) &&
              (!query.updatedWithinDays ||
                Date.parse(r.updatedAt) >= Date.now() - query.updatedWithinDays * 86_400_000) &&
              (!term || r.name.toLowerCase().includes(term)),
          )
          // RP-F12: sorted as the API sorts (name or last change, either way).
          .sort(
            (a, b) =>
              (query.sort === 'name'
                ? a.name.localeCompare(b.name)
                : a.updatedAt.localeCompare(b.updatedAt)) * (query.direction === 'asc' ? 1 : -1),
          )
          .map(
            ({
              definition: _d,
              sharedRoles: _s,
              sharedWith: _w,
              createdAt: _ca,
              etag: _e,
              ...row
            }) => (void [_d, _s, _w, _ca, _e], row),
          );
        return page(list, query.page, query.pageSize);
      }),
    save: (body) =>
      run(() => {
        manage();
        return saveFrom(parseInput(SaveReportRequest, body));
      }),
    savedReport: (sid) => run(() => findSaved(sid)),
    updateSaved: (sid, body) =>
      run(() => {
        manage();
        const input = parseInput(UpdateSavedReportRequest, body);
        const r = findSaved(sid);
        if (input.etag !== r.etag)
          throw fail(409, 'SAVE_CONFLICT', 'Someone saved this report after you opened it.');
        if (r.archived)
          throw fail(409, 'REPORT_ARCHIVED', 'Restore the report before changing it.');
        if (input.name !== undefined) {
          if (
            savedReports.some(
              (x) =>
                x.id !== r.id && !x.archived && x.name.toLowerCase() === input.name!.toLowerCase(),
            )
          )
            throw fail(409, 'DUPLICATE_NAME', 'A report with this name already exists.');
          r.name = input.name;
        }
        if (input.description !== undefined) r.description = input.description;
        if (input.visibility) r.visibility = input.visibility;
        if (input.definition) redefine(r, viewOf(input.definition as never), null);
        r.etag = `e${next++}`;
        r.updatedAt = nowIso();
        persistSavedReports(savedReports);
        return r;
      }),
    versions: (sid, q = {}) =>
      run(() => {
        manage();
        const query = parseInput(ReportVersionsQuery, q);
        const rows = keptOf(findSaved(sid)).map(({ definition: _definition, ...v }) => v);
        return page(rows, query.page, query.pageSize);
      }),
    version: (sid, version) =>
      run(() => {
        manage();
        return versionOf(findSaved(sid), version);
      }),
    restoreVersion: (sid, version, body) =>
      run(() => {
        manage();
        const { etag } = parseInput(RestoreReportVersionRequest, body);
        const r = findSaved(sid);
        if (etag !== r.etag)
          throw fail(409, 'SAVE_CONFLICT', 'Someone saved this report after you opened it.');
        if (r.archived)
          throw fail(409, 'REPORT_ARCHIVED', 'Restore the report before changing it.');
        redefine(r, versionOf(r, version).definition, version);
        r.etag = `e${next++}`;
        r.updatedAt = nowIso();
        persistSavedReports(savedReports);
        return r;
      }),
    duplicateSaved: (sid, body = {}) =>
      run(() => {
        manage();
        const input = parseInput(DuplicateSavedReportRequest, body);
        const r = findSaved(sid);
        let name = input.name ?? `${r.name} (Copy)`;
        let n = 2;
        while (savedReports.some((x) => !x.archived && x.name.toLowerCase() === name.toLowerCase()))
          name = `${r.name} (Copy ${n++})`;
        const c = {
          ...copy(r),
          id: id('c700'),
          name,
          visibility: 'PRIVATE' as const,
          favorite: false,
          scheduleCount: 0,
          etag: `e${next++}`,
        };
        savedReports.unshift(c);
        persistSavedReports(savedReports);
        return c;
      }),
    archiveSaved: (sid) =>
      run(() => {
        manage();
        const r = findSaved(sid);
        r.archived = true;
        persistSavedReports(savedReports);
        return r;
      }),
    restoreSaved: (sid) =>
      run(() => {
        manage();
        const r = findSaved(sid);
        r.archived = false;
        persistSavedReports(savedReports);
        return r;
      }),
    favorite: (sid) =>
      run(() => {
        const r = findSaved(sid);
        r.favorite = true;
        return r;
      }),
    unfavorite: (sid) =>
      run(() => {
        const r = findSaved(sid);
        r.favorite = false;
        return r;
      }),

    exportReport: (body) =>
      run(() => {
        if (role === 'STAFF')
          throw fail(403, 'EXPORT_NOT_ALLOWED', 'Your role cannot export reports.');
        const input = parseInput(ExportReportRequest, body);
        const t = resolveTarget(input.run.target as never);
        const rid = id('c600');
        const v: ReportRunStatusView = {
          runId: rid,
          kind: 'EXPORT',
          status: 'SUCCEEDED',
          title: t.title,
          ...targetIds(input.run.target as never),
          rangeFrom: null,
          rangeTo: null,
          formats: [input.format],
          canDownload: true,
          format: input.format,
          rowCount: 25,
          errorCode: null,
          fileName: `${t.title.toLowerCase().replace(/\W+/g, '-')}.${input.format.toLowerCase()}`,
          ready: true,
          createdAt: nowIso(),
          finishedAt: nowIso(),
        };
        runs.set(rid, v);
        return v;
      }),
    runStatus: (rid) =>
      run(() => {
        const v = runs.get(rid);
        if (!v) throw fail(404, 'NOT_FOUND', 'That run was not found.');
        return v;
      }),
    download: (rid) =>
      run(() => {
        const v = runs.get(rid);
        if (!v) throw fail(404, 'NOT_FOUND', 'That run was not found.');
        return {
          // A harmless file the browser can save (mock mode makes no real export).
          url: `data:text/plain;charset=utf-8,${encodeURIComponent(`Mock export: ${v.fileName}`)}`,
          expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        };
      }),

    recipients: (q) =>
      run(() => {
        manage();
        return recipientsOf(parseInput(ReportRecipientsQuery, q).dataSource);
      }),
    schedules: (q = {}) =>
      run(() => {
        const query = parseInput(ReportSchedulesQuery, q);
        const term = query.search?.toLowerCase();
        return page(
          schedules
            .filter(
              (s) =>
                (query.status === 'all' || (query.status === 'active' ? s.active : !s.active)) &&
                (!term || s.name.toLowerCase().includes(term)),
            )
            .map(scheduleRow),
          query.page,
          query.pageSize,
        );
      }),
    createSchedule: (body) =>
      run(() => {
        manage();
        const input = parseInput(CreateReportScheduleRequest, body);
        const t = input.target;
        const sourceKey =
          t.kind === 'NEW'
            ? t.report.definition.dataSource
            : t.kind === 'SAVED'
              ? findSaved(t.id).dataSource
              : (SYSTEM.find((x) => x.key === t.key)?.source ?? '');
        const recipientUsers = recipientsOk(
          sourceKey,
          input.recipientUserIds,
          input.recipientEmails,
        );
        let target: ReportScheduleDetail['target'];
        let reportName: string;
        let category: Category;
        if (input.target.kind === 'NEW') {
          const r = saveFrom(input.target.report);
          target = { kind: 'SAVED', id: r.id };
          reportName = r.name;
          category = r.category;
          r.scheduleCount += 1;
        } else if (input.target.kind === 'SAVED') {
          const r = findSaved(input.target.id);
          target = { kind: 'SAVED', id: r.id };
          reportName = r.name;
          category = r.category;
          r.scheduleCount += 1;
        } else {
          const s = SYSTEM.find((x) => x.key === (input.target as { key: string }).key);
          if (!s) throw fail(404, 'NOT_FOUND', 'That report was not found.');
          target = { kind: 'SYSTEM', key: s.key };
          reportName = s.name;
          category = s.category;
        }
        const s: ReportScheduleDetail = {
          id: id('c800'),
          name: input.name,
          reportName,
          category,
          frequency: input.frequency,
          description: describe(input),
          nextRunAt: input.active ? nextOf(input) : null,
          lastRunAt: null,
          lastStatus: null,
          recipientCount: recipientUsers.length,
          formats: input.formats,
          owner: person,
          active: input.active,
          target,
          dataSource: sourceKey,
          weekday: input.weekday ?? null,
          dayOfMonth: input.dayOfMonth ?? null,
          monthOfYear: input.monthOfYear ?? null,
          intervalCount: input.intervalCount ?? null,
          intervalUnit: input.intervalUnit ?? null,
          startsOn: input.startsOn ?? null,
          runTime: input.runTime,
          timezone: 'America/New_York',
          datePreset: input.datePreset,
          recipientUsers,
          recipientEmails: [],
          deliverEmail: input.deliverEmail,
          deliverInApp: input.deliverInApp,
          consecutiveFailures: 0,
          createdAt: nowIso(),
        };
        schedules.unshift(s);
        return s;
      }),
    schedule: (sid) => run(() => findSchedule(sid)),
    updateSchedule: (sid, body) =>
      run(() => {
        manage();
        const input = parseInput(UpdateReportScheduleRequest, body);
        const s = findSchedule(sid);
        const { recipientUserIds, recipientEmails, ...fields } = input;
        if (recipientUserIds || recipientEmails) {
          s.recipientUsers = recipientsOk(
            s.dataSource,
            recipientUserIds ?? s.recipientUsers.map((u) => u.userId),
            recipientEmails ?? [],
          );
          s.recipientEmails = [];
          s.recipientCount = s.recipientUsers.length;
        }
        Object.assign(
          s,
          Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
        );
        s.description = describe(s);
        s.nextRunAt = s.active ? nextOf(s) : null;
        return s;
      }),
    pauseSchedule: (sid) =>
      run(() => {
        manage();
        const s = findSchedule(sid);
        s.active = false;
        return s;
      }),
    resumeSchedule: (sid) =>
      run(() => {
        manage();
        const s = findSchedule(sid);
        s.active = true;
        return s;
      }),
    duplicateSchedule: (sid) =>
      run(() => {
        manage();
        const s = findSchedule(sid);
        const c = { ...copy(s), id: id('c800'), name: `${s.name} (Copy)`, active: false };
        schedules.unshift(c);
        return c;
      }),
    runScheduleNow: (sid) =>
      run(() => {
        manage();
        const s = findSchedule(sid);
        s.lastRunAt = nowIso();
        s.lastStatus = 'SUCCEEDED';
        const rid = id('c600');
        const v: ReportRunStatusView = {
          runId: rid,
          kind: 'SCHEDULED',
          status: 'SUCCEEDED',
          title: s.reportName,
          ...targetIds(s.target as never),
          rangeFrom: null,
          rangeTo: null,
          formats: s.formats,
          canDownload: true,
          format: s.formats[0] ?? 'PDF',
          rowCount: 12,
          errorCode: null,
          fileName: `${s.name.toLowerCase().replace(/\W+/g, '-')}.pdf`,
          ready: true,
          createdAt: nowIso(),
          finishedAt: nowIso(),
        };
        runs.set(rid, v);
        history.set(sid, [
          ranRow({ runId: rid, createdAt: nowIso(), finishedAt: nowIso(), formats: s.formats }),
          ...(history.get(sid) ?? []),
        ]);
        return v;
      }),
    scheduleRuns: (sid, q = {}) =>
      run(() => {
        const s = findSchedule(sid);
        const query = parseInput(ReportRunHistoryQuery, q);
        const rows = page(history.get(sid) ?? [], query.page, query.pageSize);
        if (query.page === 1 && s.active && s.nextRunAt)
          rows.items = [
            ranRow({
              runId: null,
              scheduledFor: s.nextRunAt,
              status: 'QUEUED',
              createdAt: null,
              finishedAt: null,
              formats: [],
              canCancel: role !== 'STAFF',
            }),
            ...rows.items,
          ];
        return rows;
      }),
    cancelScheduleRun: (sid, body) =>
      run(() => {
        manage();
        const { scheduledFor } = parseInput(CancelReportRunRequest, body);
        const s = findSchedule(sid);
        if (!s.active || !s.nextRunAt || Date.parse(s.nextRunAt) !== Date.parse(scheduledFor))
          throw fail(409, 'RUN_NOT_PENDING', 'That run already started.');
        history.set(sid, [
          ranRow({
            runId: id('c600'),
            scheduledFor,
            status: 'CANCELED',
            createdAt: nowIso(),
            finishedAt: nowIso(),
            canceledBy: person,
            formats: [],
          }),
          ...(history.get(sid) ?? []),
        ]);
        s.nextRunAt = nextOf(s, new Date(scheduledFor));
        return s;
      }),
    deleteSchedule: (sid) =>
      run(() => {
        manage();
        findSchedule(sid);
        schedules.splice(
          schedules.findIndex((x) => x.id === sid),
          1,
        );
        return { ok: true as const };
      }),

    settings: () => run(() => settings),
    saveSettings: (body) =>
      run(() => {
        manage();
        const input = parseInput(SaveReportSettingsRequest, body);
        settings = {
          ...settings,
          ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
          updatedAt: nowIso(),
        } as ReportSettingsView;
        return settings;
      }),
  };
}
