'use client';

import type { BookkeepingClientWorkspace } from '@firmivra/types';
import { Badge, KpiCard, Table, Toast, type Column } from '@firmivra/ui';
import {
  ArrowLeft,
  ArrowRight,
  ArrowsClockwise,
  CalendarBlank,
  CheckCircle,
  ChartBar,
  CreditCard,
  CurrencyDollar,
  FileText,
  Plus,
  Plugs,
  Tag,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useUrlTab } from '../../../../../lib/url-tab';
import { RecentDocuments } from './recent-documents';
import { NotesPanel } from './notes-panel';
import { useApiQuery } from '../../../../../lib/query';
import { ClientMenu, ConnectDialog, useAct, type Notice } from './bookkeeping-actions';
import {
  BK_KEY,
  PeriodPill,
  REPORT_LABEL,
  SoftwareTile,
  StatusPill,
  card,
  useFirmDateTime,
  dayText,
  linkBtn,
  money,
  moneyWhole,
  outlined,
  primary,
  quiet,
  subtle,
  ReportDue,
} from './bookkeeping-shared';
import { StartWorkflow } from './start-workflow';
import { PeriodsTab, ReportsTab, SettingsTab } from './workspace-tabs';
import { OriginLink } from '../../../../../components/origin-link';
import { SAVED_SERIES_PARAM } from '../../../../../lib/origin';
import {
  ServiceDocumentsProvider,
  useServiceDocuments,
} from '../../../../../components/service-documents';
import { ServiceTasks } from '../../tasks/_components/service-tasks';
import { newTaskHref } from '../../tasks/_components/new-task-href';
import { describeConnection } from '../../../../../lib/connection-state';
import { AddClientNoteButton } from './client-note-dialog';
import { TransactionsTab } from './transactions-tab';
import { softwareSteps } from './software-steps';
import { ServiceAgreementCard } from './service-agreement-card';
import { isOpen } from '../../clients/[id]/documents/_components/request-list';

const TABS = [
  'Overview',
  'Transactions',
  'Reconciliation',
  'Reports',
  'Documents',
  'Tasks',
  'Notes',
  'Communications',
  'Terms',
  'Settings',
] as const;
type TabId = (typeof TABS)[number];
/**
 * Review 2 (N02): Documents opens on this client and this bookkeeping service, and on the current
 * period's uploads when there is one (a chip there names it and clears it).
 */
const documentsHref = (w: BookkeepingClientWorkspace) => {
  const base = `/documents?clientId=${w.client.id}&serviceId=${w.engagementId}`;
  const p = w.currentPeriod;
  return p
    ? `${base}&uploadedFrom=${p.periodStart}&uploadedTo=${p.periodEnd}&period=${encodeURIComponent(p.label)}`
    : base;
};
const LINKS: Partial<Record<TabId, (w: BookkeepingClientWorkspace) => string>> = {
  Documents: documentsHref,
  Tasks: (w) => `/tasks?clientId=${w.client.id}`,
  // BK-E01: the client's Terms page (six areas).
  Terms: (w) => `/bookkeeping/clients/${w.id}/terms`,
  // SH5: this client's conversations in Messages, not every message.
  Communications: (w) => `/messages?clientId=${w.client.id}&service=Bookkeeping`,
};

/** /bookkeeping/clients/[id]: the client's bookkeeping workspace. */
export function ClientWorkspace({ id }: { id: string }) {
  const firmTime = useFirmDateTime(); // C05: the firm's time zone
  const router = useRouter();
  const params = useSearchParams();
  const initial = (TABS.find((t) => t.toLowerCase() === params.get('tab')) ?? 'Overview') as TabId;
  // Review 2 (N08): the tab is kept in the address, so Back from Terms comes to the same tab.
  const [tab, setTab] = useUrlTab<TabId>(initial, (t) => t.toLowerCase());
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [connect, setConnect] = useState(false);
  const notice: Notice = (text, tone) => setMessage({ text, tone });
  const act = useAct(notice);
  const ws = useApiQuery([...BK_KEY, 'client', id], () => api.bookkeeping.getClient(id));
  const siblings = useApiQuery([...BK_KEY, 'siblings'], () =>
    api.bookkeeping.clients({ pageSize: 100 }),
  );
  const w = ws.data;

  if (ws.isError)
    return (
      <div className="flex flex-col gap-3" data-testid="bk-client-error">
        <Link href="/bookkeeping" className="text-sm font-medium text-link">
          ← Back to Bookkeeping
        </Link>
        <p role="alert" className={quiet}>
          This bookkeeping client is not available. They may have been removed, or we could not load
          them.
        </p>
      </div>
    );
  if (!w) return <p className={quiet}>Loading…</p>;
  const list = siblings.data?.items ?? [];
  const at = list.findIndex((r) => r.id === id);
  const prev = at > 0 ? list[at - 1] : undefined;
  const nextC = at >= 0 && at < list.length - 1 ? list[at + 1] : undefined;
  const sw = w.connections.find((k) => k.status !== 'DISCONNECTED');
  const swState = sw
    ? describeConnection({
        provider: sw.label,
        status: sw.status,
        lastSuccessAt: sw.lastSuccessfulSyncAt,
        lastAttemptAt: sw.lastSyncAt,
        errorCode: sw.lastErrorCode,
      })
    : undefined;
  // Review 3 (I01): QuickBooks setup in Firmivra, the client's company, then sync.
  const steps = sw
    ? softwareSteps(sw, w.providerSetup[sw.provider], (iso) => firmTime(iso))
    : undefined;
  const cur = w.currentPeriod;
  // SH4: Create Task opens on this client, its bookkeeping and the current period.
  const taskHref = newTaskHref({
    clientId: w.client.id,
    engagementId: w.engagementId,
    ...(cur ? { period: cur.label } : {}),
  });
  // SH3: Request Documents and Upload Document open here, for this client's bookkeeping and period.
  const docTarget = {
    clientId: w.client.id,
    clientName: w.client.displayName,
    engagementId: w.engagementId,
    service: 'Bookkeeping',
    ...(cur ? { period: cur.label } : {}),
  };
  const row = {
    id: w.id,
    engagementId: w.engagementId,
    status: w.status,
    paused: w.paused,
    software: sw ? { key: sw.provider, label: sw.label, status: sw.status } : null,
    client: { id: w.client.id, displayName: w.client.displayName },
    assignedTo: w.assignedTo,
    archived: w.archived,
  };

  const accountCols: Column<BookkeepingClientWorkspace['accounts'][number]>[] = [
    {
      id: 'name',
      label: 'Account Name',
      cell: (a) => <span className="font-medium text-heading">{a.name}</span>,
    },
    {
      id: 'type',
      label: 'Type',
      cell: (a) =>
        ({ BANK: 'Bank', CREDIT_CARD: 'Credit Card', LOAN: 'Loan', OTHER: 'Other' })[a.type],
    },
    { id: 'mask', label: 'Account', cell: (a) => (a.mask ? `••${a.mask}` : '—') },
    { id: 'bal', label: 'Balance', cell: (a) => money(a.balanceCents) },
    {
      id: 'st',
      label: 'Status',
      cell: (a) => (a.status === 'CONNECTED' ? 'Connected' : 'Not connected'),
    },
  ];
  const monthMax = Math.max(1, ...w.trend.flatMap((t) => [t.incomeCents, t.expensesCents]));

  return (
    <ServiceDocumentsProvider target={docTarget} onDone={(text) => notice(text, 'success')}>
      <div className="flex min-w-0 flex-col gap-5" data-testid="bk-client">
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-2 text-sm text-link"
        >
          <Link href="/bookkeeping">Bookkeeping</Link>
          <span aria-hidden className="text-muted">
            ›
          </span>
          <span className="font-semibold text-heading">{w.client.displayName}</span>
        </nav>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span
              aria-hidden
              className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-action text-on-action"
            >
              <ChartBar weight="fill" className="size-9" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="font-display text-3xl font-bold break-words text-heading">
                  {w.client.displayName}
                </h1>
                <StatusPill
                  status={w.status}
                  reason={w.statusReason}
                  clientId={w.client.id}
                  engagementId={w.engagementId}
                />
                {w.paused ? (
                  <span className="rounded-pill bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">
                    Paused
                  </span>
                ) : null}
              </div>
              <p className="flex flex-wrap gap-x-4 text-sm text-muted">
                <span>{w.client.accountType === 'BUSINESS' ? 'Business' : 'Individual'}</span>
                {w.plan ? <span>{w.plan} Plan</span> : null}
                <span>
                  Client Since:{' '}
                  {new Date(w.clientSince).toLocaleDateString('en-US', {
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ClientMenu row={row} onNotice={notice} triggerLabel="Client Actions" />
            <button
              type="button"
              aria-label="Previous client"
              disabled={!prev}
              onClick={() => prev && router.push(`/bookkeeping/clients/${prev.id}`)}
              className={`${subtle} min-w-10 px-2`}
            >
              <ArrowLeft aria-hidden weight="bold" className="size-4" />
            </button>
            <button
              type="button"
              aria-label="Next client"
              disabled={!nextC}
              onClick={() => nextC && router.push(`/bookkeeping/clients/${nextC.id}`)}
              className={`${subtle} min-w-10 px-2`}
            >
              <ArrowRight aria-hidden weight="bold" className="size-4" />
            </button>
            <div className="text-sm" data-testid="next-report">
              <span className="block text-muted">Next Report Due</span>
              <span className="flex items-center gap-1 font-semibold text-heading">
                <CalendarBlank aria-hidden weight="fill" className="size-4 text-action" />{' '}
                <ReportDue dueOn={w.nextReportDueOn} />
              </span>
            </div>
            {w.archived ? null : <StartWorkflow w={w} />}
            <RequestDocumentsButton className={primary} />
          </div>
        </header>
        {message ? (
          <Toast
            message={message.text}
            tone={message.tone}
            onDismiss={() => setMessage(undefined)}
          />
        ) : null}
        <SavedSeries />
        {w.archived ? (
          // Review 3 (L02): an archived client says so; Owner and Admin restore it from Client
          // Actions, which keeps its Terms and history.
          <p
            role="status"
            data-testid="bk-archived"
            className="rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning"
          >
            This bookkeeping client is archived. Its Terms and history are kept; restore it from
            Client Actions to work on it again.
          </p>
        ) : null}

        <div
          role="tablist"
          aria-label="Client views"
          // Review 2 (desktop tabs): every tab shows, wrapping to a second row, with no sideways scroll.
          className="relative flex flex-wrap border-b border-divider"
        >
          {TABS.map((t) => {
            const href = LINKS[t]?.(w);
            const cls = `-mb-px flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm whitespace-nowrap ${tab === t ? 'border-action font-semibold text-action' : 'border-transparent font-medium text-heading hover:text-action'}`;
            return href ? (
              <OriginLink key={t} href={href} role="tab" aria-selected={false} className={cls}>
                {t}
              </OriginLink>
            ) : (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cls}
              >
                {t}
              </button>
            );
          })}
        </div>

        {tab === 'Overview' ? (
          <>
            <div className="grid min-w-0 gap-4 lg:grid-cols-2 xl:grid-cols-[1.1fr_1.1fr_1fr_1fr_1fr]">
              <section
                className={card}
                aria-label="Accounting software"
                data-testid="accounting-software"
              >
                <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
                  <Plugs aria-hidden weight="fill" className="size-5 text-action" /> Accounting
                  Software
                </h2>
                {sw ? (
                  <div className="flex flex-col gap-2">
                    <span className="flex items-center gap-3">
                      <SoftwareTile provider={sw.provider} label={sw.label} size="md" />
                      <span className="min-w-0">
                        <span className="block font-semibold text-heading">{sw.label}</span>
                        <span className="block">
                          {steps!.steps[0]!.done ? (
                            <Badge tone={swState!.tone}>{swState!.label}</Badge>
                          ) : (
                            <Badge tone="warning">Setup pending in Firmivra</Badge>
                          )}
                        </span>
                      </span>
                    </span>
                    {/* SH7: the connection apart from the sync; the last good data stays. */}
                    <p className="text-xs text-muted" data-testid="software-state">
                      {swState!.detail}
                    </p>
                    <p
                      className={`text-xs ${swState!.failedAt ? 'font-medium text-danger' : 'text-muted'}`}
                      data-testid="software-sync"
                    >
                      {swState!.sync.label}
                      {swState!.failedAt && sw.lastSuccessfulSyncAt
                        ? `. Last good data: ${firmTime(sw.lastSuccessfulSyncAt)}`
                        : ''}
                    </p>
                    <ol className="flex flex-col gap-2" data-testid="software-steps">
                      {steps!.steps.map((step, i) => (
                        <li
                          key={step.key}
                          className="flex gap-2 text-xs"
                          data-testid={`software-step-${step.key}`}
                        >
                          <span
                            aria-hidden
                            className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full font-semibold ${step.done ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}
                          >
                            {step.done ? <CheckCircle weight="fill" className="size-4" /> : i + 1}
                          </span>
                          <span className="min-w-0">
                            <span className="block font-semibold text-heading">
                              {step.title}
                              <span className="sr-only">{step.done ? ': done' : ': not done'}</span>
                            </span>
                            <span className="block text-muted wrap-anywhere">{step.detail}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                    <button
                      type="button"
                      disabled={!steps!.canSync}
                      aria-describedby={steps!.reason ? 'sync-reason' : undefined}
                      className={`${outlined} min-h-9 w-fit ${steps!.canSync ? '' : 'text-muted pointer-events-none'}`}
                      onClick={() => void act(() => api.bookkeeping.sync(w.id), 'Sync requested.')}
                    >
                      <ArrowsClockwise aria-hidden weight="bold" className="size-4" /> Sync Now
                    </button>
                    {steps!.reason ? (
                      <p
                        id="sync-reason"
                        className="text-xs font-medium text-warning"
                        data-testid="sync-reason"
                      >
                        {steps!.reason}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <p className={quiet}>No accounting software is connected.</p>
                    <button
                      type="button"
                      className={`${outlined} min-h-9 w-fit`}
                      onClick={() => setConnect(true)}
                    >
                      Connect Software
                    </button>
                  </div>
                )}
              </section>
              <section className={card} aria-label="Current period" data-testid="current-period">
                <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
                  <CalendarBlank aria-hidden weight="fill" className="size-5 text-action" /> Current
                  Period
                </h2>
                {cur ? (
                  <div className="flex flex-col gap-2">
                    <Link
                      href={`/bookkeeping/periods/${cur.id}`}
                      className="font-semibold text-link hover:underline"
                    >
                      {cur.label}
                    </Link>
                    <p className="flex items-center gap-2 text-sm text-heading">
                      Status: <PeriodPill status={cur.status} />
                    </p>
                    <p className="text-sm text-muted">
                      Close by: {cur.closeByOn ? dayText(cur.closeByOn) : '—'}
                    </p>
                    <p className="text-xs text-muted">
                      Checklist {cur.progress.done} of {cur.progress.total}
                    </p>
                  </div>
                ) : (
                  <p className={quiet}>No period yet. Add one in Reconciliation.</p>
                )}
              </section>
              <KpiCard
                icon={CurrencyDollar}
                tone="green"
                value={moneyWhole(w.kpis.incomeCents)}
                label="Total Income"
                {...(w.kpis.incomeCents === null ? { note: 'No figures entered' } : {})}
              />
              <KpiCard
                icon={CreditCard}
                tone="red"
                value={moneyWhole(w.kpis.expensesCents)}
                label="Total Expenses"
                {...(w.kpis.expensesCents === null ? { note: 'No figures entered' } : {})}
              />
              <KpiCard
                icon={ChartBar}
                tone="blue"
                value={moneyWhole(w.kpis.netProfitCents)}
                label="Net Profit"
                {...(w.kpis.netProfitCents === null ? { note: 'No figures entered' } : {})}
              />
            </div>

            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Quick actions"
              data-testid="quick-actions"
            >
              <button type="button" className={subtle} onClick={() => setTab('Transactions')}>
                <Tag aria-hidden weight="fill" className="size-4 text-action" /> Categorize
                Transactions
              </button>
              <button type="button" className={subtle} onClick={() => setTab('Reconciliation')}>
                <CheckCircle aria-hidden weight="fill" className="size-4 text-success" /> Reconcile
                Accounts
              </button>
              <OriginLink href={taskHref} className={subtle}>
                <Plus aria-hidden weight="bold" className="size-4 text-action" /> Create Task
              </OriginLink>
              <button type="button" className={subtle} onClick={() => setTab('Reports')}>
                <FileText aria-hidden weight="fill" className="size-4 text-action" /> Generate
                Report
              </button>
              <button type="button" className={subtle} onClick={() => setTab('Reports')}>
                <ChartBar aria-hidden weight="fill" className="size-4 text-action" /> View Financial
                Statements
              </button>
            </div>

            <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
              <section
                className={card}
                aria-label="Bank and credit card accounts"
                data-testid="accounts"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-heading">
                    Bank &amp; Credit Card Accounts
                  </h2>
                  <button type="button" className={linkBtn} onClick={() => setTab('Settings')}>
                    Manage Accounts
                  </button>
                </div>
                <div className="relative">
                  <Table
                    rows={w.accounts.filter((a) => !a.archived)}
                    columns={accountCols}
                    rowKey={(a) => a.id}
                    caption="Accounts"
                    dense
                    noun="accounts"
                    showPagination={false}
                    emptyTitle="No accounts yet"
                    emptyText="Connect software or add an account in Settings."
                  />
                </div>
              </section>
              <section
                className={card}
                aria-label="Uncategorized transactions"
                data-testid="uncategorized"
              >
                <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
                  Uncategorized Transactions
                  {w.kpis.uncategorizedCount ? (
                    <span className="rounded-pill bg-danger px-2 py-0.5 text-xs font-semibold text-on-action">
                      {w.kpis.uncategorizedCount}
                    </span>
                  ) : null}
                </h2>
                <p className={quiet}>
                  {w.kpis.uncategorizedCount === null
                    ? 'The count has not been entered for this period. Transactions stay in the accounting software.'
                    : `${w.kpis.uncategorizedCount} to categorize in ${sw?.label ?? 'the accounting software'}. Firmivra keeps no ledger.`}
                </p>
              </section>
            </div>

            <div className="grid min-w-0 items-start gap-4 lg:grid-cols-3">
              <section className={card} aria-label="Bookkeeping tasks" data-testid="shared-tasks">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-heading">Bookkeeping Tasks</h2>
                  <OriginLink href={`/tasks?clientId=${w.client.id}`} className={linkBtn}>
                    View All
                  </OriginLink>
                </div>
                <p className="mb-2 text-sm text-heading">
                  {w.shared.openTasks} open
                  {w.shared.overdueTasks ? `, ${w.shared.overdueTasks} overdue` : ''}
                </p>
                <ServiceTasks
                  clientId={w.client.id}
                  engagementId={w.engagementId}
                  {...(cur ? { period: cur.label } : {})}
                  caption="Bookkeeping tasks"
                />
                <OriginLink href={taskHref} className={`${outlined} mt-3 min-h-9`}>
                  <Plus aria-hidden weight="bold" className="size-4" /> Add Task
                </OriginLink>
              </section>
              <section
                className={card}
                aria-label="Recent documents"
                data-testid="shared-documents"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-heading">Recent Documents</h2>
                  <OriginLink href={documentsHref(w)} className={linkBtn}>
                    View All
                  </OriginLink>
                </div>
                <p className="text-sm text-heading">
                  {w.shared.documents} documents
                  {w.shared.outstandingDocumentRequests ? (
                    <>
                      {', '}
                      <Link
                        href={`/clients/${w.client.id}/documents?requests=open&serviceId=${w.engagementId}#document-requests`}
                        className="font-medium text-link underline"
                        data-testid="outstanding-requests-link"
                      >
                        {w.shared.outstandingDocumentRequests} requested
                      </Link>
                    </>
                  ) : null}
                </p>
                <OutstandingRequests w={w} />
                {/* Review 2 (N03): the newest documents, each viewed in place. */}
                <RecentDocuments clientId={w.client.id} engagementId={w.engagementId} />
                <UploadDocumentButton className={`${outlined} mt-3 min-h-9`} />
              </section>
              <section className={card} aria-label="Client notes" data-testid="shared-notes">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-heading">Client Notes</h2>
                  {/* Review 2 (N04): View All opens the Notes tab, not the client's profile. */}
                  <button type="button" className={linkBtn} onClick={() => setTab('Notes')}>
                    View All
                  </button>
                </div>
                <p className="text-sm text-heading">{w.shared.notes} notes</p>
                {/* BK-NAV: Add Note opens here (internal, on this service), not the profile. */}
                <AddClientNoteButton w={w} className={`${outlined} mt-3 min-h-9`} />
              </section>
            </div>

            {/* Review 3 (Flow-N5/N6): the agreement from Services & Pricing and its delivery. */}
            <ServiceAgreementCard w={w} />

            {/* BK-A01: this client's bookkeeping activity, newest first. */}
            <section className={card} aria-label="Client activity" data-testid="client-activity">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-heading">Activity</h2>
                {/* Review 2 (A01): the client's whole history (messages, documents, notes...). */}
                <OriginLink href={`/clients/${w.client.id}/activity`} className={linkBtn}>
                  View All
                </OriginLink>
              </div>
              {w.recentActivity.length === 0 ? (
                <p className={quiet}>No activity for this client yet.</p>
              ) : (
                <ol className="flex flex-col">
                  {w.recentActivity.map((a) => (
                    <li
                      key={a.id}
                      className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-divider py-2 text-sm first:border-t-0"
                    >
                      <span className="min-w-0 flex-1 text-heading">{a.summary}</span>
                      <span className="text-xs text-muted">
                        {a.actor ? `${a.actor.name} · ` : ''}
                        {firmTime(a.createdAt)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <div className="grid min-w-0 items-start gap-4 xl:grid-cols-3">
              <section className={card} aria-label="Income versus expenses" data-testid="trend">
                <h2 className="mb-3 font-display text-lg font-bold text-heading">
                  Income vs. Expenses
                </h2>
                {w.trend.length > 0 ? (
                  <>
                    <ul
                      className="flex h-36 items-end gap-1.5 border-b border-divider"
                      role="img"
                      aria-label="Income and expenses by month"
                    >
                      {w.trend.map((t) => (
                        <li
                          key={t.month}
                          className="flex h-full flex-1 items-end justify-center gap-0.5"
                        >
                          <span
                            className="w-2 rounded-t-sm bg-action"
                            style={{ height: `${(t.incomeCents / monthMax) * 100}%` }}
                          />
                          <span
                            className="w-2 rounded-t-sm bg-gold"
                            style={{ height: `${(t.expensesCents / monthMax) * 100}%` }}
                          />
                        </li>
                      ))}
                    </ul>
                    <ul className="mt-1 flex gap-1.5 text-[10px] text-muted">
                      {w.trend.map((t) => (
                        <li key={t.month} className="flex-1 text-center">
                          {t.label.slice(0, 3)}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className={quiet}>No monthly figures have been entered yet.</p>
                )}
              </section>
              <section className={card} aria-label="Profit and loss year to date" data-testid="ytd">
                <h2 className="mb-3 font-display text-lg font-bold text-heading">
                  Profit &amp; Loss (Year to Date)
                </h2>
                {w.yearToDate ? (
                  <dl className="flex flex-col gap-1.5 text-sm">
                    <div className="flex justify-between">
                      <dt>Total Income</dt>
                      <dd className="font-semibold text-heading">
                        {money(w.yearToDate.incomeCents)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Total Expenses</dt>
                      <dd className="font-semibold text-heading">
                        {money(w.yearToDate.expensesCents)}
                      </dd>
                    </div>
                    <div className="flex justify-between rounded-md bg-success-soft px-2 py-1">
                      <dt className="font-semibold">Net Profit</dt>
                      <dd className="font-semibold text-success">
                        {money(w.yearToDate.netProfitCents)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Expense Ratio</dt>
                      <dd className="font-semibold text-heading">
                        {w.yearToDate.expenseRatioPercent === null
                          ? '—'
                          : `${w.yearToDate.expenseRatioPercent}%`}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className={quiet}>No figures have been entered for this year.</p>
                )}
              </section>
              <section
                className={card}
                aria-label="Upcoming reports"
                data-testid="upcoming-reports"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-heading">Upcoming Reports</h2>
                  <button type="button" className={linkBtn} onClick={() => setTab('Reports')}>
                    View All
                  </button>
                </div>
                {w.upcomingReports.length > 0 ? (
                  <ul>
                    {w.upcomingReports.map((r) => (
                      <li
                        key={r.id}
                        className="flex items-center justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-heading">{r.name}</span>
                          <span className="block text-xs text-muted">
                            {r.periodLabel}
                            {r.dueOn ? ` · due ${dayText(r.dueOn)}` : ''}
                          </span>
                        </span>
                        <span className="text-xs text-muted">{REPORT_LABEL[r.status]}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={quiet}>No reports are coming up.</p>
                )}
              </section>
            </div>
          </>
        ) : tab === 'Transactions' ? (
          <TransactionsTab w={w} />
        ) : tab === 'Reconciliation' ? (
          <PeriodsTab w={w} onNotice={notice} />
        ) : tab === 'Reports' ? (
          <ReportsTab w={w} onNotice={notice} />
        ) : tab === 'Notes' ? (
          // Review 2 (N04): the Notes tab opens Notes, here.
          <NotesPanel w={w} />
        ) : (
          <SettingsTab w={w} onNotice={notice} />
        )}
        {connect ? (
          <ConnectDialog
            clientId={w.id}
            name={w.client.displayName}
            onClose={() => setConnect(false)}
            onNotice={notice}
          />
        ) : null}
      </div>
    </ServiceDocumentsProvider>
  );
}

/**
 * Bookkeeping Review 3 (N05): a recurring task set up from this workspace comes back here (the
 * page staff started from) and says what was saved, with the way to the series, even before its
 * first task is due. Dismiss takes the note out of the address.
 */
function SavedSeries() {
  const id = useSearchParams().get(SAVED_SERIES_PARAM);
  return id ? <SavedSeriesNote id={id} /> : null;
}

function SavedSeriesNote({ id }: { id: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const series = useApiQuery(['task-series', id], () => api.taskWork.series(id));
  if (!series.data) return null;
  const dismiss = () => {
    const next = new URLSearchParams(params.toString());
    next.delete(SAVED_SERIES_PARAM);
    const query = next.toString();
    router.replace(`${window.location.pathname}${query ? `?${query}` : ''}`, { scroll: false });
  };
  return (
    <p
      role="status"
      data-testid="saved-series"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-success-soft px-4 py-3 text-sm text-success"
    >
      <span className="min-w-0 wrap-anywhere">
        Recurring task saved: <span className="font-semibold">{series.data.title}</span>
        {series.data.summary ? ` (${series.data.summary})` : ''}.
      </span>
      <OriginLink href={`/tasks/recurring/${id}`} className="font-medium text-link underline">
        View series
      </OriginLink>
      <button type="button" className="font-medium text-link underline" onClick={dismiss}>
        Dismiss
      </button>
    </p>
  );
}

/**
 * Bookkeeping Review 3 (Flow-N13): the documents still waiting on the client for this service,
 * by name and due date, so the summary says what is outstanding, not only how many.
 */
function OutstandingRequests({ w }: { w: BookkeepingClientWorkspace }) {
  const requests = useApiQuery(['document-requests', w.client.id], () =>
    api.documents.requests(w.client.id),
  );
  const open = (requests.data ?? []).filter((r) => isOpen(r) && r.service.id === w.engagementId);
  if (!open.length) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1 text-sm" data-testid="outstanding-requests">
      {open.slice(0, 3).map((r) => (
        <li key={r.id} className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="min-w-0 wrap-anywhere text-heading">
            {r.title}
            {r.status === 'REJECTED' ? <span className="text-danger"> · sent back</span> : null}
          </span>
          <span className="shrink-0 text-xs text-muted">
            {r.dueOn ? `due ${dayText(r.dueOn)}` : 'no due date'}
          </span>
        </li>
      ))}
      {open.length > 3 ? <li className="text-xs text-muted">and {open.length - 3} more</li> : null}
    </ul>
  );
}

/** Request Documents in place (SH3), inside the workspace's ServiceDocumentsProvider. */
function RequestDocumentsButton({ className }: { className: string }) {
  const docs = useServiceDocuments();
  return (
    <button type="button" className={className} onClick={() => docs.open('request')}>
      <FileText aria-hidden weight="bold" className="size-4" /> Request Documents
    </button>
  );
}

/** Upload Document in place (SH3). */
function UploadDocumentButton({ className }: { className: string }) {
  const docs = useServiceDocuments();
  return (
    <button type="button" className={className} onClick={() => docs.open('upload')}>
      Upload Document
    </button>
  );
}
