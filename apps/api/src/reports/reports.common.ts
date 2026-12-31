import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type {
  ReportCatalogItem,
  ReportCategory,
  ReportCompareTo,
  ReportDatePreset,
  ReportDefinitionView,
  ReportErrorCode,
} from '@firmivra/types';
import { isGridFirmRole, roleCan } from '@firmivra/types';
import type { TenantContext } from '../common/request-context.js';
import type { Filters } from './engine.js';

const refusal = (code: ReportErrorCode, message: string) =>
  new ConflictException({ code, message });

export const reportErrors = {
  duplicateName: () => refusal('DUPLICATE_NAME', 'A saved report with this name already exists'),
  saveConflict: () =>
    refusal('SAVE_CONFLICT', 'Someone saved this after you opened it. Reload and try again.'),
  archived: () => refusal('REPORT_ARCHIVED', 'Restore the report before changing it'),
  notAMember: () => refusal('NOT_A_MEMBER', 'That person is not a member of the firm'),
  recipientNotAllowed: (message: string) => refusal('RECIPIENT_NOT_ALLOWED', message),
  runNotReady: () => refusal('RUN_NOT_READY', 'The file is not ready yet'),
  runNotPending: () =>
    refusal('RUN_NOT_PENDING', 'That run already started or is no longer the next one'),
  invalidDefinition: (details: { path: string; message: string }[]) =>
    new BadRequestException({
      code: 'INVALID_DEFINITION',
      message: 'The report is not valid for its data source',
      details,
    }),
  invalidRange: (message: string) => new BadRequestException({ code: 'INVALID_RANGE', message }),
  fieldNotAllowed: (fields: string[]) =>
    new ForbiddenException({
      code: 'FIELD_NOT_ALLOWED',
      message: 'You do not have access to some of these fields',
      details: fields.map((f) => ({ path: f, message: 'Restricted' })),
    }),
  exportNotAllowed: () =>
    new ForbiddenException({ code: 'EXPORT_NOT_ALLOWED', message: 'You may not export reports' }),
  notTheOwner: () =>
    new ForbiddenException({
      code: 'NOT_THE_OWNER',
      message: 'Only its owner, an Owner or an Admin can change this',
    }),
  forbidden: () =>
    new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have access to this action' }),
  invalid: (path: string, message: string) =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'The request is not valid',
      details: [{ path, message }],
    }),
};

export type Role = 'OWNER' | 'ADMIN' | 'STAFF';
const isAdminTenant = (t: TenantContext | undefined) =>
  t?.kind === 'staff' && (t.role === 'OWNER' || t.role === 'ADMIN');
const grid = (t: TenantContext | undefined, cap: 'MANAGE' | 'CREATE' | 'EDIT' | 'EXPORT') =>
  t?.kind === 'staff' && isGridFirmRole(t.role) && roleCan(t.role, 'REPORTS', cap);

/** Owner and Admin, or a grid role with Manage on Reports: money and team data, sensitive fields. */
export const canSeeRestricted = (t: TenantContext | undefined) =>
  isAdminTenant(t) || grid(t, 'MANAGE');
/** Saving, scheduling and changing reports. */
export const canWrite = (t: TenantContext | undefined) =>
  isAdminTenant(t) || grid(t, 'CREATE') || grid(t, 'EDIT') || grid(t, 'MANAGE');
export const canExport = (t: TenantContext | undefined) =>
  isAdminTenant(t) || grid(t, 'EXPORT') || grid(t, 'MANAGE');
export const isAdmin = isAdminTenant;

export function requireWrite(t: TenantContext | undefined): void {
  if (!canWrite(t)) throw reportErrors.forbidden();
}

/**
 * Reports Review 3 row 17: only an Owner or an Admin makes, copies or changes a custom schedule,
 * whatever else a role may do. Standard schedules follow `requireWrite` alone.
 */
export function requireCustom(t: TenantContext | undefined, ...frequencies: string[]): void {
  if (frequencies.includes('CUSTOM') && !isAdmin(t)) throw reportErrors.forbidden();
}

export const CATEGORY_LABELS: Record<ReportCategory, string> = {
  FINANCIAL: 'Financial Reports',
  CLIENT: 'Client Reports',
  TAX: 'Tax Reports',
  BOOKKEEPING: 'Bookkeeping Reports',
  PAYROLL: 'Payroll Reports',
  LEADS: 'Lead Reports',
  COMMUNICATIONS: 'Communication Reports',
  TEAM_PRODUCTIVITY: 'Team Productivity',
  ADVISORY: 'Advisory Reports',
};

// ---------- The built-in quick reports (system definitions in code) ----------

export const EMPTY_FILTERS: Filters = { logic: 'AND', conditions: [], groups: [] };

interface SystemDef extends ReportCatalogItem {
  definition: Omit<ReportDefinitionView, 'date' | 'category' | 'dataSource'> & {
    date?: ReportDefinitionView['date'];
  };
}

const base = {
  filters: EMPTY_FILTERS,
  groupBy: null,
  sortBy: null,
  sortDescending: false,
  showTotals: false,
  showPercentage: false,
  compareTo: 'NONE' as ReportCompareTo,
  chartType: 'AUTO' as const,
  showDataLabels: false,
  showLegend: true,
  includeTaxRevenue: false,
};

export const SYSTEM_REPORTS: readonly SystemDef[] = [
  {
    key: 'revenue_summary',
    name: 'Revenue Summary',
    description: 'Payments received in the period, with totals.',
    category: 'FINANCIAL',
    dataSource: 'payments_received',
    definition: {
      ...base,
      columns: ['invoice', 'client', 'amount', 'method', 'paidOn'],
      filters: {
        logic: 'AND',
        conditions: [{ field: 'status', op: 'IS', value: 'SUCCEEDED' }],
        groups: [],
      },
      sortBy: 'paidOn',
      sortDescending: true,
      showTotals: true,
      compareTo: 'PREVIOUS_PERIOD',
    },
  },
  {
    key: 'outstanding_invoices',
    name: 'Outstanding Invoices',
    // Reports Review 3 R-N02: original less discount less paid is the balance due.
    description:
      'What is left to pay on each open invoice: the original total, discount, payments and balance due.',
    category: 'FINANCIAL',
    dataSource: 'receivables',
    definition: {
      ...base,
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
      sortBy: 'dueOn',
      showTotals: true,
    },
  },
  {
    // Reports Review 3 R04: one row per bucket, in aging order.
    key: 'ar_aging',
    name: 'AR Aging',
    description:
      'What clients still owe, by days past the due date: Current, 1-30, 31-60, 61-90 and 91+ days.',
    category: 'FINANCIAL',
    dataSource: 'receivables',
    definition: {
      ...base,
      columns: ['balanceDue', 'total', 'paid'],
      groupBy: 'agingBucket',
      sortBy: 'agingBucket',
      showTotals: true,
    },
  },
  {
    key: 'invoices_by_status',
    name: 'Invoices by Status',
    description: 'Invoice counts and totals by status.',
    category: 'FINANCIAL',
    dataSource: 'invoices_payments',
    definition: {
      ...base,
      columns: ['total'],
      groupBy: 'status',
      showTotals: true,
      showPercentage: true,
    },
  },
  {
    key: 'new_clients',
    name: 'New Clients',
    description: 'Clients added in the period.',
    category: 'CLIENT',
    dataSource: 'clients',
    definition: {
      ...base,
      columns: ['name', 'accountType', 'status', 'assignedTo', 'createdOn'],
      sortBy: 'createdOn',
      sortDescending: true,
      compareTo: 'PREVIOUS_PERIOD',
    },
  },
  {
    key: 'clients_by_status',
    name: 'Clients by Status',
    description: 'How many clients are in each status.',
    category: 'CLIENT',
    dataSource: 'clients',
    definition: { ...base, columns: [], groupBy: 'status', showTotals: true, showPercentage: true },
  },
  {
    key: 'clients_by_source',
    name: 'Clients by Source',
    description: 'Where clients came from.',
    category: 'CLIENT',
    dataSource: 'clients',
    definition: { ...base, columns: [], groupBy: 'source', showTotals: true, showPercentage: true },
  },
  // Reports Review 3 R04, Item 11: retention, clients by service and lifecycle.
  {
    key: 'client_retention',
    name: 'Client Retention',
    description: 'Of the clients who joined each month, how many are still clients today.',
    category: 'CLIENT',
    dataSource: 'client_retention',
    definition: {
      ...base,
      columns: ['retained', 'left', 'retentionRate'],
      groupBy: 'cohort',
      sortBy: 'cohort',
      showTotals: true,
    },
  },
  {
    key: 'clients_by_service',
    name: 'Clients by Service',
    description: 'How many clients have each service today.',
    category: 'CLIENT',
    dataSource: 'client_services',
    definition: {
      ...base,
      columns: [],
      filters: {
        logic: 'AND',
        conditions: [{ field: 'serviceStatus', op: 'IS', value: 'ACTIVE' }],
        groups: [],
      },
      groupBy: 'service',
      showTotals: true,
      showPercentage: true,
    },
  },
  {
    key: 'client_lifecycle',
    name: 'Client Lifecycle',
    description: 'How many clients are at each stage today, from new to archived.',
    category: 'CLIENT',
    dataSource: 'client_lifecycle',
    definition: {
      ...base,
      columns: [],
      groupBy: 'stage',
      sortBy: 'stage',
      showTotals: true,
      showPercentage: true,
    },
  },
  {
    key: 'returns_filed',
    name: 'Returns Filed',
    description: 'Returns filed in the period, by preparer and type.',
    category: 'TAX',
    dataSource: 'tax_returns',
    definition: {
      ...base,
      columns: ['client', 'taxYear', 'filingType', 'status', 'preparer', 'filedOn'],
      sortBy: 'filedOn',
      sortDescending: true,
      compareTo: 'PREVIOUS_PERIOD',
    },
  },
  {
    key: 'returns_by_filing_status',
    name: 'Returns by Filing Status',
    description: 'Filed returns by status (filed, accepted, rejected).',
    category: 'TAX',
    dataSource: 'tax_returns',
    definition: { ...base, columns: [], groupBy: 'status', showTotals: true, showPercentage: true },
  },
  // C18 (Tax Planning Review 2): the Tax Planning service area's own quick reports.
  {
    key: 'tax_plan_savings',
    name: 'Projected Savings by Plan',
    description: 'Each planning plan with its status and projected (estimated) savings.',
    category: 'TAX',
    dataSource: 'tax_plans',
    definition: {
      ...base,
      columns: ['client', 'plan', 'planYear', 'status', 'assignedTo', 'projectedSavings'],
      sortBy: 'projectedSavings',
      sortDescending: true,
      showTotals: true,
    },
  },
  {
    key: 'tax_plans_by_status',
    name: 'Planning Plans by Status',
    description: 'Planning plans by status, with their projected savings.',
    category: 'TAX',
    dataSource: 'tax_plans',
    definition: { ...base, columns: [], groupBy: 'status', showTotals: true, showPercentage: true },
  },
  // Business Advisory Review 3 BA-02: the Advisory category's own quick reports.
  {
    key: 'advisory_plans',
    name: 'Advisory Plans and Approvals',
    description:
      'Each business plan with its status, current version and whether the client approved it.',
    category: 'ADVISORY',
    dataSource: 'advisory',
    definition: {
      ...base,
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
  },
  {
    key: 'advisory_plans_by_approval',
    name: 'Plans by Client Approval',
    description: 'Business plans approved by the client, pending approval, or not yet sent for it.',
    category: 'ADVISORY',
    dataSource: 'advisory',
    definition: {
      ...base,
      columns: [],
      groupBy: 'clientApproval',
      showTotals: true,
      showPercentage: true,
    },
  },
  // Reports Review 3 R-N02: compliance reporting, in Tax Reports.
  {
    key: 'compliance_deadlines',
    name: 'Compliance & Deadlines',
    description: 'Open deadlines by effective due date, with their status and days left.',
    category: 'TAX',
    dataSource: 'compliance_deadlines',
    definition: {
      ...base,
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
      filters: {
        logic: 'AND',
        conditions: [
          {
            field: 'status',
            op: 'IS_ANY_OF',
            value: ['OVERDUE', 'DUE_SOON', 'UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'],
          },
        ],
        groups: [],
      },
      sortBy: 'effectiveDue',
    },
  },
  {
    key: 'deadlines_by_status',
    name: 'Deadlines by Status',
    description: 'Every deadline by status: overdue, due soon, upcoming, completed and the rest.',
    category: 'TAX',
    dataSource: 'compliance_deadlines',
    definition: { ...base, columns: [], groupBy: 'status', showTotals: true, showPercentage: true },
  },
  // Reports Review 3 R03: the categories whose data comes from a connected service.
  {
    key: 'bookkeeping_status',
    name: 'Bookkeeping Status',
    description: 'Each bookkeeping client with its status, accounting software and last sync.',
    category: 'BOOKKEEPING',
    dataSource: 'bookkeeping_clients',
    definition: {
      ...base,
      columns: ['client', 'status', 'software', 'syncStatus', 'lastSyncOn', 'nextReportDueOn'],
      sortBy: 'client',
    },
  },
  {
    key: 'payroll_summary',
    name: 'Payroll Summary',
    description: 'Pay runs in the period, with their status and confirmed amounts.',
    category: 'PAYROLL',
    dataSource: 'payroll_runs',
    definition: {
      ...base,
      columns: ['client', 'payDate', 'status', 'employees', 'grossPay', 'netPay', 'totalCost'],
      sortBy: 'payDate',
      sortDescending: true,
      showTotals: true,
    },
  },
  {
    key: 'communication_performance',
    name: 'Communication Performance',
    description: 'Campaigns sent in the period, with their delivery results.',
    category: 'COMMUNICATIONS',
    dataSource: 'campaigns',
    definition: {
      ...base,
      columns: [
        'campaign',
        'channel',
        'sentOn',
        'sent',
        'delivered',
        'failed',
        'opened',
        'clicked',
      ],
      sortBy: 'sentOn',
      sortDescending: true,
      showTotals: true,
    },
  },
  {
    key: 'lead_sources',
    name: 'Lead Sources',
    description: 'Where leads come from.',
    category: 'LEADS',
    dataSource: 'leads',
    definition: {
      ...base,
      columns: [],
      groupBy: 'source',
      showTotals: true,
      showPercentage: true,
      compareTo: 'PREVIOUS_PERIOD',
    },
  },
  {
    key: 'lead_pipeline',
    name: 'Lead Pipeline',
    description: 'Leads by stage.',
    category: 'LEADS',
    dataSource: 'leads',
    definition: { ...base, columns: [], groupBy: 'status', showTotals: true, showPercentage: true },
  },
  {
    key: 'task_workload',
    name: 'Task Workload',
    description: 'Tasks by person.',
    category: 'TEAM_PRODUCTIVITY',
    dataSource: 'tasks',
    definition: { ...base, columns: [], groupBy: 'assignedTo', showTotals: true },
  },
  {
    key: 'overdue_tasks',
    name: 'Overdue Tasks',
    description: 'Open tasks past their due date.',
    category: 'TEAM_PRODUCTIVITY',
    dataSource: 'tasks',
    definition: {
      ...base,
      columns: ['title', 'client', 'priority', 'assignedTo', 'dueOn'],
      filters: {
        logic: 'AND',
        conditions: [{ field: 'overdue', op: 'IS', value: true }],
        groups: [],
      },
      sortBy: 'dueOn',
    },
  },
  {
    // SM3: Staff Management's Reports shortcut opens this one.
    key: 'staff_team',
    name: 'Staff & Team',
    description: 'The team: role, status, job title, assigned clients and open work per person.',
    category: 'TEAM_PRODUCTIVITY',
    dataSource: 'team_members',
    definition: {
      ...base,
      columns: ['name', 'role', 'jobTitle', 'status', 'clients', 'openTasks', 'overdueTasks'],
      sortBy: 'name',
    },
  },
];

export const systemReport = (key: string) => SYSTEM_REPORTS.find((r) => r.key === key);

// ---------- Definitions as the database stores them ----------

const COMPARE_DB: Record<ReportCompareTo, string | null> = {
  NONE: null,
  PREVIOUS_PERIOD: 'previous_period',
  SAME_PERIOD_LAST_YEAR: 'same_period_last_year',
};
export const compareToDb = (c: ReportCompareTo) => COMPARE_DB[c];
export const compareFromDb = (include: boolean, value: string | null): ReportCompareTo =>
  include && value === 'previous_period'
    ? 'PREVIOUS_PERIOD'
    : include && value === 'same_period_last_year'
      ? 'SAME_PERIOD_LAST_YEAR'
      : 'NONE';

export interface DefinitionRow {
  category: ReportCategory;
  dataSource: string;
  columns: string[];
  filters: unknown;
  groupBy: string | null;
  sortBy: string | null;
  sortDescending: boolean;
  showTotals: boolean;
  showPercentage: boolean;
  includeComparison: boolean;
  compareTo: string | null;
  dateRule: 'FIXED' | 'ROLLING';
  datePreset: string | null;
  dateFrom: Date | null;
  dateTo: Date | null;
  chartType: string;
  showDataLabels: boolean;
  showLegend: boolean;
  includeTaxRevenue: boolean;
}

/** Field names are stored lower_snake (the database pattern); the API's keys are camelCase. */
export const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
export const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** The database keeps filters as an array; ours is one group object, stored as its only item. */
const asFilters = (raw: unknown): Filters => {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const f = (first && typeof first === 'object' ? first : {}) as Partial<Filters>;
  return {
    logic: f.logic === 'OR' ? 'OR' : 'AND',
    conditions: f.conditions ?? [],
    groups: f.groups ?? [],
  };
};

export function toView(r: DefinitionRow): ReportDefinitionView {
  return {
    category: r.category,
    dataSource: r.dataSource,
    columns: r.columns.map(camel),
    filters: asFilters(r.filters) as ReportDefinitionView['filters'],
    groupBy: r.groupBy ? camel(r.groupBy) : null,
    sortBy: r.sortBy ? camel(r.sortBy) : null,
    sortDescending: r.sortDescending,
    showTotals: r.showTotals,
    showPercentage: r.showPercentage,
    compareTo: compareFromDb(r.includeComparison, r.compareTo),
    date:
      r.dateRule === 'FIXED' && r.dateFrom && r.dateTo
        ? {
            rule: 'FIXED',
            from: r.dateFrom.toISOString().slice(0, 10),
            to: r.dateTo.toISOString().slice(0, 10),
          }
        : { rule: 'ROLLING', preset: (r.datePreset ?? 'this_year') as ReportDatePreset },
    chartType: r.chartType.toUpperCase() as ReportDefinitionView['chartType'],
    showDataLabels: r.showDataLabels,
    showLegend: r.showLegend,
    includeTaxRevenue: r.includeTaxRevenue,
  };
}

/** A definition (validated by the contract) as columns of `report_definitions`. */
export function toRow(d: ReportDefinitionView) {
  return {
    category: d.category,
    dataSource: d.dataSource,
    columns: d.columns.map(snake),
    filters: [d.filters] as unknown as object,
    groupBy: d.groupBy ? snake(d.groupBy) : null,
    sortBy: d.sortBy ? snake(d.sortBy) : null,
    sortDescending: d.sortDescending,
    showTotals: d.showTotals,
    showPercentage: d.showPercentage,
    includeComparison: d.compareTo !== 'NONE',
    compareTo: compareToDb(d.compareTo),
    dateRule: d.date.rule,
    datePreset: d.date.rule === 'ROLLING' ? d.date.preset : null,
    dateFrom: d.date.rule === 'FIXED' ? new Date(`${d.date.from}T00:00:00.000Z`) : null,
    dateTo: d.date.rule === 'FIXED' ? new Date(`${d.date.to}T00:00:00.000Z`) : null,
    // The database has no pie chart: it is stored as a donut.
    chartType: d.chartType === 'PIE' ? 'donut' : d.chartType.toLowerCase(),
    showDataLabels: d.showDataLabels,
    showLegend: d.showLegend,
    includeTaxRevenue: d.includeTaxRevenue,
  };
}

/** A safe file name from a report name and a range: letters, digits and dashes, never data. */
export const safeFileName = (name: string, from: string, to: string, ext: string) =>
  `${
    name
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'report'
  }_${from}_${to}.${ext}`;
