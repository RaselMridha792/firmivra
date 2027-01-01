'use client';

import {
  ApiRequestError,
  type ReportDefinitionView,
  type ReportFilterCondition,
} from '@firmivra/types';
import {
  Button,
  Checkbox,
  HelpTip,
  KpiCard,
  Modal,
  Select,
  Table,
  Toast,
  Toggle,
  type Column,
} from '@firmivra/ui';
import {
  ArrowDown,
  ArrowUp,
  CalendarBlank,
  DotsSixVertical,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { withOrigin } from '../../../../../lib/origin';
import { useApiQuery } from '../../../../../lib/query';
import { UnsavedDialog, useUnsavedGuard } from '../../tasks/_components/unsaved-guard';
import { type FilterDraft, conditionsOf, toDraft } from './filter-rules';
import { type BuilderDraft, draftFrom, pack } from './report-drafts';
import { CustomRangeDialog } from './report-date-controls';
import { SaveReportDialog, ScheduleReportDialog } from './report-dialogs';
import { FilterRows } from './report-filters';
import {
  BarChart,
  CATEGORY_META,
  CategoryTile,
  PRESETS,
  RP_KEY,
  connectOf,
  card,
  formatCell,
  kpiMoney,
  kpiTrend,
  outlined,
  primary,
  quiet,
  rangeText,
  RP_ERRORS,
  subtle,
} from './reports-shared';
import { ReportHelp } from './report-help';
import { ChartSelect } from './chart-select';
import { drawingOf, partsOf } from './chart-display';

const section = (n: number, title: string) => (
  <h2 className="mb-3 flex items-center gap-3 font-display text-lg font-bold text-heading">
    <span
      aria-hidden
      className="flex size-7 items-center justify-center rounded-full bg-action text-sm text-on-action"
    >
      {n}
    </span>
    {title}
  </h2>
);

type FieldDefinition = { definition: string; available?: boolean; unavailableReason?: string };

const NOT_SUPPORTED_ACCRUAL =
  'Not supported — Firmivra reports on cash collected or invoices issued; accrual-basis recognized revenue schedules are not supported.';

/**
 * Reports R08 (Review Two): what a Financial field or Task Age means, by data source and field, as the API
 * computes it (apps/api/src/reports/sources.ts). The same key means different things in different
 * sources (Payments' `amount` is collected, never invoiced), so a definition is looked up by both.
 */
function clientLifeDefinitions(): Record<string, FieldDefinition> {
  return {
    cohort: { definition: 'The month the client joined, from Joined.' },
    joinedOn: {
      definition: 'Client Since, or the day the client was added when Client Since is blank.',
    },
    stage: { definition: 'The client’s status today, or Archived.' },
    stageSince: {
      definition:
        'The day of the last status change, or the day the client was archived; empty when it was not recorded.',
    },
    retained: {
      definition: '1 when still a client today: not archived and not Inactive. On Hold counts.',
    },
    left: { definition: '1 when archived or Inactive today.' },
    retentionRate: {
      definition: 'Retained divided by the clients in the group. Shown when the report is grouped.',
    },
  };
}

export const FIELD_DEFINITIONS: Record<string, Record<string, FieldDefinition>> = {
  invoices_payments: {
    subtotal: {
      definition:
        'Invoiced, before tax: what the invoice billed, by invoice date, paid or not. Not cash received.',
    },
    tax: {
      definition:
        'Tax billed on the invoice, by invoice date. Left out of revenue unless Include Tax in Revenue is on.',
    },
    total: {
      definition:
        'Invoiced Subtotal plus Invoiced Tax, by invoice date, paid or not. Processing fees and refunds are not taken off.',
    },
    paidOn: { definition: 'The day the invoice was paid, in the firm’s time zone.' },
    daysOverdue: {
      definition:
        'Days an open invoice is past its due date, in the firm’s days; empty once paid or before it is due.',
    },
    // The mock's Invoices & Payments fields (apps/web/src/mocks/reports.ts).
    ...mockInvoiceDefinitions(),
  },
  receivables: {
    originalTotal: {
      definition: 'The invoice as billed, before any discount, tax included.',
    },
    discount: { definition: 'The discount given on the invoice. It is taken off once.' },
    balanceDue: {
      definition:
        'Still owed today: Original Invoice Total less Discount less Amount Paid. Only open invoices with a balance are listed.',
    },
    total: { definition: 'The full invoice, after any discount, tax included.' },
    paid: {
      definition:
        'Payments received on the invoice so far, online or recorded. A refund does not make money owed again.',
    },
    dueOn: { definition: 'The day payment is due. Aging counts from it, never the invoice date.' },
    daysOverdue: {
      definition: 'Days past the due date, in the firm’s days; empty before it is due.',
    },
  },
  // Reports Review 3 R04, Item 11: the cohort, service and lifecycle rules, as the API's (sources.ts).
  client_retention: clientLifeDefinitions(),
  client_lifecycle: clientLifeDefinitions(),
  client_services: {
    serviceStatus: {
      definition:
        'The service’s status today. With more than one engagement of a service, the most current: Active, then Pending, Completed, Cancelled.',
    },
    addedOn: { definition: 'The day the client’s first engagement of the service was added.' },
  },
  // Reports Review 3 R03: as the API counts them (sources.ts).
  bookkeeping_clients: {
    syncStatus: {
      definition:
        'The client’s accounting software sync, as the Bookkeeping page shows it. Not Connected when the client has none.',
    },
    lastSyncOn: { definition: 'The day of the last sync that worked; empty when there is none.' },
  },
  payroll_runs: {
    employees: { definition: 'Employees in the run, once its figures are confirmed.' },
    grossPay: {
      definition: 'Confirmed gross pay of a submitted run; empty until it is confirmed.',
    },
    netPay: { definition: 'Confirmed net pay of a submitted run; empty until it is confirmed.' },
    totalCost: {
      definition: 'Gross pay plus employer taxes and benefits, once the run is confirmed.',
    },
  },
  campaigns: {
    sent: { definition: 'Recipients the campaign went out to. Sent does not mean delivered.' },
    delivered: { definition: 'Recipients whose delivery the channel confirmed.' },
    failed: { definition: 'Recipients the campaign bounced from or could not be sent to.' },
    opened: {
      definition:
        'Recipients who opened it, each counted once; empty when the channel reported none.',
    },
    clicked: {
      definition:
        'Recipients who clicked in it, each counted once; empty when the channel reported none.',
    },
  },
  compliance_deadlines: {
    effectiveDue: {
      definition:
        'The date the deadline is judged by: the extended due date when an extension was filed, otherwise the due date.',
    },
    status: {
      definition:
        'As of today, by the effective due date: Overdue is open and past it; Due Soon is within the days set in Compliance settings.',
    },
    daysLeft: {
      definition:
        'Days from today to the effective due date. Below zero is overdue; a completed, canceled or not applicable deadline has none.',
    },
  },
  tasks: {
    // Reports Review 3 R-N02: its start and stop, as the API counts them (sources.ts taskAge).
    taskAge: {
      definition:
        'Starts: the day the task is created. Stops: the day it is completed; an open task counts to today. In whole days. A reopened task counts from its creation again; a canceled task has no age.',
    },
  },
  payments_received: {
    amount: {
      definition:
        'Collected: each payment received (online or recorded), by paid date, before processing fees. A refund is its own row, taken off on the day of the refund.',
    },
    tip: {
      definition: 'Tips paid with an online payment, kept apart from Amount Collected.',
    },
    paidOn: { definition: 'The day the payment was received, in the firm’s time zone.' },
    recognizedRevenue: {
      definition: 'Accrual-basis revenue recognized on service delivery.',
      available: false,
      unavailableReason: NOT_SUPPORTED_ACCRUAL,
    },
  },
};

/**
 * R08: Financial figures Firmivra's reports do not compute, named instead of being mislabeled. A
 * source that has one of them as a field shows it there, marked Not Supported, instead.
 */
const NOT_IN_FINANCIAL_REPORTS: { key: string; label: string }[] = [
  { key: 'recognizedRevenue', label: 'Recognized (accrual) revenue' },
  { key: 'netRevenue', label: 'Net revenue after processing fees or refunds' },
  { key: 'fees', label: 'Processing fees' },
  { key: 'discounts', label: 'Discounts' },
  { key: 'balanceDue', label: 'Remaining balance' },
];

function mockInvoiceDefinitions(): Record<string, FieldDefinition> {
  return {
    amount: {
      definition:
        'Gross Invoiced: total billed before discounts, refunds, or processing fees, by invoice issue date.',
      available: true,
    },
    amountPaid: {
      definition: 'Collected Revenue: actual funds received against invoices, by payment date.',
      available: true,
    },
    balanceDue: {
      definition: 'Open Accounts Receivable: balance remaining unpaid on issued invoices.',
      available: true,
    },
    refunds: {
      definition: 'Total refunds returned to clients in the period, by refund transaction date.',
      available: true,
    },
    fees: {
      definition: 'Merchant processing fees (Stripe card/ACH) deducted from collected payouts.',
      available: true,
    },
    discounts: {
      definition: 'Promotional and contractual discounts applied to invoice subtotals.',
      available: true,
    },
    taxAllocation: {
      definition:
        'Sales and service tax collected and allocated separately from net service revenue.',
      available: true,
    },
    recognizedRevenue: {
      definition: 'Accrual-basis revenue recognized on service delivery.',
      available: false,
      unavailableReason: NOT_SUPPORTED_ACCRUAL,
    },
  };
}

/** /reports/builder: Create Custom Report: type and data, columns, filters, grouping and a live preview. */
export function ReportBuilder() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const editId = params.get('edit');
  const qc = useQueryClient();
  const savedOne = useApiQuery([...RP_KEY, 'saved-one', editId ?? ''], () =>
    editId ? api.reports.savedReport(editId) : Promise.resolve(null),
  );
  // RP-F14 (Octavia, Oct 28): Back from the report Run Report opened brings the builder back as it
  // was: its work is in the address (`?d=`), read once when the builder opens.
  const [opened] = useState(() => draftFrom(params.get('d')));
  const sources = useApiQuery([...RP_KEY, 'sources'], () => api.reports.sources());
  const [category, setCategory] = useState(opened.category);
  const [sourceKey, setSourceKey] = useState(opened.sourceKey);
  const [name, setName] = useState(opened.name);
  const [columns, setColumns] = useState<string[]>(opened.columns);
  const [fieldSearch, setFieldSearch] = useState('');
  const [preset, setPreset] = useState(opened.preset);
  // RP-F16: a Custom Range as on a report's page, kept as a fixed range when saved.
  const [fixed, setFixed] = useState<{ from: string; to: string } | undefined>(opened.fixed);
  const [picking, setPicking] = useState(false);
  const [conds, setConds] = useState<FilterDraft[]>(opened.conds);
  // RP-F09: a column dragged to a new place (the arrows do the same by keyboard).
  const [dragged, setDragged] = useState<string>();
  const [groupBy, setGroupBy] = useState(opened.groupBy);
  const [sortBy, setSortBy] = useState(opened.sortBy);
  const [desc, setDesc] = useState(opened.desc);
  const [totals, setTotals] = useState(opened.totals);
  const [pct, setPct] = useState(opened.pct);
  const [compare, setCompare] = useState(opened.compare);
  // RP-F18 (Octavia, Oct 28): how the report shows, saved with it.
  const [chart, setChart] = useState(opened.chart);
  // RP-F15: a change of data source that would reset fields and filters asks first.
  const [switching, setSwitching] = useState<{ category: string; sourceKey: string }>();

  const draft: BuilderDraft = {
    name,
    category,
    sourceKey,
    columns,
    preset,
    fixed,
    conds,
    groupBy,
    sortBy,
    desc,
    totals,
    pct,
    compare,
    chart,
  };
  // RP-F05: unsaved work asks Save, Discard or Keep Editing before a link or a close loses it.
  const guard = useUnsavedGuard(draft);

  const [syncedId, setSyncedId] = useState<string | null>(null);
  if (editId && savedOne.data && sources.data && syncedId !== editId) {
    const s = savedOne.data;
    const d = s.definition;
    const known = sources.data.find((x) => x.key === d.dataSource)?.fields ?? [];
    setName(s.name);
    setCategory(s.category);
    setSourceKey(d.dataSource);
    setColumns(d.columns);
    setPreset(d.date.rule === 'ROLLING' ? d.date.preset : 'this_year');
    setFixed(d.date.rule === 'FIXED' ? { from: d.date.from, to: d.date.to } : undefined);
    setConds(
      d.filters.conditions.map((c) =>
        toDraft(
          known.find((f) => f.key === c.field),
          c as ReportFilterCondition,
        ),
      ),
    );
    setGroupBy(d.groupBy ?? '');
    setSortBy(d.sortBy ?? '');
    setDesc(d.sortDescending);
    setTotals(d.showTotals);
    setPct(d.showPercentage);
    setCompare(d.compareTo !== 'NONE');
    setChart(d.chartType);
    setSyncedId(editId);
    guard.rebase();
  }

  const canEdit = !editId || (!!savedOne.data?.canEdit && !savedOne.data?.archived);

  const [saving, setSaving] = useState(false);
  /**
   * Item 5 (Reports Review 3): saves on the same report, so its id, schedules and sharing stay,
   * then goes to the report, or on to where the person was going when the leave warning asked.
   */
  const saveDefinition = async (to = `/reports/${editId}`) => {
    if (!definition || !savedOne.data || !editId || saving) return;
    if (!name.trim()) return notice('Enter a report name.', 'error');
    if (unfit) return notice('Fix the filters that do not fit, then save.', 'error');
    setSaving(true);
    try {
      await api.reports.updateSaved(editId, {
        name: name.trim(),
        definition: definition as never,
        etag: savedOne.data.etag,
      });
      await qc.invalidateQueries({ queryKey: [...RP_KEY] });
      guard.allow();
      router.push(to);
    } catch (e) {
      setSaving(false);
      const detail = e instanceof ApiRequestError ? e.details?.[0]?.message : undefined;
      notice(detail ?? errorMessage(e, RP_ERRORS), 'error');
    }
  };
  const resetsSomething = columns.length > 0 || conds.length > 0 || !!groupBy || !!sortBy;
  const switchTo = (next: { category: string; sourceKey: string }) => {
    setCategory(next.category);
    setSourceKey(next.sourceKey);
    setColumns([]);
    setGroupBy('');
    setSortBy('');
    setConds([]);
    setSwitching(undefined);
  };
  const [dialog, setDialog] = useState<'save' | 'schedule'>();
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [tick, setTick] = useState(0);
  const all = sources.data ?? [];
  const inCategory = all.filter((s) => s.category === category);
  const src = all.find((s) => s.key === (sourceKey || inCategory[0]?.key));
  const cols = columns.length ? columns : (src?.defaultColumns ?? []);
  const fields = src?.fields ?? [];
  const filterFields = fields.filter((f) => f.filterable);
  // RP-F02, F10: only the filters that fit go to the preview; the others say why, in place.
  const filtered = conditionsOf(filterFields, conds);
  const unfit = filtered.problems.filter(Boolean).length;
  // What the builder has no control for stays as the saved report has it.
  const kept =
    editId && savedOne.data?.definition.dataSource === src?.key
      ? savedOne.data?.definition
      : undefined;
  const definition: ReportDefinitionView | undefined = src
    ? {
        category: src.category,
        dataSource: src.key,
        columns: cols,
        filters: {
          logic: kept?.filters.logic ?? 'AND',
          conditions: filtered.conditions as ReportDefinitionView['filters']['conditions'],
          groups: kept?.filters.groups ?? [],
        },
        groupBy: groupBy || null,
        sortBy: sortBy || null,
        sortDescending: desc,
        showTotals: totals,
        showPercentage: pct,
        compareTo: !compare
          ? 'NONE'
          : kept && kept.compareTo !== 'NONE'
            ? kept.compareTo
            : 'PREVIOUS_PERIOD',
        date: fixed ? { rule: 'FIXED', ...fixed } : { rule: 'ROLLING', preset: preset as never },
        chartType: chart as ReportDefinitionView['chartType'],
        showDataLabels: kept?.showDataLabels ?? false,
        showLegend: kept?.showLegend ?? true,
        includeTaxRevenue: kept?.includeTaxRevenue ?? false,
      }
    : undefined;
  const preview = useApiQuery([...RP_KEY, 'preview', JSON.stringify(definition), tick], () =>
    definition
      ? api.reports.run({
          target: { kind: 'DEFINITION', definition: definition as never },
          preview: true,
        })
      : Promise.resolve(null),
  );
  const r = preview.data;
  const facts = {
    periods: r?.chart?.labels.length ?? 0,
    kpis: r?.kpis.length ?? 0,
  };
  const parts = partsOf(chart);
  // RP-F10: a preview that could not run says why; it is never shown as "no data".
  const previewError = preview.isError
    ? ((preview.error instanceof ApiRequestError
        ? preview.error.details?.[0]?.message
        : undefined) ?? errorMessage(preview.error, RP_ERRORS))
    : undefined;
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const move = (key: string, by: number) => {
    const i = cols.indexOf(key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= cols.length) return;
    const next = [...cols];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setColumns(next);
  };
  const dropOn = (key: string) => {
    if (!dragged || dragged === key) return;
    const next = cols.filter((c) => c !== dragged);
    next.splice(next.indexOf(key), 0, dragged);
    setColumns(next);
  };
  const tableCols: Column<{ cells: Record<string, string | number | boolean | null> }>[] = (
    r?.table.columns ?? []
  ).map((c) => ({
    id: c.key,
    label: c.label,
    cell: (row) =>
      formatCell(
        row.cells[c.key],
        c.key === '_pct' ? 'PERCENT' : c.key === '_count' ? 'NUMBER' : c.type,
      ),
  }));

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="report-builder">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-link">
        <Link href="/reports">Reports</Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">Custom Report Builder</span>
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <CategoryTile category={category} />
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-bold text-heading">
              {editId ? `Edit Definition: ${savedOne.data?.name ?? name}` : 'Create Custom Report'}
            </h1>
            <p className="text-base text-muted">
              {editId
                ? 'Editing definition for saved report. Existing report ID and schedules will be preserved.'
                : 'Choose your data, set filters, select what to display, and generate a custom report.'}
            </p>
          </div>
        </div>
        <Link
          href={editId ? `/reports/${editId}` : '/reports'}
          className={outlined}
          onClick={() => guard.allow()}
        >
          {editId ? 'Cancel' : '← Back to Reports'}
        </Link>
      </header>
      {editId && savedOne.data && !canEdit ? (
        <div
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm text-danger"
          data-testid="edit-denied"
        >
          {savedOne.data.archived
            ? 'Archived reports cannot be edited. Restore the report first.'
            : 'You do not have permission to edit this report definition.'}
        </div>
      ) : null}
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {sources.isError ? (
        <p role="alert" className={quiet}>
          The report builder is not available right now. We could not load the data sources.
        </p>
      ) : null}

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <section
            className={`${card} grid gap-3 sm:grid-cols-3`}
            aria-label="Select report type and data"
            data-testid="step-1"
          >
            <div className="sm:col-span-3">{section(1, 'Select Report Type & Data')}</div>
            <Select
              label="Report Category"
              value={category}
              onChange={(e) => {
                const next = { category: e.target.value, sourceKey: '' };
                if (resetsSomething) setSwitching(next);
                else switchTo(next);
              }}
              options={Object.entries(CATEGORY_META)
                .filter(([k]) => all.some((s) => s.category === k))
                .map(([value, m]) => ({ value, label: m.label.replace(/ Reports$/, '') }))}
            />
            <Select
              label="Data Source"
              value={src?.key ?? ''}
              onChange={(e) => {
                const next = { category, sourceKey: e.target.value };
                if (resetsSomething) setSwitching(next);
                else switchTo(next);
              }}
              options={
                inCategory.length
                  ? inCategory.map((s) => ({ value: s.key, label: s.label }))
                  : [{ value: '', label: 'No data source' }]
              }
            />
            <label className="flex flex-col gap-1 text-sm font-medium text-heading">
              Report Name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="min-h-10 rounded-control border border-border bg-surface px-3 text-sm font-normal text-text"
              />
            </label>
          </section>

          <section className={card} aria-label="Choose metrics and columns" data-testid="step-2">
            <div className="flex items-start justify-between gap-2">
              {section(2, 'Choose Metrics & Columns')}
              <ReportHelp area="fields" />
            </div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div>
                <h3 className="mb-1 text-sm font-semibold text-heading">Available Fields</h3>
                <label className="mb-2 flex h-10 items-center gap-2 rounded-lg border border-divider bg-surface px-3 text-muted focus-within:outline-2 focus-within:outline-focus">
                  <MagnifyingGlass aria-hidden weight="bold" className="size-4 shrink-0" />
                  <span className="sr-only">Search fields</span>
                  <input
                    type="search"
                    value={fieldSearch}
                    onChange={(e) => setFieldSearch(e.target.value)}
                    placeholder="Search fields..."
                    className="w-full bg-transparent text-sm text-text outline-none placeholder:text-muted"
                  />
                </label>
                <ul className="max-h-60 overflow-auto">
                  {fields
                    .filter((f) => f.label.toLowerCase().includes(fieldSearch.toLowerCase()))
                    .map((f) => {
                      const def = src ? FIELD_DEFINITIONS[src.key]?.[f.key] : undefined;
                      return (
                        <li key={f.key} className="flex items-center justify-between gap-2 py-1">
                          <Checkbox
                            label={f.label}
                            checked={cols.includes(f.key)}
                            disabled={
                              (f.locked && cols.includes(f.key)) || def?.available === false
                            }
                            onChange={(e) =>
                              setColumns(
                                e.target.checked
                                  ? [...cols, f.key]
                                  : cols.filter((c) => c !== f.key),
                              )
                            }
                          />
                          {def ? (
                            <div className="flex shrink-0 items-center gap-1.5">
                              {def.available === false ? (
                                <span
                                  className="rounded bg-muted/15 px-1.5 py-0.5 text-[11px] font-semibold text-muted"
                                  data-testid="not-supported-badge"
                                >
                                  Not Supported
                                </span>
                              ) : null}
                              <HelpTip topic={f.label}>
                                {def.available === false ? def.unavailableReason! : def.definition}
                              </HelpTip>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                </ul>
                {src?.category === 'FINANCIAL' &&
                NOT_IN_FINANCIAL_REPORTS.some((n) => !fields.some((f) => f.key === n.key)) ? (
                  <p className="mt-2 text-xs text-muted" data-testid="financial-not-available">
                    <span className="font-semibold">Not available in Financial reports:</span>{' '}
                    {NOT_IN_FINANCIAL_REPORTS.filter((n) => !fields.some((f) => f.key === n.key))
                      .map((n) => n.label.toLowerCase())
                      .join(', ')}
                    . Invoice fields are what was billed; payment fields are what was collected.
                  </p>
                ) : null}
              </div>
              <div>
                <h3 className="mb-1 text-sm font-semibold text-heading">Selected Columns</h3>
                {cols.length === 0 ? <p className={quiet}>Choose at least one field.</p> : null}
                <ul
                  className="flex max-h-72 flex-col gap-1 overflow-auto"
                  data-testid="selected-columns"
                >
                  {cols.map((k) => {
                    const label = fields.find((f) => f.key === k)?.label ?? k;
                    return (
                      <li
                        key={k}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', k);
                          setDragged(k);
                        }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          dropOn(k);
                          setDragged(undefined);
                        }}
                        onDragEnd={() => setDragged(undefined)}
                        className={`flex cursor-grab items-center gap-1 rounded-lg border px-2 py-1 text-sm ${dragged === k ? 'border-action bg-accent-soft' : 'border-divider'}`}
                      >
                        <DotsSixVertical
                          aria-hidden
                          weight="bold"
                          className="size-4 shrink-0 text-muted"
                        />
                        <span className="min-w-0 flex-1 truncate text-heading">{label}</span>
                        <button
                          type="button"
                          aria-label={`Move ${label} up`}
                          onClick={() => move(k, -1)}
                          className="flex size-7 items-center justify-center rounded text-muted hover:bg-canvas"
                        >
                          <ArrowUp aria-hidden weight="bold" className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${label} down`}
                          onClick={() => move(k, 1)}
                          className="flex size-7 items-center justify-center rounded text-muted hover:bg-canvas"
                        >
                          <ArrowDown aria-hidden weight="bold" className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${label}`}
                          disabled={cols.length === 1}
                          onClick={() => setColumns(cols.filter((c) => c !== k))}
                          className="flex size-7 items-center justify-center rounded text-muted hover:bg-canvas disabled:opacity-40"
                        >
                          <X aria-hidden weight="bold" className="size-3" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </section>

          <section
            className={`${card} flex flex-col gap-3`}
            aria-label="Set filters"
            data-testid="step-3"
          >
            <div className="flex items-start justify-between gap-2">
              {section(3, 'Set Filters')}
              <ReportHelp area="filters" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Date Range"
                disabled={src?.dateField === null}
                value={fixed ? 'custom' : preset}
                onChange={(e) => {
                  if (e.target.value === 'custom') setPicking(true);
                  else {
                    setFixed(undefined);
                    setPreset(e.target.value);
                  }
                }}
                options={[
                  ...PRESETS.map((p) => ({ value: p.value, label: p.label })),
                  { value: 'custom', label: fixed ? rangeText(fixed) : 'Custom Range…' },
                ]}
              />
            </div>
            {src?.dateField === null ? (
              <p className="text-xs text-muted" data-testid="no-range">
                {src.label} is a list as of today: it has no date to range by. Use a filter on one
                of its dates instead.
              </p>
            ) : null}
            <FilterRows fields={filterFields} rows={conds} onChange={setConds} />
            {kept && (kept.filters.logic === 'OR' || kept.filters.groups.length) ? (
              <p className="text-sm text-muted" data-testid="kept-filters">
                {kept.filters.logic === 'OR' ? 'This report matches any of these filters. ' : ''}
                {kept.filters.groups.length
                  ? 'Its grouped filters are not shown here and stay as they are.'
                  : ''}
              </p>
            ) : null}
            {unfit ? (
              <p className="text-sm text-warning" role="status">
                {unfit === 1 ? 'One filter is' : `${unfit} filters are`} not in the preview until
                fixed.
              </p>
            ) : null}
          </section>

          <section
            className={`${card} flex flex-col gap-3`}
            aria-label="Group, sort and display options"
            data-testid="step-4"
          >
            <div className="flex items-start justify-between gap-2">
              {section(4, 'Group, Sort & Display Options')}
              <ReportHelp area="fields" />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Select
                label="Group By"
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value)}
                options={[
                  { value: '', label: 'No grouping' },
                  ...fields
                    .filter((f) => f.groupable)
                    .map((f) => ({ value: f.key, label: f.label })),
                ]}
              />
              <Select
                label="Sort By"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                options={[
                  { value: '', label: 'Default' },
                  ...fields
                    .filter((f) => f.sortable && cols.includes(f.key))
                    .map((f) => ({ value: f.key, label: f.label })),
                ]}
              />
              <Select
                label="Sort Order"
                value={desc ? 'desc' : 'asc'}
                onChange={(e) => setDesc(e.target.value === 'desc')}
                options={[
                  { value: 'desc', label: 'Descending' },
                  { value: 'asc', label: 'Ascending' },
                ]}
              />
            </div>
            <div className="max-w-xs">
              <ChartSelect
                label="Display"
                value={chart}
                facts={facts}
                onChange={setChart}
                testId="builder-display"
              />
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-heading">
              <label className="flex items-center gap-2">
                <Toggle label="Show totals" checked={totals} onChange={setTotals} /> Show Totals
              </label>
              <label className="flex items-center gap-2">
                <Toggle
                  label="Show percentage"
                  checked={pct}
                  disabled={!groupBy}
                  onChange={setPct}
                />{' '}
                Show Percentage
              </label>
              <label className="flex items-center gap-2">
                <Toggle
                  label="Include comparison period"
                  checked={compare}
                  disabled={!src?.supportsComparison}
                  onChange={setCompare}
                />{' '}
                Include Comparison Period
              </label>
            </div>
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <section className={card} aria-label="Report preview" data-testid="preview">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-heading">Report Preview</h2>
                <p className="text-xs text-muted">
                  This is a preview based on your selected fields and filters.
                </p>
              </div>
              <button
                type="button"
                className={`${outlined} min-h-9`}
                onClick={() => setTick(tick + 1)}
              >
                Refresh Preview
              </button>
            </div>
            {previewError ? (
              <p role="alert" className="rounded-lg bg-danger-soft p-4 text-sm text-danger">
                The preview could not run: {previewError}
              </p>
            ) : null}
            {src?.connection?.connected === false ? (
              <div
                className="mb-3 flex flex-col items-center justify-center gap-2 rounded-xl border border-divider bg-canvas p-6 text-center"
                data-testid="builder-not-connected"
              >
                <p className="font-semibold text-heading">Provider Not Connected</p>
                <p className="max-w-sm text-xs text-muted">{src.connection.message}</p>
                <Link
                  href={connectOf(src.category).href}
                  className="text-xs font-semibold text-link underline"
                >
                  {connectOf(src.category).label} →
                </Link>
              </div>
            ) : null}
            <ul
              hidden={!parts.kpis}
              style={!parts.kpis ? { display: 'none' } : undefined}
              className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-3"
              data-testid="preview-kpis"
            >
              {(r?.kpis ?? []).map((k) => (
                <li key={k.key}>
                  <KpiCard
                    icon={CalendarBlank}
                    tone="blue"
                    value={kpiMoney(k)}
                    label={k.label}
                    {...(kpiTrend(k) ? { trend: kpiTrend(k)! } : {})}
                  />
                </li>
              ))}
            </ul>
            <div
              hidden={!parts.chart}
              style={!parts.chart ? { display: 'none' } : undefined}
              data-testid="preview-chart"
            >
              {r?.chart ? (
                <BarChart chart={r.chart} kind={drawingOf(chart, facts)} />
              ) : previewError ? null : (
                <p className={quiet}>
                  {preview.isPending
                    ? 'Loading…'
                    : r?.table.total
                      ? 'This list is as of today, so there is no chart over time.'
                      : 'No rows match these fields and filters.'}
                </p>
              )}
            </div>
            <div
              hidden={!parts.table}
              style={!parts.table ? { display: 'none' } : undefined}
              className="mt-4"
              data-testid="preview-table"
            >
              <h3 className="mb-2 font-display text-base font-bold text-heading">
                Report Data (Preview)
              </h3>
              <div className="relative">
                <Table
                  rows={r?.table.rows ?? []}
                  columns={tableCols}
                  rowKey={(row) => JSON.stringify(row.cells)}
                  caption="Report preview"
                  dense
                  noun="results"
                  pageSize={10}
                  showPagination={false}
                  loading={preview.isPending}
                  emptyTitle={previewError ? 'Preview not available' : 'No results'}
                  emptyText={
                    previewError
                      ? 'Fix the filter named above to see data.'
                      : 'Change the fields or filters to see data.'
                  }
                />
              </div>
              {r ? (
                <p className="mt-1 text-xs text-muted">
                  Showing the first {r.table.rows.length} of {r.table.total} results.
                </p>
              ) : null}
            </div>
          </section>
          <div
            className="flex flex-wrap justify-end gap-2"
            role="group"
            aria-label="Report actions"
          >
            {editId && savedOne.data ? (
              <>
                <button
                  type="button"
                  className={primary}
                  disabled={!definition || !canEdit || saving}
                  onClick={() => void saveDefinition()}
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  className={subtle}
                  disabled={!definition}
                  onClick={() => setDialog('save')}
                >
                  Save As
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={outlined}
                  disabled={!definition}
                  onClick={() => {
                    // RP-F14: the full report of this unsaved definition, with every control; the
                    // builder's address keeps its work so Back finds it as it was.
                    const d = definition && pack(definition);
                    const here = pack(draft);
                    if (!d || !here) {
                      notice(
                        'This report is too large to open from the builder. Save it first.',
                        'error',
                      );
                      return;
                    }
                    const builder = `${pathname}?d=${here}`;
                    router.replace(builder, { scroll: false });
                    guard.allow();
                    router.push(
                      withOrigin(
                        `/reports/custom?d=${d}&name=${encodeURIComponent(name.slice(0, 120))}`,
                        builder,
                      ),
                    );
                  }}
                >
                  Run Report
                </button>
                <button
                  type="button"
                  className={subtle}
                  disabled={!definition}
                  onClick={() => setDialog('save')}
                >
                  Save Report
                </button>
                <button
                  type="button"
                  className={primary}
                  disabled={!definition}
                  onClick={() => setDialog('schedule')}
                >
                  <CalendarBlank aria-hidden weight="bold" className="size-4" /> Save &amp; Schedule
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {picking ? (
        <CustomRangeDialog
          initial={fixed}
          onClose={() => setPicking(false)}
          onApply={(range) => {
            setFixed(range);
            setPicking(false);
          }}
        />
      ) : null}
      {dialog === 'save' && definition ? (
        <SaveReportDialog
          definition={definition}
          restricted={!!src?.restricted}
          copy={!!editId}
          defaultName={name}
          onClose={() => setDialog(undefined)}
          onSaved={(id) => {
            guard.allow();
            router.push(`/reports/${id}`);
          }}
        />
      ) : null}
      {dialog === 'schedule' && definition ? (
        <ScheduleReportDialog
          target={{ kind: 'NEW', definition, name }}
          dataSource={definition.dataSource}
          defaultName={`${name} schedule`}
          onClose={() => setDialog(undefined)}
          onNotice={(t, tone) => {
            notice(t, tone);
          }}
        />
      ) : null}
      {switching ? (
        <Modal
          open
          title="Change the data source?"
          subtitle="The fields and filters of this report belong to its data source."
          onClose={() => setSwitching(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setSwitching(undefined)}>
                Cancel
              </Button>
              <Button onClick={() => switchTo(switching)}>Change and Reset</Button>
            </>
          }
        >
          <p className="text-sm text-text">These will be reset:</p>
          <ul className="mt-2 list-disc pl-5 text-sm text-text" data-testid="switch-resets">
            {columns.length ? <li>{columns.length} chosen columns</li> : null}
            {conds.length ? <li>{conds.length} filters</li> : null}
            {groupBy ? <li>the grouping</li> : null}
            {sortBy ? <li>the sort</li> : null}
          </ul>
        </Modal>
      ) : null}
      {/* Item 5: editing a saved report saves that report; only a new one asks for a name. */}
      <UnsavedDialog
        guard={guard}
        onSave={() => {
          if (editId && canEdit) void saveDefinition(guard.pending ?? undefined);
          else setDialog('save');
        }}
        saving={saving}
        {...(editId && canEdit ? { saveLabel: 'Save Changes' } : {})}
      />
    </div>
  );
}
