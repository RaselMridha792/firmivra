'use client';

import {
  notificationLink,
  type AutomationRunDetail,
  type AutomationRunRow,
  type AutomationRunsQuery,
} from '@firmivra/types';
import {
  Button,
  type Column,
  KpiCard,
  Modal,
  Select,
  Table,
  Tabs,
  Textarea,
  Toast,
} from '@firmivra/ui';
import {
  ArrowLeft,
  ArrowsClockwise,
  CheckCircle,
  Clock,
  DownloadSimple,
  FilePdf,
  Gear,
  MagnifyingGlass,
  Play,
  PencilSimple,
  Warning,
  XCircle,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useDeferredValue, useEffect, useState } from 'react';
import { api } from '../../../../../lib/api';
import { useFirmZone, zonedTime } from '../../../../../lib/firm-zone';
import { errorMessage } from '../../../../../lib/errors';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { SettingsDialog } from './automation-dialogs';
import {
  AUTOMATIONS_KEY,
  AUTOMATION_ERRORS,
  RunStatusPill,
  card,
  DayText,
  outlined,
  quiet,
  seconds,
  stamp,
  Stamp,
  subtle,
} from './automations-shared';

/** AU-F02: All Activity, Successful, Failed, Skipped and Pending; the Status select's values. */
const ACTIVITY_TABS = [
  { id: 'all', label: 'All Activity' },
  { id: 'success', label: 'Successful' },
  { id: 'failed', label: 'Failed' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'pending', label: 'Pending' },
];
const RANGES = [
  { value: '7', label: 'Last 7 Days' },
  { value: '30', label: 'Last 30 Days' },
  { value: '90', label: 'Last 90 Days' },
  { value: '', label: 'All Time' },
];
/** Automations Review 3 R30: the list's filters and page, as the URL keeps them. */
export interface LogFilters {
  range?: string | undefined;
  tab?: string | undefined;
  module?: string | undefined;
  q?: string | undefined;
  page?: string | undefined;
}
const TAB_IDS = ['all', 'success', 'failed', 'skipped', 'pending'] as const;
type TabId = (typeof TAB_IDS)[number];
const isTab = (v: string | undefined): v is TabId => TAB_IDS.some((t) => t === v);
// "All Time" is the empty range; in the URL it is `all`.
const rangeOf = (v: string | undefined) =>
  v === 'all' ? '' : RANGES.some((r) => r.value === v && v !== '') ? v! : '30';

const fromDays = (days: string) =>
  days ? new Date(Date.now() - Number(days) * 86_400_000).toISOString().slice(0, 10) : undefined;

/** /automations/logs: every run, filters, the run's details with its action log, and the rule behind it. */
/**
 * Automations Review Two R07: where a related record opens in the firm workspace, or null when it
 * has no page there (it stays plain text). Each page checks access again, so a record the member
 * may not see answers there, never here.
 */
function relatedHref(kind: string, id: string, clientId: string | null): string | null {
  if (kind === 'client') return `/clients/${id}`;
  if (kind === 'lead') return `/leads/${id}`;
  if (kind === 'deadline') return `/compliance/${id}`;
  if (kind === 'note') return clientId ? `/clients/${clientId}` : null;
  return notificationLink({ kind, id, clientId }, { site: 'firm' });
}

export function LogsScreen({
  ruleId,
  runId,
  filters = {},
}: {
  ruleId: string | undefined;
  runId?: string | undefined;
  filters?: LogFilters;
}) {
  const can = useMyGrants();
  const canExport = can('AUTOMATIONS', 'EXPORT');
  const zone = useFirmZone();
  // Automations Review 3 R30: the filters and page start from the URL and are kept there, so Back
  // from a run's record returns to the same list.
  const params = useSearchParams();
  const url = (k: keyof LogFilters) => params.get(k) ?? filters[k];
  const [range, setRange] = useState(() => rangeOf(url('range')));
  const [rule, setRule] = useState(ruleId ?? '');
  const [tab, setTab] = useState<NonNullable<AutomationRunsQuery['tab']>>(() => {
    const t = url('tab');
    return isTab(t) ? t : 'all';
  });
  const [module, setModule] = useState(() => url('module') ?? '');
  const [search, setSearch] = useState(() => url('q') ?? '');
  const [page, setPage] = useState(() => Math.max(1, Math.floor(Number(url('page'))) || 1));
  const [picked, setPicked] = useState<string | undefined>(runId);
  const [dialog, setDialog] = useState<'settings' | 'rerun'>();
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  useEffect(() => {
    const next = new URLSearchParams();
    if (rule) next.set('ruleId', rule);
    if (range !== '30') next.set('range', range || 'all');
    if (tab !== 'all') next.set('tab', tab);
    if (module) next.set('module', module);
    if (search.trim()) next.set('q', search.trim());
    if (page > 1) next.set('page', String(page));
    if (picked) next.set('run', picked);
    const qs = next.toString();
    // Replaced, not pushed: a filter change is not a step Back has to undo one by one.
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [rule, range, tab, module, search, page, picked]);
  const term = useDeferredValue(search.trim());
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const from = fromDays(range);
  const filter = {
    ...(from ? { from } : {}),
    ...(rule ? { ruleId: rule } : {}),
    ...(module ? { module: module as 'CLIENTS' } : {}),
    ...(term ? { search: term } : {}),
  };
  const query: AutomationRunsQuery = { ...filter, tab, page, pageSize: 10 };
  const list = useApiQuery([...AUTOMATIONS_KEY, 'runs', query], () => api.automations.runs(query));
  const summary = useApiQuery([...AUTOMATIONS_KEY, 'runs-summary', filter], () =>
    api.automations.runsSummary(filter),
  );
  const rules = useApiQuery([...AUTOMATIONS_KEY, 'rules', 'pick'], () =>
    api.automations.rules({ pageSize: 100, includeArchived: true }),
  );
  const catalog = useApiQuery([...AUTOMATIONS_KEY, 'catalog'], () => api.automations.catalog());
  const rows = list.data?.items ?? [];
  const activeId = picked ?? rows[0]?.id;
  // Automations Review 3 R25: CSV or PDF of the runs as filtered here, saved as a file.
  const exportLogs = useApiMutation(
    (format: 'CSV' | 'PDF') => api.automations.exportLogs({ filter: { ...filter, tab }, format }),
    {},
  );
  const startExport = (format: 'CSV' | 'PDF') =>
    exportLogs.mutate(format, {
      onSuccess: (x) => {
        saveFile(x.url, x.fileName);
        notice(
          `${x.fileName}: ${x.rowCount} ${x.rowCount === 1 ? 'run' : 'runs'} exported.`,
          'success',
        );
      },
      onError: (e) => notice(errorMessage(e, AUTOMATION_ERRORS), 'error'),
    });
  const s = summary.data;
  const pct = (n: number | undefined) =>
    s && s.total > 0 && n !== undefined ? `${Math.round((n / s.total) * 100)}%` : undefined;

  const kpi = (
    id: string,
    icon: typeof Play,
    tone: 'blue' | 'green' | 'red' | 'amber',
    label: string,
    value: number | undefined,
    share?: string,
  ) => (
    <li key={id} data-testid={`kpi-${id}`}>
      <KpiCard
        icon={icon}
        tone={tone}
        value={value === undefined ? '–' : value.toLocaleString('en-US')}
        label={label}
        loading={summary.isPending}
        {...(share ? { note: share } : {})}
      />
    </li>
  );
  const columns: Column<AutomationRunRow>[] = [
    {
      id: 'when',
      label: 'Date/Time',
      cell: (r) => (
        <span className="block min-w-24">
          <Stamp iso={r.createdAt} />
        </span>
      ),
    },
    {
      id: 'rule',
      label: 'Rule Name',
      cell: (r) => (
        <span className="block min-w-36 font-medium text-heading">
          {r.rule.name}
          {r.dryRun ? ' (test)' : ''}
        </span>
      ),
    },
    { id: 'trigger', label: 'Trigger', className: 'hidden 2xl:table-cell', cell: (r) => r.trigger },
    { id: 'client', label: 'Client/Record', cell: (r) => r.client?.name ?? '—' },
    {
      id: 'actions-performed',
      label: 'Actions Performed',
      cell: (r) =>
        `${r.actionsSucceeded} of ${r.actionCount} done${r.actionsFailed ? `, ${r.actionsFailed} failed` : ''}`,
    },
    { id: 'status', label: 'Status', cell: (r) => <RunStatusPill status={r.status} /> },
    { id: 'duration', label: 'Duration', cell: (r) => seconds(r.durationMs) },
    {
      id: 'details',
      label: 'Details',
      cell: (r) => (
        <button
          type="button"
          aria-label={`View ${r.rule.name} ${stamp(r.createdAt, zone)}`}
          onClick={() => setPicked(r.id)}
          className="font-medium text-link hover:underline"
        >
          View
        </button>
      ),
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="logs-page">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
        <Link href="/automations" aria-label="Back to Automation" className="text-link">
          <ArrowLeft aria-hidden weight="bold" className="size-4" />
        </Link>
        <Link href="/automations" className="text-link">
          Automation
        </Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">Automation Logs</span>
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-navigation text-on-action">
            <Gear aria-hidden weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-bold text-heading sm:text-4xl">
              Automation Logs &amp; Rule Activity
            </h1>
            <p className="text-base text-muted">
              Track, monitor, and troubleshoot all automation activity.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={outlined} onClick={() => setDialog('settings')}>
            <Gear aria-hidden weight="fill" className="size-4" /> View Automation Settings
          </button>
          {canExport ? (
            <>
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-2 rounded-control bg-action px-5 text-sm font-medium text-on-action hover:bg-action-hover disabled:opacity-50"
                disabled={exportLogs.isPending}
                data-testid="export-logs"
                onClick={() => startExport('CSV')}
              >
                <DownloadSimple aria-hidden weight="bold" className="size-4" /> Export CSV
              </button>
              <button
                type="button"
                className={outlined}
                disabled={exportLogs.isPending}
                data-testid="export-logs-pdf"
                onClick={() => startExport('PDF')}
              >
                <FilePdf aria-hidden weight="bold" className="size-4" /> Export PDF
              </button>
            </>
          ) : null}
        </div>
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}

      <ul data-testid="log-kpis" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {kpi('total', Play, 'blue', 'Total Runs', s?.total)}
        {kpi('success', CheckCircle, 'green', 'Successful', s?.success, pct(s?.success))}
        {kpi('failed', XCircle, 'red', 'Failed', s?.failed, pct(s?.failed))}
        {kpi('skipped', Warning, 'amber', 'Skipped', s?.skipped, pct(s?.skipped))}
        {kpi('pending', Clock, 'blue', 'Pending', s?.pending, pct(s?.pending))}
      </ul>

      <section className={card} aria-label="Run history">
        {/* AU-F02: the activity tabs, the same filter as the Status select. */}
        <div className="mb-3">
          <Tabs
            label="Activity"
            variant="underline"
            value={tab}
            onChange={(id) => {
              setTab(id as typeof tab);
              setPage(1);
            }}
            items={ACTIVITY_TABS}
          />
        </div>
        <form
          aria-label="Log filters"
          className="mb-3 flex flex-wrap items-end gap-3"
          onSubmit={(e) => e.preventDefault()}
        >
          <div className="w-40">
            <Select
              label="Date range"
              hideLabel
              value={range}
              onChange={(e) => {
                setRange(e.target.value);
                setPage(1);
              }}
              options={RANGES}
            />
          </div>
          <div className="w-52">
            <Select
              label="Rule"
              hideLabel
              value={rule}
              onChange={(e) => {
                setRule(e.target.value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Rules' },
                ...(rules.data?.items ?? []).map((r) => ({ value: r.id, label: r.name })),
              ]}
            />
          </div>
          <div className="w-40">
            <Select
              label="Status"
              hideLabel
              value={tab}
              onChange={(e) => {
                setTab(e.target.value as typeof tab);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'success', label: 'Success' },
                { value: 'failed', label: 'Failed' },
                { value: 'skipped', label: 'Skipped' },
                { value: 'pending', label: 'Pending' },
              ]}
            />
          </div>
          <div className="w-44">
            <Select
              label="Module"
              hideLabel
              value={module}
              onChange={(e) => {
                setModule(e.target.value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Modules' },
                ...(catalog.data?.modules ?? []).map((m) => ({ value: m.module, label: m.label })),
              ]}
            />
          </div>
          <label className="flex h-10 min-w-48 flex-1 items-center gap-2 rounded-lg border border-divider bg-canvas px-3 text-muted focus-within:outline-2 focus-within:outline-focus">
            <MagnifyingGlass aria-hidden weight="bold" className="size-4 shrink-0" />
            <span className="sr-only">Search logs</span>
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search logs..."
              className="w-full bg-transparent text-sm text-text outline-none placeholder:text-muted"
            />
          </label>
          <button
            type="button"
            className={subtle}
            onClick={() => {
              setRange('30');
              setRule('');
              setTab('all');
              setModule('');
              setSearch('');
              setPage(1);
            }}
          >
            Reset Filters
          </button>
        </form>
        <div className="relative" data-testid="logs-table">
          <Table
            rows={rows}
            columns={columns}
            rowKey={(r) => r.id}
            caption="Automation runs"
            dense
            noun="results"
            pageSize={10}
            loading={list.isPending}
            emptyTitle={list.isError ? 'Logs are not available' : 'No runs'}
            emptyText={
              list.isError
                ? 'We could not load the logs. Try again in a moment.'
                : 'Runs appear here when a rule fires or is tested.'
            }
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
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <LogDetails id={activeId} onRerun={() => setDialog('rerun')} failed={list.isError} />
        <RuleInformation id={rows.find((r) => r.id === activeId)?.rule.id} />
      </div>
      {dialog === 'settings' ? (
        <SettingsDialog
          onClose={() => setDialog(undefined)}
          onDone={() => {
            setDialog(undefined);
            notice('Settings saved.', 'success');
          }}
        />
      ) : null}
      {dialog === 'rerun' && activeId ? (
        <RerunDialog
          id={activeId}
          onClose={() => setDialog(undefined)}
          onDone={() => {
            setDialog(undefined);
            notice('Run repeated.', 'success');
          }}
        />
      ) : null}
    </div>
  );
}

/** R25: saves an export's short-lived link as a file, from the click that asked for it. */
function saveFile(url: string, fileName: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.click();
}

/** Automations Review 3 R06: what a run did, in one line, before the step-by-step log. */
function actionCounts(actions: AutomationRunDetail['actions']): string {
  const n = (s: string) => actions.filter((a) => a.status === s).length;
  const parts = [
    `${n('SUCCESS')} of ${actions.length} ${actions.length === 1 ? 'action' : 'actions'} succeeded`,
    n('FAILED') ? `${n('FAILED')} failed` : '',
    n('SKIPPED') ? `${n('SKIPPED')} skipped` : '',
    n('PENDING') + n('RUNNING') ? `${n('PENDING') + n('RUNNING')} still to run` : '',
  ].filter(Boolean);
  return `${parts.join(', ')}.`;
}

/** Whether running the action again is safe: a success is never repeated by Re-run. */
function retryNote(a: AutomationRunDetail['actions'][number]): string {
  if (a.status === 'FAILED')
    return a.retryable
      ? 'Safe to retry: Re-run repeats only this action.'
      : 'Not retried as it is: fix the cause first.';
  if (a.status === 'SUCCESS') return 'Done: Re-run never repeats it.';
  return '—';
}

function LogDetails({
  id,
  onRerun,
  failed,
}: {
  id: string | undefined;
  onRerun: () => void;
  failed: boolean;
}) {
  const zone = useFirmZone();
  const [tab, setTab] = useState<'log' | 'config' | 'related'>('log');
  const q = useApiQuery([...AUTOMATIONS_KEY, 'run', id ?? 'none'], async () =>
    id ? api.automations.runDetail(id) : null,
  );
  const d = q.data;
  return (
    <section className={card} aria-label="Log Details" data-testid="log-details">
      <h2 className="mb-3 font-display text-lg font-bold text-heading">Log Details</h2>
      {!d ? (
        <p className={quiet}>
          {failed || q.isError
            ? 'Log details are not available right now.'
            : q.isPending && id
              ? 'Loading…'
              : 'Choose a run to see its details.'}
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="flex flex-wrap items-center gap-2 text-base font-bold text-heading">
                {d.rule.name} <RunStatusPill status={d.status} />
              </p>
              <p className="text-sm text-muted">
                <Stamp iso={d.createdAt} />
              </p>
              {/* Automations Review 3 R30: the status and the action counts first, then the steps. */}
              {d.actions.length > 0 ? (
                <p
                  className="mt-1 text-sm font-semibold text-heading"
                  data-testid="run-action-counts"
                >
                  {actionCounts(d.actions)}
                </p>
              ) : null}
            </div>
            {d.canRerun ? (
              <button type="button" className={outlined} onClick={onRerun} data-testid="rerun">
                <ArrowsClockwise aria-hidden weight="bold" className="size-4" /> Re-run
              </button>
            ) : null}
          </div>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-text">Rule Name:</dt>
            <dd className="text-heading">{d.rule.name}</dd>
            <dt className="text-text">Trigger:</dt>
            <dd className="text-heading">{d.trigger}</dd>
            <dt className="text-text">Client/Record:</dt>
            <dd className="text-heading">{d.client?.name ?? '—'}</dd>
            <dt className="text-text">Actions Attempted:</dt>
            <dd className="text-heading">{d.actions.map((a) => a.label).join(', ') || '—'}</dd>
            <dt className="text-text">Duration:</dt>
            <dd className="text-heading">{seconds(d.durationMs)}</dd>
          </dl>
          {/* Automations Review 3 R11, R12: a run the engine skipped (a missed run, a conflicting
              rule, the duplicate window) did not fail: it says why it did nothing, not "Error". */}
          {d.error && d.status === 'SKIPPED' ? (
            <p
              role="status"
              className="mt-3 rounded-lg bg-warning-soft p-3 text-sm text-warning"
              data-testid="run-skip-reason"
            >
              Skipped: {d.error.message}
            </p>
          ) : d.error ? (
            <p
              role="alert"
              className="mt-3 rounded-lg bg-danger-soft p-3 text-sm text-danger"
              data-testid="run-error"
            >
              Error: {d.error.message}
              {d.error.remediation ? ` Reason: ${d.error.remediation}` : ''}
            </p>
          ) : null}
          {d.rerun.count > 0 ? (
            <p className="mt-2 text-xs text-muted">
              Re-run {d.rerun.count} time(s){d.rerun.lastBy ? ` by ${d.rerun.lastBy.name}` : ''}:{' '}
              {d.rerun.lastReason}
            </p>
          ) : null}
          {/* R10: the shared tabs, with arrow-key movement. */}
          <div className="mt-3">
            <Tabs
              label="Log sections"
              variant="underline"
              value={tab}
              onChange={(id) => setTab(id as typeof tab)}
              items={[
                { id: 'log', label: 'Action Log' },
                { id: 'config', label: 'Rule Configuration' },
                { id: 'related', label: 'Related Records' },
              ]}
            />
          </div>
          {tab === 'log' ? (
            <div className="relative mt-2 overflow-x-auto rounded-lg border border-divider">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Action log</caption>
                <thead className="bg-table-head text-heading">
                  <tr>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Details</th>
                    <th className="px-3 py-2">Retry</th>
                  </tr>
                </thead>
                <tbody data-testid="action-log">
                  {d.actions.length === 0 ? (
                    <tr className="border-t border-divider">
                      <td colSpan={5} className="px-3 py-2 text-muted">
                        No action ran for this record.
                      </td>
                    </tr>
                  ) : null}
                  {d.actions.map((a) => (
                    <tr key={a.actionKey} className="border-t border-divider">
                      <td className="px-3 py-2 whitespace-nowrap">
                        {a.startedAt ? zonedTime(a.startedAt, zone) : '—'}
                      </td>
                      <td className="px-3 py-2">{a.label}</td>
                      <td className="px-3 py-2">
                        <RunStatusPill
                          status={
                            a.status === 'FAILED'
                              ? 'FAILED'
                              : a.status === 'SKIPPED'
                                ? 'SKIPPED'
                                : a.status === 'PENDING'
                                  ? 'PENDING'
                                  : a.status === 'RUNNING'
                                    ? 'RUNNING'
                                    : 'SUCCESS'
                          }
                        />
                      </td>
                      <td className="px-3 py-2">{a.detail ?? '—'}</td>
                      <td className="px-3 py-2" data-testid="action-retry">
                        {retryNote(a)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {tab === 'config' ? (
            <div className="mt-2 text-sm" data-testid="run-config">
              <p className="text-text">
                The rule as it was when this ran (version {d.ruleVersion})
                {d.ruleChanged ? '; it has changed since' : ''}.
              </p>
              <ol className="mt-2 list-decimal pl-5 text-heading">
                {d.ruleSnapshot.actions.map((a) => (
                  <li key={a.id}>
                    {a.type.replace(/_/g, ' ').toLowerCase()}
                    {a.delayMinutes ? `, after ${a.delayMinutes} minutes` : ''}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {tab === 'related' ? (
            <ul className="mt-2 text-sm">
              {d.related.length === 0 ? (
                <li className="text-muted">No related records.</li>
              ) : (
                d.related.map((r) => {
                  const href = relatedHref(r.kind, r.id, d.client?.id ?? null);
                  return (
                    <li
                      key={`${r.kind}:${r.id}`}
                      className="border-t border-divider py-1.5 first:border-t-0"
                    >
                      {href ? (
                        <Link href={href} className="text-link hover:underline">
                          {r.label}
                        </Link>
                      ) : (
                        <span className="text-text">{r.label}</span>
                      )}
                    </li>
                  );
                })
              )}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}

function RuleInformation({ id }: { id: string | undefined }) {
  const q = useApiQuery([...AUTOMATIONS_KEY, 'rule', id ?? 'none'], async () =>
    id ? api.automations.rule(id) : null,
  );
  const r = q.data;
  return (
    <section className={card} aria-label="Rule Information" data-testid="rule-info">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-heading">Rule Information</h2>
        {r ? (
          <Link href={`/automations/${r.id}/edit`} className={outlined}>
            <PencilSimple aria-hidden weight="fill" className="size-4" /> Edit Rule
          </Link>
        ) : null}
      </header>
      {!r ? (
        <p className={quiet}>
          {q.isError
            ? 'The rule is not available right now.'
            : q.isPending && id
              ? 'Loading…'
              : 'Choose a run to see its rule.'}
        </p>
      ) : (
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-text">Rule Name:</dt>
          <dd className="text-heading">{r.name}</dd>
          <dt className="text-text">Trigger:</dt>
          <dd className="text-heading">{r.triggerSummary}</dd>
          <dt className="text-text">Applies To:</dt>
          <dd className="text-heading">{r.appliesTo}</dd>
          <dt className="text-text">Actions:</dt>
          <dd className="text-heading">{r.actionsSummary}</dd>
          <dt className="text-text">Status:</dt>
          <dd className="text-heading">{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</dd>
          <dt className="text-text">Created By:</dt>
          <dd className="text-heading">{r.owner?.name ?? '—'}</dd>
          <dt className="text-text">Date Created:</dt>
          <dd className="text-heading">
            <DayText iso={r.createdAt} />
          </dd>
          <dt className="text-text">Last Modified:</dt>
          <dd className="text-heading">
            <DayText iso={r.updatedAt} />
          </dd>
        </dl>
      )}
    </section>
  );
}

function RerunDialog({
  id,
  onClose,
  onDone,
}: {
  id: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const send = useApiMutation(
    () => api.automations.rerun(id, { reason: reason.trim(), confirmRuleChanged: true }),
    { invalidate: [...AUTOMATIONS_KEY] },
  );
  return (
    <Modal
      open
      title="Re-run"
      subtitle="Only the failed actions run again; finished ones are not repeated."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!reason.trim() || send.isPending}
            onClick={() => send.mutate(undefined, { onSuccess: onDone })}
          >
            Re-run
          </Button>
        </>
      }
    >
      <Textarea
        label="Why are you re-running it?"
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
      />
      {send.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(send.error, AUTOMATION_ERRORS)}
        </p>
      ) : null}
    </Modal>
  );
}
