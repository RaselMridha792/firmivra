import {
  AddPayrollClientRequest,
  AddPayrollReportRequest,
  CompletePayrollRunRequest,
  CreatePayrollRunRequest,
  CreatePayrollLocationRequest,
  CreatePayrollWorkerRequest,
  LogPayrollActivityRequest,
  parseInput,
  PayrollClientsQuery,
  type PayrollClient,
  type PayrollClientRow,
  type PayrollClientTab,
  type PayrollClientWorkspace,
  type PayrollIssue,
  type PayrollPeriodConfirmation,
  PayrollIssuesQuery,
  PayrollLinesQuery,
  PayrollListQuery,
  PayrollOverviewQuery,
  PayrollFilingsQuery,
  PayrollReportsQuery,
  PayrollRunsQuery,
  PayrollWorkersQuery,
  PayrollYearEndQuery,
  type PayrollReport,
  type PayrollRun,
  type PayrollWorker,
  type PayrollYearEnd,
  PayrollFrequencyRequest,
  PayrollAssignRequest,
  PayrollAutoSyncRequest,
  PayrollConnectionId,
  PayrollPlanRequest,
  PayrollReasonRequest,
  PayrollRemoveServiceRequest,
  PayrollStatusRequest,
  ReopenPayrollRunRequest,
  ResolvePayrollIssueRequest,
  SavePayrollLinesRequest,
  SavePayrollSettingsRequest,
  SavePayrollYearEndRequest,
  SubmitPayrollRunRequest,
  UpdatePayrollClientRequest,
  UpdatePayrollLocationRequest,
  UpdatePayrollRunRequest,
  UpdatePayrollWorkerRequest,
  type PayrollLocation,
  PAYROLL_YEAR_END_STEPS,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import {
  type Options,
  type Rec,
  type Run,
  connectionIdOf,
  copy,
  DRAFT_REPORT,
  daysBetween,
  fail,
  figuresOf,
  iso,
  linesFor,
  memberOf,
  NO_CONNECTOR,
  nowIso,
  periodAt,
  PROVIDERS,
  providerRef,
  rowOf,
  seedStore,
  today,
  uuid,
} from './payroll-base';
import { mockMe } from './appointments';
import { createPayrollProviderMock } from './payroll-provider';
import { saveMockLeadTimes } from './lead-times';
import { catalogPlanRef } from './services-pricing';

/**
 * Mock data for `api.payroll` (R39 contract, Payroll). It checks input with the contract's schemas
 * and answers its codes: ALREADY_PAYROLL_CLIENT, NO_PAYROLL_SERVICE, PROVIDER_NOT_CONNECTED,
 * FREQUENCY_REQUIRED, RUN_EXISTS, RUN_STATE, RUN_BLOCKED, RUN_EMPTY, CLIENT_STATE,
 * NOT_THIS_CLIENTS, DUPLICATE. Figures are only what the lines support, never estimated. STAFF
 * cannot approve, reopen or remove a service (403). `empty: true`
 * (NEXT_PUBLIC_API_MOCK_EMPTY=payroll) starts with no payroll clients.
 */
const OPEN_RUN = [
  'DRAFT',
  'IN_PROGRESS',
  'READY_FOR_REVIEW',
  'APPROVED',
  'SUBMITTED',
  'PROCESSING',
  'NEEDS_ATTENTION',
];
const EDITABLE = ['NOT_STARTED', 'DRAFT', 'IN_PROGRESS', 'NEEDS_ATTENTION'];
// The clients the Clients mock offers (mocks/clients.ts): only a business has a payroll service.
const POOL = [
  {
    id: '0199b6a1-0000-7000-8000-000000000001',
    displayName: 'Jamie Sample',
    clientNumber: 1001,
    accountType: 'INDIVIDUAL' as const,
  },
  {
    id: '0199b6a1-0000-7000-8000-000000000002',
    displayName: 'Acme Widgets LLC (fake)',
    clientNumber: 1002,
    accountType: 'BUSINESS' as const,
  },
  {
    id: '0199b6a1-0000-7000-8000-000000000003',
    displayName: 'Riley Example',
    clientNumber: 1003,
    accountType: 'INDIVIDUAL' as const,
  },
];
const page = <T>(rows: T[], q: { page?: number; pageSize?: number }) => {
  const size = q.pageSize ?? 20;
  const at = q.page ?? 1;
  return {
    items: rows.slice((at - 1) * size, at * size),
    total: rows.length,
    page: at,
    pageSize: size,
  };
};
const pct = (now: number | null, before: number | null) =>
  now === null || before === null || before === 0
    ? null
    : Math.round(((now - before) / before) * 1000) / 10;

export function createPayrollMock({
  role = 'OWNER',
  empty = false,
  documentName,
  files,
}: Options = {}): PayrollClient {
  const store = seedStore(empty);
  const id = (block: string) => uuid(block, store.next++);
  const run = async <T>(work: () => T): Promise<T> => {
    await mockDelay();
    return copy(work());
  };
  // F01/B03 and F09/B02/B03: what the provider sends, Match Worker and Compare with Provider.
  const provider = createPayrollProviderMock(store, role, run);
  const elevated = () => {
    if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'This action is not permitted');
  };
  const rec = (clientId: string) => {
    const r = store.clients.find((c) => c.id === clientId);
    if (!r) throw fail(404, 'NOT_FOUND', 'That payroll client was not found.');
    return r;
  };
  // Flow-N3: a run's pay-period confirmation, as the API keeps it (one per run, answered once).
  const confirmations = new Map<string, PayrollPeriodConfirmation>();
  const runOf = (runId: string) => {
    for (const c of store.clients) {
      const r = c.runs.find((x) => x.id === runId);
      if (r) return { rec: c, run: r };
    }
    throw fail(404, 'NOT_FOUND', 'That payroll run was not found.');
  };
  const log = (
    r: Rec,
    field: string,
    oldValue: string | null,
    newValue: string | null,
    reason: string | null = null,
  ) =>
    r.changes.unshift({
      id: id('9a20'),
      field,
      oldValue,
      newValue,
      reason,
      changedBy: mockMe,
      changedAt: nowIso(),
    });

  // Flow-N4: a worker's location is one of this employer's open locations, as the API.
  const locationRef = (r: Rec, locationId: string | null): PayrollWorker['location'] => {
    if (!locationId) return null;
    const l = (r.locations ?? []).find((x) => x.id === locationId && !x.archivedAt);
    if (!l)
      throw fail(409, 'NOT_THIS_CLIENTS', 'The location does not belong to this payroll client');
    return { id: l.id, name: l.name, state: l.state };
  };
  const openNamed = (r: Rec, name: string, except?: string) =>
    (r.locations ?? []).some(
      (l) =>
        !l.archivedAt &&
        l.id !== except &&
        l.name.trim().toLowerCase() === name.trim().toLowerCase(),
    );

  const nextRunOf = (r: Rec) =>
    r.runs
      .filter((x) => x.status !== 'COMPLETED')
      .sort((a, b) => a.payDate.localeCompare(b.payDate))[0];
  const schedule = (r: Rec) => {
    if (r.nextPayrollOverride) return { on: r.nextPayrollOverride, source: 'schedule' as const };
    const n = nextRunOf(r);
    if (r.providerKey && n) return { on: n.payDate, source: 'provider' as const };
    if (r.frequency)
      return { on: periodAt(r.frequency, today(), 0).pay, source: 'schedule' as const };
    return { on: null, source: null };
  };
  // F01, as the API: a provider is the firm's to authorize (Integrations), whatever its clients
  // synced.
  const authorized = (key: string | null) =>
    key !== null && store.authorizedProviders.includes(key);
  // Flow-N7, as the API: connected and a connector syncs it (Gusto has none, as on dev).
  const syncable = (key: string | null) => authorized(key) && !NO_CONNECTOR.includes(key!);
  // Flow-N7, as the API: the live connection and its "Auto-sync Completed Payrolls".
  const connectionOf = (key: string | null) =>
    key && authorized(key) ? connectionIdOf(key) : null;
  const autoSyncOf = (key: string | null) => authorized(key) && store.autoSync[key!] === true;
  // Flow-N7, as the API: scheduled only when it can sync and a first sync has run.
  const autoSyncScheduledOf = (key: string | null) =>
    autoSyncOf(key) &&
    syncable(key) &&
    store.clients.some((c) => c.providerKey === key && c.lastSyncedAt !== null);
  const providerOf = (r: Rec) => {
    const ref = providerRef(r.providerKey);
    return (
      ref && {
        ...ref,
        connected: authorized(r.providerKey),
        syncable: syncable(r.providerKey),
        connectionId: connectionOf(r.providerKey),
        autoSync: autoSyncOf(r.providerKey),
        autoSyncScheduled: autoSyncScheduledOf(r.providerKey),
      }
    );
  };
  const syncOf = (r: Rec): PayrollClientRow['syncStatus'] => {
    if (!r.providerKey) return 'NOT_CONNECTED';
    if (!r.lastSyncedAt) return 'NEVER';
    return Date.now() - Date.parse(r.lastSyncedAt) > store.settings.staleAfterHours * 3_600_000
      ? 'STALE'
      : 'SYNCED';
  };
  const reevaluate = (r: Rec) => {
    if (r.status === 'ON_HOLD' || r.status === 'ARCHIVED') return;
    const open = r.runs.filter((x) => OPEN_RUN.includes(x.status));
    r.status = !r.providerKey
      ? 'NOT_STARTED'
      : open.some((x) => x.status === 'NEEDS_ATTENTION')
        ? 'ACTION_REQUIRED'
        : open.some((x) => x.payDate < today() && !['SUBMITTED', 'PROCESSING'].includes(x.status))
          ? 'PAST_DUE'
          : open.length
            ? 'PROCESSING'
            : 'ON_TRACK';
  };
  // Payroll Review 3 Flow-N1, as the API: a client needs attention when Action Required or Past
  // Due, or a run of it needs attention (never On Hold or Archived).
  const needsAttention = (r: Rec) =>
    r.status !== 'ON_HOLD' &&
    r.status !== 'ARCHIVED' &&
    (r.status === 'ACTION_REQUIRED' ||
      r.status === 'PAST_DUE' ||
      r.runs.some((x) => x.status === 'NEEDS_ATTENTION'));
  const nextActionOf = (r: Rec): string | null => {
    if (!needsAttention(r)) return null;
    if (r.status === 'PAST_DUE') return 'Pay date passed: confirm a new pay date';
    const open = r.runs
      .filter((x) => x.status !== 'COMPLETED')
      .sort((a, b) => a.payDate.localeCompare(b.payDate));
    const run = open.find((x) => x.status === 'NEEDS_ATTENTION') ?? open[0];
    switch (run?.status) {
      case undefined:
        return 'Start this pay period’s run';
      case 'NEEDS_ATTENTION':
        return 'Resolve the run’s issues';
      case 'READY_FOR_REVIEW':
        return 'Review and approve the run';
      case 'APPROVED':
        return 'Submit the run to the provider';
      case 'SUBMITTED':
      case 'PROCESSING':
        return 'Confirm the provider processed the run';
      default:
        return 'Finish the run and mark it ready for review';
    }
  };
  const cutoffOf = (payDate: string | null) =>
    payDate
      ? new Date(Date.parse(`${payDate}T00:00:00Z`) - store.settings.submitDaysBefore * 86_400_000)
          .toISOString()
          .slice(0, 10)
      : null;
  const employees = (r: Rec) =>
    r.workers.filter((w) => w.workerType !== 'CONTRACTOR' && w.status !== 'INACTIVE').length;
  const rowOfClient = (r: Rec): PayrollClientRow => {
    const s = schedule(r);
    return {
      id: r.id,
      client: r.client,
      engagementId: r.engagementId,
      provider: providerOf(r),
      frequency: r.frequency,
      employeeCount: employees(r),
      status: r.status,
      nextPayrollOn: s.on,
      nextPayrollSource: s.source,
      lastRunOn:
        r.runs
          .filter((x) => x.status === 'COMPLETED')
          .map((x) => x.payDate)
          .sort()
          .pop() ?? null,
      syncStatus: syncOf(r),
      lastSyncedAt: r.lastSyncedAt,
      assignedTo: r.assignedTo,
      responsible: r.assignedTo ?? store.settings.defaultAssignee,
      nextAction: nextActionOf(r),
      cutoff: cutoffOf(s.on),
      cutoffSource: s.on ? 'FIRM' : null,
    };
  };
  const active = () => store.clients.filter((r) => r.status !== 'ARCHIVED');
  const tabOf = (r: Rec, tab: PayrollClientTab) => {
    const row = rowOfClient(r);
    if (tab === 'ALL') return true;
    if (tab === 'NEEDS_ATTENTION') return needsAttention(r);
    if (tab === 'UPCOMING')
      return (
        row.nextPayrollOn !== null &&
        daysBetween(today(), row.nextPayrollOn) <= 14 &&
        daysBetween(today(), row.nextPayrollOn) >= 0
      );
    return r.status === tab;
  };
  const figuresOfLatest = (r: Rec) => {
    const done = r.runs
      .filter((x) => x.status === 'COMPLETED')
      .sort((a, b) => a.payDate.localeCompare(b.payDate));
    const last = done[done.length - 1];
    const prev = done[done.length - 2];
    return { last, prev };
  };
  const workspace = (r: Rec): PayrollClientWorkspace => {
    const s = schedule(r);
    const { last, prev } = figuresOfLatest(r);
    const current = r.runs.find((x) => OPEN_RUN.includes(x.status)) ?? null;
    const f = last ? figuresOf(last) : null;
    const pf = prev ? figuresOf(prev) : null;
    const upcoming = r.runs
      .filter((x) => x.status !== 'COMPLETED')
      .sort((a, b) => a.payDate.localeCompare(b.payDate))
      .slice(0, 4);
    const w = r.workers.filter((x) => x.status !== 'INACTIVE');
    return {
      id: r.id,
      mode: store.settings.mode,
      client: r.client,
      catalogServiceId: r.catalogServiceId ?? null,
      engagementId: r.engagementId,
      plan: r.plan,
      status: r.status,
      frequency: r.frequency,
      industry: r.industry,
      provider: providerOf(r),
      serviceSince: r.serviceSince,
      nextPayrollOn: s.on,
      nextPayrollSource: s.source,
      lastRunOn: last?.payDate ?? null,
      lastSyncedAt: r.lastSyncedAt,
      lastSyncAttemptAt: r.lastSyncAttemptAt,
      syncStatus: syncOf(r),
      assignedTo: r.assignedTo,
      pausedAt: r.pausedAt,
      archivedAt: r.archivedAt,
      employeeCount: employees(r),
      employeeCountAt: r.lastSyncedAt,
      workers: {
        fullTime: w.filter((x) => x.workerType === 'FULL_TIME').length,
        partTime: w.filter((x) => x.workerType === 'PART_TIME').length,
        contractors: w.filter((x) => x.workerType === 'CONTRACTOR').length,
        onLeave: w.filter((x) => x.status === 'ON_LEAVE').length,
      },
      currentRun: current ? rowOf(r, current) : null,
      latestRun:
        last && f
          ? {
              run: rowOf(r, last),
              figures: f,
              changeVsPrevious: {
                grossPercent: pct(f.grossCents, pf?.grossCents ?? null),
                taxesPercent: pct(
                  (f.employeeTaxesCents ?? 0) + (f.employerTaxesCents ?? 0),
                  pf ? (pf.employeeTaxesCents ?? 0) + (pf.employerTaxesCents ?? 0) : null,
                ),
                netPercent: pct(f.netCents, pf?.netCents ?? null),
              },
            }
          : null,
      upcomingRuns: upcoming.map((x) => rowOf(r, x)),
      recentWorkers: [...r.workers]
        .sort((a, b) => (b.lastChangeAt ?? '').localeCompare(a.lastChangeAt ?? ''))
        .slice(0, 5),
      openRunIssues: current
        ? current.issues.filter((i) => !i.resolvedAt && i.severity !== 'INFO').length
        : 0,
      createdAt: r.createdAt,
    };
  };
  const runView = (r: Rec, x: Run): PayrollRun => {
    const f = figuresOf(x);
    const blocked = x.issues.some((i) => !i.resolvedAt && i.severity === 'ERROR');
    void blocked;
    const edit = EDITABLE.includes(x.status);
    return {
      id: x.id,
      payrollClientId: r.id,
      client: r.client,
      provider: providerOf(r),
      periodStart: x.periodStart,
      periodEnd: x.periodEnd,
      payDate: x.payDate,
      frequency: x.frequency,
      status: x.status,
      step: x.step,
      includeContractors: x.includeContractors,
      source: x.source ?? 'manual',
      providerStatus: x.providerStatus,
      providerConfirmation: x.providerConfirmation,
      figures: f,
      lineCounts: {
        total: x.lines.length,
        ready: x.lines.filter((l) => l.status === 'READY').length,
        warning: x.lines.filter((l) => l.status === 'WARNING').length,
        error: x.lines.filter((l) => l.status === 'ERROR').length,
        pendingChange: x.lines.filter((l) => l.status === 'PENDING_CHANGE').length,
        excluded: x.lines.filter((l) => l.status === 'EXCLUDED').length,
      },
      issueCounts: {
        info: x.issues.filter((i) => !i.resolvedAt && i.severity === 'INFO').length,
        warning: x.issues.filter((i) => !i.resolvedAt && i.severity === 'WARNING').length,
        error: x.issues.filter((i) => !i.resolvedAt && i.severity === 'ERROR').length,
      },
      preparedBy: x.preparedBy,
      readyAt: x.readyAt,
      approvedAt: x.approvedAt,
      approvedBy: x.approvedBy,
      submittedAt: x.submittedAt,
      submittedBy: x.submittedBy,
      reopenedAt: x.reopenedAt,
      reopenReason: x.reopenReason,
      completedAt: x.completedAt,
      actions: {
        canEdit: edit,
        canMarkReady: edit && x.status !== 'NOT_STARTED',
        canApprove: x.status === 'READY_FOR_REVIEW' && role !== 'STAFF',
        canSubmit: x.status === 'APPROVED' && role !== 'STAFF',
        canReopen:
          ['READY_FOR_REVIEW', 'APPROVED', 'SUBMITTED', 'NEEDS_ATTENTION'].includes(x.status) &&
          role !== 'STAFF',
      },
      recentRuns: r.runs
        .filter((y) => y.status === 'COMPLETED')
        .sort((a, b) => b.payDate.localeCompare(a.payDate))
        .slice(0, 3)
        .map((y) => rowOf(r, y)),
      createdAt: x.createdAt,
      updatedAt: x.updatedAt,
    };
  };
  const touch = (r: Rec, x: Run) => {
    x.updatedAt = nowIso();
    reevaluate(r);
    return runView(r, x);
  };
  const needEdit = (x: Run) => {
    if (!EDITABLE.includes(x.status)) {
      throw fail(409, 'RUN_STATE', 'This run is no longer being prepared. Reopen it first.');
    }
  };
  /** The checks a run goes through before review: blocking errors, warnings and notes. */
  const regenerate = (r: Rec, x: Run) => {
    const keep = new Map(x.issues.map((i) => [`${i.code}|${i.workerId ?? ''}`, i]));
    const next: PayrollIssue[] = [];
    const add = (
      severity: PayrollIssue['severity'],
      code: string,
      message: string,
      workerId: string | null,
      name: string | null,
    ) => {
      const old = keep.get(`${code}|${workerId ?? ''}`);
      next.push({
        id: old?.id ?? id('9a30'),
        severity,
        code,
        message,
        workerId,
        workerName: name,
        resolvedAt: old?.resolvedAt ?? null,
        resolvedBy: old?.resolvedBy ?? null,
        createdAt: old?.createdAt ?? nowIso(),
      });
    };
    for (const l of x.lines) {
      const w = r.workers.find((y) => y.id === l.worker.id);
      if (l.status === 'EXCLUDED') continue;
      if (w && w.directDepositReady === false) {
        add(
          'ERROR',
          'BANK_NOT_VALIDATED',
          `${l.worker.displayName}: the bank account is not validated.`,
          w.id,
          l.worker.displayName,
        );
      }
      if (l.overtimePayCents > 0) {
        add(
          'WARNING',
          'OVERTIME_REVIEW',
          `${l.worker.displayName} has overtime hours. Review for accuracy.`,
          l.worker.id,
          l.worker.displayName,
        );
      }
      if (w?.status === 'PENDING_SETUP' || l.status === 'PENDING_CHANGE') {
        add(
          'INFO',
          'NEW_HIRE_PENDING',
          `${l.worker.displayName} is a new hire pending approval.`,
          l.worker.id,
          l.worker.displayName,
        );
      }
      if (l.hours > 200) {
        add(
          'ERROR',
          'INVALID_HOURS',
          `${l.worker.displayName}: ${l.hours} hours is not valid for one period.`,
          l.worker.id,
          l.worker.displayName,
        );
      }
    }
    x.issues = next;
    for (const l of x.lines) {
      const hit = next.find((i) => i.workerId === l.worker.id && !i.resolvedAt);
      if (l.status !== 'EXCLUDED' && l.status !== 'PENDING_CHANGE' && l.status !== 'ERROR') {
        l.status =
          hit?.severity === 'ERROR' ? 'ERROR' : hit?.severity === 'WARNING' ? 'WARNING' : 'READY';
      }
    }
  };
  const lineList = (x: Run, query: ReturnType<typeof PayrollLinesQuery.parse>) => {
    const term = query.search?.toLowerCase();
    const tabOfLine = (t: string, l: Run['lines'][number]) =>
      t === 'ALL' ||
      (t === 'FULL_TIME' && l.worker.workerType === 'FULL_TIME') ||
      (t === 'PART_TIME' && l.worker.workerType === 'PART_TIME') ||
      (t === 'CONTRACTORS' && l.worker.workerType === 'CONTRACTOR') ||
      (t === 'ON_LEAVE' && l.worker.status === 'ON_LEAVE');
    const rows = x.lines.filter(
      (l) =>
        tabOfLine(query.tab, l) &&
        (!query.status || l.status === query.status) &&
        (!term || l.worker.displayName.toLowerCase().includes(term)),
    );
    const count = (t: string) => x.lines.filter((l) => tabOfLine(t, l)).length;
    return {
      ...page(rows, query),
      tabCounts: {
        ALL: count('ALL'),
        FULL_TIME: count('FULL_TIME'),
        PART_TIME: count('PART_TIME'),
        ON_LEAVE: count('ON_LEAVE'),
        CONTRACTORS: count('CONTRACTORS'),
      },
    };
  };

  return {
    overview: (q = {}) =>
      run(() => {
        const query = parseInput(PayrollOverviewQuery, q);
        const t = new Date(`${today()}T12:00:00Z`);
        const y = t.getUTCFullYear();
        const m = t.getUTCMonth();
        const day = (yy: number, mm: number, d: number) => iso(Date.UTC(yy, mm, d, 12));
        const q0 = Math.floor(m / 3) * 3;
        const range = {
          THIS_MONTH: [day(y, m, 1), day(y, m + 1, 0), day(y, m - 1, 1), day(y, m, 0)],
          LAST_MONTH: [day(y, m - 1, 1), day(y, m, 0), day(y, m - 2, 1), day(y, m - 1, 0)],
          THIS_QUARTER: [day(y, q0, 1), day(y, q0 + 3, 0), day(y, q0 - 3, 1), day(y, q0, 0)],
          THIS_YEAR: [day(y, 0, 1), day(y, 11, 31), day(y - 1, 0, 1), day(y - 1, 11, 31)],
        }[query.period];
        const [from, to, pFrom, pTo] = range as [string, string, string, string];
        const clients = active();
        const done = (a: string, b: string) =>
          clients.flatMap((c) =>
            c.runs
              .filter((r) => r.status === 'COMPLETED' && r.payDate >= a && r.payDate <= b)
              .map((r) => ({ c, r })),
          );
        const cur = done(from, to);
        const prev = done(pFrom, pTo);
        const sum = (list: typeof cur, f: (x: Run) => number | null) =>
          list.reduce((n, { r }) => n + (f(r) ?? 0), 0);
        const kpi = (value: number, previous: number | null) => ({
          value,
          previous,
          changePercent:
            previous && previous > 0 ? Math.round(((value - previous) / previous) * 100) : null,
        });
        const gross = (r: Run) => figuresOf(r).grossCents;
        const attention = (cs: Rec[]) => cs.filter(needsAttention).length;
        const total = clients.filter((c) => c.status !== 'ON_HOLD');
        const byStatus = [
          'ON_TRACK',
          'PROCESSING',
          'ACTION_REQUIRED',
          'PAST_DUE',
          'NOT_STARTED',
        ] as const;
        const months = new Map<string, { gross: number; taxes: number }>();
        for (const c of clients) {
          for (const r of c.runs.filter((x) => x.status === 'COMPLETED')) {
            const f = figuresOf(r);
            const k = r.payDate.slice(0, 7);
            const v = months.get(k) ?? { gross: 0, taxes: 0 };
            v.gross += f.grossCents ?? 0;
            v.taxes += (f.employeeTaxesCents ?? 0) + (f.deductionsCents ?? 0);
            months.set(k, v);
          }
        }
        const providers = new Map<string | null, { gross: number; clients: number }>();
        for (const c of clients) {
          const v = providers.get(c.providerKey) ?? { gross: 0, clients: 0 };
          v.clients += 1;
          v.gross += c.runs
            .filter((r) => r.status === 'COMPLETED' && r.payDate >= from && r.payDate <= to)
            .reduce((n, r) => n + (gross(r) ?? 0), 0);
          providers.set(c.providerKey, v);
        }
        const grossTotal = [...providers.values()].reduce((n, v) => n + v.gross, 0);
        const upcoming = clients
          .filter((c) => c.status !== 'ON_HOLD' && c.providerKey)
          .map((c) => ({ c, s: schedule(c) }))
          .filter(
            (x): x is { c: Rec; s: { on: string; source: 'provider' | 'schedule' } } =>
              // Review 3: only future payroll dates, on the same rule as the Upcoming tab.
              // A past-due run's pay date is still in the past, so Jordan Services and any
              // other past-due record must not appear in the upcoming card or list.
              x.s.on !== null &&
              daysBetween(today(), x.s.on) >= 0 &&
              daysBetween(today(), x.s.on) <= 14,
          )
          .sort((a, b) => a.s.on.localeCompare(b.s.on))
          .slice(0, 5);
        return {
          mode: store.settings.mode,
          period: { key: query.period, from, to },
          kpis: {
            activeClients: kpi(total.length, null),
            totalProcessedCents: kpi(sum(cur, gross), prev.length ? sum(prev, gross) : null),
            totalEmployees: kpi(
              clients.reduce((n, c) => n + employees(c), 0),
              null,
            ),
            runs: kpi(cur.length, prev.length || null),
            needAttention: kpi(attention(clients), null),
          },
          statusBreakdown: {
            total: total.length,
            items: byStatus.map((status) => ({
              status,
              count: total.filter((c) => c.status === status).length,
            })),
          },
          volume: [...months]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([month, v]) => ({
              month,
              grossCents: v.gross,
              taxesAndDeductionsCents: v.taxes,
            })),
          byProvider: {
            totalCents: grossTotal,
            items: [...providers]
              .filter(([, v]) => v.gross > 0)
              .map(([key, v]) => ({
                key,
                label: key ? (PROVIDERS[key] ?? key) : 'Not connected',
                grossCents: v.gross,
                sharePercent: grossTotal ? Math.round((v.gross / grossTotal) * 100) : 0,
              })),
          },
          // Review 2 (F01), as the API: chosen for a client is not authorized. The mock has no
          // Integrations connection, so a provider counts as authorized once data came from it.
          providers: [...providers].map(([key, v]) => ({
            key,
            label: key ? (PROVIDERS[key] ?? key) : 'Not connected',
            clientCount: v.clients,
            connected: authorized(key),
            syncable: syncable(key),
            connectionId: connectionOf(key),
            autoSync: autoSyncOf(key),
            autoSyncScheduled: autoSyncScheduledOf(key),
            // F01: the newest sync of the provider's clients.
            lastSyncedAt: authorized(key)
              ? (clients
                  .filter((c) => c.providerKey === key && c.lastSyncedAt)
                  .map((c) => c.lastSyncedAt!)
                  .sort()
                  .at(-1) ?? null)
              : null,
          })),
          upcomingRuns: upcoming.map(({ c, s }) => ({
            payrollClientId: c.id,
            clientName: c.client.displayName,
            frequency: c.frequency,
            nextPayrollOn: s.on,
          })),
        };
      }),
    clients: (q = {}) =>
      run(() => {
        const query = parseInput(PayrollClientsQuery, q);
        const term = query.search?.toLowerCase();
        const base = active().filter(
          (c) =>
            (!query.clientType || c.client.accountType === query.clientType) &&
            (!query.providerKey || c.providerKey === query.providerKey) &&
            (!query.frequency || c.frequency === query.frequency) &&
            (!query.status || c.status === query.status) &&
            (!query.assignedUserId || c.assignedTo?.userId === query.assignedUserId) &&
            (!query.syncStatus || syncOf(c) === query.syncStatus) &&
            (!term || c.client.displayName.toLowerCase().includes(term)) &&
            (!query.nextFrom || (schedule(c).on ?? '') >= query.nextFrom) &&
            (!query.nextTo || (schedule(c).on ?? '9999') <= query.nextTo),
        );
        const rows = base.filter((c) => tabOf(c, query.tab)).map(rowOfClient);
        const key = {
          clientName: (r: PayrollClientRow) => r.client.displayName,
          provider: (r: PayrollClientRow) => r.provider?.label ?? '',
          frequency: (r: PayrollClientRow) => r.frequency ?? '',
          employees: (r: PayrollClientRow) => r.employeeCount ?? 0,
          status: (r: PayrollClientRow) => r.status,
          nextPayrollOn: (r: PayrollClientRow) => r.nextPayrollOn ?? '9999',
          lastRunOn: (r: PayrollClientRow) => r.lastRunOn ?? '',
          cutoff: (r: PayrollClientRow) => r.cutoff ?? '9999',
        }[query.sort ?? (query.tab === 'NEEDS_ATTENTION' ? 'cutoff' : 'clientName')];
        rows.sort((a, b) => {
          const x = key(a);
          const y = key(b);
          const c = x < y ? -1 : x > y ? 1 : 0;
          return query.direction === 'desc' ? -c : c;
        });
        const tabs: PayrollClientTab[] = [
          'ALL',
          'ON_TRACK',
          'PROCESSING',
          'ACTION_REQUIRED',
          'PAST_DUE',
          'NOT_STARTED',
          'UPCOMING',
          'NEEDS_ATTENTION',
        ];
        return {
          ...page(rows, query),
          tabCounts: Object.fromEntries(
            tabs.map((t) => [t, base.filter((c) => tabOf(c, t)).length]),
          ) as Record<PayrollClientTab, number>,
        };
      }),
    addClient: (body) =>
      run(() => {
        const input = parseInput(AddPayrollClientRequest, body);
        const known =
          POOL.find((c) => c.id === input.clientId) ??
          store.clients.find((c) => c.client.id === input.clientId)?.client;
        if (!known) throw fail(404, 'NOT_FOUND', 'That client was not found.');
        if (store.clients.some((c) => c.client.id === known.id)) {
          throw fail(409, 'ALREADY_PAYROLL_CLIENT', 'This client already has payroll.');
        }
        if (known.accountType === 'INDIVIDUAL') {
          throw fail(409, 'NO_PAYROLL_SERVICE', 'Add a payroll service to this client first.');
        }
        if (input.providerKey && !PROVIDERS[input.providerKey]) {
          throw fail(409, 'PROVIDER_NOT_CONNECTED', 'That provider is not connected.');
        }
        const r: Rec = {
          id: id('9c00'),
          client: known,
          engagementId: id('1e00'),
          plan: null,
          status: input.providerKey ? 'ON_TRACK' : 'NOT_STARTED',
          frequency: input.frequency ?? null,
          industry: input.industry ?? null,
          providerKey: input.providerKey ?? null,
          serviceSince: input.serviceSince ?? today(),
          nextPayrollOverride: null,
          lastSyncedAt: null,
          lastSyncAttemptAt: null,
          assignedTo: memberOf(input.assignedUserId ?? store.settings.defaultAssignee?.userId),
          pausedAt: null,
          archivedAt: null,
          workers: [],
          runs: [],
          filings: [],
          reports: [],
          activities: [],
          changes: [],
          yearEnd: {},
          createdAt: nowIso(),
        };
        store.clients.unshift(r);
        return workspace(r);
      }),
    getClient: (clientId) => run(() => workspace(rec(clientId))),
    updateClient: (clientId, body) =>
      run(() => {
        const input = parseInput(UpdatePayrollClientRequest, body);
        const r = rec(clientId);
        if (input.providerKey !== undefined) {
          if (input.providerKey && !PROVIDERS[input.providerKey]) {
            throw fail(409, 'PROVIDER_NOT_CONNECTED', 'That provider is not connected.');
          }
          log(r, 'provider', r.providerKey, input.providerKey);
          r.providerKey = input.providerKey;
        }
        if (input.frequency !== undefined) {
          log(r, 'frequency', r.frequency, input.frequency);
          r.frequency = input.frequency;
        }
        if (input.industry !== undefined) r.industry = input.industry;
        if (input.assignedUserId !== undefined) r.assignedTo = memberOf(input.assignedUserId);
        if (input.nextPayrollOn !== undefined) r.nextPayrollOverride = input.nextPayrollOn;
        reevaluate(r);
        return workspace(r);
      }),
    setStatus: (clientId, body) =>
      run(() => {
        const input = parseInput(PayrollStatusRequest, body);
        const r = rec(clientId);
        if (r.status === 'ON_HOLD' || r.status === 'ARCHIVED') {
          throw fail(409, 'CLIENT_STATE', 'Resume the service before changing its status.');
        }
        log(r, 'status', r.status, input.status, input.reason ?? null);
        r.status = input.status;
        return workspace(r);
      }),
    pause: (clientId, body = {}) =>
      run(() => {
        const input = parseInput(PayrollReasonRequest, body);
        const r = rec(clientId);
        if (r.status === 'ON_HOLD' || r.status === 'ARCHIVED') {
          throw fail(409, 'CLIENT_STATE', 'This payroll service is already paused or archived.');
        }
        log(r, 'status', r.status, 'ON_HOLD', input.reason ?? null);
        r.status = 'ON_HOLD';
        r.pausedAt = nowIso();
        return workspace(r);
      }),
    resume: (clientId) =>
      run(() => {
        const r = rec(clientId);
        if (r.status !== 'ON_HOLD')
          throw fail(409, 'CLIENT_STATE', 'Only a paused service can be resumed.');
        r.status = 'ON_TRACK';
        r.pausedAt = null;
        reevaluate(r);
        log(r, 'status', 'ON_HOLD', r.status);
        return workspace(r);
      }),
    archive: (clientId, body = {}) =>
      run(() => {
        const input = parseInput(PayrollReasonRequest, body);
        const r = rec(clientId);
        if (r.status === 'ARCHIVED')
          throw fail(409, 'CLIENT_STATE', 'This payroll client is already archived.');
        log(r, 'status', r.status, 'ARCHIVED', input.reason ?? null);
        r.status = 'ARCHIVED';
        r.archivedAt = nowIso();
        return workspace(r);
      }),
    removeService: (clientId, body) =>
      run(() => {
        elevated();
        const input = parseInput(PayrollRemoveServiceRequest, body);
        const r = rec(clientId);
        log(r, 'service', 'payroll', null, input.reason);
        const view = workspace(r);
        store.clients = store.clients.filter((c) => c.id !== r.id);
        return view;
      }),
    assign: (clientId, body) =>
      run(() => {
        const input = parseInput(PayrollAssignRequest, body);
        const r = rec(clientId);
        log(
          r,
          'assignedTo',
          r.assignedTo?.name ?? null,
          memberOf(input.assignedUserId)?.name ?? null,
        );
        r.assignedTo = memberOf(input.assignedUserId);
        return workspace(r);
      }),
    setFrequency: (clientId, body) =>
      run(() => {
        const input = parseInput(PayrollFrequencyRequest, body);
        const r = rec(clientId);
        log(r, 'frequency', r.frequency, input.frequency);
        r.frequency = input.frequency;
        return workspace(r);
      }),
    setPlan: (clientId, body) =>
      run(() => {
        const input = parseInput(PayrollPlanRequest, body);
        const r = rec(clientId);
        // SH9: a catalog payroll service by id saves the link and its name.
        const chosen = input.catalogServiceId
          ? catalogPlanRef(input.catalogServiceId, 'PAYROLL')
          : null;
        if (input.catalogServiceId && !chosen) throw fail(404, 'NOT_FOUND', 'No such plan');
        const plan = chosen?.name ?? input.plan ?? null;
        // F01, as the API: no plan clears a saved one only by Remove Plan.
        if (!plan && r.plan && input.remove !== true)
          throw fail(
            409,
            'PLAN_REMOVE_EXPLICIT',
            'The client has a plan: choose a plan, or use Remove Plan to clear it',
          );
        log(r, 'plan', r.plan, plan);
        r.plan = plan;
        r.catalogServiceId = chosen?.id ?? null;
        return workspace(r);
      }),
    changes: (clientId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollListQuery, q);
        return page(rec(clientId).changes, query);
      }),
    confirmation: (runId) =>
      run(() => {
        runOf(runId);
        return confirmations.get(runId) ?? null;
      }),
    requestConfirmation: (runId) =>
      run(() => {
        const { rec: r, run: x } = runOf(runId);
        if (confirmations.has(runId))
          throw fail(409, 'CONFIRMATION_EXISTS', 'The client was already asked about this period.');
        const made: PayrollPeriodConfirmation = {
          id: id('c0f1'),
          runId,
          payrollClientId: r.id,
          periodStart: x.periodStart,
          periodEnd: x.periodEnd,
          payDate: x.payDate,
          status: 'AWAITING',
          changesNote: null,
          requestedAt: nowIso(),
          requestedBy: mockMe,
          respondedByName: null,
          respondedAt: null,
        };
        confirmations.set(runId, made);
        return made;
      }),
    // Flow-N4 with N3, as the API: Employer mode only; asked and answered in one step.
    answerConfirmationInternally: (runId, body) =>
      run(() => {
        if (store.settings.mode !== 'EMPLOYER')
          throw fail(
            409,
            'NOT_EMPLOYER_MODE',
            'In Firm mode the client answers in their portal: ask the client to confirm',
          );
        const { rec: r, run: x } = runOf(runId);
        const had = confirmations.get(runId);
        if (had && had.status !== 'AWAITING')
          throw fail(409, 'ALREADY_ANSWERED', 'This pay period was already answered');
        const answer = body as
          { answer: 'NO_CHANGES' } | { answer: 'CHANGES_SUBMITTED'; note: string };
        const made: PayrollPeriodConfirmation = {
          id: had?.id ?? id('c0f1'),
          runId,
          payrollClientId: r.id,
          periodStart: x.periodStart,
          periodEnd: x.periodEnd,
          payDate: x.payDate,
          status: answer.answer,
          changesNote: answer.answer === 'CHANGES_SUBMITTED' ? answer.note : null,
          requestedAt: had?.requestedAt ?? nowIso(),
          requestedBy: had?.requestedBy ?? mockMe,
          respondedByName: `${mockMe.name} (internal)`,
          respondedAt: nowIso(),
        };
        confirmations.set(runId, made);
        return made;
      }),
    sync: (clientId) =>
      run(() => {
        const r = rec(clientId);
        // F01, as the API: only an authorized provider syncs.
        if (!authorized(r.providerKey))
          throw fail(
            409,
            'PROVIDER_NOT_CONNECTED',
            'Connect the payroll provider in Integrations first.',
          );
        // Flow-N7, as the API: a provider with no connector that syncs it (Gusto) is refused and
        // nothing reads as synced.
        if (!syncable(r.providerKey))
          throw fail(
            409,
            'NOT_SUPPORTED',
            `${providerOf(r)?.label ?? 'This provider'} has nothing to sync`,
          );
        // One whose connector exists queues a sync; mocks/payroll-provider.ts answers it. Only the
        // client the connected company belongs to can sync (PROVIDER_COMPANY_IN_USE).
        return { queued: true as const, requestedAt: nowIso(), syncRunId: provider.startSync(r) };
      }),
    ...provider.client,
    // Flow-N7, as the API: Owner or Admin, on a payroll provider connection of the firm.
    setAutoSync: (connectionId, body) =>
      run(() => {
        const input = parseInput(PayrollAutoSyncRequest, body);
        const wanted = parseInput(PayrollConnectionId, connectionId);
        elevated();
        const key = store.authorizedProviders.find((k) => connectionIdOf(k) === wanted);
        if (!key) throw fail(404, 'NOT_FOUND', 'That connection was not found.');
        store.autoSync[key] = input.autoSync;
        return {
          connectionId: wanted,
          autoSync: input.autoSync,
          syncEveryMinutes: input.autoSync ? 60 : null,
        };
      }),
    activities: (clientId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollListQuery, q);
        return page(rec(clientId).activities, query);
      }),
    logActivity: (clientId, body) =>
      run(() => {
        const input = parseInput(LogPayrollActivityRequest, body);
        const r = rec(clientId);
        const a = {
          id: id('9a10'),
          kind: input.kind,
          summary: input.summary,
          occurredAt: input.occurredAt ?? nowIso(),
          loggedBy: mockMe,
        };
        r.activities.unshift(a);
        return a;
      }),
    workers: (clientId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollWorkersQuery, q);
        const r = rec(clientId);
        const term = query.search?.toLowerCase();
        const inTab = (t: string, w: PayrollWorker) =>
          t === 'ALL' ||
          (t === 'FULL_TIME' && w.workerType === 'FULL_TIME') ||
          (t === 'PART_TIME' && w.workerType === 'PART_TIME') ||
          (t === 'CONTRACTORS' && w.workerType === 'CONTRACTOR') ||
          (t === 'ON_LEAVE' && w.status === 'ON_LEAVE');
        const rows = r.workers.filter(
          (w) =>
            inTab(query.tab, w) &&
            (!query.status || w.status === query.status) &&
            (!term || w.displayName.toLowerCase().includes(term)),
        );
        const count = (t: string) => r.workers.filter((w) => inTab(t, w)).length;
        return {
          ...page(rows, query),
          tabCounts: {
            ALL: count('ALL'),
            FULL_TIME: count('FULL_TIME'),
            PART_TIME: count('PART_TIME'),
            ON_LEAVE: count('ON_LEAVE'),
            CONTRACTORS: count('CONTRACTORS'),
          },
        };
      }),
    addWorker: (clientId, body) =>
      run(() => {
        const input = parseInput(CreatePayrollWorkerRequest, body);
        const r = rec(clientId);
        if (
          r.workers.some((w) => w.displayName.toLowerCase() === input.displayName.toLowerCase())
        ) {
          throw fail(409, 'DUPLICATE', 'A worker with this name already exists.');
        }
        const w: PayrollWorker = {
          id: id('9a00'),
          displayName: input.displayName,
          workerType: input.workerType,
          status: input.status,
          payType: input.payType ?? null,
          rateCents: input.rateCents ?? null,
          department: input.department ?? null,
          jobTitle: input.jobTitle ?? null,
          startedOn: input.startedOn ?? null,
          directDepositReady: input.directDepositReady ?? null,
          location: locationRef(r, input.locationId ?? null),
          source: 'manual',
          lastChangeAt: nowIso(),
          lastChangeNote: input.changeNote ?? 'Added',
        };
        r.workers.unshift(w);
        return w;
      }),
    updateWorker: (clientId, workerId, body) =>
      run(() => {
        const input = parseInput(UpdatePayrollWorkerRequest, body);
        const r = rec(clientId);
        const w = r.workers.find((x) => x.id === workerId);
        if (!w) throw fail(404, 'NOT_FOUND', 'That worker was not found.');
        const { changeNote, locationId, ...fields } = input;
        const location =
          locationId === undefined || locationId === w.location?.id
            ? w.location
            : locationRef(r, locationId);
        Object.assign(w, fields, {
          location,
          lastChangeAt: nowIso(),
          lastChangeNote: changeNote ?? (locationId !== undefined ? 'Location updated' : 'Updated'),
        });
        return w;
      }),
    // Flow-N4, as the API: locations of one legal employer; Owner and Admin change them.
    locations: (clientId) =>
      run(() => {
        const r = rec(clientId);
        const items = (r.locations ?? []).map((l) => ({
          ...l,
          workerCount: r.workers.filter((w) => w.location?.id === l.id && w.status !== 'INACTIVE')
            .length,
        }));
        items.sort(
          (a, b) =>
            Number(a.archivedAt !== null) - Number(b.archivedAt !== null) ||
            a.name.localeCompare(b.name),
        );
        return { items };
      }),
    addLocation: (clientId, body) =>
      run(() => {
        elevated();
        const input = parseInput(CreatePayrollLocationRequest, body);
        const r = rec(clientId);
        r.locations ??= [];
        if (openNamed(r, input.name)) {
          throw fail(409, 'DUPLICATE', 'This employer already has an open location with that name');
        }
        const l: PayrollLocation = {
          id: id('9a40'),
          name: input.name,
          state: input.state,
          city: input.city ?? null,
          responsible: memberOf(input.assignedUserId ?? null),
          workerCount: 0,
          archivedAt: null,
          createdAt: nowIso(),
        };
        r.locations.push(l);
        log(r, 'location', null, `${l.name} (${l.state})`);
        return l;
      }),
    updateLocation: (clientId, locationId, body) =>
      run(() => {
        elevated();
        const input = parseInput(UpdatePayrollLocationRequest, body);
        const r = rec(clientId);
        const l = (r.locations ?? []).find((x) => x.id === locationId);
        if (!l) throw fail(404, 'NOT_FOUND', 'That location was not found.');
        if (l.archivedAt) throw fail(409, 'CLIENT_STATE', 'This location is archived');
        if (input.name !== undefined && openNamed(r, input.name, l.id)) {
          throw fail(409, 'DUPLICATE', 'This employer already has an open location with that name');
        }
        const before = `${l.name} (${l.state})`;
        if (input.name !== undefined) l.name = input.name;
        if (input.state !== undefined) l.state = input.state;
        if (input.city !== undefined) l.city = input.city;
        if (input.assignedUserId !== undefined) l.responsible = memberOf(input.assignedUserId);
        const after = `${l.name} (${l.state})`;
        if (after !== before) log(r, 'location', before, after);
        for (const w of r.workers)
          if (w.location?.id === l.id) w.location = { id: l.id, name: l.name, state: l.state };
        return l;
      }),
    archiveLocation: (clientId, locationId) =>
      run(() => {
        elevated();
        const r = rec(clientId);
        const l = (r.locations ?? []).find((x) => x.id === locationId);
        if (!l) throw fail(404, 'NOT_FOUND', 'That location was not found.');
        if (l.archivedAt) throw fail(409, 'CLIENT_STATE', 'This location is already archived');
        l.archivedAt = nowIso();
        log(r, 'location', `${l.name} (${l.state})`, null, 'Archived');
        return l;
      }),
    runs: (q = {}) =>
      run(() => {
        const query = parseInput(PayrollRunsQuery, q);
        const rows = active()
          .flatMap((c) => c.runs.map((r) => rowOf(c, r)))
          .filter(
            (r) =>
              (!query.status || r.status === query.status) &&
              (!query.payrollClientId || r.payrollClientId === query.payrollClientId) &&
              (!query.payFrom || r.payDate >= query.payFrom) &&
              (!query.payTo || r.payDate <= query.payTo) &&
              (!query.upcoming || r.status !== 'COMPLETED'),
          )
          .sort((a, b) => b.payDate.localeCompare(a.payDate));
        return page(rows, query);
      }),
    clientRuns: (clientId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollListQuery, q);
        const r = rec(clientId);
        return page(
          r.runs.map((x) => rowOf(r, x)).sort((a, b) => b.payDate.localeCompare(a.payDate)),
          query,
        );
      }),
    createRun: (clientId, body) =>
      run(() => {
        const input = parseInput(CreatePayrollRunRequest, body);
        const r = rec(clientId);
        if (!r.providerKey)
          throw fail(409, 'PROVIDER_NOT_CONNECTED', 'Connect a payroll provider first.');
        const freq = input.frequency ?? r.frequency;
        if (!freq) throw fail(409, 'FREQUENCY_REQUIRED', 'Choose how often this client is paid.');
        if (r.status === 'ON_HOLD' || r.status === 'ARCHIVED') {
          throw fail(409, 'CLIENT_STATE', 'This payroll service is paused or archived.');
        }
        const same = r.runs.find(
          (x) => x.periodStart === input.periodStart && x.periodEnd === input.periodEnd,
        );
        if (same && same.status !== 'NOT_STARTED') {
          throw fail(409, 'RUN_EXISTS', 'A run for this period already exists.');
        }
        const make = same ?? {
          id: id('9d00'),
          clientId: r.id,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          payDate: input.payDate,
          frequency: freq,
          status: 'NOT_STARTED' as Run['status'],
          step: 1,
          includeContractors: input.includeContractors,
          providerStatus: null,
          providerConfirmation: null,
          lines: [],
          issues: [],
          employeeTaxesCents: null,
          employerTaxesCents: null,
          employerBenefitsCents: null,
          preparedBy: null,
          readyAt: null,
          approvedAt: null,
          approvedBy: null,
          submittedAt: null,
          submittedBy: null,
          reopenedAt: null,
          reopenReason: null,
          completedAt: null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        make.payDate = input.payDate;
        make.frequency = freq;
        make.includeContractors = input.includeContractors;
        make.status = input.start ? 'IN_PROGRESS' : 'DRAFT';
        make.preparedBy = mockMe;
        make.lines = linesFor(r.workers, freq, input.includeContractors, 1);
        if (r.workers.length === 0)
          throw fail(409, 'RUN_EMPTY', 'Add employees before starting a run.');
        if (!same) r.runs.push(make);
        regenerate(r, make);
        return touch(r, make);
      }),
    getRun: (runId) =>
      run(() => {
        const { rec: r, run: x } = runOf(runId);
        return runView(r, x);
      }),
    updateRun: (runId, body) =>
      run(() => {
        const input = parseInput(UpdatePayrollRunRequest, body);
        const { rec: r, run: x } = runOf(runId);
        needEdit(x);
        if (input.step !== undefined) x.step = input.step;
        if (input.payDate !== undefined) x.payDate = input.payDate;
        if (input.frequency !== undefined) x.frequency = input.frequency;
        if (input.includeContractors !== undefined) {
          x.includeContractors = input.includeContractors;
          if (!input.includeContractors)
            x.lines = x.lines.filter((l) => l.worker.workerType !== 'CONTRACTOR');
          else if (!x.lines.some((l) => l.worker.workerType === 'CONTRACTOR')) {
            x.lines.push(
              ...linesFor(
                r.workers.filter((w) => w.workerType === 'CONTRACTOR'),
                x.frequency,
                true,
                1,
              ),
            );
          }
        }
        if (input.employeeTaxesCents !== undefined) x.employeeTaxesCents = input.employeeTaxesCents;
        if (input.employerTaxesCents !== undefined) x.employerTaxesCents = input.employerTaxesCents;
        if (input.employerBenefitsCents !== undefined)
          x.employerBenefitsCents = input.employerBenefitsCents;
        if (x.status === 'NOT_STARTED') x.status = 'IN_PROGRESS';
        return touch(r, x);
      }),
    runLines: (runId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollLinesQuery, q);
        return lineList(runOf(runId).run, query);
      }),
    saveRunLines: (runId, body) =>
      run(() => {
        const input = parseInput(SavePayrollLinesRequest, body);
        const { rec: r, run: x } = runOf(runId);
        needEdit(x);
        for (const l of input.lines) {
          const w = r.workers.find((y) => y.id === l.workerId);
          if (!w) throw fail(409, 'NOT_THIS_CLIENTS', 'That worker is not on this client.');
          const total =
            l.regularPayCents + l.overtimePayCents + l.otherEarningsCents - l.deductionsCents;
          const next = {
            hours: l.hours,
            regularPayCents: l.regularPayCents,
            overtimePayCents: l.overtimePayCents,
            otherEarningsCents: l.otherEarningsCents,
            deductionsCents: l.deductionsCents,
            totalPayCents: Math.max(0, total),
            status: l.status ?? 'READY',
            note: l.note ?? null,
          };
          const old = x.lines.find((y) => y.worker.id === w.id);
          if (old) Object.assign(old, next);
          else {
            x.lines.push({
              id: id('9b00'),
              worker: {
                id: w.id,
                displayName: w.displayName,
                workerType: w.workerType,
                status: w.status,
                payType: w.payType,
                rateCents: w.rateCents,
              },
              ...next,
            });
          }
        }
        if (x.status === 'NOT_STARTED') x.status = 'IN_PROGRESS';
        regenerate(r, x);
        touch(r, x);
        return lineList(x, parseInput(PayrollLinesQuery, {}));
      }),
    runIssues: (runId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollIssuesQuery, q);
        const { run: x } = runOf(runId);
        return {
          items: x.issues.filter(
            (i) =>
              (!query.severity || i.severity === query.severity) &&
              (query.open === undefined || (query.open === 'true') === !i.resolvedAt),
          ),
        };
      }),
    checkRun: (runId) =>
      run(() => {
        const { rec: r, run: x } = runOf(runId);
        regenerate(r, x);
        return { items: x.issues };
      }),
    resolveIssue: (runId, issueId, body) =>
      run(() => {
        const input = parseInput(ResolvePayrollIssueRequest, body);
        const { rec: r, run: x } = runOf(runId);
        needEdit(x);
        const issue = x.issues.find((i) => i.id === issueId);
        if (!issue) throw fail(404, 'NOT_FOUND', 'That issue was not found.');
        issue.resolvedAt = input.resolved ? nowIso() : null;
        issue.resolvedBy = input.resolved ? mockMe : null;
        regenerate(r, x);
        return issue;
      }),
    saveDraft: (runId) =>
      run(() => {
        const { rec: r, run: x } = runOf(runId);
        needEdit(x);
        if (x.status === 'NOT_STARTED') throw fail(409, 'RUN_STATE', 'Start the run first.');
        x.status = 'DRAFT';
        return touch(r, x);
      }),
    markReady: (runId) =>
      run(() => {
        const { rec: r, run: x } = runOf(runId);
        needEdit(x);
        if (x.lines.length === 0) throw fail(409, 'RUN_EMPTY', 'The run has no employees.');
        regenerate(r, x);
        if (x.issues.some((i) => !i.resolvedAt && i.severity === 'ERROR')) {
          throw fail(409, 'RUN_BLOCKED', 'Resolve the errors before review.');
        }
        x.status = 'READY_FOR_REVIEW';
        x.step = 5;
        x.readyAt = nowIso();
        return touch(r, x);
      }),
    approve: (runId) =>
      run(() => {
        elevated();
        const { rec: r, run: x } = runOf(runId);
        if (x.status !== 'READY_FOR_REVIEW')
          throw fail(409, 'RUN_STATE', 'Mark the run ready for review first.');
        x.approvedAt = nowIso();
        x.approvedBy = mockMe;
        // F09/B02/B03, as the API: the provider already ran an imported payroll, so it is completed.
        if (x.source === 'provider' && x.figuresConfirmed) {
          x.status = 'COMPLETED';
          x.completedAt = nowIso();
        } else x.status = 'APPROVED';
        return touch(r, x);
      }),
    submit: (runId, body) =>
      run(() => {
        elevated();
        const input = parseInput(SubmitPayrollRunRequest, body);
        const { rec: r, run: x } = runOf(runId);
        if (x.status !== 'APPROVED') throw fail(409, 'RUN_STATE', 'Approve the run first.');
        if (!r.providerKey)
          throw fail(409, 'PROVIDER_NOT_CONNECTED', 'Connect a payroll provider first.');
        x.status = 'SUBMITTED';
        x.submittedAt = nowIso();
        x.submittedBy = mockMe;
        x.providerConfirmation = input.providerConfirmation;
        x.providerStatus = input.providerStatus ?? 'processing';
        return touch(r, x);
      }),
    complete: (runId, body = {}) =>
      run(() => {
        const input = parseInput(CompletePayrollRunRequest, body);
        const { rec: r, run: x } = runOf(runId);
        if (x.status !== 'SUBMITTED' && x.status !== 'PROCESSING') {
          throw fail(409, 'RUN_STATE', 'Only a submitted run can be completed.');
        }
        x.status = 'COMPLETED';
        x.completedAt = nowIso();
        x.providerStatus = input.providerStatus ?? 'paid';
        return touch(r, x);
      }),
    reopen: (runId, body) =>
      run(() => {
        elevated();
        const input = parseInput(ReopenPayrollRunRequest, body);
        const { rec: r, run: x } = runOf(runId);
        if (!['READY_FOR_REVIEW', 'APPROVED', 'SUBMITTED', 'NEEDS_ATTENTION'].includes(x.status)) {
          throw fail(409, 'RUN_STATE', 'This run cannot be reopened.');
        }
        x.status = 'IN_PROGRESS';
        x.step = 2;
        x.figuresConfirmed = false;
        x.reopenedAt = nowIso();
        x.reopenReason = input.reason;
        x.approvedAt = null;
        x.approvedBy = null;
        return touch(r, x);
      }),
    filings: (clientId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollFilingsQuery, q);
        const r = rec(clientId);
        const rows = r.filings.filter(
          (f) =>
            (!query.status || f.status === query.status) &&
            (!query.year || f.periodEnd.startsWith(String(query.year))),
        );
        return {
          items: rows,
          counts: {
            upcoming: r.filings.filter((f) => f.status === 'UPCOMING' || f.status === 'IN_PROGRESS')
              .length,
            filed: r.filings.filter((f) => f.status === 'FILED' || f.status === 'PAID').length,
            needsAttention: r.filings.filter(
              (f) => f.status === 'NEEDS_ATTENTION' || f.status === 'FAILED',
            ).length,
          },
        };
      }),
    reports: (clientId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollReportsQuery, q);
        const r = rec(clientId);
        return page(
          r.reports.filter(
            (x) =>
              (!query.kind || x.kind === query.kind) && (!query.runId || x.runId === query.runId),
          ),
          query,
        );
      }),
    addReport: async (clientId, body) => {
      // As the API: the report names its file (Review 2, B01).
      const fileName = documentName ? await documentName(body.documentId).catch(() => null) : null;
      return run(() => {
        const input = parseInput(AddPayrollReportRequest, body);
        const r = rec(clientId);
        const report = {
          id: id('9f00'),
          kind: input.kind,
          runId: input.runId ?? null,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          version:
            r.reports.filter((x) => x.kind === input.kind && x.periodStart === input.periodStart)
              .length + 1,
          documentId: input.documentId,
          fileName,
          source: 'import' as const,
          pulledAt: nowIso(),
          requestedBy: mockMe,
          ...DRAFT_REPORT,
        };
        r.reports.unshift(report);
        return report;
      });
    },
    // Payroll Review 3 Flow-N8, as the API: a DRAFT Payroll Register of a completed,
    // provider-confirmed run, its file filed for the firm only.
    generateReport: (runId) =>
      run(() => {
        const { rec: r, run: x } = runOf(runId);
        if (
          x.status !== 'COMPLETED' ||
          !(figuresOf(x).confirmed || x.providerConfirmation !== null)
        ) {
          throw fail(
            409,
            'RUN_NOT_CONFIRMED',
            'Generate the payroll report once the run is completed and confirmed by the provider',
          );
        }
        const version =
          r.reports.filter(
            (p) =>
              p.kind === 'REGISTER' &&
              p.periodStart === x.periodStart &&
              p.periodEnd === x.periodEnd,
          ).length + 1;
        const fileName = `Payroll Report ${x.periodStart} to ${x.periodEnd}${version > 1 ? ` v${version}` : ''}.pdf`;
        const documentId =
          files?.add({ clientId: r.client.id, serviceId: r.engagementId, fileName }) ?? id('9d90');
        const at = nowIso();
        const report: PayrollReport = {
          id: id('9f10'),
          kind: 'REGISTER',
          runId: x.id,
          periodStart: x.periodStart,
          periodEnd: x.periodEnd,
          version,
          documentId,
          fileName,
          source: 'generated',
          pulledAt: at,
          requestedBy: mockMe,
          status: 'DRAFT',
          generatedAt: at,
          generatedBy: mockMe,
          publishedAt: null,
          publishedBy: null,
        };
        r.reports.unshift(report);
        return report;
      }),
    // Flow-N8: once; the file is shared with the client and one secure-link email goes out.
    publishReport: (reportId) =>
      run(() => {
        const report = store.clients.flatMap((c) => c.reports).find((p) => p.id === reportId);
        if (!report) throw fail(404, 'NOT_FOUND', 'That report was not found.');
        if (report.status === 'PUBLISHED')
          throw fail(409, 'REPORT_PUBLISHED', 'This report is already published to the client');
        if (!report.documentId)
          throw fail(409, 'REPORT_NO_FILE', 'This report has no file to publish');
        // Flow-N4: Employer mode publishes to the company's own team only.
        const internalOnly = store.settings.mode === 'EMPLOYER';
        if (!internalOnly) files?.share(report.documentId);
        Object.assign(report, { status: 'PUBLISHED', publishedAt: nowIso(), publishedBy: mockMe });
        return internalOnly ? { report, emailed: false, internalOnly } : { report, emailed: true };
      }),
    exportReport: (reportId) =>
      run(() => {
        const report = store.clients.flatMap((c) => c.reports).find((p) => p.id === reportId);
        if (!report) throw fail(404, 'NOT_FOUND', 'That report was not found.');
        if (!report.runId)
          throw fail(
            409,
            'REPORT_NO_RUN',
            'This report is not of a payroll run, so it has no lines to export',
          );
        const { run: x } = runOf(report.runId);
        const usd = (c: number) => (c / 100).toFixed(2);
        const rows = [
          'Pay period start,Pay period end,Pay date',
          `${x.periodStart},${x.periodEnd},${x.payDate}`,
          'Worker,Type,Hours,Regular pay,Overtime,Other earnings,Deductions,Total pay',
          ...x.lines
            .filter((l) => l.status !== 'EXCLUDED')
            .map((l) =>
              [
                `"${l.worker.displayName.replaceAll('"', '""')}"`,
                l.worker.workerType,
                l.hours,
                usd(l.regularPayCents),
                usd(l.overtimePayCents),
                usd(l.otherEarningsCents),
                usd(l.deductionsCents),
                usd(l.totalPayCents),
              ].join(','),
            ),
        ];
        return {
          name: 'payroll-report.csv',
          type: 'text/csv; charset=utf-8',
          text: `${rows.join('\r\n')}\r\n`,
        };
      }),
    yearEnd: (clientId, q = {}) =>
      run(() => {
        const query = parseInput(PayrollYearEndQuery, q);
        const r = rec(clientId);
        const year = query.taxYear ?? new Date().getFullYear();
        return (
          r.yearEnd[year] ??
          ({
            taxYear: year,
            status: 'NOT_STARTED',
            items: PAYROLL_YEAR_END_STEPS.map((step) => ({ step, state: 'NOT_STARTED' as const })),
            exceptionsNote: null,
            reconciledAt: null,
            deliveredAt: null,
            deliveredBy: null,
            updatedAt: null,
          } satisfies PayrollYearEnd)
        );
      }),
    saveYearEnd: (clientId, taxYear, body) =>
      run(() => {
        const input = parseInput(SavePayrollYearEndRequest, body);
        const r = rec(clientId);
        const cur: PayrollYearEnd = r.yearEnd[taxYear] ?? {
          taxYear,
          status: 'NOT_STARTED',
          items: PAYROLL_YEAR_END_STEPS.map((step) => ({ step, state: 'NOT_STARTED' as const })),
          exceptionsNote: null,
          reconciledAt: null,
          deliveredAt: null,
          deliveredBy: null,
          updatedAt: null,
        };
        if (input.items) {
          for (const i of input.items) {
            const hit = cur.items.find((x) => x.step === i.step);
            if (hit) hit.state = i.state;
          }
        }
        if (input.exceptionsNote !== undefined) cur.exceptionsNote = input.exceptionsNote;
        const states = cur.items.map((x) => x.state);
        cur.status = states.every((s) => s === 'DONE')
          ? 'DELIVERED'
          : states.some((s) => s !== 'NOT_STARTED')
            ? 'IN_PROGRESS'
            : 'NOT_STARTED';
        if (cur.status === 'DELIVERED') {
          cur.deliveredAt = nowIso();
          cur.deliveredBy = mockMe;
        }
        cur.updatedAt = nowIso();
        r.yearEnd[taxYear] = cur;
        return cur;
      }),
    settings: () => run(() => store.settings),
    saveSettings: (body) =>
      run(() => {
        elevated();
        const input = parseInput(SavePayrollSettingsRequest, body);
        store.settings = {
          mode: input.mode ?? store.settings.mode,
          defaultAssignee: memberOf(input.defaultAssigneeId),
          reminderDaysBefore: input.reminderDaysBefore,
          submitDaysBefore: input.submitDaysBefore ?? store.settings.submitDaysBefore,
          processingLeadBusinessDays:
            input.processingLeadBusinessDays ?? store.settings.processingLeadBusinessDays,
          staleAfterHours: input.staleAfterHours,
          updatedAt: nowIso(),
        };
        saveMockLeadTimes({ payrollDays: store.settings.processingLeadBusinessDays });
        return store.settings;
      }),
  };
}
