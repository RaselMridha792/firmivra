'use client';

import {
  BOOKKEEPING_PROVIDERS,
  type BookkeepingClientWorkspace,
  type BookkeepingPeriodSummary,
  type BookkeepingReportRow,
  type UpdateBookkeepingClientRequest,
} from '@firmivra/types';
import { Button, Checkbox, Input, Modal, Radio, Select, Table, type Column } from '@firmivra/ui';
import { Plus, Trash } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { useAct, type Notice } from './bookkeeping-actions';
import {
  BK_ERRORS,
  BK_KEY,
  PeriodPill,
  ReportPill,
  card,
  dayText,
  moneyWhole,
  outlined,
  primary,
  quiet,
} from './bookkeeping-shared';
import { ReconciliationPanel } from './reconciliation-panel';
import { useFirmTimeZone } from '../../intake-forms/_components/expiry';
import { ReportMenu } from './report-actions';
import { ReviewerSelect, routingOf } from './review-routing-dialog';
import { SentBackLine } from './sent-back-line';
import { dayIn } from './report-due';
import {
  AS_OF_TYPES,
  monthStart,
  rangeKind,
  rangeLabel,
  reportDatesError,
  summaryLabel,
} from './report-range';

const REPORT_TYPES = [
  ['PROFIT_LOSS', 'Profit & Loss'],
  ['BALANCE_SHEET', 'Balance Sheet'],
  ['CASH_FLOW', 'Cash Flow'],
  ['GENERAL_LEDGER', 'General Ledger'],
  ['TRIAL_BALANCE', 'Trial Balance'],
  ['TRANSACTION_DETAIL', 'Transaction Detail'],
  ['UNCATEGORIZED', 'Uncategorized Transactions'],
  ['RECONCILIATION', 'Reconciliation Report'],
  // Review 2 (RP01).
  ['REFUND', 'Refund Report'],
  ['SETTLEMENT', 'Settlement Report'],
  ['QUARTERLY_REVIEW', 'Quarterly Review'],
  ['YEAR_TO_DATE_SUMMARY', 'Year-to-Date Summary'],
  ['BOOKKEEPING_STATUS', 'Bookkeeping Status'],
  ['MISSING_DOCUMENTS', 'Missing Documents'],
  ['CUSTOM', 'Custom'],
] as const;

const monthEnd = (d: string) => {
  const t = new Date(`${d}T12:00:00Z`);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};

function AddPeriodDialog({
  w,
  onClose,
  onNotice,
}: {
  w: BookkeepingClientWorkspace;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [kind, setKind] = useState<'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM'>('MONTH');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string>();
  return (
    <Modal
      open
      title="Add Period"
      subtitle={w.client.displayName}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!start || !(end || kind === 'MONTH')}
            onClick={async () => {
              try {
                await api.bookkeeping.createPeriod(w.id, {
                  kind,
                  periodStart: start,
                  periodEnd: end || monthEnd(start),
                  ...(label.trim() ? { label: label.trim() } : {}),
                });
                await act(async () => undefined, 'Period added.');
                onClose();
              } catch (e) {
                setError(errorMessage(e, BK_ERRORS));
              }
            }}
          >
            Add Period
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="add-period">
        <Select
          label="Kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          options={[
            { value: 'MONTH', label: 'Month' },
            { value: 'QUARTER', label: 'Quarter' },
            { value: 'YEAR', label: 'Year' },
            { value: 'CUSTOM', label: 'Custom' },
          ]}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Starts"
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
          <Input label="Ends" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        {kind === 'CUSTOM' ? (
          <Input label="Name" value={label} onChange={(e) => setLabel(e.target.value)} />
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Reconciliation tab: the client's periods, each opening its close checklist and reconciliations. */
export function PeriodsTab({ w, onNotice }: { w: BookkeepingClientWorkspace; onNotice: Notice }) {
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState(1);
  const list = useApiQuery([...BK_KEY, 'periods', w.id, page], () =>
    api.bookkeeping.periods(w.id, { page, pageSize: 12 }),
  );
  const columns: Column<BookkeepingPeriodSummary>[] = [
    {
      id: 'label',
      label: 'Period',
      cell: (p) => (
        <Link
          href={`/bookkeeping/periods/${p.id}`}
          data-testid="period-link"
          className="font-semibold text-link hover:underline"
        >
          {p.label}
        </Link>
      ),
    },
    { id: 'status', label: 'Status', cell: (p) => <PeriodPill status={p.status} /> },
    {
      id: 'close',
      label: 'Close By',
      cell: (p) =>
        p.closeByOn ? (
          <span className={p.overdue ? 'font-medium text-danger' : ''}>{dayText(p.closeByOn)}</span>
        ) : (
          '—'
        ),
    },
    {
      id: 'progress',
      label: 'Checklist',
      cell: (p) => `${p.progress.done} of ${p.progress.total}`,
    },
    { id: 'income', label: 'Income', cell: (p) => moneyWhole(p.incomeCents) },
    { id: 'exp', label: 'Expenses', cell: (p) => moneyWhole(p.expensesCents) },
    { id: 'net', label: 'Net Profit', cell: (p) => moneyWhole(p.netProfitCents) },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ReconciliationPanel w={w} />
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Periods"
        data-testid="periods-tab"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-heading">Periods</h2>
          <button type="button" className={outlined} onClick={() => setAdding(true)}>
            <Plus aria-hidden weight="bold" className="size-4" /> Add Period
          </button>
        </div>
        <div className="relative">
          <Table
            rows={list.data?.items ?? []}
            columns={columns}
            rowKey={(p) => p.id}
            caption="Periods"
            dense
            noun="periods"
            pageSize={12}
            loading={list.isPending}
            emptyTitle={list.isError ? 'Periods are not available' : 'No periods yet'}
            emptyText={
              list.isError
                ? 'We could not load the periods. Try again in a moment.'
                : 'Add the first period to start the close.'
            }
            server={{
              page: list.data?.page ?? 1,
              total: list.data?.total ?? 0,
              hasNext: (list.data?.page ?? 1) * 12 < (list.data?.total ?? 0),
              hasPrevious: (list.data?.page ?? 1) > 1,
              onNext: () => setPage(page + 1),
              onPrevious: () => setPage(Math.max(1, page - 1)),
              onPage: (n: number) => setPage(n),
              onSort: () => undefined,
            }}
          />
        </div>
        {adding ? (
          <AddPeriodDialog w={w} onClose={() => setAdding(false)} onNotice={onNotice} />
        ) : null}
      </section>
    </div>
  );
}

/** Reports that read the P&L: they use the client's one P&L source. */
const PNL_TYPES: readonly string[] = ['PROFIT_LOSS', 'QUARTERLY_REVIEW', 'YEAR_TO_DATE_SUMMARY'];
/** Financial statements, kept on a cash or accrual basis. */
const BASIS_TYPES: readonly string[] = [
  ...PNL_TYPES,
  'BALANCE_SHEET',
  'CASH_FLOW',
  'GENERAL_LEDGER',
  'TRIAL_BALANCE',
];

function AddReportDialog({
  w,
  onClose,
  onNotice,
}: {
  w: BookkeepingClientWorkspace;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const timeZone = useFirmTimeZone();
  const [type, setType] = useState<(typeof REPORT_TYPES)[number][0]>('PROFIT_LOSS');
  const [custom, setCustom] = useState('');
  // Bookkeeping Review 3 (Report Setup): From and To pickers, and a Due Date of its own.
  const [from, setFrom] = useState(w.currentPeriod?.periodStart ?? '');
  const [to, setTo] = useState(w.currentPeriod?.periodEnd ?? '');
  const [due, setDue] = useState('');
  // Review 3 (Flow-N3): the basis, and for a P&L the client's P&L source, chosen here.
  const [basis, setBasis] = useState<'' | 'CASH' | 'ACCRUAL'>('');
  const [source, setSource] = useState<NonNullable<BookkeepingClientWorkspace['pnlSource']> | ''>(
    w.pnlSource ?? '',
  );
  // Review 3 (Flow-N3): who reviews it is chosen here (the client's reviewer to start with).
  const [reviewer, setReviewer] = useState(w.reviewer?.userId ?? '');
  // Set when no period of this client has these dates: the user may add it.
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const today = dayIn(timeZone);
  // A Balance Sheet is as of one day (To); its period runs from the start of that month.
  const asOf = AS_OF_TYPES.includes(type);
  const start = asOf && to ? monthStart(to) : from;
  const needsBasis = BASIS_TYPES.includes(type);
  const needsSource = PNL_TYPES.includes(type);
  const invalid = reportDatesError(type, from, to, due, today);
  // An empty date only disables Add Report; a wrong one says why.
  const shown = invalid && (invalid.field === 'due' || (start && to)) ? invalid : null;
  const incomplete =
    !!invalid ||
    (type === 'CUSTOM' && !custom.trim()) ||
    (needsBasis && !basis) ||
    (needsSource && !source) ||
    !reviewer;

  const add = async (period: { id: string; label: string } | null, label?: string) => {
    if (needsSource && source && source !== w.pnlSource) {
      await api.bookkeeping.updateClient(w.id, { pnlSource: source });
    }
    await api.bookkeeping.addReport(w.id, {
      reportType: type,
      ...(type === 'CUSTOM' ? { customName: custom.trim() } : {}),
      periodLabel: period?.label ?? label ?? rangeLabel(start, to),
      ...(period ? { periodId: period.id } : {}),
      ...(needsBasis && basis ? { basis } : {}),
      ...(due ? { dueOn: due } : {}),
      ...routingOf(reviewer),
    });
    await act(async () => undefined, 'Report added.');
    onClose();
  };

  const submit = async (addPeriod: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      if (addPeriod) {
        const kind = rangeKind(start, to);
        const p = await api.bookkeeping.createPeriod(w.id, {
          kind,
          periodStart: start,
          periodEnd: to,
          ...(kind === 'CUSTOM' ? { label: rangeLabel(start, to) } : {}),
        });
        return await add(p);
      }
      // The report's figures come from its period (listed by the year it starts in): the one with
      // exactly these dates, or for a Balance Sheet one ending on the As of day (a month first).
      const list = await api.bookkeeping.periods(w.id, {
        year: Number(start.slice(0, 4)),
        pageSize: 100,
      });
      const match = asOf
        ? list.items
            .filter((p) => p.periodEnd === to)
            .sort((a, b) => Number(b.kind === 'MONTH') - Number(a.kind === 'MONTH'))[0]
        : list.items.find((p) => p.periodStart === from && p.periodEnd === to);
      if (match) return await add(match);
      // Bookkeeping Review 3 (Rasel): a Quarterly Review or Year-to-Date Summary goes without a
      // period only when its label gives the API back exactly these dates; any other range
      // takes the period path, so the report never shows other dates than the ones chosen.
      const label = summaryLabel(type, from, to, today);
      if (label) return await add(null, label);
      setMissing(true);
    } catch (e) {
      setError(errorMessage(e, BK_ERRORS));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Generate Report"
      subtitle={w.client.displayName}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {missing ? (
            <Button disabled={busy} onClick={() => void submit(true)}>
              Add Period and Report
            </Button>
          ) : (
            <Button disabled={busy || incomplete} onClick={() => void submit(false)}>
              Add Report
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="add-report">
        <Select
          label="Report"
          value={type}
          onChange={(e) => {
            setType(e.target.value as typeof type);
            setMissing(false);
          }}
          options={REPORT_TYPES.map(([value, label]) => ({ value, label }))}
        />
        {type === 'CUSTOM' ? (
          <Input label="Name" value={custom} onChange={(e) => setCustom(e.target.value)} />
        ) : null}
        {needsBasis ? (
          <Select
            label="Accounting basis"
            value={basis}
            onChange={(e) => setBasis(e.target.value as typeof basis)}
            options={[
              { value: '', label: 'Choose…' },
              { value: 'CASH', label: 'Cash' },
              { value: 'ACCRUAL', label: 'Accrual' },
            ]}
          />
        ) : null}
        {needsSource ? (
          <fieldset className="flex min-w-0 flex-col" data-testid="report-pnl-source">
            <legend className="mb-1 text-sm font-semibold text-heading">P&amp;L source</legend>
            <Radio
              name="report-pnl-source"
              label="Connected accounting software: the synced ledger"
              checked={source === 'ACCOUNTING_SOFTWARE'}
              onChange={() => setSource('ACCOUNTING_SOFTWARE')}
            />
            <Radio
              name="report-pnl-source"
              label="Entered in Firmivra: each period's income and expenses"
              checked={source === 'MANUAL'}
              onChange={() => setSource('MANUAL')}
            />
            <p className="text-xs text-muted">
              {source && source !== w.pnlSource && w.pnlSource
                ? "Changes this client's P&L source: every P&L, Quarterly Review and Year-to-Date Summary uses it."
                : "This client's one P&L source: the two are never added together."}
            </p>
          </fieldset>
        ) : null}
        {asOf ? (
          <div className="flex min-w-0 flex-col gap-2">
            <Input
              label="As of"
              type="date"
              value={to}
              error={shown?.field === 'to' ? shown.message : undefined}
              onChange={(e) => {
                setTo(e.target.value);
                setMissing(false);
              }}
            />
            {to ? (
              <p className="text-sm text-muted" data-testid="report-period-label">
                Balances as of {dayText(to)}
              </p>
            ) : null}
          </div>
        ) : (
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold text-heading">Report period</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="From"
                type="date"
                value={from}
                max={to || undefined}
                error={shown?.field === 'from' ? shown.message : undefined}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setMissing(false);
                }}
              />
              <Input
                label="To"
                type="date"
                value={to}
                min={from || undefined}
                error={shown?.field === 'to' ? shown.message : undefined}
                onChange={(e) => {
                  setTo(e.target.value);
                  setMissing(false);
                }}
              />
            </div>
            {from && to && to >= from ? (
              <p className="text-sm text-muted" data-testid="report-period-label">
                Shown as {rangeLabel(from, to)}
              </p>
            ) : null}
          </fieldset>
        )}
        <Input
          label="Due Date (optional)"
          type="date"
          value={due}
          min={today}
          hint="When the report is due to the client."
          error={shown?.field === 'due' ? shown.message : undefined}
          onChange={(e) => setDue(e.target.value)}
        />
        <ReviewerSelect clientId={w.id} value={reviewer} onChange={setReviewer} />
        {missing ? (
          <p
            role="status"
            className="rounded-md bg-warning-soft p-3 text-sm text-heading"
            data-testid="report-period-missing"
          >
            {asOf
              ? `No period ends on ${dayText(to)} yet. Add one from ${dayText(start)} to link this report, or change the date.`
              : `No period from ${dayText(from)} to ${dayText(to)} yet. Add it to link this report, or change the dates.`}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export function reportColumns(withClient: boolean): Column<BookkeepingReportRow>[] {
  const client: Column<BookkeepingReportRow>[] = withClient
    ? [
        {
          id: 'client',
          label: 'Client',
          cell: (r) => (
            <Link
              href={'/bookkeeping/clients/' + r.bookkeepingClientId}
              className="font-medium text-link hover:underline"
            >
              {r.client.displayName}
            </Link>
          ),
        },
      ]
    : [];
  return [
    ...client,
    {
      id: 'name',
      label: 'Report',
      cell: (r) => <span className="font-medium text-heading">{r.name}</span>,
    },
    { id: 'period', label: 'Period', cell: (r) => r.periodLabel },
    {
      id: 'basis',
      label: 'Basis',
      cell: (r) => (r.basis ? (r.basis === 'CASH' ? 'Cash' : 'Accrual') : '—'),
    },
    {
      id: 'due',
      label: 'Due',
      cell: (r) =>
        r.dueOn ? (
          <span className={r.overdue ? 'font-medium text-danger' : ''}>{dayText(r.dueOn)}</span>
        ) : (
          '—'
        ),
    },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <ReportPill status={r.status} />
          {r.sentBack ? <SentBackLine sentBack={r.sentBack} /> : null}
        </span>
      ),
    },
  ];
}

/** Reports tab: this client's reports and their review. */
export function ReportsTab({ w, onNotice }: { w: BookkeepingClientWorkspace; onNotice: Notice }) {
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState(1);
  const list = useApiQuery([...BK_KEY, 'client-reports', w.id, page], () =>
    api.bookkeeping.clientReports(w.id, { page, pageSize: 10 }),
  );
  const columns = reportColumns(false);
  return (
    <section
      className={`${card} flex flex-col gap-3`}
      aria-label="Reports"
      data-testid="reports-tab"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-heading">Reports</h2>
        <button type="button" className={primary} onClick={() => setAdding(true)}>
          <Plus aria-hidden weight="bold" className="size-4" /> Generate Report
        </button>
      </div>
      <div className="relative">
        <Table
          rows={list.data?.items ?? []}
          columns={columns}
          rowKey={(r) => r.id}
          caption="Reports"
          dense
          noun="reports"
          pageSize={10}
          loading={list.isPending}
          emptyTitle={list.isError ? 'Reports are not available' : 'No reports yet'}
          emptyText={
            list.isError
              ? 'We could not load the reports. Try again in a moment.'
              : 'Generate the first report for this client.'
          }
          rowActions={(r) => (
            <ReportMenu row={r} engagementId={w.engagementId} onNotice={onNotice} />
          )}
          server={{
            page: list.data?.page ?? 1,
            total: list.data?.total ?? 0,
            hasNext: (list.data?.page ?? 1) * 10 < (list.data?.total ?? 0),
            hasPrevious: (list.data?.page ?? 1) > 1,
            onNext: () => setPage(page + 1),
            onPrevious: () => setPage(Math.max(1, page - 1)),
            onPage: (n: number) => setPage(n),
            onSort: () => undefined,
          }}
        />
      </div>
      {adding ? (
        <AddReportDialog w={w} onClose={() => setAdding(false)} onNotice={onNotice} />
      ) : null}
    </section>
  );
}

type Flags = Record<string, boolean | undefined>;
/** The flags that differ from the saved ones; one never saved counts as `unset`. */
const changedFlags = (now: Flags, saved: Flags, unset: boolean): Flags =>
  Object.fromEntries(Object.entries(now).filter(([k, v]) => (v ?? unset) !== (saved[k] ?? unset)));

/** What the person changed on the Settings tab and has not saved yet. */
interface SettingsEdits {
  cadence?: BookkeepingClientWorkspace['cadence'];
  months?: string;
  /** The client's own close day; null to follow the firm's. */
  ownDay?: string | null;
  portal?: Flags;
  alerts?: Flags;
  rules?: BookkeepingClientWorkspace['categorizationRules'];
  pnlSource?: BookkeepingClientWorkspace['pnlSource'];
}

/** Settings tab: cadence, portal defaults, alerts, categorization rules and the client's accounts. */
export function SettingsTab({ w, onNotice }: { w: BookkeepingClientWorkspace; onNotice: Notice }) {
  const act = useAct(onNotice);
  const { role } = useFirm();
  // The cadence and the close day are for the Owner and Admins; Staff change the rest.
  const manager = role === 'OWNER' || role === 'ADMIN';
  // Everything else shows what is saved, so a reload after a save never leaves an old value here.
  const [edits, setEdits] = useState<SettingsEdits>({});
  const edit = (next: SettingsEdits) => setEdits((e) => ({ ...e, ...next }));
  const cadence = edits.cadence ?? w.cadence;
  const months = edits.months ?? String(w.cadenceMonths ?? '');
  /** The client's own close day; null while it follows the firm's. */
  const ownDay =
    edits.ownDay === undefined
      ? w.closeTargetDayOwn
        ? String(w.closeTargetDay)
        : null
      : edits.ownDay;
  const portal: Flags = { ...w.portalDefaults, ...edits.portal };
  const alerts: Flags = { ...w.alerts, ...edits.alerts };
  const rules = edits.rules ?? w.categorizationRules;
  const setRules = (next: typeof rules) => edit({ rules: next });
  // Review 2 (RP03): where the P&L comes from, chosen here; never a blend of the two.
  const pnlSource = edits.pnlSource ?? w.pnlSource;
  const [acct, setAcct] = useState({
    name: '',
    type: 'BANK' as 'BANK' | 'CREDIT_CARD' | 'LOAN' | 'OTHER',
    mask: '',
  });
  const [busy, setBusy] = useState(false);
  const day = Number(ownDay) || null;
  // An empty row is left out; one filled in by half is asked for, never dropped.
  const savedRules = rules.filter((r) => r.match.trim() && r.category.trim());
  const missing = rules.some((r) => !r.match.trim() !== !r.category.trim())
    ? 'Fill in both fields of each categorization rule, or remove it.'
    : cadence === 'CUSTOM' && !Number(months)
      ? 'Say how many months each report covers.'
      : null;
  const portalChanges = changedFlags(portal, w.portalDefaults, false);
  const alertChanges = changedFlags(alerts, w.alerts, true);
  // Only what changed is sent, so a save never fixes the firm's defaults on this client.
  const changes: UpdateBookkeepingClientRequest = {
    ...(cadence !== w.cadence ? { cadence } : {}),
    ...(cadence === 'CUSTOM' && (Number(months) || null) !== w.cadenceMonths
      ? { cadenceMonths: Number(months) || null }
      : {}),
    ...(day !== (w.closeTargetDayOwn ? w.closeTargetDay : null) ? { closeTargetDay: day } : {}),
    ...(Object.keys(portalChanges).length ? { portalDefaults: portalChanges } : {}),
    ...(Object.keys(alertChanges).length ? { alerts: alertChanges } : {}),
    ...(JSON.stringify(savedRules) !== JSON.stringify(w.categorizationRules)
      ? { categorizationRules: savedRules }
      : {}),
    ...(pnlSource && pnlSource !== w.pnlSource ? { pnlSource } : {}),
  };
  return (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2" data-testid="settings-tab">
      <section className={`${card} flex flex-col gap-3`} aria-label="Client bookkeeping settings">
        <h2 className="font-display text-lg font-bold text-heading">Bookkeeping Settings</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Report cadence"
            value={cadence}
            disabled={!manager}
            onChange={(e) => edit({ cadence: e.target.value as typeof cadence })}
            options={[
              { value: 'MONTHLY', label: 'Monthly' },
              { value: 'QUARTERLY', label: 'Quarterly' },
              { value: 'ANNUAL', label: 'Annual' },
              { value: 'CUSTOM', label: 'Custom' },
            ]}
          />
          {cadence === 'CUSTOM' ? (
            <Input
              label="Months each report covers (1 to 24)"
              type="number"
              min={1}
              max={24}
              value={months}
              disabled={!manager}
              onChange={(e) => edit({ months: e.target.value })}
            />
          ) : null}
          <div className="flex flex-col gap-1">
            <Input
              label="Close by day of month"
              type="number"
              min={1}
              max={28}
              value={ownDay ?? (w.closeTargetDayOwn ? '' : String(w.closeTargetDay))}
              disabled={!manager}
              onChange={(e) => edit({ ownDay: e.target.value })}
            />
            {ownDay === null ? (
              <p className="text-xs text-muted">Follows the firm&apos;s default.</p>
            ) : manager ? (
              <button
                type="button"
                className="w-fit text-sm font-medium text-link"
                onClick={() => edit({ ownDay: null })}
              >
                Use firm default
              </button>
            ) : null}
          </div>
        </div>
        {manager ? null : (
          <p className="text-xs text-muted">
            Only the Owner or an Admin changes the cadence and the close day.
          </p>
        )}
        <fieldset className="flex flex-col" data-testid="pnl-source">
          <legend className="mb-1 text-sm font-semibold text-heading">P&amp;L source</legend>
          <Radio
            name="pnl-source"
            label="Connected accounting software (QuickBooks...): the synced ledger"
            checked={pnlSource === 'ACCOUNTING_SOFTWARE'}
            onChange={() => edit({ pnlSource: 'ACCOUNTING_SOFTWARE' })}
          />
          <Radio
            name="pnl-source"
            label="Entered in Firmivra: each period's income and expenses from what the client provides"
            checked={pnlSource === 'MANUAL'}
            onChange={() => edit({ pnlSource: 'MANUAL' })}
          />
          <p className="text-xs text-muted">
            {pnlSource
              ? 'The P&L, Quarterly Review and Year-to-Date Summary use only this source: the two are never added together.'
              : 'Not chosen yet: the P&L, Quarterly Review and Year-to-Date Summary wait for this choice.'}
          </p>
        </fieldset>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-semibold text-heading">
            Shown in the client portal
          </legend>
          {(['reports', 'tasks', 'documents', 'notes'] as const).map((k) => (
            <Checkbox
              key={k}
              label={k.charAt(0).toUpperCase() + k.slice(1)}
              checked={!!portal[k]}
              onChange={(e) => edit({ portal: { ...edits.portal, [k]: e.target.checked } })}
            />
          ))}
        </fieldset>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-semibold text-heading">Alerts</legend>
          {(
            [
              ['missingDocuments', 'Missing documents'],
              ['staleSync', 'Stale sync'],
              ['overdueClose', 'Overdue close'],
              ['failedIntegration', 'Failed integration'],
            ] as const
          ).map(([k, label]) => (
            <Checkbox
              key={k}
              label={label}
              checked={alerts[k] !== false}
              onChange={(e) => edit({ alerts: { ...edits.alerts, [k]: e.target.checked } })}
            />
          ))}
        </fieldset>
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-heading">Categorization rules</h3>
          {rules.length === 0 ? <p className={quiet}>No rules yet.</p> : null}
          {rules.map((r, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <Input
                label="Description contains"
                value={r.match}
                onChange={(e) =>
                  setRules(rules.map((x, j) => (j === i ? { ...x, match: e.target.value } : x)))
                }
              />
              <Input
                label="Category"
                value={r.category}
                onChange={(e) =>
                  setRules(rules.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))
                }
              />
              <button
                type="button"
                aria-label={`Remove rule ${i + 1}`}
                onClick={() => setRules(rules.filter((_, j) => j !== i))}
                className="flex size-10 items-center justify-center rounded-control text-danger hover:bg-danger-soft"
              >
                <Trash aria-hidden weight="bold" className="size-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="inline-flex w-fit items-center gap-1 text-sm font-medium text-link"
            onClick={() => setRules([...rules, { match: '', category: '' }])}
          >
            <Plus aria-hidden weight="bold" className="size-4" /> Add rule
          </button>
        </div>
        {missing ? <p className="text-sm text-danger">{missing}</p> : null}
        <Button
          disabled={busy || missing !== null || Object.keys(changes).length === 0}
          onClick={async () => {
            setBusy(true);
            const saved = await act(
              () => api.bookkeeping.updateClient(w.id, changes),
              'Settings saved.',
            );
            if (saved) setEdits({});
            setBusy(false);
          }}
        >
          Save Settings
        </Button>
      </section>
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Accounts"
        data-testid="manage-accounts"
      >
        <h2 className="font-display text-lg font-bold text-heading">Accounts</h2>
        {w.accounts.filter((a) => !a.archived).length === 0 ? (
          <p className={quiet}>No accounts yet.</p>
        ) : null}
        <ul>
          {w.accounts
            .filter((a) => !a.archived)
            .map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2 text-sm first:border-t-0"
              >
                <span className="min-w-0">
                  <span className="block font-medium text-heading">{a.name}</span>
                  <span className="block text-xs text-muted">
                    {a.institution ?? '—'}
                    {a.mask ? ` ••${a.mask}` : ''} ·{' '}
                    {a.reconcile ? 'Reconciled each period' : 'Not reconciled'}
                  </span>
                </span>
                <span className="flex gap-3">
                  <button
                    type="button"
                    className="text-sm font-medium text-link"
                    onClick={() =>
                      void act(
                        () => api.bookkeeping.updateAccount(a.id, { reconcile: !a.reconcile }),
                        a.reconcile ? 'Reconciliation turned off.' : 'Reconciliation turned on.',
                      )
                    }
                  >
                    {a.reconcile ? 'Skip reconcile' : 'Reconcile'}
                  </button>
                  <button
                    type="button"
                    className="text-sm font-medium text-danger"
                    onClick={() =>
                      void act(
                        () => api.bookkeeping.updateAccount(a.id, { archived: true }),
                        'Account archived.',
                      )
                    }
                  >
                    Archive
                  </button>
                </span>
              </li>
            ))}
        </ul>
        <div className="grid gap-3 border-t border-divider pt-3 sm:grid-cols-3">
          <Input
            label="Account name"
            value={acct.name}
            onChange={(e) => setAcct({ ...acct, name: e.target.value })}
          />
          <Select
            label="Type"
            value={acct.type}
            onChange={(e) => setAcct({ ...acct, type: e.target.value as typeof acct.type })}
            options={[
              { value: 'BANK', label: 'Bank' },
              { value: 'CREDIT_CARD', label: 'Credit Card' },
              { value: 'LOAN', label: 'Loan' },
              { value: 'OTHER', label: 'Other' },
            ]}
          />
          <Input
            label="Last 4 digits (optional)"
            value={acct.mask}
            onChange={(e) => setAcct({ ...acct, mask: e.target.value })}
          />
        </div>
        <Button
          variant="secondary"
          disabled={!acct.name.trim()}
          onClick={async () => {
            const ok = await act(
              () =>
                api.bookkeeping.addAccount(w.id, {
                  name: acct.name.trim(),
                  type: acct.type,
                  ...(acct.mask.trim() ? { mask: acct.mask.trim() } : {}),
                }),
              'Account added.',
            );
            if (ok) setAcct({ name: '', type: 'BANK', mask: '' });
          }}
        >
          Add Account
        </Button>
        <p className="text-xs text-muted">
          Connected software:{' '}
          {w.connections
            .map((k) => (BOOKKEEPING_PROVIDERS as Record<string, string>)[k.provider] ?? k.provider)
            .join(', ') || 'none'}
          . Use Client Actions › Manage Accounting Connection to change it.
        </p>
      </section>
    </div>
  );
}
