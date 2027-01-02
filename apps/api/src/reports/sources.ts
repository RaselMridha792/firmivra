import type { TxClient } from '@firmivra/db';
import {
  AdvisoryPlanStatus,
  BookkeepingStatus,
  BookkeepingSyncStatus,
  ClientStatus,
  CommunicationChannel,
  ComplianceDisplayStatus,
  DeadlineType,
  EngagementStatus,
  InvoiceStatus,
  LeadSource,
  LeadStatus,
  MembershipRole,
  MembershipStatus,
  PaymentStatus,
  PayrollRunStatus,
  ReportCadence,
  type ReportCategory,
  type ReportDataSource,
  type ReportField,
  type ReportRowLink,
  TaskPriority,
  TaskStatus,
  TaxPlanStatus,
  TaxReturnStatus,
  planTypeLabel,
} from '@firmivra/types';
import { newestApproved, OPEN_GOAL_STATUSES, planApprovals } from '../advisory/advisory.common.js';
import { readSettings } from '../bookkeeping/bookkeeping-status.service.js';
import { providerLabel, syncStatusOf } from '../bookkeeping/bookkeeping.shared.js';
import { DEFAULT_SETTINGS } from '../compliance/compliance.mappers.js';
import {
  dateSelect,
  daysBetween,
  displayStatusOf,
  effectiveDue,
  OPEN_STATUSES,
  parseDay,
} from '../compliance/compliance.shared.js';
import { providerLabel as payrollProviderLabel } from '../payroll/payroll.shared.js';
import { categoryOf, planInclude } from '../tax-planning/plan-read.service.js';
import { planTotals } from '../tax-planning/tax-planning.common.js';
import { LIVE_TASK, liveClient } from '../tasks/task-common.js';
import { memberNames } from '../workspaces/common.js';

// The report catalog: each data source says what a report can show, group, sort and filter on, and
// how to load its rows. One query layer serves the dashboard cards, the quick reports, the
// builder's preview, saved reports, exports and schedules, so they reconcile. Rows are the firm's
// own (the caller's transaction is in the firm's scope), and a caller who only reaches some clients
// (Staff) loads only those clients' rows. A source's rows carry cells by field key: dates are local
// calendar days (the firm's time zone), money is cents, a value the source does not have is null.

export type Cell = string | number | boolean | null;

export interface Row {
  id: string;
  cells: Record<string, Cell>;
  links: ReportRowLink[];
}

export interface LoadContext {
  tx: TxClient;
  businessId: string;
  /** The firm's time zone: a day is the firm's day. */
  timezone: string;
  actor: { userId: string; role: 'OWNER' | 'ADMIN' | 'STAFF' };
  /** The caller reaches only the clients assigned to them (Staff). */
  reachOnly: boolean;
  /** The range to load, as local days, widened by a day each side; the engine filters exactly. */
  from: string;
  to: string;
}

export interface SourceDef {
  key: string;
  category: ReportCategory;
  label: string;
  description: string;
  /** The date field ranges apply to; null for a list with no date to range by (the team). */
  dateField: string | null;
  defaultColumns: string[];
  fields: ReportField[];
  supportsComparison: boolean;
  supportsTaxToggle: boolean;
  /** Only Owner and Admin (and a role with Manage on Reports) may use it: money and team data. */
  restricted: boolean;
  /** The breakdown chart's field when the report has no grouping (else the first status field). */
  breakdownBy?: string;
  /** The money field a report leads with when it shows it: its first card, chart and breakdown. */
  measure?: string;
  /** What the report's figures are, said under its title. */
  basis?: string;
  /**
   * Percent fields that are a share of the rows: the yes/no (1 or 0) number field each counts. Worked
   * out for a group, the total and the card, never added up.
   */
  rates?: Readonly<Record<string, string>>;
  /** What its rows are called on the count card, when the label is not that ("Deadlines"). */
  rowsLabel?: string;
  /** What a field counts, said under the title of a report that shows it. */
  fieldBasis?: Readonly<Record<string, string>>;
  /** Status fields whose options are in order (aging): sorted and drawn that way, not by letter. */
  ordered?: readonly string[];
  load(ctx: LoadContext): Promise<Row[]>;
}

/** The most rows one report loads: past this the caller narrows the range or the filters. */
export const MAX_ROWS = 20_000;

export const localDay = (d: Date | null | undefined, timezone: string): string | null =>
  d
    ? new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d)
    : null;

const shift = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};
/** The window of instants that can fall on the local days from..to in any zone. */
export const windowOf = (from: string, to: string) => ({ gte: shift(from, -1), lte: shift(to, 2) });

const field = (
  key: string,
  label: string,
  type: ReportField['type'],
  o: Partial<
    Pick<
      ReportField,
      'groupable' | 'sortable' | 'filterable' | 'aggregatable' | 'locked' | 'sensitive'
    >
  > & {
    options?: readonly string[];
  } = {},
): ReportField => ({
  key,
  label,
  type,
  options: (o.options ?? []).map((v) => ({
    value: v,
    label: v
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/^./, (c) => c.toUpperCase()),
  })),
  groupable: o.groupable ?? (type === 'STATUS' || type === 'TEXT' || type === 'BOOLEAN'),
  sortable: o.sortable ?? true,
  filterable: o.filterable ?? true,
  aggregatable: o.aggregatable ?? (type === 'MONEY' || type === 'NUMBER'),
  locked: o.locked ?? false,
  sensitive: o.sensitive ?? false,
});

const link = (kind: ReportRowLink['kind'], id: string): ReportRowLink => ({ kind, id });

/**
 * RP-F21 (Octavia's Reports review, Oct 28): what a money total counts, by source and field, said
 * on its KPI. Revenue Summary is collected payments; invoice reports are invoiced amounts (the
 * defaults until Octavia confirms, RP-Y04).
 */
export const MONEY_BASIS: Readonly<Record<string, string>> = {
  'invoices_payments.subtotal':
    'Invoiced: the invoices issued in the range, by invoice date, paid or not, before tax.',
  'invoices_payments.tax': 'Invoiced: the tax on the invoices issued in the range.',
  'invoices_payments.total':
    'Invoiced: the invoices issued in the range, by invoice date, paid or not, tax included.',
  'receivables.balanceDue':
    'Still owed today: the invoice total, tax included, less the payments received on it.',
  'receivables.originalTotal':
    'The unpaid invoices as billed, before any discount, tax included. Less discount and paid, it is the balance due.',
  'receivables.discount': 'Discounts given on the unpaid invoices, taken off once.',
  'receivables.total': 'The full amount of the unpaid invoices, after any discount, tax included.',
  'receivables.paid': 'Payments received so far on the unpaid invoices, online or recorded.',
  'payroll_runs.grossPay': 'Confirmed gross pay of the submitted runs paid in the range.',
  'payroll_runs.netPay': 'Confirmed net pay of the submitted runs paid in the range.',
  'payroll_runs.totalCost':
    'Confirmed gross pay plus employer taxes and benefits, of the submitted runs paid in the range.',
  'payments_received.amount':
    'Collected: payments received in the range, by paid date, including any tax they paid; tips are apart.',
  'payments_received.tip': 'Collected: tips paid with payments received in the range.',
};

// ---------- Clients ----------

const clients: SourceDef = {
  key: 'clients',
  category: 'CLIENT',
  label: 'Clients',
  description: 'The firm’s clients, with their status, source and who is assigned.',
  dateField: 'createdOn',
  defaultColumns: ['name', 'accountType', 'status', 'assignedTo', 'createdOn'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: false,
  fields: [
    field('name', 'Client Name', 'TEXT', { locked: true, groupable: false }),
    field('accountType', 'Client Type', 'STATUS', { options: ['INDIVIDUAL', 'BUSINESS'] }),
    field('status', 'Status', 'STATUS', { options: ClientStatus.options }),
    field('source', 'Source', 'TEXT'),
    field('assignedTo', 'Assigned To', 'TEXT'),
    field('createdOn', 'Created', 'DATE', { groupable: false }),
    field('clientSince', 'Client Since', 'DATE', { groupable: false }),
    field('email', 'Email', 'TEXT', { sensitive: true, groupable: false }),
    field('phone', 'Phone', 'TEXT', { sensitive: true, groupable: false }),
  ],
  async load(c) {
    const rows = await c.tx.client.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        createdAt: windowOf(c.from, c.to),
        ...(c.reachOnly ? { assignedUserId: c.actor.userId } : {}),
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        displayName: true,
        accountType: true,
        status: true,
        source: true,
        assignedUserId: true,
        createdAt: true,
        clientSince: true,
        email: true,
        phone: true,
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.assignedUserId),
    );
    return rows.map((r) => ({
      id: r.id,
      cells: {
        name: r.displayName,
        accountType: r.accountType,
        status: r.status,
        source: r.source,
        assignedTo: r.assignedUserId ? (names.get(r.assignedUserId) ?? null) : null,
        createdOn: localDay(r.createdAt, c.timezone),
        clientSince: r.clientSince?.toISOString().slice(0, 10) ?? null,
        email: r.email,
        phone: r.phone,
      },
      links: [link('CLIENT', r.id)],
    }));
  },
};

// ---------- Invoices ----------

const invoices: SourceDef = {
  key: 'invoices_payments',
  category: 'FINANCIAL',
  label: 'Invoices',
  description: 'Invoices with their status, amounts and due dates.',
  dateField: 'issuedOn',
  defaultColumns: ['number', 'client', 'status', 'total', 'issuedOn', 'dueOn'],
  supportsComparison: true,
  supportsTaxToggle: true,
  restricted: true,
  fields: [
    field('number', 'Invoice Number', 'TEXT', { locked: true, groupable: false }),
    field('client', 'Client', 'TEXT'),
    field('status', 'Status', 'STATUS', { options: InvoiceStatus.options }),
    // RP-F21: invoice amounts are invoiced (by invoice date, paid or not).
    field('subtotal', 'Invoiced Subtotal', 'MONEY'),
    field('tax', 'Invoiced Tax', 'MONEY'),
    field('total', 'Invoiced Total', 'MONEY'),
    field('issuedOn', 'Invoice Date', 'DATE', { groupable: false }),
    field('dueOn', 'Due Date', 'DATE', { groupable: false }),
    field('paidOn', 'Paid Date', 'DATE', { groupable: false }),
    field('daysOverdue', 'Days Overdue', 'NUMBER', { aggregatable: false }),
    field('assignedTo', 'Assigned To', 'TEXT'),
  ],
  async load(c) {
    const today = localDay(new Date(), c.timezone)!;
    const rows = await c.tx.invoice.findMany({
      where: {
        businessId: c.businessId,
        status: { not: 'DRAFT' },
        issuedAt: windowOf(c.from, c.to),
        ...(c.reachOnly ? { client: { assignedUserId: c.actor.userId } } : {}),
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        number: true,
        status: true,
        subtotalCents: true,
        taxCents: true,
        totalCents: true,
        issuedAt: true,
        dueOn: true,
        paidAt: true,
        assignedUserId: true,
        clientId: true,
        client: { select: { displayName: true } },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.assignedUserId),
    );
    return rows.map((r) => {
      const due = r.dueOn?.toISOString().slice(0, 10) ?? null;
      return {
        id: r.id,
        cells: {
          number: r.number,
          client: r.client.displayName,
          status: r.status,
          subtotal: r.subtotalCents,
          tax: r.taxCents,
          total: r.totalCents,
          issuedOn: localDay(r.issuedAt, c.timezone),
          dueOn: due,
          paidOn: localDay(r.paidAt, c.timezone),
          daysOverdue:
            r.status === 'OPEN' && due && due < today
              ? Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000)
              : null,
          assignedTo: r.assignedUserId ? (names.get(r.assignedUserId) ?? null) : null,
        },
        links: [link('INVOICE', r.id), link('CLIENT', r.clientId)],
      };
    });
  },
};

// ---------- Receivables (AR Aging, Reports Review 3 R04) ----------

/** The aging buckets, in order. The words are the values, so a filter, a cell and a file agree. */
export const AGING_BUCKETS = [
  'Current',
  '1-30 days',
  '31-60 days',
  '61-90 days',
  '91+ days',
] as const;

/** Whole days past the due date; 0 on the day itself, before it, or with no due date. */
export const daysPastDue = (dueOn: string | null, today: string): number =>
  dueOn && dueOn < today ? Math.round((Date.parse(today) - Date.parse(dueOn)) / 86_400_000) : 0;

/** An invoice's bucket by its due date, never its invoice date: not yet due is Current. */
export function agingBucketOf(dueOn: string | null, today: string): (typeof AGING_BUCKETS)[number] {
  const days = daysPastDue(dueOn, today);
  if (days === 0) return 'Current';
  if (days <= 30) return '1-30 days';
  if (days <= 60) return '31-60 days';
  if (days <= 90) return '61-90 days';
  return '91+ days';
}

/**
 * The open invoices with money still owed, as they stand today: what is owed does not depend on
 * when it was invoiced, so there is no date to range by. Paid is the invoice's own formula
 * (app_invoice_paid_cents): succeeded and later refunded payments, and recorded ones not voided.
 */
const receivables: SourceDef = {
  key: 'receivables',
  category: 'FINANCIAL',
  label: 'Unpaid Invoices',
  description: 'Open invoices with a balance due today, aged from their due date.',
  dateField: null,
  defaultColumns: ['number', 'client', 'dueOn', 'agingBucket', 'total', 'paid', 'balanceDue'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: true,
  breakdownBy: 'agingBucket',
  measure: 'balanceDue',
  ordered: ['agingBucket'],
  basis:
    'All unpaid balances as of today, aged from each invoice’s due date. Not yet due, or with no due date, is Current.',
  fields: [
    field('number', 'Invoice Number', 'TEXT', { locked: true, groupable: false }),
    field('client', 'Client', 'TEXT'),
    field('agingBucket', 'Aging Bucket', 'STATUS', { options: AGING_BUCKETS }),
    // R-N02: original less discount less paid is the balance; `total` already has the discount off.
    field('originalTotal', 'Original Invoice Total', 'MONEY'),
    field('discount', 'Discount', 'MONEY'),
    field('balanceDue', 'Balance Due', 'MONEY'),
    field('total', 'Invoice Total', 'MONEY'),
    field('paid', 'Amount Paid', 'MONEY'),
    field('dueOn', 'Due Date', 'DATE', { groupable: false }),
    field('daysOverdue', 'Days Overdue', 'NUMBER', { aggregatable: false }),
    field('issuedOn', 'Invoice Date', 'DATE', { groupable: false }),
    field('assignedTo', 'Assigned To', 'TEXT'),
  ],
  async load(c) {
    const today = localDay(new Date(), c.timezone)!;
    const rows = await c.tx.invoice.findMany({
      where: {
        businessId: c.businessId,
        status: 'OPEN',
        ...(c.reachOnly ? { client: { assignedUserId: c.actor.userId } } : {}),
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        number: true,
        discountCents: true,
        totalCents: true,
        issuedAt: true,
        dueOn: true,
        assignedUserId: true,
        clientId: true,
        client: { select: { displayName: true } },
        payments: {
          where: { status: { in: ['SUCCEEDED', 'REFUNDED'] } },
          select: { amountCents: true },
        },
        offlinePayments: { where: { voidedAt: null }, select: { amountCents: true } },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.assignedUserId),
    );
    return rows.flatMap((r) => {
      const paid = [...r.payments, ...r.offlinePayments].reduce((n, p) => n + p.amountCents, 0);
      const balanceDue = r.totalCents - paid;
      if (balanceDue <= 0) return [];
      const dueOn = r.dueOn?.toISOString().slice(0, 10) ?? null;
      return [
        {
          id: r.id,
          cells: {
            number: r.number,
            client: r.client.displayName,
            agingBucket: agingBucketOf(dueOn, today),
            originalTotal: r.totalCents + r.discountCents,
            discount: r.discountCents,
            balanceDue,
            total: r.totalCents,
            paid,
            dueOn,
            daysOverdue: daysPastDue(dueOn, today) || null,
            issuedOn: localDay(r.issuedAt, c.timezone),
            assignedTo: r.assignedUserId ? (names.get(r.assignedUserId) ?? null) : null,
          },
          links: [link('INVOICE', r.id), link('CLIENT', r.clientId)],
        },
      ];
    });
  },
};

// ---------- Payments received ----------

/** A payment's method in words: Stripe's method types and the recorded (offline) methods alike. */
export const paymentMethodLabel = (method: string | null): string => {
  switch (method) {
    case 'card':
    case 'CARD':
      return 'Card';
    case 'us_bank_account':
    case 'ACH':
      return 'ACH';
    case 'CASH':
      return 'Cash';
    case 'CHECK':
      return 'Check';
    default:
      return 'Other';
  }
};

/** The services an invoice's lines came from: one name, "Multiple services" or "Custom items". */
const serviceOf = (lines: { itemName: string | null; service: { name: string } | null }[]) => {
  const names = new Set(
    lines.filter((l) => l.service).map((l) => l.itemName ?? l.service?.name ?? ''),
  );
  if (names.size === 1) return [...names][0]!;
  return names.size > 1 ? 'Multiple services' : 'Custom items';
};

const paymentInvoiceSelect = {
  number: true,
  clientId: true,
  client: { select: { displayName: true } },
  lines: { select: { itemName: true, service: { select: { name: true } } } },
} as const;

// IP-F22 (Octavia, Oct 27): payments received are Stripe's (confirmed by its webhook) and the
// ones the firm recorded by hand (Record Payment: check, cash, ACH, card, other), not voided.
const payments: SourceDef = {
  key: 'payments_received',
  category: 'FINANCIAL',
  label: 'Payments',
  description: 'Payments received, by day, method and client.',
  dateField: 'paidOn',
  defaultColumns: ['invoice', 'client', 'amount', 'method', 'paidOn'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: true,
  breakdownBy: 'method',
  fields: [
    field('invoice', 'Invoice', 'TEXT', { locked: true, groupable: false }),
    field('client', 'Client', 'TEXT'),
    field('service', 'Service', 'TEXT'),
    field('status', 'Status', 'STATUS', { options: PaymentStatus.options }),
    // RP-F21: payments are collected (by paid date).
    field('amount', 'Amount Collected', 'MONEY'),
    field('tip', 'Tips Collected', 'MONEY'),
    field('method', 'Payment Method', 'TEXT'),
    field('processor', 'Processor', 'TEXT'),
    field('paidOn', 'Paid Date', 'DATE', { groupable: false }),
  ],
  async load(c) {
    const reach = c.reachOnly ? { invoice: { client: { assignedUserId: c.actor.userId } } } : {};
    const online = await c.tx.payment.findMany({
      where: { businessId: c.businessId, paidAt: windowOf(c.from, c.to), ...reach },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        amountCents: true,
        tipCents: true,
        status: true,
        methodType: true,
        processor: true,
        paidAt: true,
        invoiceId: true,
        invoice: { select: paymentInvoiceSelect },
      },
    });
    const recorded = await c.tx.offlinePayment.findMany({
      where: {
        businessId: c.businessId,
        voidedAt: null,
        receivedOn: windowOf(c.from, c.to),
        ...reach,
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        amountCents: true,
        method: true,
        receivedOn: true,
        invoiceId: true,
        invoice: { select: paymentInvoiceSelect },
      },
    });
    const rows: Row[] = online.map((r) => ({
      id: r.id,
      cells: {
        invoice: r.invoice.number,
        client: r.invoice.client.displayName,
        service: serviceOf(r.invoice.lines),
        status: r.status,
        amount: r.amountCents,
        tip: r.tipCents,
        method: paymentMethodLabel(r.methodType),
        processor: r.processor,
        paidOn: localDay(r.paidAt, c.timezone),
      },
      links: [
        link('PAYMENT', r.id),
        link('INVOICE', r.invoiceId),
        link('CLIENT', r.invoice.clientId),
      ],
    }));
    for (const r of recorded) {
      rows.push({
        id: r.id,
        cells: {
          invoice: r.invoice.number,
          client: r.invoice.client.displayName,
          service: serviceOf(r.invoice.lines),
          // A recorded payment is money received; a voided one is left out above.
          status: 'SUCCEEDED',
          amount: r.amountCents,
          tip: 0,
          method: paymentMethodLabel(r.method),
          processor: 'MANUAL',
          paidOn: r.receivedOn.toISOString().slice(0, 10),
        },
        links: [link('INVOICE', r.invoiceId), link('CLIENT', r.invoice.clientId)],
      });
    }
    return rows.slice(0, MAX_ROWS + 1);
  },
};

// ---------- Leads ----------

const leads: SourceDef = {
  key: 'leads',
  category: 'LEADS',
  label: 'Leads',
  description: 'Leads with their source, status and who is following up.',
  dateField: 'createdOn',
  defaultColumns: ['number', 'name', 'source', 'status', 'assignedTo', 'createdOn'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: false,
  fields: [
    field('number', 'Lead Number', 'NUMBER', {
      locked: true,
      aggregatable: false,
      groupable: false,
    }),
    field('name', 'Lead Name', 'TEXT', { groupable: false }),
    field('source', 'Source', 'STATUS', { options: LeadSource.options }),
    field('status', 'Status', 'STATUS', { options: LeadStatus.options }),
    field('service', 'Service', 'TEXT'),
    field('assignedTo', 'Assigned To', 'TEXT'),
    field('createdOn', 'Created', 'DATE', { groupable: false }),
    field('nextActionOn', 'Next Action', 'DATE', { groupable: false }),
    field('email', 'Email', 'TEXT', { sensitive: true, groupable: false }),
    field('phone', 'Phone', 'TEXT', { sensitive: true, groupable: false }),
  ],
  async load(c) {
    const rows = await c.tx.lead.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        status: { not: 'DRAFT' },
        createdAt: windowOf(c.from, c.to),
        ...(c.reachOnly ? { assignedUserId: c.actor.userId } : {}),
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        number: true,
        firstName: true,
        lastName: true,
        source: true,
        status: true,
        assignedUserId: true,
        createdAt: true,
        nextActionAt: true,
        email: true,
        phone: true,
        service: { select: { name: true } },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.assignedUserId),
    );
    return rows.map((r) => ({
      id: r.id,
      cells: {
        number: r.number,
        name: `${r.firstName} ${r.lastName}`.trim(),
        source: r.source,
        status: r.status,
        service: r.service.name,
        assignedTo: r.assignedUserId ? (names.get(r.assignedUserId) ?? null) : null,
        createdOn: localDay(r.createdAt, c.timezone),
        nextActionOn: localDay(r.nextActionAt, c.timezone),
        email: r.email,
        phone: r.phone,
      },
      links: [link('LEAD', r.id)],
    }));
  },
};

// ---------- Tax returns ----------

const taxReturns: SourceDef = {
  key: 'tax_returns',
  category: 'TAX',
  label: 'Tax returns filed',
  description: 'Returns by filing status, type and preparer, over the date each was filed.',
  dateField: 'filedOn',
  defaultColumns: ['client', 'taxYear', 'filingType', 'status', 'preparer', 'filedOn'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: false,
  fields: [
    field('client', 'Client', 'TEXT', { locked: true }),
    field('taxYear', 'Tax Year', 'NUMBER', { aggregatable: false, groupable: true }),
    field('filingType', 'Return Type', 'STATUS', { options: ['INDIVIDUAL', 'BUSINESS'] }),
    field('status', 'Filing Status', 'STATUS', { options: TaxReturnStatus.options }),
    field('preparer', 'Preparer', 'TEXT'),
    field('dueOn', 'Due Date', 'DATE', { groupable: false }),
    field('filedOn', 'Filed Date', 'DATE', { groupable: false }),
  ],
  async load(c) {
    const rows = await c.tx.taxReturn.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        filedOn: windowOf(c.from, c.to),
        ...(c.reachOnly ? { client: { assignedUserId: c.actor.userId } } : {}),
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        clientId: true,
        taxYear: true,
        filingType: true,
        status: true,
        preparerUserId: true,
        dueOn: true,
        filedOn: true,
        client: { select: { displayName: true } },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.preparerUserId),
    );
    return rows.map((r) => ({
      id: r.id,
      cells: {
        client: r.client.displayName,
        taxYear: r.taxYear,
        filingType: r.filingType,
        status: r.status,
        preparer: r.preparerUserId ? (names.get(r.preparerUserId) ?? null) : null,
        dueOn: r.dueOn?.toISOString().slice(0, 10) ?? null,
        filedOn: r.filedOn?.toISOString().slice(0, 10) ?? null,
      },
      links: [link('RETURN', r.id), link('CLIENT', r.clientId)],
    }));
  },
};

// ---------- Tax planning ----------

/**
 * Tax Planning Review 2 C18: the firm's planning plans in central Reports (the Tax Planning service
 * area), with the same projected savings as the plan shows (an estimate, its strategies' limits
 * applied). Ranged by the plan's last change; archived plans are left out.
 */
const taxPlans: SourceDef = {
  key: 'tax_plans',
  category: 'TAX',
  label: 'Tax planning plans',
  description:
    'Planning plans by status, year and staff, with their projected (estimated) savings.',
  dateField: 'updatedOn',
  defaultColumns: ['client', 'plan', 'planYear', 'status', 'assignedTo', 'projectedSavings'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'status',
  fields: [
    field('client', 'Client', 'TEXT', { locked: true }),
    field('plan', 'Plan', 'TEXT', { groupable: false }),
    field('planYear', 'Plan Year', 'NUMBER', { aggregatable: false, groupable: true }),
    field('status', 'Status', 'STATUS', { options: TaxPlanStatus.options }),
    field('assignedTo', 'Assigned To', 'TEXT'),
    field('targetOn', 'Target Completion', 'DATE', { groupable: false }),
    field('projectedSavings', 'Projected Savings (estimated)', 'MONEY'),
    field('strategies', 'Strategies', 'NUMBER'),
    field('createdOn', 'Created', 'DATE', { groupable: false }),
    field('updatedOn', 'Last Changed', 'DATE', { groupable: false }),
  ],
  async load(c) {
    const rows = await c.tx.taxPlan.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        updatedAt: windowOf(c.from, c.to),
        ...(c.reachOnly ? { client: { assignedUserId: c.actor.userId } } : {}),
      },
      take: MAX_ROWS + 1,
      include: planInclude,
    });
    return rows.map((p) => ({
      id: p.id,
      cells: {
        client: p.client.displayName,
        plan: p.name,
        planYear: p.planYear,
        status: p.status,
        assignedTo: p.assignedMember?.user.name ?? null,
        targetOn: p.targetCompletionOn?.toISOString().slice(0, 10) ?? null,
        projectedSavings: planTotals(p.strategies.map((s) => ({ ...s, category: categoryOf(s) })))
          .cents,
        strategies: p.strategies.length,
        createdOn: localDay(p.createdAt, c.timezone),
        updatedOn: localDay(p.updatedAt, c.timezone),
      },
      links: [link('CLIENT', p.clientId)],
    }));
  },
};

// ---------- Business advisory ----------

/**
 * Business Advisory Review 3 BA-02: the firm's business plans in central Reports (the Advisory
 * category), with the client's approval kept apart from finalizing: Approved (the client approved
 * the current version), Pending approval (sent to the client to approve), or Not requested. A list
 * of the plans as they stand (archived ones left out), not a period: no date to range by.
 */
const advisoryPlans: SourceDef = {
  key: 'advisory',
  category: 'ADVISORY',
  label: 'Advisory plans',
  description:
    'Business plans by client, status and advisor, with the current version and the client approval.',
  dateField: null,
  defaultColumns: ['client', 'plan', 'status', 'version', 'clientApproval', 'advisor', 'openGoals'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'clientApproval',
  fields: [
    field('client', 'Client', 'TEXT', { locked: true }),
    field('plan', 'Plan', 'TEXT', { groupable: false }),
    field('planType', 'Plan Type', 'TEXT'),
    field('targetYear', 'Target Year', 'NUMBER', { aggregatable: false, groupable: true }),
    field('status', 'Status', 'STATUS', { options: AdvisoryPlanStatus.options }),
    field('version', 'Current Version', 'NUMBER', { aggregatable: false }),
    field('clientApproval', 'Client Approval', 'STATUS', {
      options: ['APPROVED', 'PENDING_APPROVAL', 'CHANGES_REQUESTED', 'NOT_REQUESTED'],
    }),
    field('approvedVersion', 'Approved Version', 'NUMBER', { aggregatable: false }),
    field('advisor', 'Advisor', 'TEXT'),
    field('openGoals', 'Open Goals', 'NUMBER'),
    field('createdOn', 'Created', 'DATE', { groupable: false }),
    field('updatedOn', 'Last Changed', 'DATE', { groupable: false }),
  ],
  async load(c) {
    const rows = await c.tx.advisoryPlan.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        advisoryClient: {
          archivedAt: null,
          ...(c.reachOnly ? { client: { assignedUserId: c.actor.userId } } : {}),
        },
      },
      take: MAX_ROWS + 1,
      include: {
        advisoryClient: {
          select: {
            clientId: true,
            advisorUserId: true,
            client: { select: { displayName: true } },
          },
        },
        goals: {
          where: { archivedAt: null, status: { in: [...OPEN_GOAL_STATUSES] } },
          select: { id: true },
        },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((p) => p.advisoryClient.advisorUserId),
    );
    const approvals = await planApprovals(
      c.tx,
      c.businessId,
      rows.map((p) => p.id),
    );
    return rows.map((p) => ({
      id: p.id,
      cells: {
        client: p.advisoryClient.client.displayName,
        plan: p.name,
        planType: planTypeLabel(p.planType),
        targetYear: p.targetYear,
        status: p.status,
        version: p.currentVersion || null,
        clientApproval:
          // The plan's own approval stands until a revision clears it.
          p.clientApprovedVersion !== null
            ? 'APPROVED'
            : p.status === 'AWAITING_CLIENT_APPROVAL'
              ? 'PENDING_APPROVAL'
              : p.status === 'CHANGES_REQUESTED'
                ? 'CHANGES_REQUESTED'
                : 'NOT_REQUESTED',
        // The newest one they approved, also while a revision is written (as the plan list says).
        approvedVersion: p.clientApprovedVersion ?? newestApproved(approvals.get(p.id)),
        advisor: p.advisoryClient.advisorUserId
          ? (names.get(p.advisoryClient.advisorUserId) ?? null)
          : null,
        openGoals: p.goals.length,
        createdOn: localDay(p.createdAt, c.timezone),
        updatedOn: localDay(p.updatedAt, c.timezone),
      },
      links: [link('CLIENT', p.advisoryClient.clientId)],
    }));
  },
};

// ---------- Tasks (team productivity) ----------

/**
 * Task Age (Reports Review 3 R-N02), in the firm's whole days: it starts the day the task is created
 * (0 that day) and stops the day it is completed; an open one runs to today. When a task was
 * canceled is not recorded, so a canceled one has none.
 */
export function taskAge(
  t: { status: string; createdOn: string; completedOn: string | null },
  today: string,
): number | null {
  const end = t.status === 'OPEN' ? today : t.status === 'DONE' ? t.completedOn : null;
  if (!end) return null;
  return Math.max(0, Math.round((Date.parse(end) - Date.parse(t.createdOn)) / 86_400_000));
}

const tasks: SourceDef = {
  key: 'tasks',
  category: 'TEAM_PRODUCTIVITY',
  label: 'Tasks',
  description: 'Task workload by person, status and priority.',
  dateField: 'createdOn',
  defaultColumns: ['title', 'client', 'status', 'priority', 'assignedTo', 'dueOn'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: true,
  fieldBasis: {
    taskAge:
      'Task Age is whole days from the day a task is created: to today while it is open, or to the day it is completed. A reopened task counts from its creation again; a canceled task has no age.',
  },
  fields: [
    field('title', 'Task', 'TEXT', { locked: true, groupable: false }),
    field('client', 'Client', 'TEXT'),
    field('status', 'Status', 'STATUS', { options: TaskStatus.options }),
    field('priority', 'Priority', 'STATUS', { options: TaskPriority.options }),
    field('assignedTo', 'Assigned To', 'TEXT'),
    field('createdOn', 'Created', 'DATE', { groupable: false }),
    field('dueOn', 'Due Date', 'DATE', { groupable: false }),
    field('completedOn', 'Completed', 'DATE', { groupable: false }),
    field('overdue', 'Overdue', 'BOOLEAN'),
    field('taskAge', 'Task Age (days)', 'NUMBER', { aggregatable: false }),
  ],
  async load(c) {
    const today = localDay(new Date(), c.timezone)!;
    const rows = await c.tx.task.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        ...LIVE_TASK,
        createdAt: windowOf(c.from, c.to),
        ...(c.reachOnly ? { client: { assignedUserId: c.actor.userId } } : {}),
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        clientId: true,
        title: true,
        status: true,
        priority: true,
        assignedUserId: true,
        createdAt: true,
        dueOn: true,
        completedAt: true,
        client: { select: { displayName: true } },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.assignedUserId),
    );
    return rows.map((r) => {
      const due = r.dueOn?.toISOString().slice(0, 10) ?? null;
      const createdOn = localDay(r.createdAt, c.timezone)!;
      const completedOn = localDay(r.completedAt, c.timezone);
      return {
        id: r.id,
        cells: {
          title: r.title,
          client: liveClient(r.client).displayName,
          status: r.status,
          priority: r.priority,
          assignedTo: r.assignedUserId ? (names.get(r.assignedUserId) ?? null) : null,
          createdOn,
          dueOn: due,
          completedOn,
          overdue: !!due && due < today && r.status !== 'DONE' && r.status !== 'CANCELLED',
          taskAge: taskAge({ status: r.status, createdOn, completedOn }, today),
        },
        links: [link('TASK', r.id), link('CLIENT', liveClient(r.clientId))],
      };
    });
  },
};

// ---------- Staff & Team (SM3, Octavia's Staff Management review) ----------

/**
 * The firm's team as it stands: each member who has joined, their role, status, job title, the
 * clients assigned to them and their live tasks (open, overdue, completed). A roster, not a period:
 * it has no date to range by. Team data, so Owner and Admin (or Manage on Reports) only.
 */
const team: SourceDef = {
  key: 'team_members',
  category: 'TEAM_PRODUCTIVITY',
  label: 'Staff & Team',
  description: 'The team: role, status, job title, assigned clients and open work per person.',
  dateField: null,
  defaultColumns: ['name', 'role', 'jobTitle', 'status', 'clients', 'openTasks', 'overdueTasks'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: true,
  breakdownBy: 'role',
  fields: [
    field('name', 'Name', 'TEXT', { locked: true, groupable: false }),
    field('role', 'Role', 'STATUS', { options: MembershipRole.options }),
    field('status', 'Status', 'STATUS', { options: MembershipStatus.options }),
    field('jobTitle', 'Job Title', 'TEXT'),
    field('joinedOn', 'Joined', 'DATE', { groupable: false }),
    field('clients', 'Assigned Clients', 'NUMBER', { groupable: false }),
    field('openTasks', 'Open Tasks', 'NUMBER', { groupable: false }),
    field('overdueTasks', 'Overdue Tasks', 'NUMBER', { groupable: false }),
    field('completedTasks', 'Completed Tasks', 'NUMBER', { groupable: false }),
  ],
  async load(c) {
    const today = localDay(new Date(), c.timezone)!;
    const members = await c.tx.membership.findMany({
      where: { businessId: c.businessId, joinedAt: { not: null } },
      take: MAX_ROWS + 1,
      orderBy: { joinedAt: 'asc' },
      select: {
        id: true,
        userId: true,
        role: true,
        status: true,
        jobTitle: true,
        joinedAt: true,
        user: { select: { name: true } },
      },
    });
    const ids = members.map((m) => m.userId);
    const live = {
      businessId: c.businessId,
      archivedAt: null,
      ...LIVE_TASK,
      assignedUserId: { in: ids },
    };
    const [clients, byStatus, overdue] = await Promise.all([
      c.tx.client.groupBy({
        by: ['assignedUserId'],
        where: { businessId: c.businessId, archivedAt: null, assignedUserId: { in: ids } },
        _count: { _all: true },
      }),
      c.tx.task.groupBy({ by: ['assignedUserId', 'status'], where: live, _count: { _all: true } }),
      c.tx.task.groupBy({
        by: ['assignedUserId'],
        where: { ...live, status: 'OPEN', dueOn: { lt: new Date(`${today}T00:00:00.000Z`) } },
        _count: { _all: true },
      }),
    ]);
    const total = <T extends { assignedUserId: string | null; _count: { _all: number } }>(
      list: T[],
      userId: string,
      pick: (x: T) => boolean = () => true,
    ) =>
      list
        .filter((x) => x.assignedUserId === userId && pick(x))
        .reduce((n, x) => n + x._count._all, 0);
    return members.map((m) => ({
      id: m.id,
      cells: {
        name: m.user.name,
        role: m.role,
        status: m.status,
        jobTitle: m.jobTitle,
        joinedOn: localDay(m.joinedAt, c.timezone),
        clients: total(clients, m.userId),
        openTasks: total(byStatus, m.userId, (x) => x.status === 'OPEN'),
        overdueTasks: total(overdue, m.userId),
        completedTasks: total(byStatus, m.userId, (x) => x.status === 'DONE'),
      },
      links: [],
    }));
  },
};

// ---------- Compliance & Deadlines ----------

/**
 * Reports Review 3 R-N02: the firm's deadlines, with the status and the effective date the
 * Compliance module shows. A list as of today, not ranged: the ranges end today, and most deadlines
 * are still to come (the effective due date is a field to filter on). Archived ones, and those of
 * archived clients, are left out, as Compliance leaves them out.
 */
const deadlines: SourceDef = {
  key: 'compliance_deadlines',
  category: 'TAX',
  label: 'Compliance & Deadlines',
  rowsLabel: 'Deadlines',
  description: 'Every deadline with its status and effective due date.',
  basis:
    'Deadlines as of today. Status and days left are by the effective due date: the extended date when an extension was filed, otherwise the due date (an official date on a weekend or holiday moves to the next business day).',
  dateField: null,
  defaultColumns: ['deadline', 'client', 'type', 'status', 'effectiveDue', 'assignedTo'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'status',
  fields: [
    field('deadline', 'Deadline', 'TEXT', { locked: true, groupable: false }),
    field('client', 'Client', 'TEXT'),
    field('type', 'Type', 'STATUS', { options: DeadlineType.options }),
    field('status', 'Status', 'STATUS', { options: ComplianceDisplayStatus.options }),
    field('effectiveDue', 'Effective Due Date', 'DATE', { groupable: false }),
    field('daysLeft', 'Days Left', 'NUMBER', { aggregatable: false }),
    field('dueOn', 'Due Date', 'DATE', { groupable: false }),
    field('extendedDueOn', 'Extended Due Date', 'DATE', { groupable: false }),
    field('extensionFiledOn', 'Extension Filed', 'DATE', { groupable: false }),
    field('paymentDueOn', 'Payment Due Date', 'DATE', { groupable: false }),
    field('completedOn', 'Completed', 'DATE', { groupable: false }),
    field('agency', 'Agency', 'TEXT'),
    field('relatedForm', 'Form', 'TEXT'),
    field('taxYear', 'Tax Year', 'NUMBER', { aggregatable: false, groupable: true }),
    field('priority', 'Priority', 'STATUS', { options: TaskPriority.options }),
    field('assignedTo', 'Assigned To', 'TEXT'),
  ],
  async load(c) {
    const today = parseDay(localDay(new Date(), c.timezone)!);
    const settings = await c.tx.complianceSettings.findUnique({
      where: { businessId: c.businessId },
      select: { dueSoonDays: true },
    });
    const dueSoonDays = settings?.dueSoonDays ?? DEFAULT_SETTINGS.dueSoonDays;
    const rows = await c.tx.complianceDeadline.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        client: {
          archivedAt: null,
          ...(c.reachOnly ? { assignedUserId: c.actor.userId } : {}),
        },
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        clientId: true,
        name: true,
        type: true,
        status: true,
        // What the date a deadline is judged by comes from, as in Compliance.
        ...dateSelect,
        extensionFiledOn: true,
        paymentDueOn: true,
        completedAt: true,
        agency: true,
        relatedForm: true,
        taxYear: true,
        priority: true,
        assignedUserId: true,
        client: { select: { displayName: true } },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.assignedUserId),
    );
    const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
    return rows.map((r) => ({
      id: r.id,
      cells: {
        deadline: r.name,
        client: r.client.displayName,
        type: r.type,
        status: displayStatusOf(r, today, dueSoonDays),
        effectiveDue: day(effectiveDue(r)),
        // Below zero is overdue; a closed deadline has no days left.
        daysLeft: (OPEN_STATUSES as readonly string[]).includes(r.status)
          ? daysBetween(today, effectiveDue(r))
          : null,
        dueOn: day(r.dueOn),
        extendedDueOn: day(r.extendedDueOn),
        extensionFiledOn: day(r.extensionFiledOn),
        paymentDueOn: day(r.paymentDueOn),
        completedOn: localDay(r.completedAt, c.timezone),
        agency: r.agency,
        relatedForm: r.relatedForm,
        taxYear: r.taxYear,
        priority: r.priority,
        assignedTo: r.assignedUserId ? (names.get(r.assignedUserId) ?? null) : null,
      },
      links: [link('DEADLINE', r.id), link('CLIENT', r.clientId)],
    }));
  },
};

// ---------- Client retention, lifecycle and services ----------

/** A client's stage is their status, in the order the work goes, or Archived. Nothing is derived. */
export const LIFECYCLE_STAGES = [...ClientStatus.options, 'ARCHIVED'] as const;

/** Still a client today: not archived, and not set Inactive. On Hold is still a client. */
export const isRetained = (stage: string) => stage !== 'ARCHIVED' && stage !== 'INACTIVE';

const clientLifeFields: ReportField[] = [
  field('client', 'Client', 'TEXT', { locked: true, groupable: false }),
  field('cohort', 'Joined Month', 'TEXT'),
  field('joinedOn', 'Joined', 'DATE', { groupable: false }),
  field('stage', 'Lifecycle Stage', 'STATUS', { options: LIFECYCLE_STAGES }),
  field('stageSince', 'In Stage Since', 'DATE', { groupable: false }),
  field('accountType', 'Client Type', 'STATUS', { options: ['INDIVIDUAL', 'BUSINESS'] }),
  field('assignedTo', 'Assigned To', 'TEXT'),
  field('retained', 'Retained', 'NUMBER'),
  field('left', 'Left', 'NUMBER'),
  field('retentionRate', 'Retention Rate', 'PERCENT', { sortable: false, filterable: false }),
];

/** One row a client, archived ones too; `ranged` loads only those who joined in the range. */
async function loadClientLife(c: LoadContext, ranged: boolean): Promise<Row[]> {
  const joined = windowOf(c.from, c.to);
  const where = {
    businessId: c.businessId,
    ...(c.reachOnly ? { assignedUserId: c.actor.userId } : {}),
    ...(ranged ? { OR: [{ clientSince: joined }, { clientSince: null, createdAt: joined }] } : {}),
  };
  const rows = await c.tx.client.findMany({
    where,
    take: MAX_ROWS + 1,
    select: {
      id: true,
      displayName: true,
      accountType: true,
      status: true,
      assignedUserId: true,
      clientSince: true,
      createdAt: true,
      archivedAt: true,
    },
  });
  // The newest status change of each; a client from before the history was kept has none.
  const changes = await c.tx.clientStatusHistory.findMany({
    where: { businessId: c.businessId, client: where },
    orderBy: [{ clientId: 'asc' }, { seq: 'desc' }],
    distinct: ['clientId'],
    select: { clientId: true, changedAt: true },
  });
  const changedAt = new Map(changes.map((h) => [h.clientId, h.changedAt]));
  const names = await memberNames(
    c.tx,
    c.businessId,
    rows.map((r) => r.assignedUserId),
  );
  return rows.map((r) => {
    const joinedOn =
      r.clientSince?.toISOString().slice(0, 10) ?? localDay(r.createdAt, c.timezone)!;
    const stage = r.archivedAt ? 'ARCHIVED' : r.status;
    const retained = isRetained(stage);
    return {
      id: r.id,
      cells: {
        client: r.displayName,
        cohort: joinedOn.slice(0, 7),
        joinedOn,
        stage,
        stageSince: localDay(r.archivedAt ?? changedAt.get(r.id), c.timezone),
        accountType: r.accountType,
        assignedTo: r.assignedUserId ? (names.get(r.assignedUserId) ?? null) : null,
        retained: retained ? 1 : 0,
        left: retained ? 0 : 1,
        // A share of a group: one client has none.
        retentionRate: null,
      },
      links: [link('CLIENT', r.id)],
    };
  });
}

/** Reports Review 3 R04, Item 11: retention by the month clients joined. */
const clientRetention: SourceDef = {
  key: 'client_retention',
  category: 'CLIENT',
  label: 'Client Retention',
  rowsLabel: 'Clients Joined',
  description: 'Clients by the month they joined, and how many are still clients today.',
  basis:
    'Clients who joined in the range, by the month they joined: Client Since, or the day they were added when it is blank. Retained means still a client today: not archived and not Inactive. Archived clients are counted as left.',
  dateField: 'joinedOn',
  defaultColumns: ['client', 'joinedOn', 'stage', 'retained', 'left'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'stage',
  ordered: ['stage'],
  rates: { retentionRate: 'retained' },
  fields: clientLifeFields,
  load: (c) => loadClientLife(c, true),
};

/** Reports Review 3 R04, Item 11: where every client stands today. */
const clientLifecycle: SourceDef = {
  key: 'client_lifecycle',
  category: 'CLIENT',
  label: 'Client Lifecycle',
  rowsLabel: 'Clients',
  description: 'Every client at the stage they are in today, and since when.',
  basis:
    'Every client as of today, archived ones too. The stage is the client’s own status today, or Archived. It is not limited to a date range.',
  dateField: null,
  defaultColumns: ['client', 'stage', 'stageSince', 'joinedOn', 'assignedTo'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'stage',
  ordered: ['stage'],
  rates: { retentionRate: 'retained' },
  fields: clientLifeFields,
  load: (c) => loadClientLife(c, false),
};

/** Which of a client's engagements of one service speaks for it: the one that is most current. */
const SERVICE_STATUS_ORDER = ['ACTIVE', 'PENDING', 'COMPLETED', 'CANCELLED'] as const;

/** Reports Review 3 R04, Item 11: one row a client and service, however many engagements it has. */
const clientServices: SourceDef = {
  key: 'client_services',
  category: 'CLIENT',
  label: 'Client Services',
  description: 'Each client’s services, with their status and when they were added.',
  basis:
    'Clients who have each service as of today. A client with two services counts once in each, so the total can be more than your number of clients. Archived clients are left out.',
  dateField: null,
  defaultColumns: ['client', 'service', 'serviceStatus', 'addedOn', 'assignedTo'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'service',
  fields: [
    field('client', 'Client', 'TEXT', { locked: true, groupable: false }),
    field('service', 'Service', 'TEXT'),
    field('serviceStatus', 'Service Status', 'STATUS', { options: EngagementStatus.options }),
    field('addedOn', 'Service Added', 'DATE', { groupable: false }),
    field('clientStatus', 'Client Status', 'STATUS', { options: ClientStatus.options }),
    field('accountType', 'Client Type', 'STATUS', { options: ['INDIVIDUAL', 'BUSINESS'] }),
    field('assignedTo', 'Assigned To', 'TEXT'),
  ],
  async load(c) {
    const rows = await c.tx.engagement.findMany({
      where: {
        businessId: c.businessId,
        client: {
          archivedAt: null,
          ...(c.reachOnly ? { assignedUserId: c.actor.userId } : {}),
        },
      },
      orderBy: { createdAt: 'asc' },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        clientId: true,
        status: true,
        createdAt: true,
        service: { select: { name: true } },
        client: {
          select: { displayName: true, status: true, accountType: true, assignedUserId: true },
        },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.client.assignedUserId),
    );
    const place = (s: string) => (SERVICE_STATUS_ORDER as readonly string[]).indexOf(s);
    // The first added gives the date; the most current gives the status.
    const byService = new Map<string, Row>();
    for (const r of rows) {
      const key = JSON.stringify([r.clientId, r.service.name]);
      const seen = byService.get(key);
      if (seen) {
        if (place(r.status) < place(String(seen.cells.serviceStatus)))
          seen.cells.serviceStatus = r.status;
        continue;
      }
      byService.set(key, {
        id: r.id,
        cells: {
          client: r.client.displayName,
          service: r.service.name,
          serviceStatus: r.status,
          addedOn: localDay(r.createdAt, c.timezone),
          clientStatus: r.client.status,
          accountType: r.client.accountType,
          assignedTo: r.client.assignedUserId ? (names.get(r.client.assignedUserId) ?? null) : null,
        },
        links: [link('CLIENT', r.clientId)],
      });
    }
    // Past the most rows a report loads, the engagements themselves say so.
    return rows.length > MAX_ROWS
      ? rows.map((r) => ({ id: r.id, cells: {}, links: [] }))
      : [...byService.values()];
  },
};

// ---------- Bookkeeping ----------

/**
 * Reports Review 3 R03: the firm's bookkeeping clients as the Bookkeeping module lists them, as of
 * today. Software and sync are "Not connected" for a client with no connection, never made up.
 */
const bookkeeping: SourceDef = {
  key: 'bookkeeping_clients',
  category: 'BOOKKEEPING',
  label: 'Bookkeeping Clients',
  description: 'Bookkeeping clients with their status, accounting software, sync and next report.',
  basis: 'Bookkeeping clients as of today, as the Bookkeeping page lists them.',
  dateField: null,
  defaultColumns: ['client', 'status', 'software', 'syncStatus', 'lastSyncOn', 'nextReportDueOn'],
  supportsComparison: false,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'status',
  fields: [
    field('client', 'Client', 'TEXT', { locked: true, groupable: false }),
    field('status', 'Status', 'STATUS', { options: BookkeepingStatus.options }),
    field('software', 'Accounting Software', 'TEXT'),
    field('syncStatus', 'Sync Status', 'STATUS', { options: BookkeepingSyncStatus.options }),
    field('lastSyncOn', 'Last Synced', 'DATE', { groupable: false }),
    field('plan', 'Plan', 'TEXT'),
    field('cadence', 'Report Cadence', 'STATUS', { options: ReportCadence.options }),
    field('nextReportDueOn', 'Next Report Due', 'DATE', { groupable: false }),
    field('paused', 'Paused', 'BOOLEAN'),
    field('assignedTo', 'Assigned To', 'TEXT'),
  ],
  async load(c) {
    const { staleSyncHours } = await readSettings(c.tx, c.businessId);
    const rows = await c.tx.bookkeepingProfile.findMany({
      where: {
        businessId: c.businessId,
        archivedAt: null,
        ...(c.reachOnly ? { engagement: { client: { assignedUserId: c.actor.userId } } } : {}),
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        status: true,
        cadence: true,
        nextReportDueOn: true,
        pausedAt: true,
        engagement: {
          select: {
            clientId: true,
            package: true,
            assignedUserId: true,
            client: { select: { displayName: true } },
            bookkeepingConnections: {
              where: { status: { not: 'DISCONNECTED' } },
              orderBy: { connectedAt: 'desc' },
              select: { provider: true, status: true, lastSuccessfulSyncAt: true },
            },
          },
        },
      },
    });
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.engagement.assignedUserId),
    );
    const now = new Date();
    return rows.map((r) => {
      const e = r.engagement;
      // The connection the Bookkeeping list shows: a connected one first, else the newest.
      const live = e.bookkeepingConnections;
      const shown = live.find((x) => x.status === 'CONNECTED') ?? live[0] ?? null;
      return {
        id: r.id,
        cells: {
          client: e.client.displayName,
          status: r.status,
          software: providerLabel(shown?.provider ?? null),
          syncStatus: syncStatusOf(shown, staleSyncHours, now),
          lastSyncOn: localDay(shown?.lastSuccessfulSyncAt, c.timezone),
          plan: e.package,
          cadence: r.cadence,
          nextReportDueOn: r.nextReportDueOn?.toISOString().slice(0, 10) ?? null,
          paused: r.pausedAt !== null,
          assignedTo: e.assignedUserId ? (names.get(e.assignedUserId) ?? null) : null,
        },
        links: [link('CLIENT', e.clientId)],
      };
    });
  },
};

// ---------- Payroll ----------

/** The runs whose figures count, as the Payroll overview counts them (payroll-clients.service.ts). */
const PROCESSED_RUNS: readonly string[] = ['SUBMITTED', 'PROCESSING', 'COMPLETED'];

/**
 * Reports Review 3 R03: pay runs by pay date. Payroll amounts are money data, so only those who may
 * see money open it. A run's amounts show only once confirmed and submitted; before that, blank.
 */
const payroll: SourceDef = {
  key: 'payroll_runs',
  category: 'PAYROLL',
  label: 'Payroll Runs',
  description: 'Pay runs by pay date, with their status and confirmed amounts.',
  basis:
    'Pay runs by pay date. Amounts are the confirmed figures of submitted runs only: a run not confirmed yet has none.',
  dateField: 'payDate',
  defaultColumns: ['client', 'payDate', 'status', 'employees', 'grossPay', 'netPay', 'totalCost'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: true,
  fields: [
    field('client', 'Client', 'TEXT', { locked: true }),
    field('payDate', 'Pay Date', 'DATE', { groupable: false }),
    field('periodStart', 'Period Start', 'DATE', { groupable: false }),
    field('periodEnd', 'Period End', 'DATE', { groupable: false }),
    field('status', 'Status', 'STATUS', { options: PayrollRunStatus.options }),
    field('provider', 'Payroll Provider', 'TEXT'),
    field('employees', 'Employees', 'NUMBER', { aggregatable: false }),
    field('grossPay', 'Gross Pay', 'MONEY'),
    field('netPay', 'Net Pay', 'MONEY'),
    field('totalCost', 'Total Cost', 'MONEY'),
  ],
  async load(c) {
    const rows = await c.tx.payrollRun.findMany({
      where: {
        businessId: c.businessId,
        payDate: windowOf(c.from, c.to),
        payrollClient: {
          status: { not: 'ARCHIVED' },
          ...(c.reachOnly ? { client: { assignedUserId: c.actor.userId } } : {}),
        },
      },
      take: MAX_ROWS + 1,
      select: {
        id: true,
        payDate: true,
        periodStart: true,
        periodEnd: true,
        status: true,
        figuresConfirmed: true,
        employeeCount: true,
        grossCents: true,
        netCents: true,
        totalCostCents: true,
        payrollClient: {
          select: {
            clientId: true,
            providerKey: true,
            client: { select: { displayName: true } },
          },
        },
      },
    });
    const day = (d: Date) => d.toISOString().slice(0, 10);
    return rows.map((r) => {
      const counts = r.figuresConfirmed && PROCESSED_RUNS.includes(r.status);
      return {
        id: r.id,
        cells: {
          client: r.payrollClient.client.displayName,
          payDate: day(r.payDate),
          periodStart: day(r.periodStart),
          periodEnd: day(r.periodEnd),
          status: r.status,
          provider: r.payrollClient.providerKey
            ? payrollProviderLabel(r.payrollClient.providerKey)
            : null,
          employees: counts ? r.employeeCount : null,
          grossPay: counts ? r.grossCents : null,
          netPay: counts ? r.netCents : null,
          totalCost: counts ? r.totalCostCents : null,
        },
        links: [link('CLIENT', r.payrollClient.clientId)],
      };
    });
  },
};

// ---------- Communications ----------

/** Recipient states that prove a delivery (communications-results.service.ts). */
const DELIVERED: readonly string[] = ['DELIVERED', 'OPENED', 'CLICKED', 'UNSUBSCRIBED'];

/**
 * Reports Review 3 R03: the campaigns that went out, counted from their recipients as a campaign's
 * own Results page counts them. Staff see the campaigns they made and the announcements, as in
 * Communications. Never a recipient's name or address, nor a message's text.
 */
const campaigns: SourceDef = {
  key: 'campaigns',
  category: 'COMMUNICATIONS',
  label: 'Campaigns',
  description: 'Emails, texts and announcements sent, with their delivery results.',
  dateField: 'sentOn',
  defaultColumns: ['campaign', 'channel', 'sentOn', 'sent', 'delivered', 'failed', 'opened'],
  supportsComparison: true,
  supportsTaxToggle: false,
  restricted: false,
  breakdownBy: 'channel',
  fieldBasis: {
    delivered: 'Delivered counts only the deliveries the channel confirmed.',
    opened: 'Opened is blank when the channel reported none.',
    clicked: 'Clicked is blank when the channel reported none.',
  },
  fields: [
    field('campaign', 'Campaign', 'TEXT', { locked: true, groupable: false }),
    field('channel', 'Channel', 'STATUS', { options: CommunicationChannel.options }),
    field('sentOn', 'Sent On', 'DATE', { groupable: false }),
    field('createdBy', 'Created By', 'TEXT'),
    field('sent', 'Sent', 'NUMBER'),
    field('delivered', 'Delivered', 'NUMBER'),
    field('failed', 'Failed', 'NUMBER'),
    field('opened', 'Opened', 'NUMBER', { aggregatable: false }),
    field('clicked', 'Clicked', 'NUMBER', { aggregatable: false }),
  ],
  async load(c) {
    const where = {
      businessId: c.businessId,
      archivedAt: null,
      status: 'SENT' as const,
      sentAt: windowOf(c.from, c.to),
      ...(c.reachOnly
        ? { OR: [{ createdByUserId: c.actor.userId }, { channel: 'ANNOUNCEMENT' as const }] }
        : {}),
    };
    const rows = await c.tx.communication.findMany({
      where,
      take: MAX_ROWS + 1,
      select: { id: true, name: true, channel: true, sentAt: true, createdByUserId: true },
    });
    // One row per campaign and state; an open or a click is counted once a recipient.
    const groups = await c.tx.communicationRecipient.groupBy({
      by: ['communicationId', 'status'],
      where: { businessId: c.businessId, communication: where },
      _count: { _all: true, firstOpenedAt: true, firstClickedAt: true },
    });
    const byCampaign = new Map<string, typeof groups>();
    for (const g of groups)
      byCampaign.set(g.communicationId, [...(byCampaign.get(g.communicationId) ?? []), g]);
    const names = await memberNames(
      c.tx,
      c.businessId,
      rows.map((r) => r.createdByUserId),
    );
    return rows.map((r) => {
      const mine = byCampaign.get(r.id) ?? [];
      const count = (is: (status: string) => boolean) =>
        mine.filter((g) => is(g.status)).reduce((n, g) => n + g._count._all, 0);
      return {
        id: r.id,
        cells: {
          campaign: r.name,
          channel: r.channel,
          sentOn: localDay(r.sentAt, c.timezone),
          createdBy: names.get(r.createdByUserId) ?? null,
          sent: count((s) => s !== 'QUEUED' && s !== 'NOT_SENT'),
          delivered: count((s) => DELIVERED.includes(s)),
          failed: count((s) => s === 'FAILED' || s === 'BOUNCED'),
          opened: mine.reduce((n, g) => n + g._count.firstOpenedAt, 0) || null,
          clicked: mine.reduce((n, g) => n + g._count.firstClickedAt, 0) || null,
        },
        links: [link('CAMPAIGN', r.id)],
      };
    });
  },
};

export const SOURCES: readonly SourceDef[] = [
  clients,
  clientRetention,
  clientLifecycle,
  clientServices,
  invoices,
  receivables,
  payments,
  leads,
  taxReturns,
  taxPlans,
  advisoryPlans,
  deadlines,
  bookkeeping,
  payroll,
  campaigns,
  tasks,
  team,
];
const BY_KEY = new Map(SOURCES.map((s) => [s.key, s]));
export const sourceOf = (key: string): SourceDef | undefined => BY_KEY.get(key);

/** A source as the contract's catalog shows it (no loader). */
export const toCatalog = (s: SourceDef, includeSensitive: boolean): ReportDataSource => ({
  key: s.key,
  category: s.category,
  label: s.label,
  description: s.description,
  fields: s.fields.filter((f) => includeSensitive || !f.sensitive),
  defaultColumns: s.defaultColumns.filter(
    (k) => includeSensitive || !s.fields.find((f) => f.key === k)?.sensitive,
  ),
  dateField: s.dateField,
  supportsComparison: s.supportsComparison,
  supportsTaxToggle: s.supportsTaxToggle,
  restricted: s.restricted,
});
