'use client';

import type { PayrollClientWorkspace, PayrollRunRow } from '@firmivra/types';
import { Badge, type Column, Table, Toast } from '@firmivra/ui';
import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck,
  CaretLeft,
  CaretRight,
  ChartBar,
  CurrencyDollar,
  FileText,
  UploadSimple,
  Folder,
  ListChecks,
  Plus,
  Receipt,
  Users,
  UserPlus,
  Wallet,
  DotsThreeVertical,
  Plugs,
  ArrowsClockwise,
  Play,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '../../../../../lib/api';
import { useUrlTab } from '../../../../../lib/url-tab';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { ClientActionMenu } from './client-actions';
import { providerState, stampOf, syncBlockedReason } from './payroll-shared';
import {
  CardHead,
  ClientStatusPill,
  FREQUENCY_LABEL,
  PAYROLL_ERRORS,
  PAYROLL_KEY,
  ProviderStatePill,
  RunStatusPill,
  WORKER_STATUS_LABEL,
  WORKER_TYPE_LABEL,
  card,
  currentPeriodOf,
  stamp,
  dayText,
  initials,
  linkBtn,
  money,
  outlined,
  periodText,
  quiet,
  subtle,
  taskPeriod,
} from './payroll-shared';
import { WorkerDialog } from './worker-dialog';
import { payPeriodChecklist } from './payroll-checklist';
import { LocationsTab } from './locations-tab';
import { ProviderSyncTab, SyncAttention } from './provider-sync';
import {
  ChangesTab,
  DocumentsTab,
  EmployeesTab,
  FilingsTab,
  NotesTab,
  ReportsTab,
  RunsTab,
  SettingsTab,
  TasksTab,
  CommunicationsTab,
} from './workspace-tabs';
import { ChecklistFromTemplate } from '../../../../../components/checklist-from-template';
import { OriginLink } from '../../../../../components/origin-link';
import {
  ServiceDocumentsProvider,
  useServiceDocuments,
} from '../../../../../components/service-documents';
import { ServiceTasks } from '../../tasks/_components/service-tasks';
import { newTaskHref } from '../../tasks/_components/new-task-href';
import { useFirmDay, useFirmDayText } from './firm-day';
import { scheduleOf } from './schedule';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'employees', label: 'Employees' },
  // Payroll Review 3 Flow-N4: the legal employer's work locations.
  { id: 'locations', label: 'Locations' },
  { id: 'runs', label: 'Payroll Runs' },
  // Payroll Review 3 F01/B03 and F09/B02/B03: what the provider sent, and the comparison with it.
  { id: 'sync', label: 'Provider Sync' },
  { id: 'filings', label: 'Tax Filings' },
  { id: 'reports', label: 'Reports' },
  { id: 'documents', label: 'Documents' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'notes', label: 'Notes' },
  { id: 'communications', label: 'Communications' },
  { id: 'settings', label: 'Settings' },
  { id: 'changes', label: 'What Changed' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** /payroll/clients/[id]: one payroll client's workspace, in tabs. */
export function ClientWorkspaceScreen({ id, tab }: { id: string; tab: string | undefined }) {
  const router = useRouter();
  const ws = useApiQuery([...PAYROLL_KEY, 'client', id], () => api.payroll.getClient(id));
  const all = useApiQuery([...PAYROLL_KEY, 'order'], () => api.payroll.clients({ pageSize: 100 }));
  // Review 2 (UX01, F05): the tab is kept in the address, so a refresh and Back keep it.
  const [current, setCurrent] = useUrlTab<TabId>(
    (TABS.find((t) => t.id === tab)?.id ?? 'overview') as TabId,
  );
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [adding, setAdding] = useState<'FULL_TIME' | 'CONTRACTOR'>();
  const w = ws.data;
  // F04: a task made here is for the client's current pay period (the Runs tab offers each one).
  const period = w ? currentPeriodOf(w) : null;
  const taskFor = period ? taskPeriod(period) : undefined;
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const ids = (all.data?.items ?? []).map((c) => c.id);
  const at = ids.indexOf(id);
  const step = (d: number) => {
    const next = ids[at + d];
    if (next) router.push(`/payroll/clients/${next}`);
  };
  const create = useApiMutation(
    (v: { run: PayrollRunRow }) =>
      api.payroll.createRun(id, {
        periodStart: v.run.periodStart,
        periodEnd: v.run.periodEnd,
        payDate: v.run.payDate,
        frequency: v.run.frequency,
        includeContractors: true,
        start: true,
      }),
    { invalidate: [...PAYROLL_KEY] },
  );
  // Review 3 Flow-N7: with the provider connected, the header's main action syncs the completed
  // payroll from it (the real sync, as on the run screen); opening the run stays beside it.
  const syncCompleted = useApiMutation(() => api.payroll.sync(id), {
    invalidate: [...PAYROLL_KEY],
  });
  const syncPayroll = () =>
    syncCompleted.mutate(undefined, {
      onSuccess: () =>
        notice(
          `Sync started with ${w?.provider?.label ?? 'the provider'}. The confirmed figures show here once it sends them.`,
          'success',
        ),
      onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
    });
  // Flow-N7: Sync Completed Payroll leads only when a connector can sync the provider; a
  // connection on file with no connector keeps Run/Continue Payroll first and says why.
  const syncable = !!w?.provider?.syncable;
  const syncBlocked = w?.provider?.connected ? syncBlockedReason(w.provider) : null;
  const runPayroll = () => {
    if (!w) return;
    if (w.currentRun) return router.push(`/payroll/runs/${w.currentRun.id}`);
    const next = w.upcomingRuns.find((r) => r.status === 'NOT_STARTED');
    if (!next) return notice('There is no run to start for this client.', 'error');
    create.mutate(
      { run: next },
      {
        onSuccess: (r) => router.push(`/payroll/runs/${r.id}`),
        onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
      },
    );
  };
  const why = !w
    ? ''
    : !w.provider
      ? 'Connect a payroll provider to run payroll.'
      : w.status === 'ON_HOLD'
        ? 'The payroll service is on hold.'
        : '';

  // SH3: Request Documents and Upload Document open here, for this client's payroll service.
  const docTarget = w
    ? {
        clientId: w.client.id,
        clientName: w.client.displayName,
        engagementId: w.engagementId,
        service: 'Payroll',
      }
    : undefined;
  return (
    <ServiceDocumentsProvider target={docTarget} onDone={(text) => notice(text, 'success')}>
      <div className="@container flex min-w-0 flex-col gap-5" data-testid="payroll-client">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm">
          <Link href="/payroll" aria-label="Back to Payroll" className="text-link">
            <ArrowLeft aria-hidden weight="bold" className="size-4" />
          </Link>
          <Link href="/payroll" className="text-link">
            Payroll
          </Link>
          <span aria-hidden className="text-muted">
            ›
          </span>
          <Link href="/payroll" className="text-link">
            {w?.mode === 'EMPLOYER' ? 'Legal Employers' : 'Clients'}
          </Link>
          <span aria-hidden className="text-muted">
            ›
          </span>
          <span className="font-semibold text-heading">{w?.client.displayName ?? 'Client'}</span>
        </nav>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span
              aria-hidden
              className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-success text-2xl font-bold text-on-action"
            >
              {w ? initials(w.client.displayName) : ''}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1
                  className="font-display text-3xl font-bold text-heading"
                  data-testid="client-title"
                >
                  {w?.client.displayName ?? 'Payroll client'}
                </h1>
                {w ? <ClientStatusPill status={w.status} /> : null}
                {/* Payroll Review 3 Flow-N4: in employer mode this company is a legal employer. */}
                {w?.mode === 'EMPLOYER' ? (
                  <span data-testid="legal-employer-badge">
                    <Badge tone="purple">Legal Employer</Badge>
                  </span>
                ) : null}
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text">
                {w ? (
                  <>
                    {w.industry ? <span>{w.industry}</span> : null}
                    {/* Review 3 UX04: the provider's own count, or plainly not synced (never 0). */}
                    <span data-testid="header-workers">
                      {w.employeeCount === null
                        ? 'Worker count not synced yet'
                        : `${w.employeeCount} ${w.employeeCount === 1 ? 'worker' : 'workers'} (provider count)`}
                    </span>
                    <span>
                      {w.frequency
                        ? `${FREQUENCY_LABEL[w.frequency]} Payroll`
                        : 'Frequency not set'}
                    </span>
                    {w.serviceSince ? <span>Client Since: {dayText(w.serviceSince)}</span> : null}
                  </>
                ) : (
                  <span className="text-muted">
                    {ws.isError ? 'This payroll client is not available right now.' : 'Loading…'}
                  </span>
                )}
              </p>
            </div>
          </div>
          {w ? (
            <div className="flex flex-wrap items-center gap-3">
              <ClientActionMenu
                client={{
                  id: w.id,
                  client: w.client,
                  provider: w.provider,
                  status: w.status,
                  frequency: w.frequency,
                  assignedTo: w.assignedTo,
                  engagementId: w.engagementId,
                }}
                label="Client Actions"
                onNotice={notice}
                trigger={
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-action">
                    Client Actions
                  </span>
                }
              />
              <div className="flex">
                <button
                  type="button"
                  aria-label="Previous client"
                  disabled={at <= 0}
                  onClick={() => step(-1)}
                  className="flex size-10 items-center justify-center rounded-l-lg border border-action text-action disabled:opacity-40"
                >
                  <CaretLeft aria-hidden weight="bold" className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="Next client"
                  disabled={at < 0 || at >= ids.length - 1}
                  onClick={() => step(1)}
                  className="flex size-10 items-center justify-center rounded-r-lg border border-l-0 border-action text-action disabled:opacity-40"
                >
                  <CaretRight aria-hidden weight="bold" className="size-4" />
                </button>
              </div>
              <div className="text-sm" data-testid="next-payroll">
                <p className="text-text">Next Payroll Date</p>
                <p className="flex items-center gap-2 font-display text-xl font-bold text-heading">
                  <CalendarCheck aria-hidden weight="fill" className="size-5 text-action" />
                  {w.nextPayrollOn ? dayText(w.nextPayrollOn) : '—'}
                </p>
                {w.nextPayrollSource ? (
                  <p className="text-xs text-muted">
                    From the {w.nextPayrollSource === 'provider' ? 'provider' : 'schedule'}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                data-testid="run-payroll"
                disabled={Boolean(why) || create.isPending}
                title={why || undefined}
                onClick={runPayroll}
                className={
                  syncable
                    ? `${outlined} min-h-12!`
                    : 'inline-flex min-h-12 items-center gap-2 rounded-control bg-action px-6 text-base font-medium text-on-action hover:bg-action-hover disabled:opacity-50'
                }
              >
                <Play aria-hidden weight="fill" className="size-5" />{' '}
                {w.currentRun
                  ? w.currentRun.source === 'provider'
                    ? 'Review Payroll'
                    : 'Continue Payroll'
                  : 'Run Payroll'}
              </button>
              {syncable ? (
                <button
                  type="button"
                  data-testid="sync-completed-payroll-header"
                  disabled={syncCompleted.isPending || w.status === 'ON_HOLD'}
                  onClick={syncPayroll}
                  className="inline-flex min-h-12 items-center gap-2 rounded-control bg-action px-6 text-base font-medium text-on-action hover:bg-action-hover disabled:opacity-50"
                >
                  <ArrowsClockwise aria-hidden weight="bold" className="size-5" />{' '}
                  {syncCompleted.isPending ? 'Starting sync…' : 'Sync Completed Payroll'}
                </button>
              ) : syncBlocked ? (
                <button
                  type="button"
                  data-testid="sync-completed-payroll-header"
                  disabled
                  title={syncBlocked}
                  aria-describedby="sync-blocked"
                  className={`${outlined} min-h-12!`}
                >
                  <ArrowsClockwise aria-hidden weight="bold" className="size-5" /> Sync Completed
                  Payroll
                </button>
              ) : null}
            </div>
          ) : null}
        </header>
        {why ? <p className="text-right text-xs text-muted">{why}</p> : null}
        {syncBlocked ? (
          <p id="sync-blocked" className="text-right text-xs text-muted" data-testid="sync-blocked">
            {syncBlocked}
          </p>
        ) : null}
        {/* PY-B02: the five steps on a synthetic run, to review them without running payroll. */}
        <p className="text-right text-xs">
          <Link
            href="/payroll/runs/demo"
            className="text-link underline"
            data-testid="demo-run-link"
          >
            Preview the Run Payroll steps on a demo run (nothing is sent)
          </Link>
        </p>
        {message ? (
          <Toast
            message={message.text}
            tone={message.tone}
            onDismiss={() => setMessage(undefined)}
          />
        ) : null}

        <nav
          aria-label="Payroll client tabs"
          role="tablist"
          // Review 2 (UX03): Settings and every other tab show, wrapping, with no sideways scroll.
          className="flex flex-wrap border-b border-divider"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={current === t.id}
              onClick={() => setCurrent(t.id)}
              className={`-mb-px min-h-11 shrink-0 border-b-2 px-3 text-sm whitespace-nowrap ${current === t.id ? 'border-action font-semibold text-action' : 'border-transparent font-medium text-heading hover:text-action'}`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {current === 'overview' && w ? <AppointmentDrafts clientId={w.client.id} /> : null}
        {current === 'overview' ? (
          <Overview
            w={w}
            failed={ws.isError}
            pending={ws.isPending}
            onTab={setCurrent}
            onAdd={setAdding}
            notice={notice}
          />
        ) : null}
        {current === 'employees' ? (
          <EmployeesTab id={id} provider={w?.provider?.key} onAdd={setAdding} notice={notice} />
        ) : null}
        {current === 'locations' && w ? <LocationsTab w={w} notice={notice} /> : null}
        {current === 'runs' ? (
          <RunsTab id={id} clientId={w?.client.id} engagementId={w?.engagementId} />
        ) : null}
        {current === 'sync' && w ? <ProviderSyncTab w={w} notice={notice} /> : null}
        {current === 'sync' && !w ? (
          <p className={`${card} text-center text-sm text-muted`}>
            {ws.isError ? 'The provider sync is not available right now.' : 'Loading…'}
          </p>
        ) : null}
        {current === 'filings' ? <FilingsTab id={id} provider={w?.provider?.key} /> : null}
        {current === 'reports' ? <ReportsTab id={id} /> : null}
        {current === 'documents' ? (
          <DocumentsTab clientId={w?.client.id} engagementId={w?.engagementId} />
        ) : null}
        {current === 'tasks' ? (
          <TasksTab clientId={w?.client.id} engagementId={w?.engagementId} period={taskFor} />
        ) : null}
        {current === 'notes' ? <NotesTab id={id} notice={notice} /> : null}
        {current === 'communications' ? <CommunicationsTab clientId={w?.client.id} /> : null}
        {current === 'settings' && w ? <SettingsTab w={w} notice={notice} /> : null}
        {current === 'changes' ? <ChangesTab id={id} /> : null}
        {adding ? (
          <WorkerDialog
            payrollClientId={id}
            defaultType={adding}
            onClose={() => setAdding(undefined)}
            onDone={(text) => {
              setAdding(undefined);
              notice(text, 'success');
            }}
          />
        ) : null}
      </div>
    </ServiceDocumentsProvider>
  );
}

function Stat({
  icon: Glyph,
  title,
  tone = 'info',
  children,
  testId,
}: {
  icon: typeof Users;
  title: string;
  tone?: 'info' | 'success';
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className={`${card} flex flex-col gap-1`} data-testid={testId}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-heading">
        <span
          aria-hidden
          className={`flex size-8 items-center justify-center rounded-full ${tone === 'success' ? 'bg-success-soft text-success' : 'bg-info-soft text-action'}`}
        >
          <Glyph weight="fill" className="size-4" />
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

const trend = (p: number | null | undefined, label = 'vs. last payroll') =>
  p === null || p === undefined ? (
    <p className="text-xs text-muted">No earlier run to compare</p>
  ) : (
    <p className="text-xs text-muted">
      <span
        className={`mr-1 rounded-md px-1.5 py-0.5 font-semibold ${p >= 0 ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}
      >
        {p >= 0 ? '↑' : '↓'} {Math.abs(p)}%
      </span>
      {label}
    </p>
  );

function Overview({
  w,
  failed,
  pending,
  onTab,
  onAdd,
  notice,
}: {
  w: PayrollClientWorkspace | undefined;
  failed: boolean;
  pending: boolean;
  onTab: (t: TabId) => void;
  onAdd: (t: 'FULL_TIME' | 'CONTRACTOR') => void;
  notice: (text: string, tone: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const docs = useServiceDocuments();
  const sync = useApiMutation(() => api.payroll.sync(w?.id as string), {
    invalidate: [...PAYROLL_KEY],
  });
  const note = pending ? 'Loading…' : failed ? 'This is not available right now.' : '';
  // F06: the next pay date counts from the firm's day.
  const firmDay = useFirmDay();
  const upcoming = w ? scheduleOf(w, firmDay.today) : null;
  // F04: the period the header shows is the one Create Task fills in.
  const period = w ? currentPeriodOf(w) : null;
  const f = w?.latestRun?.figures;
  const ch = w?.latestRun?.changeVsPrevious;
  const runCols: Column<PayrollRunRow>[] = [
    {
      id: 'period',
      label: 'Pay Period',
      cell: (r) => (
        <Link href={`/payroll/runs/${r.id}`} className="text-link hover:underline">
          {periodText(r.periodStart, r.periodEnd)}
        </Link>
      ),
    },
    { id: 'pay', label: 'Pay Date', cell: (r) => dayText(r.payDate) },
    { id: 'freq', label: 'Frequency', cell: (r) => FREQUENCY_LABEL[r.frequency] },
    { id: 'status', label: 'Status', cell: (r) => <RunStatusPill status={r.status} /> },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="client-overview">
      <div className="grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3 @7xl:grid-cols-6">
        <Stat icon={FileText} title="Payroll Provider" testId="stat-provider">
          {w ? (
            <>
              <p className="font-display text-xl font-bold text-heading">
                {w.provider?.label ?? 'Not connected'}
              </p>
              {/* F01: the same words as the providers panel and Upcoming Payroll Runs. */}
              <p className="flex flex-wrap items-center gap-1 text-xs" data-testid="provider-sync">
                <Badge tone={providerState(w).tone}>{providerState(w).label}</Badge>
                {w.syncStatus === 'STALE' && !providerState(w).failedAt ? (
                  <span className="text-muted">(stale)</span>
                ) : null}
                {providerState(w).failedAt ? (
                  <span className="text-danger">
                    Last attempt failed {stampOf(providerState(w).failedAt!)}
                  </span>
                ) : null}
              </p>
              {/* Flow-N7: the connection's Auto-sync Completed Payrolls (changed in Settings). */}
              {w.provider?.connectionId ? (
                <p className="text-xs text-text" data-testid="provider-auto-sync">
                  Auto-sync Completed Payrolls: {w.provider.autoSync ? 'On' : 'Off (manual)'}
                </p>
              ) : null}
              {w.provider?.syncable ? (
                <SyncAttention id={w.id} onOpen={() => onTab('sync')} />
              ) : null}
              {w.provider ? (
                <button
                  type="button"
                  disabled={sync.isPending || !w.provider.syncable}
                  title={syncBlockedReason(w.provider) ?? undefined}
                  onClick={() =>
                    sync.mutate(undefined, {
                      onSuccess: () => notice('Sync started.', 'success'),
                      onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
                    })
                  }
                  className={`${outlined} mt-1 w-fit`}
                >
                  <ArrowsClockwise aria-hidden weight="bold" className="size-4" /> Sync Now
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onTab('settings')}
                  className={`${outlined} mt-1 w-fit`}
                >
                  <Plugs aria-hidden weight="fill" className="size-4" /> Connect Provider
                </button>
              )}
            </>
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </Stat>
        <Stat icon={CalendarCheck} title="Current Period" testId="stat-period">
          {w ? (
            <>
              <p className="text-sm font-semibold text-heading">
                {period ? periodText(period.periodStart, period.periodEnd) : 'No period yet'}
              </p>
              <p className="flex flex-wrap items-center gap-2 text-sm text-text">
                Status:{' '}
                {w.currentRun ? (
                  <>
                    <RunStatusPill status={w.currentRun.status} />
                    <ProviderStatePill run={w.currentRun} />
                  </>
                ) : (
                  <RunStatusPill status="NOT_STARTED" />
                )}
              </p>
              <p className="text-sm text-text">
                Pay Date: {period ? dayText(period.payDate) : '—'}
              </p>
            </>
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </Stat>
        <Stat icon={Users} title="Workers" testId="stat-employees">
          {w ? (
            <>
              {/* Review 3 UX04: who each count includes. The big number is what the payroll
                  provider last reported; the line below is Firmivra's own worker list, which can
                  differ until the next sync. Not synced is never shown as 0. */}
              <p className="font-display text-3xl font-bold text-heading">
                {w.employeeCount ?? 'Not synced yet'}
              </p>
              <p className="text-xs text-muted">
                {w.employeeCount === null
                  ? 'The payroll provider has not reported a worker count yet.'
                  : `Reported by the payroll provider${w.employeeCountAt ? ` on ${stamp(w.employeeCountAt)}` : ''}.`}
              </p>
              <p className="text-xs text-text">
                In Firmivra's worker list: {w.workers.fullTime} Full-Time · {w.workers.partTime}{' '}
                Part-Time · {w.workers.contractors} Contractors
              </p>
            </>
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </Stat>
        <Stat icon={CurrencyDollar} title="Gross Payroll" testId="stat-gross">
          {w ? (
            <>
              <p className="font-display text-3xl font-bold text-heading">
                {money(f?.grossCents, 0)}
              </p>
              {f ? (
                trend(ch?.grossPercent)
              ) : (
                <p className="text-xs text-muted">No confirmed run yet</p>
              )}
            </>
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </Stat>
        <Stat icon={Receipt} title="Total Taxes (EE + ER)" testId="stat-taxes">
          {w ? (
            <>
              <p className="font-display text-3xl font-bold text-heading">
                {f && f.employeeTaxesCents !== null && f.employerTaxesCents !== null
                  ? money(f.employeeTaxesCents + f.employerTaxesCents, 0)
                  : '—'}
              </p>
              {f ? (
                trend(ch?.taxesPercent)
              ) : (
                <p className="text-xs text-muted">No confirmed run yet</p>
              )}
            </>
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </Stat>
        <Stat icon={Wallet} title="Net Payroll" testId="stat-net">
          {w ? (
            <>
              <p className="font-display text-3xl font-bold text-heading">
                {money(f?.netCents, 0)}
              </p>
              {f ? (
                trend(ch?.netPercent)
              ) : (
                <p className="text-xs text-muted">No confirmed run yet</p>
              )}
            </>
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </Stat>
      </div>

      <div
        className="flex flex-wrap gap-3"
        role="group"
        aria-label="Quick actions"
        data-testid="quick-actions"
      >
        <button type="button" className={outlined} onClick={() => onAdd('FULL_TIME')}>
          <UserPlus aria-hidden weight="fill" className="size-4" /> Add Employee
        </button>
        <button type="button" className={outlined} onClick={() => onAdd('CONTRACTOR')}>
          <Users aria-hidden weight="fill" className="size-4" /> Add Contractor
        </button>
        <button type="button" className={outlined} onClick={() => docs.open('request')}>
          <FileText aria-hidden weight="fill" className="size-4" /> Request Documents
        </button>
        <button type="button" className={outlined} onClick={() => docs.open('upload')}>
          <UploadSimple aria-hidden weight="fill" className="size-4" /> Upload Document
        </button>
        {w ? (
          <OriginLink
            href={newTaskHref({
              clientId: w.client.id,
              engagementId: w.engagementId,
              ...(period ? { period: taskPeriod(period) } : {}),
            })}
            className={outlined}
          >
            <Plus aria-hidden weight="bold" className="size-4" /> Create Task
          </OriginLink>
        ) : null}
        {w && w.status !== 'ARCHIVED' ? (
          <ChecklistFromTemplate
            client={w.client}
            engagementId={w.engagementId}
            choices={[
              { value: 'onboarding', label: 'Payroll onboarding', title: 'Payroll onboarding' },
              ...(period ? [payPeriodChecklist(period, firmDay.today)] : []),
            ]}
            target="Payroll checklist"
          />
        ) : null}
        <button type="button" className={outlined} onClick={() => onTab('reports')}>
          <ChartBar aria-hidden weight="fill" className="size-4" /> View Reports
        </button>
        <button type="button" className={outlined} onClick={() => onTab('filings')}>
          <Receipt aria-hidden weight="fill" className="size-4" /> View Tax Filings
        </button>
        {w ? (
          <ClientActionMenu
            client={{
              id: w.id,
              client: w.client,
              provider: w.provider,
              status: w.status,
              frequency: w.frequency,
              assignedTo: w.assignedTo,
              engagementId: w.engagementId,
            }}
            label="More Actions"
            onNotice={notice}
            trigger={
              <span className="inline-flex items-center gap-2 text-sm font-medium text-action">
                <DotsThreeVertical aria-hidden weight="bold" className="size-4" /> More Actions
              </span>
            }
          />
        ) : null}
      </div>

      <div className="grid items-start gap-4 @6xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <section className={card} data-testid="panel-upcoming" aria-label="Upcoming Payroll Runs">
          <CardHead
            icon={CalendarCheck}
            title="Upcoming Payroll Runs"
            aside={
              <button type="button" className={linkBtn} onClick={() => onTab('runs')}>
                View All <ArrowRight aria-hidden weight="bold" className="size-3" />
              </button>
            }
          />
          <div className="relative">
            <Table
              rows={w?.upcomingRuns ?? []}
              columns={runCols}
              rowKey={(r) => r.id}
              caption="Upcoming payroll runs"
              dense
              noun="runs"
              pageSize={4}
              loading={pending || (!firmDay.today && !firmDay.failed)}
              emptyTitle={
                failed
                  ? 'Runs are not available'
                  : upcoming?.on
                    ? `Next payroll ${dayText(upcoming.on)}`
                    : 'No upcoming runs'
              }
              emptyText={
                failed
                  ? 'We could not load the runs. Try again in a moment.'
                  : (upcoming?.text ?? '')
              }
              rowActions={(r) => (
                <button
                  type="button"
                  aria-label={`Open ${periodText(r.periodStart, r.periodEnd)}`}
                  onClick={() => router.push(`/payroll/runs/${r.id}`)}
                  className={subtle}
                >
                  Open
                </button>
              )}
            />
          </div>
          {w?.upcomingRuns.length ? (
            <p className="mt-2 text-xs text-muted">
              Schedule source:{' '}
              {w.nextPayrollSource === 'provider' ? 'the provider' : 'the firm’s schedule'}.
            </p>
          ) : null}
        </section>
        <section className={card} data-testid="panel-latest" aria-label="Latest Payroll Run">
          <CardHead
            icon={FileText}
            title="Latest Payroll Run"
            aside={
              w?.latestRun ? (
                <Link href={`/payroll/runs/${w.latestRun.run.id}`} className={linkBtn}>
                  View Details
                </Link>
              ) : null
            }
          />
          {w?.latestRun && f ? (
            <>
              <p className="mb-2 flex flex-wrap items-center gap-2 text-sm text-text">
                {periodText(w.latestRun.run.periodStart, w.latestRun.run.periodEnd)}{' '}
                <RunStatusPill status={w.latestRun.run.status} />
                <ProviderStatePill run={w.latestRun.run} />
              </p>
              <dl className="text-sm">
                {(
                  [
                    ['Gross Payroll', money(f.grossCents)],
                    ['Employee Taxes', money(f.employeeTaxesCents)],
                    ['Employer Taxes', money(f.employerTaxesCents)],
                    ['Deductions', money(f.deductionsCents)],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex justify-between border-t border-divider py-1.5 first:border-t-0"
                  >
                    <dt className="text-text">{k}</dt>
                    <dd className="text-heading">{v}</dd>
                  </div>
                ))}
                <div className="mt-1 flex justify-between rounded-md bg-success-soft px-2 py-1.5 font-semibold text-heading">
                  <dt>Net Payroll</dt>
                  <dd>{money(f.netCents)}</dd>
                </div>
              </dl>
              <button type="button" onClick={() => onTab('reports')} className={`${outlined} mt-3`}>
                View Report
              </button>
            </>
          ) : (
            <p className={quiet}>
              {pending
                ? 'Loading…'
                : failed
                  ? 'The latest run is not available right now.'
                  : 'No confirmed payroll run yet.'}
            </p>
          )}
        </section>
        <OverviewTasks
          clientId={w?.client.id}
          engagementId={w?.engagementId}
          period={period ? taskPeriod(period) : undefined}
          onAll={() => onTab('tasks')}
        />
      </div>
      <div className="grid items-start gap-4 @4xl:grid-cols-3">
        <section
          className={`${card} min-w-0 @4xl:col-span-1`}
          data-testid="panel-workers"
          aria-label="Employees & Recent Changes"
        >
          <CardHead
            icon={Users}
            title="Employees & Recent Changes"
            aside={
              <button type="button" className={linkBtn} onClick={() => onTab('employees')}>
                View All <ArrowRight aria-hidden weight="bold" className="size-3" />
              </button>
            }
          />
          {w && w.recentWorkers.length > 0 ? (
            <ul className="flex flex-col">
              {w.recentWorkers.map((x) => (
                <li
                  key={x.id}
                  className="flex items-center justify-between gap-2 border-t border-divider py-2 text-sm first:border-t-0"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-heading">
                      {x.displayName}
                    </span>
                    <span className="text-xs text-muted">
                      {WORKER_TYPE_LABEL[x.workerType]} · {x.lastChangeNote ?? 'No changes'}
                    </span>
                  </span>
                  <Badge
                    tone={
                      x.status === 'ACTIVE'
                        ? 'success'
                        : x.status === 'ON_LEAVE'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {WORKER_STATUS_LABEL[x.status]}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className={quiet}>
              {pending
                ? 'Loading…'
                : failed
                  ? 'Employees are not available right now.'
                  : 'No employees are on file yet.'}
            </p>
          )}
          <button type="button" className={`${outlined} mt-3`} onClick={() => onAdd('FULL_TIME')}>
            <Plus aria-hidden weight="bold" className="size-4" /> Add Employee
          </button>
        </section>
        <OverviewDocuments clientId={w?.client.id} onAll={() => onTab('documents')} />
        <OverviewNotes id={w?.id} onAll={() => onTab('notes')} />
      </div>
    </div>
  );
}

function OverviewTasks({
  clientId,
  engagementId,
  period,
  onAll,
}: {
  clientId: string | undefined;
  engagementId: string | undefined;
  /** F04: the current pay period, for Add Task. */
  period: string | undefined;
  onAll: () => void;
}) {
  return (
    <section className={card} data-testid="panel-tasks" aria-label="Payroll Tasks">
      <CardHead
        icon={ListChecks}
        title="Payroll Tasks"
        aside={
          <button type="button" className={linkBtn} onClick={onAll}>
            View All <ArrowRight aria-hidden weight="bold" className="size-3" />
          </button>
        }
      />
      {clientId ? (
        <ServiceTasks
          clientId={clientId}
          engagementId={engagementId}
          period={period}
          caption="Payroll tasks"
        />
      ) : (
        <p className={quiet}>Loading…</p>
      )}
      {clientId ? (
        <OriginLink
          href={newTaskHref({ clientId, engagementId, period })}
          className={`${outlined} mt-3`}
        >
          <Plus aria-hidden weight="bold" className="size-4" /> Add Task
        </OriginLink>
      ) : null}
    </section>
  );
}

function OverviewDocuments({
  clientId,
  onAll,
}: {
  clientId: string | undefined;
  onAll: () => void;
}) {
  const docs = useServiceDocuments();
  const dayOf = useFirmDayText();
  const files = useApiQuery([...PAYROLL_KEY, 'documents', clientId ?? ''], async () =>
    clientId ? api.documents.list(clientId) : { items: [] },
  );
  // F02: name the request a file answered, with a link to that exact request.
  const requests = useApiQuery([...PAYROLL_KEY, 'document-requests', clientId ?? ''], async () =>
    clientId ? api.documents.requests(clientId) : [],
  );
  const titleOf = new Map((requests.data ?? []).map((r) => [r.id, r.title]));
  // Payroll Review 3 (F02): the link opens the request (packet) the file answered, as the
  // Requests page knows it; a single item of its own opens the client's Documents.
  const hrefOf = (requestId: string) => {
    const packetId = (requests.data ?? []).find((r) => r.id === requestId)?.packetId;
    return packetId
      ? `/documents/requests/${packetId}`
      : `/clients/${clientId}/documents?request=${requestId}`;
  };
  const rows = (files.data?.items ?? []).slice(0, 5);
  return (
    <section className={card} data-testid="panel-documents" aria-label="Documents">
      <CardHead
        icon={Folder}
        title="Documents"
        aside={
          <button type="button" className={linkBtn} onClick={onAll}>
            View All <ArrowRight aria-hidden weight="bold" className="size-3" />
          </button>
        }
      />
      {rows.length === 0 ? (
        <p className={quiet}>
          {files.isError
            ? 'Documents are not available right now.'
            : files.isPending
              ? 'Loading…'
              : 'No documents yet.'}
        </p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((d) => (
            <li
              key={d.id}
              className="flex items-center justify-between gap-2 border-t border-divider py-2 text-sm first:border-t-0"
            >
              <span className="min-w-0 truncate text-heading">
                {d.fileName}
                {d.requestId ? (
                  <span className="block truncate text-xs text-text">
                    For request:{' '}
                    <OriginLink
                      href={hrefOf(d.requestId)}
                      className="font-medium text-link hover:underline"
                    >
                      {titleOf.get(d.requestId) ?? 'Open the request'}
                    </OriginLink>
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-xs text-muted">{dayOf(d.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {clientId ? (
        <button type="button" className={`${outlined} mt-3`} onClick={() => docs.open('upload')}>
          Upload Document
        </button>
      ) : null}
    </section>
  );
}

function OverviewNotes({ id, onAll }: { id: string | undefined; onAll: () => void }) {
  const dayOf = useFirmDayText();
  const acts = useApiQuery([...PAYROLL_KEY, 'activities', id ?? ''], async () =>
    id ? api.payroll.activities(id, { pageSize: 3 }) : { items: [] },
  );
  const rows = acts.data?.items ?? [];
  return (
    <section className={card} data-testid="panel-notes" aria-label="Notes & Communications">
      <CardHead
        icon={FileText}
        title="Notes & Communications"
        aside={
          <button type="button" className={linkBtn} onClick={onAll}>
            View All <ArrowRight aria-hidden weight="bold" className="size-3" />
          </button>
        }
      />
      {rows.length === 0 ? (
        <p className={quiet}>
          {acts.isError
            ? 'Notes are not available right now.'
            : acts.isPending
              ? 'Loading…'
              : 'No notes yet.'}
        </p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((a) => (
            <li key={a.id} className="border-t border-divider py-2 text-sm first:border-t-0">
              <p className="text-xs text-muted">
                {dayOf(a.occurredAt)}
                {a.loggedBy ? ` · ${a.loggedBy.name}` : ''}
              </p>
              <p className="text-heading">{a.summary}</p>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={`${outlined} mt-3`} onClick={onAll}>
        <Plus aria-hidden weight="bold" className="size-4" /> Add Note
      </button>
    </section>
  );
}

/**
 * Payroll Review 3 (F11): the appointment drafts this member saved for this client (Schedule
 * Appointment from here, then Save as Draft), each reopened in the form. A draft that saved is
 * listed here, so staff can tell before trying again.
 */
function AppointmentDrafts({ clientId }: { clientId: string }) {
  const drafts = useApiQuery([...PAYROLL_KEY, 'appointment-drafts', clientId], () =>
    api.scheduling.drafts(),
  );
  const mine = (drafts.data ?? []).filter((d) => d.contact?.id === clientId);
  if (!mine.length) return null;
  return (
    <section
      className={card}
      aria-label="Appointment drafts"
      data-testid="payroll-appointment-drafts"
    >
      <h2 className="mb-2 font-display text-lg font-bold text-heading">Saved appointment drafts</h2>
      <p className="mb-2 text-sm text-muted">
        Nothing is booked or sent until a draft is scheduled.
      </p>
      <ul className="flex flex-col gap-1 text-sm">
        {mine.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-text">Saved {stamp(d.updatedAt)}</span>
            <Link
              href={`/calendar/new?draft=${d.id}`}
              className="font-semibold text-link hover:underline"
            >
              Reopen draft
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
