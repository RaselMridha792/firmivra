import {
  MatchPayrollWorkerRequest,
  parseInput,
  PayrollComparisonQuery,
  type PayrollClient,
  type PayrollProviderComparison,
  type PayrollSyncProblem,
  type PayrollSyncResult,
} from '@firmivra/types';
import { mockMe } from './appointments';
import {
  copy,
  fail,
  figuresOf,
  NO_CONNECTOR,
  nowIso,
  plus,
  PROVIDERS,
  type MockProviderSync,
  type MockRole,
  type Rec,
  type Run,
  type Store,
  uuid,
} from './payroll-base';

/**
 * Payroll Review 3 F01/B03 and F09/B02/B03, the provider half of the Payroll mock: a stand-in for
 * the provider, with synthetic records only. As the API, one connection is one company and belongs
 * to one payroll client; a sync goes from queued to running to its result while the page is open,
 * and QuickBooks Payroll leaves records that staff must settle.
 */

/**
 * sessionStorage key a mock spec sets (with `page.addInitScript`, before the page loads) to open
 * Davis Consulting (QuickBooks Payroll) after a sync: `partial` (records left open), `succeeded`,
 * `empty` (nothing new), `failed` (the provider did not answer) or `running`. Unset: never synced.
 */
export const MOCK_PAYROLL_SYNC_KEY = 'fv-mock-payroll-sync';
const STARTS = ['partial', 'succeeded', 'empty', 'failed', 'running'] as const;
type Start = (typeof STARTS)[number];
function startOf(): Start | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = window.sessionStorage.getItem(MOCK_PAYROLL_SYNC_KEY);
    return STARTS.find((s) => s === value) ?? null;
  } catch {
    return null;
  }
}

const HOUR = 3_600_000;
/** How long a mock sync waits and runs. */
const QUEUED_MS = 1_000;
const RUNNING_MS = 4_000;

const syncs = (key: string | null, store: Store): key is string =>
  key !== null && store.authorizedProviders.includes(key) && !NO_CONNECTOR.includes(key);

const completed = (r: Rec) =>
  r.runs.filter((x) => x.status === 'COMPLETED').sort((a, b) => a.payDate.localeCompare(b.payDate));

/** The run as the provider's sync writes it: its own figures, waiting for the firm's approval. */
function importRun(x: Run, approved: boolean) {
  Object.assign(x, {
    source: 'provider',
    figuresConfirmed: true,
    status: approved ? 'COMPLETED' : 'READY_FOR_REVIEW',
    step: 5,
    providerStatus: 'approved',
    providerConfirmation: null,
    preparedBy: null,
    submittedBy: null,
    readyAt: nowIso(),
    approvedAt: approved ? nowIso() : null,
    approvedBy: approved ? mockMe : null,
    completedAt: approved ? nowIso() : null,
  } satisfies Partial<Run>);
  for (const l of x.lines) {
    l.status = 'READY';
    if (l.hours > 0) l.note = 'Hours source: QuickBooks Time';
  }
}

const NAMESAKE = 1;
/** The worker QuickBooks has under a name staff added by hand, and the records it can't place. */
const PROVIDER_ID = { namesake: '1042', unusable: '1077', disputed: '5801', waiting: '5833' };

function problemsOf(r: Rec, provider: string, matched: boolean): PayrollSyncProblem[] {
  const namesake = r.workers[NAMESAKE];
  const disputed = completed(r).find((x) => x.source !== 'provider');
  return [
    ...(namesake && !matched
      ? [
          {
            kind: 'WORKER' as const,
            providerId: PROVIDER_ID.namesake,
            message: `Firmivra already has a worker by this name, or staff changed them after the last sync. Nothing was overwritten. If this is the same person, match them to use ${provider}’s details.`,
            worker: { id: namesake.id, displayName: namesake.displayName },
            run: null,
            canMatch: true,
          },
          {
            kind: 'RUN' as const,
            providerId: PROVIDER_ID.waiting,
            message:
              'A worker in this payroll is not matched yet, or the payroll is no longer there. Settle the workers first, then sync again.',
            worker: null,
            run: null,
            canMatch: false,
          },
        ]
      : []),
    {
      kind: 'WORKER',
      providerId: PROVIDER_ID.unusable,
      message: `${provider} gave no usable name or details for this worker. Correct them there, then sync again.`,
      worker: null,
      run: null,
      canMatch: false,
    },
    ...(disputed
      ? [
          {
            kind: 'RUN' as const,
            providerId: PROVIDER_ID.disputed,
            message: `Firmivra already has a run for this pay period and it does not say the same as ${provider}. Nothing was overwritten. Compare the two and correct the one that is wrong.`,
            worker: null,
            run: {
              id: disputed.id,
              periodStart: disputed.periodStart,
              periodEnd: disputed.periodEnd,
            },
            canMatch: false,
          },
        ]
      : []),
  ];
}

/** The bonus payroll that waits for the unmatched worker: a half month beside the newest import. */
const waitingPeriod = (x: Run) => ({
  periodStart: x.periodStart,
  periodEnd: plus(x.periodStart, 14),
  payDate: plus(x.periodStart, 16),
});

export function createPayrollProviderMock(
  store: Store,
  role: MockRole,
  answer: <T>(work: () => T) => Promise<T>,
) {
  const label = (r: Rec) => PROVIDERS[r.providerKey ?? ''] ?? 'the provider';
  // As the API: Staff reach only their own clients; any other is not found.
  const rec = (clientId: string) => {
    const r = store.clients.find((c) => c.id === clientId);
    if (!r || (role === 'STAFF' && r.assignedTo?.userId !== mockMe.userId)) {
      throw fail(404, 'NOT_FOUND', 'That payroll client was not found.');
    }
    return r;
  };
  const holderOf = (key: string) =>
    store.clients.find((c) => c.providerKey === key && c.providerSync);
  let runs = 1;
  const begin = (over: Partial<MockProviderSync>): MockProviderSync => ({
    runId: uuid('5e00', runs++),
    manual: true,
    at: Date.now(),
    outcome: 'SUCCEEDED',
    records: 0,
    message: null,
    problems: [],
    matched: false,
    settled: true,
    ...over,
  });

  /** What the finished sync did to the client's records. */
  const settle = (r: Rec, s: MockProviderSync, approvedBefore = false) => {
    s.settled = true;
    if (s.outcome === 'FAILED') return;
    const at = new Date(s.at).toISOString();
    r.lastSyncedAt = at;
    r.lastSyncAttemptAt = at;
    if (r.providerKey !== 'quickbooks_payroll') {
      s.records = r.workers.length + completed(r).length;
      return;
    }
    if (!r.runs.some((x) => x.source === 'provider')) {
      const [newest, before] = completed(r).reverse();
      if (before) importRun(before, approvedBefore);
      if (newest) importRun(newest, false);
      // The unmatched worker stays as staff added them.
      r.workers.forEach((w, i) => {
        if (i !== NAMESAKE) Object.assign(w, { source: 'provider', lastChangeNote: 'Imported' });
      });
    }
    const newest = r.runs.filter((x) => x.source === 'provider').pop();
    if (s.outcome === 'PARTIAL') s.problems = problemsOf(r, label(r), s.matched);
    if (s.matched && newest && !r.runs.some((x) => x.id === uuid('9d10', 1))) {
      const bonus = { ...copy(newest), id: uuid('9d10', 1), ...waitingPeriod(newest) };
      importRun(bonus, false);
      r.runs.push(bonus);
    }
    s.records = s.problems.length + (s.matched ? 1 : 0) + r.workers.length + 2;
  };

  /** The client's sync as it stands now; a running one moves on with the clock. */
  const current = (r: Rec): PayrollSyncResult['lastSync'] => {
    const s = r.providerSync;
    if (!s) return null;
    const age = Date.now() - s.at;
    if (!s.settled && age >= RUNNING_MS) settle(r, s);
    const status = s.settled ? s.outcome : age < QUEUED_MS ? 'QUEUED' : 'RUNNING';
    return {
      runId: s.runId,
      status,
      manual: s.manual,
      at: new Date(s.at).toISOString(),
      records: s.settled ? s.records : 0,
      failed: s.settled ? s.problems.length : 0,
      message: s.settled ? s.message : null,
    };
  };

  // The clients that have synced hold their provider's company, as on the API after a first sync.
  for (const r of store.clients) {
    if (!syncs(r.providerKey, store) || !r.lastSyncedAt || holderOf(r.providerKey)) continue;
    r.providerSync = begin({ manual: false, at: Date.parse(r.lastSyncedAt) });
    r.providerSync.records = r.workers.length + completed(r).length;
  }
  const start = startOf();
  const quickBooks = store.clients.find((c) => c.providerKey === 'quickbooks_payroll');
  if (start && quickBooks) {
    const s = begin({
      manual: start !== 'succeeded',
      at: start === 'running' ? Date.now() : Date.now() - 2 * HOUR,
      settled: start !== 'running',
      outcome:
        start === 'failed'
          ? 'FAILED'
          : start === 'partial' || start === 'running'
            ? 'PARTIAL'
            : 'SUCCEEDED',
      message: start === 'failed' ? 'The provider is unavailable' : null,
    });
    quickBooks.providerSync = s;
    quickBooks.lastSyncAttemptAt = new Date(s.at).toISOString();
    if (s.settled) settle(quickBooks, s, true);
    if (start === 'empty') s.records = 0;
  }

  /** After the checks `sync` makes: links the company to the client and starts a sync. */
  const startSync = (r: Rec): string => {
    const key = r.providerKey!;
    const holder = holderOf(key);
    if (holder && holder !== r) {
      throw fail(
        409,
        'PROVIDER_COMPANY_IN_USE',
        'The connected company belongs to another payroll client, so it is not synced here',
      );
    }
    const status = current(r)?.status;
    if (status === 'QUEUED' || status === 'RUNNING') {
      throw fail(409, 'SYNC_IN_PROGRESS', 'A sync of this connection is already running');
    }
    const before = r.providerSync;
    r.providerSync = begin({
      settled: false,
      matched: before?.matched ?? false,
      outcome:
        key === 'quickbooks_payroll' && (!before || before.outcome === 'PARTIAL')
          ? 'PARTIAL'
          : 'SUCCEEDED',
    });
    r.lastSyncAttemptAt = nowIso();
    return r.providerSync.runId;
  };

  const FIGURES = [
    'grossCents',
    'employeeTaxesCents',
    'deductionsCents',
    'netCents',
    'employerTaxesCents',
    'employerBenefitsCents',
  ] as const;
  type Figures = Record<(typeof FIGURES)[number], number | null>;

  const compare = (r: Rec, q: { payFrom: string; payTo: string }): PayrollProviderComparison => {
    const provider = label(r);
    const s = r.providerSync;
    const inRange = (x: { payDate: string }) => x.payDate >= q.payFrom && x.payDate <= q.payTo;
    const open = s?.settled && s.outcome === 'PARTIAL' ? s.problems : [];
    const disputedId = open.find((p) => p.providerId === PROVIDER_ID.disputed)?.run?.id;
    const waits = open.some((p) => p.providerId === PROVIDER_ID.waiting);
    const ours: Figures[] = [];
    const theirs: Figures[] = [];
    const rows: PayrollProviderComparison['runs'] = [];
    const held = r.runs
      .filter((x) => x.source === 'provider' || x.status === 'COMPLETED')
      .sort((a, b) => a.payDate.localeCompare(b.payDate));
    // With records still open, the oldest completed run was kept by hand and never run at the provider.
    const handOnly = open.length
      ? held.find((x) => x.source !== 'provider' && x.id !== disputedId)?.id
      : undefined;
    for (const x of held.filter(inRange)) {
      const mine: Figures = figuresOf(x);
      ours.push(mine);
      const row = {
        runId: x.id,
        periodStart: x.periodStart,
        periodEnd: x.periodEnd,
        payDate: x.payDate,
      };
      if (x.id === handOnly) {
        rows.push({ ...row, result: 'ONLY_FIRMIVRA', differences: [] });
        continue;
      }
      const given: Figures = { ...mine };
      if (x.id === disputedId) {
        given.grossCents = (mine.grossCents ?? 0) + 25_000;
        given.netCents = (mine.netCents ?? 0) + 25_000;
        given.employerBenefitsCents = null;
      }
      theirs.push(given);
      const differences = FIGURES.filter((f) => mine[f] !== given[f]).map((figure) => ({
        figure,
        firmivraCents: mine[figure],
        providerCents: given[figure],
      }));
      rows.push({ ...row, result: differences.length ? 'DIFFERENT' : 'MATCH', differences });
    }
    const newest = held.filter((x) => x.source === 'provider').pop();
    if (waits && newest) {
      const period = waitingPeriod(newest);
      if (inRange(period)) {
        theirs.push(figuresOf(newest));
        rows.push({ runId: null, ...period, result: 'ONLY_PROVIDER', differences: [] });
      }
    }
    rows.sort((a, b) => a.payDate.localeCompare(b.payDate));
    const sum = (all: Figures[], f: (typeof FIGURES)[number]) =>
      all.reduce<number | null>((n, x) => {
        const value = x[f];
        return n === null || value === null ? null : n + value;
      }, 0);
    const unreadable = waits ? 1 : 0;
    return {
      provider,
      payFrom: q.payFrom,
      payTo: q.payTo,
      checkedAt: nowIso(),
      matches: unreadable === 0 && rows.every((x) => x.result === 'MATCH'),
      totals: FIGURES.map((figure) => ({
        figure,
        firmivraCents: sum(ours, figure),
        providerCents: sum(theirs, figure),
      })),
      runs: rows,
      unreadable,
    };
  };

  const client = {
    syncResult: (clientId) =>
      answer(() => {
        const r = rec(clientId);
        const holder = syncs(r.providerKey, store) ? holderOf(r.providerKey) : undefined;
        if (holder !== r) {
          return {
            linked: false,
            linkedToAnother: holder !== undefined,
            lastSync: null,
            problems: [],
          };
        }
        const lastSync = current(r);
        return {
          linked: true,
          linkedToAnother: false,
          lastSync,
          problems: r.providerSync?.settled ? r.providerSync.problems : [],
        };
      }),
    matchWorker: (clientId, workerId, body) =>
      answer(() => {
        const input = parseInput(MatchPayrollWorkerRequest, body);
        const r = rec(clientId);
        const w = r.workers.find((x) => x.id === workerId);
        if (!w) throw fail(404, 'NOT_FOUND', 'That worker was not found.');
        const s = r.providerSync;
        const reported = s?.problems.some(
          (p) => p.canMatch && p.worker?.id === workerId && p.providerId === input.providerId,
        );
        if (!s || !reported) {
          throw fail(
            409,
            'WORKER_NOT_MATCHABLE',
            'The last sync did not leave this worker to be matched. Sync again to see what is open.',
          );
        }
        // As the API: the sync's own record stays; the next sync takes the match in.
        s.matched = true;
        w.source = 'provider';
        return w;
      }),
    compareWithProvider: (clientId, query) =>
      answer(() => {
        const q = parseInput(PayrollComparisonQuery, query);
        const r = rec(clientId);
        if (!r.providerKey || !store.authorizedProviders.includes(r.providerKey)) {
          throw fail(409, 'PROVIDER_NOT_CONNECTED', 'Connect a payroll provider first.');
        }
        const holder = holderOf(r.providerKey);
        if (holder && holder !== r) {
          throw fail(
            409,
            'PROVIDER_COMPANY_IN_USE',
            'The connected company belongs to another payroll client, so it is not synced here',
          );
        }
        if (!syncs(r.providerKey, store)) {
          throw fail(409, 'NOT_SUPPORTED', `${label(r)} cannot be compared yet`);
        }
        if (r.providerSync?.settled && r.providerSync.outcome === 'FAILED') {
          throw fail(503, 'PROVIDER_UNAVAILABLE', 'The provider cannot be reached right now.');
        }
        return compare(r, q);
      }),
  } satisfies Pick<PayrollClient, 'syncResult' | 'matchWorker' | 'compareWithProvider'>;
  return { client, startSync };
}
