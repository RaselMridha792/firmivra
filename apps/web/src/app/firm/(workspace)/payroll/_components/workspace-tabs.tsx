'use client';

import type {
  FirmDocument,
  PayrollClientWorkspace,
  PayrollFiling,
  PayrollReport,
  PayrollRunLine,
  PayrollRunRow,
  PayrollWorker,
  PayrollWorkerTab,
} from '@firmivra/types';
import { Badge, Button, type Column, Input, Modal, Select, Table, Textarea } from '@firmivra/ui';
import { ChatCircleDots, MagnifyingGlass, PencilSimple, Plus } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { exportFailure, saveFile } from '../../../../../lib/save-file';
import {
  FREQUENCY_LABEL,
  FREQUENCY_OPTIONS,
  PAYROLL_ERRORS,
  PAYROLL_KEY,
  ImportedPill,
  PROVIDER_OPTIONS,
  ProviderStatePill,
  RunStatusPill,
  WORKER_STATUS_LABEL,
  WORKER_TYPE_LABEL,
  card,
  dayText,
  money,
  RUN_STATUS_LABEL,
  outlined,
  periodText,
  quiet,
  stamp,
  subtle,
  syncBlockedReason,
  taskPeriod,
} from './payroll-shared';
import { AutoSyncToggle } from './auto-sync';
import { ProviderLimitNote } from './provider-sync';
import { useFirmDay, useFirmDayText } from './firm-day';
import { WorkerDialog } from './worker-dialog';
import { RosterImport } from './roster-import';
import { compareRuns, pickRuns } from './run-compare';
import { OriginLink } from '../../../../../components/origin-link';
import { useServiceDocuments } from '../../../../../components/service-documents';
import { ServiceTasks } from '../../tasks/_components/service-tasks';
import { newTaskHref } from '../../tasks/_components/new-task-href';
import { CatalogPlanSelect } from '../../../../../components/catalog-plan-select';

type Notice = (text: string, tone: 'success' | 'error') => void;
const empty = (pending: boolean, failed: boolean, none: string, error: string) =>
  pending ? 'Loading…' : failed ? error : none;

const WORKER_TABS: { id: PayrollWorkerTab; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'FULL_TIME', label: 'Full-Time' },
  { id: 'PART_TIME', label: 'Part-Time' },
  { id: 'ON_LEAVE', label: 'On Leave' },
  { id: 'CONTRACTORS', label: 'Contractors' },
];

const WORKER_SOURCE: Record<PayrollWorker['source'], string> = {
  provider: 'From the provider',
  import: 'From a roster file',
  manual: 'Added in Firmivra',
};

/** Employees: the directory of employees and contractors, with their recent changes. */
export function EmployeesTab({
  id,
  provider,
  onAdd,
  notice,
}: {
  id: string;
  /** The client's payroll provider, for what it does not share. */
  provider: string | undefined;
  onAdd: (t: 'FULL_TIME' | 'CONTRACTOR') => void;
  notice: Notice;
}) {
  const dayOf = useFirmDayText();
  const [tab, setTab] = useState<PayrollWorkerTab>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<PayrollWorker>();
  const list = useApiQuery([...PAYROLL_KEY, 'workers', id, tab, search, page], () =>
    api.payroll.workers(id, {
      tab,
      ...(search.trim() ? { search: search.trim() } : {}),
      page,
      pageSize: 10,
    }),
  );
  const locations = useApiQuery([...PAYROLL_KEY, 'locations', id], () => api.payroll.locations(id));
  const located =
    (locations.data?.items.length ?? 0) > 0 ||
    (list.data?.items ?? []).some((w) => w.location !== null);
  const columns: Column<PayrollWorker>[] = [
    {
      id: 'name',
      label: 'Name',
      cell: (w) => (
        <span className="flex flex-col">
          <span className="font-semibold text-heading">{w.displayName}</span>
          {/* F01/B03: whose record it is, so staff know what the next sync can change. */}
          <span className="text-xs whitespace-nowrap text-muted" data-testid="worker-source">
            {WORKER_SOURCE[w.source]}
          </span>
        </span>
      ),
    },
    { id: 'type', label: 'Type', cell: (w) => WORKER_TYPE_LABEL[w.workerType] },
    {
      id: 'rate',
      label: 'Pay Rate',
      cell: (w) =>
        w.rateCents === null
          ? '—'
          : `${money(w.rateCents)}${w.payType === 'HOURLY' ? '/hr' : w.payType === 'SALARY' ? '/yr' : ''}`,
    },
    { id: 'dept', label: 'Department', cell: (w) => w.department ?? '—' },
    // Payroll Review 3 Flow-N4: the worker's location, once this employer has any.
    ...(located
      ? [
          {
            id: 'location',
            label: 'Location',
            cell: (w: PayrollWorker) =>
              w.location ? `${w.location.name} (${w.location.state})` : '—',
          },
        ]
      : []),
    {
      id: 'status',
      label: 'Status',
      cell: (w) => (
        <Badge
          tone={w.status === 'ACTIVE' ? 'success' : w.status === 'ON_LEAVE' ? 'danger' : 'neutral'}
        >
          {WORKER_STATUS_LABEL[w.status]}
        </Badge>
      ),
    },
    {
      id: 'dd',
      label: 'Direct Deposit',
      cell: (w) =>
        w.directDepositReady === null ? '—' : w.directDepositReady ? 'Ready' : 'Not ready',
    },
    {
      id: 'change',
      label: 'Last Change',
      cell: (w) =>
        w.lastChangeAt
          ? `${dayOf(w.lastChangeAt)}${w.lastChangeNote ? ` · ${w.lastChangeNote}` : ''}`
          : '—',
    },
  ];
  return (
    <section className={card} aria-label="Employees" data-testid="tab-employees">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <nav
          role="tablist"
          aria-label="Worker views"
          className="flex overflow-x-auto border-b border-divider"
        >
          {WORKER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => {
                setTab(t.id);
                setPage(1);
              }}
              className={`-mb-px min-h-10 shrink-0 border-b-2 px-3 text-sm ${tab === t.id ? 'border-action font-semibold text-action' : 'border-transparent text-heading'}`}
            >
              {t.label} ({list.data?.tabCounts[t.id] ?? 0})
            </button>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-10 items-center gap-2 rounded-lg border border-divider bg-canvas px-3 text-muted">
            <MagnifyingGlass aria-hidden weight="bold" className="size-4" />
            <span className="sr-only">Search employees</span>
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search employees..."
              className="w-40 bg-transparent text-sm text-text outline-none"
            />
          </label>
          <button type="button" className={outlined} onClick={() => onAdd('FULL_TIME')}>
            <Plus aria-hidden weight="bold" className="size-4" /> Add Employee
          </button>
          <button type="button" className={outlined} onClick={() => onAdd('CONTRACTOR')}>
            <Plus aria-hidden weight="bold" className="size-4" /> Add Contractor
          </button>
          <RosterImport id={id} />
        </div>
      </div>
      {tab === 'CONTRACTORS' ? <ProviderLimitNote provider={provider} about="contractors" /> : null}
      <div className="relative">
        <Table
          rows={list.data?.items ?? []}
          columns={columns}
          rowKey={(w) => w.id}
          caption="Employees and contractors"
          dense
          noun="workers"
          pageSize={10}
          loading={list.isPending}
          emptyTitle={list.isError ? 'Employees are not available' : 'No employees'}
          emptyText={
            list.isError
              ? 'We could not load the employees. Try again in a moment.'
              : 'Add an employee or contractor to get started.'
          }
          rowActions={(w) => (
            <button
              type="button"
              aria-label={`Edit ${w.displayName}`}
              onClick={() => setEditing(w)}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-divider bg-surface text-heading hover:bg-canvas"
            >
              <PencilSimple aria-hidden weight="fill" className="size-4" />
            </button>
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
      {editing ? (
        <WorkerDialog
          payrollClientId={id}
          worker={editing}
          onClose={() => setEditing(undefined)}
          onDone={(text) => {
            setEditing(undefined);
            notice(text, 'success');
          }}
        />
      ) : null}
    </section>
  );
}

/** An imported run was already run at the provider: it is reviewed here, never continued. */
const runAction = (r: PayrollRunRow) =>
  r.status === 'COMPLETED' ? 'View' : r.source === 'provider' ? 'Review' : 'Continue';

/** Payroll Runs: upcoming, in-progress and past runs. Completed runs are never rewritten. */
export function RunsTab({
  id,
  clientId,
  engagementId,
}: {
  id: string;
  /** F04: the client and its payroll engagement, for each period's Create Task. */
  clientId: string | undefined;
  engagementId: string | undefined;
}) {
  const [page, setPage] = useState(1);
  const list = useApiQuery([...PAYROLL_KEY, 'client-runs', id, page], () =>
    api.payroll.clientRuns(id, { page, pageSize: 10 }),
  );
  const columns: Column<PayrollRunRow>[] = [
    {
      id: 'period',
      label: 'Run and Pay Period',
      cell: (r) => (
        <span className="flex flex-col">
          <Link href={`/payroll/runs/${r.id}`} className="font-medium text-link hover:underline">
            {periodText(r.periodStart, r.periodEnd)}
          </Link>
          <span className="text-muted">Run {r.id.slice(0, 8)}</span>
          {r.source === 'provider' ? (
            <span className="mt-1">
              <ImportedPill />
            </span>
          ) : null}
        </span>
      ),
    },
    { id: 'pay', label: 'Pay Date', cell: (r) => dayText(r.payDate) },
    { id: 'freq', label: 'Frequency', cell: (r) => FREQUENCY_LABEL[r.frequency] },
    { id: 'emp', label: 'Workers', cell: (r) => r.employeeCount ?? '—' },
    // PY-F09: totals only as confirmed; an unknown total is a dash, never a zero.
    { id: 'gross', label: 'Gross (confirmed)', cell: (r) => money(r.grossCents) },
    { id: 'cost', label: 'Total Cost (confirmed)', cell: (r) => money(r.totalCostCents) },
    { id: 'status', label: 'Firmivra Status', cell: (r) => <RunStatusPill status={r.status} /> },
    // Review 3 Flow-N7: Draft, Sent to provider or Provider-confirmed, with the provider's own word.
    {
      id: 'prov',
      label: 'Provider Status',
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <ProviderStatePill run={r} />
          {r.providerStatus ? <span className="text-xs text-muted">{r.providerStatus}</span> : null}
        </span>
      ),
    },
  ];
  return (
    <section className={card} aria-label="Payroll Runs" data-testid="tab-runs">
      {(list.data?.items ?? []).some((r) => r.source === 'provider') ? (
        <p className="mb-3 text-sm text-text" data-testid="imported-note">
          Imported runs carry the provider’s own figures. An Owner or Admin approves each one here
          to complete it; completed runs stay as they were.
        </p>
      ) : null}
      <div className="relative">
        <Table
          rows={list.data?.items ?? []}
          columns={columns}
          rowKey={(r) => r.id}
          caption="Payroll runs"
          dense
          noun="runs"
          pageSize={10}
          loading={list.isPending}
          keepHeaderWhenEmpty
          emptyTitle={list.isError ? 'Runs are not available' : 'No payroll runs yet'}
          emptyText={
            list.isError
              ? 'We could not load the runs. Try again in a moment.'
              : 'A run starts from Run Payroll once the client has a provider and a pay frequency. Completed runs stay here as they were.'
          }
          rowActions={(r) => (
            <span className="flex flex-wrap items-center justify-end gap-3">
              <Link
                href={`/payroll/runs/${r.id}`}
                aria-label={`${runAction(r)} ${periodText(r.periodStart, r.periodEnd)}`}
                className={subtle}
              >
                {runAction(r)}
              </Link>
              {/* F04: a task for this saved pay period; the task's details name it. */}
              {clientId ? (
                <OriginLink
                  href={newTaskHref({ clientId, engagementId, period: taskPeriod(r) })}
                  aria-label={`Create Task for ${periodText(r.periodStart, r.periodEnd)}`}
                  className={subtle}
                >
                  Create Task
                </OriginLink>
              ) : null}
            </span>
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
    </section>
  );
}

const FILING_TONE = {
  UPCOMING: 'info',
  IN_PROGRESS: 'info',
  FILED: 'success',
  PAID: 'success',
  FAILED: 'danger',
  NEEDS_ATTENTION: 'danger',
  UNKNOWN: 'neutral',
} as const;

/** Tax Filings: federal, state and local filing and payment records from the provider. Never implies Firmivra filed. */
export function FilingsTab({ id, provider }: { id: string; provider: string | undefined }) {
  const dayOf = useFirmDayText();
  const list = useApiQuery([...PAYROLL_KEY, 'filings', id], () => api.payroll.filings(id));
  const columns: Column<PayrollFiling>[] = [
    {
      id: 'form',
      label: 'Form',
      cell: (f) => <span className="font-semibold text-heading">{f.form}</span>,
    },
    { id: 'jur', label: 'Jurisdiction', cell: (f) => f.jurisdiction },
    { id: 'period', label: 'Period', cell: (f) => periodText(f.periodStart, f.periodEnd) },
    { id: 'due', label: 'Due', cell: (f) => (f.dueOn ? dayText(f.dueOn) : '—') },
    {
      id: 'status',
      label: 'Status',
      cell: (f) => (
        <Badge tone={FILING_TONE[f.status]}>
          {f.status.charAt(0) + f.status.slice(1).toLowerCase().replace('_', ' ')}
        </Badge>
      ),
    },
    {
      id: 'pay',
      label: 'Payment',
      cell: (f) => f.paymentStatus.charAt(0) + f.paymentStatus.slice(1).toLowerCase(),
    },
    { id: 'conf', label: 'Confirmation', cell: (f) => f.confirmationRef ?? '—' },
    {
      id: 'src',
      label: 'Source',
      cell: (f) =>
        f.source
          ? `${f.source === 'provider' ? 'Provider' : 'Import'}${f.sourceSyncedAt ? `, ${dayOf(f.sourceSyncedAt)}` : ''}`
          : '—',
    },
  ];
  const c = list.data?.counts;
  return (
    <section className={card} aria-label="Tax Filings" data-testid="tab-filings">
      <ProviderLimitNote provider={provider} about="filings" />
      <p className="mb-3 flex flex-wrap gap-2 text-sm">
        <Badge tone="info">{c?.upcoming ?? 0} upcoming</Badge>
        <Badge tone="success">{c?.filed ?? 0} filed</Badge>
        <Badge tone="danger">{c?.needsAttention ?? 0} need attention</Badge>
      </p>
      <div className="relative">
        <Table
          rows={list.data?.items ?? []}
          columns={columns}
          rowKey={(f) => f.id}
          caption="Payroll tax filings"
          dense
          noun="filings"
          pageSize={50}
          loading={list.isPending}
          emptyTitle={list.isError ? 'Filings are not available' : 'No filings'}
          emptyText={
            list.isError
              ? 'We could not load the filings. Try again in a moment.'
              : provider === 'quickbooks_payroll'
                ? 'No filing records are on file for this client.'
                : 'Filing records appear when the provider shares them.'
          }
        />
      </div>
      <p className="mt-2 text-xs text-muted">
        These are records from the provider or an import. Firmivra does not file payroll taxes.
      </p>
    </section>
  );
}

const KIND_LABEL: Record<PayrollReport['kind'], string> = {
  REGISTER: 'Payroll Register',
  EARNINGS: 'Earnings',
  DEDUCTIONS: 'Deductions',
  EMPLOYER_TAX: 'Employer Tax',
  TAX_FILING: 'Tax Filing',
  JOURNAL: 'Payroll Journal',
  LABOR: 'Labor',
  W2_W3: 'W-2 / W-3',
  FORM_1099: '1099',
  OTHER: 'Other',
};
const YEAR_STEPS = {
  WORKER_REVIEW: 'Worker review',
  MISSING_INFORMATION: 'Missing information',
  W2_W3: 'W-2 and W-3',
  FORM_1099: '1099 forms',
  RECONCILIATION: 'Reconciliation',
  CLIENT_DELIVERY: 'Client delivery',
} as const;

const SOURCE_LABEL: Record<PayrollReport['source'], string> = {
  provider: 'Provider',
  import: 'Import',
  generated: 'Generated',
};

/** Reports: the report library and the year-end checklist. */
export function ReportsTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  // Payroll Review 3 Flow-N8: the draft being published, and what the last action did.
  const [publishing, setPublishing] = useState<PayrollReport | null>(null);
  const [done, setDone] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const list = useApiQuery([...PAYROLL_KEY, 'reports', id, page], () =>
    api.payroll.reports(id, { page, pageSize: 10 }),
  );
  const exporter = useApiMutation(async (reportId: string) =>
    saveFile(await api.payroll.exportReport(reportId)),
  );
  // Flow-N4 with N8: in Employer mode a report is published to the company's own team only.
  const ws = useApiQuery([...PAYROLL_KEY, 'client', id], () => api.payroll.getClient(id));
  const employer = ws.data?.mode === 'EMPLOYER';
  const columns: Column<PayrollReport>[] = [
    {
      id: 'kind',
      label: 'Report',
      cell: (r) => <span className="font-semibold text-heading">{KIND_LABEL[r.kind]}</span>,
    },
    { id: 'period', label: 'Period', cell: (r) => periodText(r.periodStart, r.periodEnd) },
    { id: 'ver', label: 'Version', cell: (r) => `v${r.version}` },
    { id: 'src', label: 'Source', cell: (r) => SOURCE_LABEL[r.source] },
    { id: 'pulled', label: 'Pulled', cell: (r) => stamp(r.generatedAt ?? r.pulledAt) },
    // Flow-N8: Draft is the firm's only; Published is in the client's portal.
    {
      id: 'status',
      label: 'Status',
      cell: (r) => (
        <div className="flex flex-col items-start gap-1" data-testid="report-status">
          <Badge tone={r.status === 'PUBLISHED' ? 'success' : 'neutral'}>
            {r.status === 'PUBLISHED' ? 'Published' : 'Draft'}
          </Badge>
          {r.status === 'PUBLISHED' && r.publishedAt ? (
            <span className="text-xs text-muted">
              {stamp(r.publishedAt)}
              {r.publishedBy ? ` by ${r.publishedBy.name}` : ''}
            </span>
          ) : null}
        </div>
      ),
    },
    // Review 2 (B01): the attached file by name, with View and Download.
    {
      id: 'file',
      label: 'File',
      cell: (r) =>
        r.documentId ? (
          // Review 2 (B01): the file's name shows, not only to a screen reader.
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span
              className="text-sm font-medium wrap-anywhere text-heading"
              data-testid="report-file-name"
            >
              {r.fileName ?? 'Attached file'}
            </span>
            <FileActions id={r.documentId} name={r.fileName ?? 'Attached file'} />
          </div>
        ) : (
          <span className="text-muted">No file</span>
        ),
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (r) => (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {r.runId ? (
            <button
              type="button"
              className={outlined}
              data-testid="report-export-csv"
              aria-label={`Export ${KIND_LABEL[r.kind]} v${r.version} as CSV`}
              disabled={exporter.isPending}
              onClick={() =>
                exporter.mutate(r.id, {
                  onError: (e) =>
                    setDone({ text: exportFailure(e, PAYROLL_ERRORS), tone: 'error' }),
                })
              }
            >
              Export CSV
            </button>
          ) : null}
          {r.status === 'DRAFT' && r.documentId ? (
            <button
              type="button"
              className={outlined}
              data-testid="report-publish"
              onClick={() => {
                setDone(null);
                setPublishing(r);
              }}
            >
              {employer ? 'Publish Report to Team' : 'Publish Report to Client'}
            </button>
          ) : null}
        </div>
      ),
    },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="tab-reports">
      {done ? (
        <p
          role={done.tone === 'error' ? 'alert' : 'status'}
          data-testid="report-notice"
          className={`rounded-control px-3 py-2 text-sm ${
            done.tone === 'error' ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'
          }`}
        >
          {done.text}
        </p>
      ) : null}
      <section className={card} aria-label="Reports">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-heading">Payroll Reports</h2>
          <button type="button" className={outlined} onClick={() => setAdding(true)}>
            <Plus aria-hidden weight="bold" className="size-4" /> Add Report
          </button>
        </div>
        <div className="relative">
          <Table
            rows={list.data?.items ?? []}
            columns={columns}
            rowKey={(r) => r.id}
            caption="Payroll reports"
            dense
            noun="reports"
            pageSize={10}
            loading={list.isPending}
            emptyTitle={list.isError ? 'Reports are not available' : 'No reports'}
            emptyText={
              list.isError
                ? 'We could not load the reports. Try again in a moment.'
                : 'Reports pulled from the provider or added from a document appear here.'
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
      <YearEnd id={id} provider={ws.data?.provider?.key} />
      {adding ? <AddReportDialog id={id} onClose={() => setAdding(false)} /> : null}
      {publishing ? (
        <PublishReportDialog
          report={publishing}
          employer={employer}
          onClose={() => setPublishing(null)}
          onDone={(text, tone) => {
            setPublishing(null);
            setDone({ text, tone });
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Payroll Review 3 Flow-N8: Publish Report to Client, after saying exactly what the client gets:
 * the report in their portal's documents and one email with a secure portal link (no amounts,
 * no worker names, no attachment). The screen says whether the email went out.
 */
function PublishReportDialog({
  report,
  employer,
  onClose,
  onDone,
}: {
  report: PayrollReport;
  /** Flow-N4: Employer mode publishes to the company's own team, never to a client portal. */
  employer: boolean;
  onClose: () => void;
  onDone: (text: string, tone: 'success' | 'error') => void;
}) {
  const send = useApiMutation(() => api.payroll.publishReport(report.id), {
    invalidate: [...PAYROLL_KEY],
  });
  const name = `${KIND_LABEL[report.kind]}, ${periodText(report.periodStart, report.periodEnd)} (v${report.version})`;
  return (
    <Modal
      open
      title={employer ? 'Publish Report to Team' : 'Publish Report to Client'}
      subtitle={name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button
            data-testid="confirm-publish-report"
            disabled={send.isPending}
            onClick={() =>
              send.mutate(undefined, {
                onSuccess: (r) =>
                  onDone(
                    r.internalOnly
                      ? 'Report published to your team. Nothing went to a client portal or inbox.'
                      : r.emailed
                        ? 'Report published. The client was emailed a secure link to their portal.'
                        : 'Report published to the client’s portal. No email went out: the client has no active portal login.',
                    'success',
                  ),
              })
            }
          >
            {send.isPending ? 'Publishing…' : 'Publish Report'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-text" data-testid="publish-report-dialog">
        {employer ? (
          <p data-testid="publish-internal-only">
            Employer mode: the report is published to your own team only, the people who may open
            this payroll. It is not put in any client portal and no email is sent.
          </p>
        ) : (
          <>
            <p>The client gets:</p>
            <ul className="list-disc pl-5">
              <li>
                This report (
                <span className="font-medium text-heading">
                  {report.fileName ?? 'the attached file'}
                </span>
                ) in their client portal, under Documents.
              </li>
              <li>
                One email to their portal login with a secure link to the portal. The email has no
                amounts, no worker names and no attachment.
              </li>
            </ul>
          </>
        )}
        <p className="text-muted">
          Publishing can’t be undone. The report then shows as Published.
        </p>
        {send.isError ? (
          <p role="alert" className="text-danger">
            {errorMessage(send.error, PAYROLL_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Year-End of the firm's current year (F06: its own calendar's, never the computer's). */
function YearEnd({ id, provider }: { id: string; provider: string | undefined }) {
  const { today, failed } = useFirmDay();
  if (today) return <YearEndOf id={id} provider={provider} year={Number(today.slice(0, 4))} />;
  return (
    <section className={card} aria-label="Year-End" data-testid="year-end">
      <h2 className="mb-1 font-display text-lg font-bold text-heading">Year-End</h2>
      <p className={quiet}>{failed ? 'Year-end is not available right now.' : 'Loading…'}</p>
    </section>
  );
}

function YearEndOf({
  id,
  provider,
  year,
}: {
  id: string;
  provider: string | undefined;
  year: number;
}) {
  const ye = useApiQuery([...PAYROLL_KEY, 'year-end', id, year], () =>
    api.payroll.yearEnd(id, { taxYear: year }),
  );
  const save = useApiMutation(
    (v: { step: keyof typeof YEAR_STEPS; state: 'NOT_STARTED' | 'IN_PROGRESS' | 'DONE' }) =>
      api.payroll.saveYearEnd(id, year, { items: [v] }),
    { invalidate: [...PAYROLL_KEY, 'year-end'] },
  );
  const d = ye.data;
  return (
    <section className={card} aria-label="Year-End" data-testid="year-end">
      <h2 className="mb-1 font-display text-lg font-bold text-heading">Year-End {year}</h2>
      <ProviderLimitNote provider={provider} about="yearEnd" />
      {d ? (
        <p className="mb-3 text-sm text-muted">
          Status: {d.status.charAt(0) + d.status.slice(1).toLowerCase().replace('_', ' ')}
        </p>
      ) : null}
      {!d ? (
        <p className={quiet}>
          {empty(ye.isPending, ye.isError, '', 'Year-end is not available right now.')}
        </p>
      ) : (
        <ul className="flex flex-col">
          {d.items.map((i) => (
            <li
              key={i.step}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2 text-sm first:border-t-0"
            >
              <span className="text-heading">{YEAR_STEPS[i.step]}</span>
              <select
                aria-label={`${YEAR_STEPS[i.step]} status`}
                value={i.state}
                onChange={(e) => save.mutate({ step: i.step, state: e.target.value as 'DONE' })}
                className="min-h-9 rounded-control border border-border bg-surface px-2 text-sm"
              >
                <option value="NOT_STARTED">Not started</option>
                <option value="IN_PROGRESS">In progress</option>
                <option value="DONE">Done</option>
              </select>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AddReportDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const ws = useApiQuery([...PAYROLL_KEY, 'client', id], () => api.payroll.getClient(id));
  const docs = useApiQuery([...PAYROLL_KEY, 'documents', ws.data?.client.id ?? ''], async () =>
    ws.data ? api.documents.list(ws.data.client.id) : { items: [] },
  );
  const [kind, setKind] = useState<PayrollReport['kind']>('REGISTER');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [doc, setDoc] = useState('');
  const send = useApiMutation(
    () => api.payroll.addReport(id, { kind, periodStart: from, periodEnd: to, documentId: doc }),
    { invalidate: [...PAYROLL_KEY] },
  );
  return (
    <Modal
      open
      title="Add Report"
      subtitle="Attach a document the client already has as a payroll report."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!from || !to || !doc || send.isPending}
            onClick={() => send.mutate(undefined, { onSuccess: onClose })}
          >
            Add Report
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Select
          label="Report"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          options={(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((v) => ({
            value: v,
            label: KIND_LABEL[v],
          }))}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Period start"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Input
            label="Period end"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <Select
          label="Document"
          value={doc}
          onChange={(e) => setDoc(e.target.value)}
          options={[
            {
              value: '',
              label: (docs.data?.items ?? []).length ? 'Select a document' : 'No documents to add',
            },
            ...(docs.data?.items ?? []).map((d) => ({ value: d.id, label: d.fileName })),
          ]}
        />
        {send.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error, PAYROLL_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Documents: the client's payroll documents, from the shared Documents module. */
export function DocumentsTab({
  clientId,
  engagementId,
}: {
  clientId: string | undefined;
  /** The payroll service: the tab lists its documents and requests (Review 2, UX02). */
  engagementId?: string | undefined;
}) {
  // SH3: Request and Upload open here, for this client's payroll service.
  const { open } = useServiceDocuments();
  const dayOf = useFirmDayText();
  const scope = engagementId ? { serviceId: engagementId } : {};
  const docs = useApiQuery(
    [...PAYROLL_KEY, 'documents', clientId ?? '', engagementId ?? ''],
    async () => (clientId ? api.documents.list(clientId, scope) : { items: [] }),
  );
  // Review 2 (F02): the request a file answered, by name, with a link to it.
  const requests = useApiQuery(
    [...PAYROLL_KEY, 'document-requests', clientId ?? '', engagementId ?? ''],
    async () => (clientId ? api.documents.requests(clientId, scope) : []),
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
  const rows = docs.data?.items ?? [];
  return (
    <section className={card} aria-label="Documents" data-testid="tab-documents">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-heading">Payroll Documents</h2>
        <div className="flex gap-2">
          <button type="button" className={outlined} onClick={() => open('request')}>
            Request Documents
          </button>
          {clientId ? (
            <button type="button" className={outlined} onClick={() => open('upload')}>
              Upload Document
            </button>
          ) : null}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className={quiet}>
          {empty(
            docs.isPending,
            docs.isError,
            'No documents yet.',
            'Documents are not available right now.',
          )}
        </p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2 text-sm first:border-t-0"
              data-testid="payroll-document"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-heading">{d.fileName}</p>
                <p className="text-xs text-muted">
                  {d.service.title} · {sourceOf(d)} · {dayOf(d.createdAt)}
                </p>
                {d.requestId ? (
                  <p className="text-xs text-text">
                    For request:{' '}
                    <OriginLink
                      href={hrefOf(d.requestId)}
                      className="font-medium text-link hover:underline"
                    >
                      {titleOf.get(d.requestId) ?? 'Open the request'}
                    </OriginLink>
                  </p>
                ) : null}
              </div>
              <FileActions id={d.id} name={d.fileName} scanned={d.scanStatus === 'CLEAN'} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Where a document came from, in words (Review 2, UX02). */
function sourceOf(d: FirmDocument): string {
  if (d.uploadedBy?.byClient) return 'Uploaded by the client';
  if (d.uploadedBy) return `Uploaded by ${d.uploadedBy.name}`;
  return d.direction === 'CLIENT_TO_FIRM'
    ? 'From the client'
    : d.direction === 'FIRM_TO_CLIENT'
      ? 'Shared with the client'
      : 'Internal (staff only)';
}

/**
 * View (the document's page) and Download (a short-lived link) for one file. Download waits for a
 * clean scan, and says why while it does (Review 2, UX02 and B01).
 */
function FileActions({
  id,
  name,
  scanned = true,
}: {
  id: string;
  name: string;
  scanned?: boolean;
}) {
  // Review 2 (UX02): a link with the file's name, so the browser downloads it (a presigned
  // address downloads as before).
  const download = useApiMutation(async () => {
    const link = await api.documents.download(id);
    const a = document.createElement('a');
    a.href = link.url;
    a.download = name;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
  });
  return (
    // relative: the screen-reader name (absolute) stays inside the table's own sideways scroll;
    // without it the page itself scrolled sideways at 390 px (Payroll Review 3 dev run, Dec 12).
    <div className="relative flex shrink-0 flex-wrap items-center gap-2">
      <span className="sr-only">{name}</span>
      <OriginLink href={`/documents/${id}`} className={outlined} aria-label={`View ${name}`}>
        View
      </OriginLink>
      <button
        type="button"
        className={outlined}
        aria-label={`Download ${name}`}
        disabled={!scanned || download.isPending}
        title={scanned ? undefined : 'Available once the file has passed its virus scan.'}
        onClick={() => download.mutate()}
      >
        Download
      </button>
      {download.isError ? (
        <span role="alert" className="text-xs text-danger">
          The file could not be downloaded. Try again in a moment.
        </span>
      ) : null}
    </div>
  );
}

/** Tasks: the shared Tasks module, filtered to this client. */
export function TasksTab({
  clientId,
  engagementId,
  period,
}: {
  clientId: string | undefined;
  engagementId: string | undefined;
  /** F04: the client's current pay period, which Add Task fills in. */
  period: string | undefined;
}) {
  return (
    <section className={card} aria-label="Tasks" data-testid="tab-tasks">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-heading">Payroll Tasks</h2>
        {clientId ? (
          <OriginLink href={newTaskHref({ clientId, engagementId, period })} className={outlined}>
            <Plus aria-hidden weight="bold" className="size-4" /> Add Task
          </OriginLink>
        ) : null}
      </div>
      {clientId ? (
        <ServiceTasks
          clientId={clientId}
          engagementId={engagementId}
          period={period}
          pageSize={20}
          caption="Payroll tasks"
        />
      ) : (
        <p className={quiet}>Loading…</p>
      )}
    </section>
  );
}

const KIND_OPTIONS = [
  { value: 'OTHER', label: 'Note' },
  { value: 'PAYROLL_REVIEW', label: 'Payroll review' },
  { value: 'CLIENT_CALL', label: 'Client call' },
  { value: 'PROVIDER_ISSUE', label: 'Provider issue' },
  { value: 'NOTICE_FOLLOW_UP', label: 'Notice follow-up' },
  { value: 'DOCUMENT_FOLLOW_UP', label: 'Document follow-up' },
];

/** Notes: internal notes and logged activity. Never shown to the client. */
export function NotesTab({ id, notice }: { id: string; notice: Notice }) {
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState('OTHER');
  const [text, setText] = useState('');
  const acts = useApiQuery([...PAYROLL_KEY, 'activities', id, 'page', page], () =>
    api.payroll.activities(id, { page, pageSize: 10 }),
  );
  const send = useApiMutation(
    () => api.payroll.logActivity(id, { kind: kind as 'OTHER', summary: text.trim() }),
    { invalidate: [...PAYROLL_KEY] },
  );
  const rows = acts.data?.items ?? [];
  return (
    <section className={card} aria-label="Notes" data-testid="tab-notes">
      <form
        className="mb-4 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          send.mutate(undefined, {
            onSuccess: () => {
              setText('');
              notice('Note added.', 'success');
            },
            onError: (err) => notice(errorMessage(err, PAYROLL_ERRORS), 'error'),
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
          <Select
            label="Kind"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            options={KIND_OPTIONS}
          />
          <Textarea
            label="Internal note (never shown to the client)"
            value={text}
            rows={2}
            maxLength={1000}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={!text.trim() || send.isPending}>
          Add Note
        </Button>
      </form>
      {rows.length === 0 ? (
        <p className={quiet}>
          {empty(
            acts.isPending,
            acts.isError,
            'No notes or activity yet.',
            'Notes are not available right now.',
          )}
        </p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((a) => (
            <li key={a.id} className="border-t border-divider py-2 text-sm first:border-t-0">
              <p className="text-xs text-muted">
                {stamp(a.occurredAt)}
                {a.loggedBy ? ` · ${a.loggedBy.name}` : ''} ·{' '}
                {a.kind.charAt(0) + a.kind.slice(1).toLowerCase().replace(/_/g, ' ')}
              </p>
              <p className="text-heading">{a.summary}</p>
            </li>
          ))}
        </ul>
      )}
      {(acts.data?.total ?? 0) > page * 10 ? (
        <button type="button" className={`${subtle} mt-3`} onClick={() => setPage(page + 1)}>
          Show more
        </button>
      ) : null}
    </section>
  );
}

/** Communications: opens the shared Messages module on this client's conversations (SH5). */
export function CommunicationsTab({ clientId }: { clientId: string | undefined }) {
  return (
    <section className={card} aria-label="Communications" data-testid="tab-communications">
      <h2 className="mb-2 font-display text-lg font-bold text-heading">Communications</h2>
      <p className="mb-3 text-sm text-text">
        Messages with this client are kept in Messages, with their full history.
      </p>
      <OriginLink
        href={clientId ? `/messages?clientId=${clientId}&service=Payroll` : '/messages'}
        className={outlined}
      >
        <ChatCircleDots aria-hidden weight="fill" className="size-4" /> Open Messages
      </OriginLink>
    </section>
  );
}

/** Settings: the schedule, provider, staff and plan of this client's payroll service, and its change history. */
export function SettingsTab({ w, notice }: { w: PayrollClientWorkspace; notice: Notice }) {
  const team = useApiQuery([...PAYROLL_KEY, 'members'], () => api.team.list());
  const changes = useApiQuery([...PAYROLL_KEY, 'changes', w.id], () =>
    api.payroll.changes(w.id, { pageSize: 10 }),
  );
  const [f, setF] = useState({
    frequency: w.frequency ?? '',
    provider: w.provider?.key ?? '',
    assignee: w.assignedTo?.userId ?? '',
    industry: w.industry ?? '',
    next: '',
    plan: w.catalogServiceId ?? '',
  });
  const members = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  const save = useApiMutation(
    async () => {
      await api.payroll.updateClient(w.id, {
        ...(f.frequency ? { frequency: f.frequency as 'MONTHLY' } : {}),
        providerKey: f.provider || null,
        assignedUserId: f.assignee || null,
        industry: f.industry.trim() || null,
        ...(f.next ? { nextPayrollOn: f.next } : {}),
      });
      // SH9: the plan is saved by its Services & Pricing id.
      if ((w.catalogServiceId ?? '') !== f.plan)
        await api.payroll.setPlan(
          w.id,
          f.plan ? { catalogServiceId: f.plan } : { catalogServiceId: null, remove: true },
        );
    },
    { invalidate: [...PAYROLL_KEY] },
  );
  const resume = useApiMutation(() => api.payroll.resume(w.id), { invalidate: [...PAYROLL_KEY] });
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2" data-testid="tab-settings">
      <section className={card} aria-label="Client payroll settings">
        <h2 className="mb-3 font-display text-lg font-bold text-heading">Payroll Settings</h2>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
          <Select
            label="Payroll frequency"
            value={f.frequency}
            onChange={(e) => setF({ ...f, frequency: e.target.value })}
            options={[{ value: '', label: 'Not set' }, ...FREQUENCY_OPTIONS]}
          />
          <Select
            label="Payroll provider"
            value={f.provider}
            onChange={(e) => setF({ ...f, provider: e.target.value })}
            options={[{ value: '', label: 'Not connected' }, ...PROVIDER_OPTIONS]}
          />
          <Select
            label="Assigned staff"
            value={f.assignee}
            onChange={(e) => setF({ ...f, assignee: e.target.value })}
            options={[
              { value: '', label: 'Unassigned' },
              ...(w.assignedTo && !members.some((m) => m.user.id === w.assignedTo?.userId)
                ? [{ value: w.assignedTo.userId, label: w.assignedTo.name }]
                : []),
              ...members.map((m) => ({ value: m.user.id, label: m.user.name })),
            ]}
          />
          <Input
            label="Industry"
            value={f.industry}
            maxLength={100}
            onChange={(e) => setF({ ...f, industry: e.target.value })}
          />
          <CatalogPlanSelect
            kind="PAYROLL"
            savedName={w.plan}
            value={f.plan}
            onChange={(plan) => setF({ ...f, plan })}
          />
          <Input
            label="Next payroll date (override)"
            type="date"
            value={f.next}
            onChange={(e) => setF({ ...f, next: e.target.value })}
          />
          <div className="sm:col-span-2">
            <Button
              disabled={save.isPending}
              onClick={() =>
                save.mutate(undefined, {
                  onSuccess: () => notice('Settings saved.', 'success'),
                  onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
                })
              }
            >
              Save Settings
            </Button>
            <p className="mt-2 text-xs text-muted">
              Changing the frequency here updates Firmivra’s record. It does not change the
              provider’s own schedule.
            </p>
          </div>
        </form>
        {w.status === 'ON_HOLD' ? (
          <div className="mt-4 flex items-center gap-3 rounded-lg bg-warning-soft p-3 text-sm text-warning">
            This payroll service is on hold.
            <button
              type="button"
              className={subtle}
              onClick={() =>
                resume.mutate(undefined, {
                  onSuccess: () => notice('Payroll service resumed.', 'success'),
                })
              }
            >
              Resume
            </button>
          </div>
        ) : null}
      </section>
      {/* Review 3 Flow-N7: the client's payroll connection syncs completed payrolls by schedule or by hand. */}
      <section className={card} aria-label="Completed Payroll Sync" data-testid="completed-sync">
        <h2 className="mb-3 font-display text-lg font-bold text-heading">Completed Payroll Sync</h2>
        {w.provider?.connectionId ? (
          <AutoSyncToggle
            connectionId={w.provider.connectionId}
            provider={w.provider.label}
            on={w.provider.autoSync}
            scheduled={w.provider.autoSyncScheduled}
            syncable={w.provider.syncable}
            onNotice={notice}
          />
        ) : (
          <p className={quiet}>{syncBlockedReason(w.provider)}</p>
        )}
      </section>
      <section className={card} aria-label="Change history" data-testid="change-history">
        <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold text-heading">
          Change History
        </h2>
        {(changes.data?.items ?? []).length === 0 ? (
          <p className={quiet}>
            {empty(
              changes.isPending,
              changes.isError,
              'No changes yet.',
              'Change history is not available right now.',
            )}
          </p>
        ) : (
          <ul className="flex flex-col">
            {(changes.data?.items ?? []).map((c) => (
              <li key={c.id} className="border-t border-divider py-2 text-sm first:border-t-0">
                <p className="text-xs text-muted">
                  {stamp(c.changedAt)}
                  {c.changedBy ? ` · ${c.changedBy.name}` : ''}
                </p>
                <p className="text-heading">
                  {c.field}: {c.oldValue ?? '—'} → {c.newValue ?? '—'}
                </p>
                {c.reason ? <p className="text-xs text-text">Reason: {c.reason}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Every line of a run (pages of 100). */
async function allRunLines(runId: string): Promise<PayrollRunLine[]> {
  const lines: PayrollRunLine[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const list = await api.payroll.runLines(runId, { page, pageSize: 100 });
    lines.push(...list.items);
    if (lines.length >= list.total || list.items.length === 0) break;
  }
  return lines;
}

/**
 * Payroll Review 3 (Flow-N2): the run being prepared against the last completed regular run, before
 * the provider's final approval, with what to look at; or that no comparable run exists yet.
 */
function RunComparisonCard({ id }: { id: string }) {
  const runs = useApiQuery([...PAYROLL_KEY, 'compare', 'runs', id], () =>
    api.payroll.clientRuns(id, { pageSize: 100 }),
  );
  const { current, previous } = pickRuns(runs.data?.items ?? []);
  const compared = useApiQuery(
    [...PAYROLL_KEY, 'compare', current?.id ?? '', previous?.id ?? ''],
    async () =>
      current && previous
        ? compareRuns(await allRunLines(current.id), await allRunLines(previous.id))
        : null,
  );
  const c = compared.data;
  const flags = c
    ? [
        ...c.added.map((n) => `Added: ${n}`),
        ...c.removed.map((n) => `Removed: ${n}`),
        ...c.rates.map((r) => `Pay rate changed for ${r.name}: ${money(r.from)} to ${money(r.to)}`),
        ...c.bonuses.map((b) => `Bonus or other earnings for ${b.name}: ${money(b.cents)}`),
        ...c.hours.map((h) => `Unusual hours for ${h.name}: ${h.from} to ${h.to}`),
        ...(c.total.unusual && c.total.change !== null
          ? [
              `Total pay ${c.total.change > 0 ? 'up' : 'down'} ${Math.round(Math.abs(c.total.change) * 100)}%: ${money(c.total.from)} to ${money(c.total.to)}`,
            ]
          : []),
      ]
    : [];
  return (
    <section
      className={card}
      aria-label="Compared with the last completed run"
      data-testid="run-comparison"
    >
      <h2 className="mb-1 font-display text-lg font-bold text-heading">
        Compared with the last completed run
      </h2>
      {runs.isPending || compared.isPending ? (
        <p className={quiet}>Loading…</p>
      ) : !current ? (
        <p className={quiet}>No payroll run is being prepared right now.</p>
      ) : !previous ? (
        <p className={quiet} data-testid="no-comparable-run">
          No comparable run yet: this client has no completed regular run before{' '}
          {periodText(current.periodStart, current.periodEnd)}.
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">
            {periodText(current.periodStart, current.periodEnd)} ({RUN_STATUS_LABEL[current.status]}
            ) against {periodText(previous.periodStart, previous.periodEnd)} (Completed). Check
            these before{' '}
            {current.source === 'provider'
              ? 'the run is approved here'
              : "the provider's final approval"}
            .
          </p>
          {flags.length ? (
            <ul className="flex flex-col gap-1 text-sm text-heading" data-testid="comparison-flags">
              {flags.map((f) => (
                <li key={f} className="rounded-lg bg-warning-soft px-3 py-2">
                  {f}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-success" data-testid="comparison-same">
              Nothing unusual: the same workers, rates and hours, and a similar total.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** What Changed: the full change history of this payroll client — who changed what, when and why. */
export function ChangesTab({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const changes = useApiQuery([...PAYROLL_KEY, 'changes', id, page], () =>
    api.payroll.changes(id, { page, pageSize: 20 }),
  );
  const items = changes.data?.items ?? [];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <RunComparisonCard id={id} />
      <section className={card} aria-label="What Changed" data-testid="tab-changes">
        <h2 className="mb-4 font-display text-lg font-bold text-heading">Change history</h2>
        {items.length === 0 ? (
          <p className={quiet}>
            {empty(
              changes.isPending,
              changes.isError,
              'No changes yet.',
              'Change history is not available right now.',
            )}
          </p>
        ) : (
          <div className="relative">
            <Table
              rows={items}
              columns={[
                {
                  id: 'changedAt',
                  label: 'When',
                  cell: (c) => <span className="text-sm text-text">{stamp(c.changedAt)}</span>,
                },
                {
                  id: 'changedBy',
                  label: 'By',
                  cell: (c) => (
                    <span className="text-sm text-text">{c.changedBy?.name ?? '—'}</span>
                  ),
                },
                {
                  id: 'field',
                  label: 'Field',
                  cell: (c) => <span className="font-semibold text-link">{c.field}</span>,
                },
                {
                  id: 'oldValue',
                  label: 'Before',
                  cell: (c) => <span className="text-sm text-muted">{c.oldValue ?? '—'}</span>,
                },
                {
                  id: 'newValue',
                  label: 'After',
                  cell: (c) => (
                    <span className="font-semibold text-heading">{c.newValue ?? '—'}</span>
                  ),
                },
                {
                  id: 'reason',
                  label: 'Reason',
                  cell: (c) => <span className="text-sm text-text">{c.reason ?? '—'}</span>,
                },
              ]}
              rowKey={(c) => c.id}
              caption="Change history"
              dense
              noun="changes"
              pageSize={20}
              loading={changes.isPending}
              keepHeaderWhenEmpty
              emptyTitle={changes.isError ? 'Changes are not available' : 'No changes yet.'}
              emptyText={
                changes.isError
                  ? 'We could not load the changes. Try again in a moment.'
                  : 'No changes have been made to this payroll client yet.'
              }
              server={{
                page: changes.data?.page ?? 1,
                total: changes.data?.total ?? 0,
                hasNext: (changes.data?.page ?? 1) * 20 < (changes.data?.total ?? 0),
                hasPrevious: (changes.data?.page ?? 1) > 1,
                onNext: () => setPage(page + 1),
                onPrevious: () => setPage(Math.max(1, page - 1)),
                onPage: (n: number) => setPage(n),
                onSort: () => undefined,
              }}
            />
          </div>
        )}
      </section>
    </div>
  );
}
