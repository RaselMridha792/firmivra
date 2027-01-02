import {
  type BookkeepingTransactionRow,
  ListBookkeepingTransactionsQuery,
  BookkeepingRecordsQuery,
  recordsRange,
  BOOKKEEPING_RECORDS_LIMIT,
  type BookkeepingRefundRow,
  type BookkeepingSettlementRow,
  type BookkeepingReportFigures,
  type BookkeepingReportVersionRow,
  AttachBookkeepingReceiptRequest,
  BulkBookkeepingTransactionsRequest,
  CategorizeBookkeepingTransactionRequest,
  ExcludeBookkeepingTransactionRequest,
  MatchBookkeepingTransferRequest,
  SplitBookkeepingTransactionRequest,
  ApiRequestError,
  AddBookkeepingAccountRequest,
  AddBookkeepingClientRequest,
  AddBookkeepingReportRequest,
  BOOKKEEPING_PROVIDERS,
  BookkeepingAssignRequest,
  BookkeepingClientsQuery,
  BookkeepingListQuery,
  BookkeepingOverviewQuery,
  BookkeepingPauseRequest,
  BookkeepingPeriodsQuery,
  BookkeepingReasonRequest,
  BookkeepingReopenRequest,
  BookkeepingReportsQuery,
  BookkeepingSendBackRequest,
  SendBookkeepingPeriodBackRequest,
  type BookkeepingReportPreview,
  SaveBookkeepingCustomDefinitionRequest,
  type BookkeepingCustomDefinition,
  AddBookkeepingAdjustmentRequest,
  AddBookkeepingEvidenceRequest,
  type BookkeepingReportAdjustment,
  type BookkeepingReportDraft,
  type BookkeepingReportEvidenceRow,
  SetBookkeepingReviewRequest,
  BookkeepingStatusRequest,
  ConnectBookkeepingRequest,
  CreateBookkeepingPeriodRequest,
  StartBookkeepingWorkflowRequest,
  closeItemsFromSteps,
  workflowPeriodEnd,
  ClearBookkeepingReconciliationItemsRequest,
  CreateBookkeepingReconciliationRequest,
  DEFAULT_CLOSE_CHECKLIST,
  DeliverBookkeepingReportRequest,
  LogBookkeepingActivityRequest,
  SaveBookkeepingSettingsRequest,
  UpdateBookkeepingAccountRequest,
  UpdateBookkeepingClientRequest,
  UpdateBookkeepingCloseItemRequest,
  UpdateBookkeepingConnectionRequest,
  UpdateBookkeepingPeriodRequest,
  UpdateBookkeepingReconciliationRequest,
  UpdateBookkeepingReportRequest,
  parseInput,
  type BookkeepingAccount,
  type BookkeepingActivity,
  type BookkeepingClient,
  type BookkeepingClientRow,
  type BookkeepingClientWorkspace,
  type BookkeepingConnection,
  type BookkeepingOverview,
  type BookkeepingPeriod,
  type BookkeepingPeriodSummary,
  type BookkeepingReconciliation,
  type BookkeepingReportRow,
  type BookkeepingSettings,
  type BookkeepingStatementRead,
  type BookkeepingStatus,
  type MemberRef,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { mockMe } from './appointments';
import { mockFirmDocument } from './documents';
import { setTimelineSource } from './client-timeline';
import { registerServiceEngagement } from './service-engagements';
import { teamFixtures } from './team';
import { catalogPlanRef } from './services-pricing';

/**
 * Mock data for `api.bookkeeping` (R38 contract, Bookkeeping). Synthetic firms only, dated around
 * today. It checks input with the contract's schemas and answers its codes: PERIOD_STATE,
 * PERIOD_LOCKED, CLOSE_ITEMS_OPEN, RECON_STATE, RECON_DIFFERENCE, REPORT_STATE, NOT_CONNECTED,
 * CONNECTION_EXISTS, DUPLICATE, ALREADY_BOOKKEEPING_CLIENT, FORBIDDEN. Nothing syncs for real: a
 * sync only stamps the time. `empty: true` (NEXT_PUBLIC_API_MOCK_EMPTY=bookkeeping) starts with no
 * bookkeeping clients.
 */
type MockRole = 'OWNER' | 'ADMIN' | 'STAFF';
interface Options {
  role?: MockRole;
  empty?: boolean;
}
type Status = BookkeepingStatus;
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const copy = <T>(v: T): T => structuredClone(v);
const nowIso = () => new Date().toISOString();
const MAYA: MemberRef = { userId: '0199c0f0-0b00-7000-8000-000000000011', name: 'Alex Rivera' };
const SAM: MemberRef = { userId: '0199c0f0-0b00-7000-8000-000000000012', name: 'Sam Staff' };
/** A team mock member by user id (the Assign dialog lists the team), else the signed-in user. */
const memberRef = (userId: string): MemberRef => {
  const m = teamFixtures().find((t) => t.user.id === userId);
  return m ? { userId, name: m.user.name } : { ...mockMe, userId };
};
/**
 * Review 3 (Flow-N4): the team Choose Reviewer draws on, with roles. GET .../bookkeeping/reviewers
 * leaves out Read Only and Client Support (view-only on Bookkeeping), and choosing one is refused,
 * as the API does.
 */
const TEAM: readonly { ref: MemberRef; role: string }[] = [
  { ref: { userId: '0199b6a0-0000-7000-8000-0000000000f1', name: 'Sam Staff' }, role: 'STAFF' },
  {
    ref: { userId: '0199c0f0-0b00-7000-8000-000000000001', name: 'Kevin Martin' },
    role: 'BOOKKEEPER',
  },
  { ref: { userId: '0199c0f0-0b00-7000-8000-000000000002', name: 'Alicia Park' }, role: 'MANAGER' },
  {
    ref: { userId: '0199c0f0-0b00-7000-8000-0000000000a1', name: 'Riley Reader' },
    role: 'READ_ONLY',
  },
  {
    ref: { userId: '0199c0f0-0b00-7000-8000-0000000000a2', name: 'Casey Support' },
    role: 'CLIENT_SUPPORT',
  },
];
const reviewersList = (): MemberRef[] =>
  TEAM.filter((m) => m.role !== 'READ_ONLY' && m.role !== 'CLIENT_SUPPORT').map((m) => m.ref);
const reviewerRef = (userId: string): MemberRef =>
  reviewersList().find((m) => m.userId === userId) ?? memberRef(userId);
const day = (d: Date) => d.toISOString().slice(0, 10);
const monthOf = (back: number) => {
  const t = new Date();
  const start = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - back, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { start, end };
};
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const labelOf = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const uid = (block: string, n: number) =>
  `0199c0f0-${block}-7000-8000-${String(n).padStart(12, '0')}`;

const SEED = [
  {
    name: 'Green Leaf Café LLC',
    type: 'BUSINESS',
    plan: 'Growth',
    sw: 'quickbooks',
    status: 'ON_TRACK',
    base: 24_580,
  },
  {
    name: 'Turner Group LLC',
    type: 'BUSINESS',
    plan: 'Elite',
    sw: 'xero',
    status: 'NEEDS_ATTENTION',
    base: 41_200,
  },
  {
    name: 'Davis Consulting',
    type: 'BUSINESS',
    plan: 'Foundation',
    sw: 'quickbooks',
    status: 'MISSING_DOCUMENTS',
    base: 18_900,
  },
  {
    name: 'Walker Properties',
    type: 'BUSINESS',
    plan: 'Growth',
    sw: null,
    status: 'ON_TRACK',
    base: 33_400,
  },
  {
    name: 'Jordan Services',
    type: 'BUSINESS',
    plan: 'Starter',
    sw: 'freshbooks',
    status: 'OVERDUE',
    base: 12_300,
  },
  {
    name: 'Smith Enterprises',
    type: 'BUSINESS',
    plan: 'Growth',
    sw: 'quickbooks',
    status: 'ON_TRACK',
    base: 29_750,
  },
  {
    name: 'Thompson Holdings',
    type: 'BUSINESS',
    plan: 'Elite',
    sw: 'zoho_books',
    status: 'NEEDS_ATTENTION',
    base: 52_100,
  },
  {
    name: 'Roberts & Co.',
    type: 'INDIVIDUAL',
    plan: 'Foundation',
    sw: null,
    status: 'NOT_STARTED',
    base: 0,
  },
] as const;

/**
 * Bookkeeping Review 3 (I01): each provider's setup in Firmivra as the API reads it from
 * Integrations. QuickBooks is Ready here so the mock's syncs run; Xero is Developer setup pending
 * (Turner Group shows the three steps waiting on it).
 */
const PROVIDER_SETUP: BookkeepingClientWorkspace['providerSetup'] = {
  quickbooks: {
    readiness: 'READY',
    nextStep: { who: 'FIRM', what: 'Connect it here: you sign in to QuickBooks Online.' },
  },
  xero: {
    readiness: 'SETUP_PENDING',
    nextStep: {
      who: 'FIRMIVRA',
      what: 'Firmivra finishes its developer setup with Xero. Then you sign in here.',
    },
  },
};
const providerSetupOf = (conns: readonly { provider: string }[]) =>
  Object.fromEntries(
    conns.flatMap((c) =>
      PROVIDER_SETUP[c.provider] ? [[c.provider, PROVIDER_SETUP[c.provider]!]] : [],
    ),
  );

interface Ws extends BookkeepingClientWorkspace {
  _syncRuns: Map<string, import('@firmivra/types').BookkeepingSyncRun[]>;
}

const LEDGER_CATEGORIES = [
  ['Sales Revenue', 'INCOME'],
  ['Office Supplies', 'EXPENSE'],
  ['Rent', 'EXPENSE'],
  ['Software Subscriptions', 'EXPENSE'],
] as const;
const LEDGER_LINES = [
  ['Fake Card Payout', 'Card sales payout', 'CREDIT', 'PAYOUT', 0, 'CATEGORIZED'],
  ['Fake Paper Supply Co', 'Printer paper and toner', 'DEBIT', 'STANDARD', 1, 'CATEGORIZED'],
  ['Fake Property Group', 'Monthly rent', 'DEBIT', 'STANDARD', 2, 'CATEGORIZED'],
  ['Fake Cloud Tools', 'Software subscription', 'DEBIT', 'STANDARD', 3, 'MATCHED'],
  ['Fake Coffee Roasters', 'Card purchase', 'DEBIT', 'STANDARD', null, 'UNCATEGORIZED'],
  ['Fake Hardware Store', 'Card purchase', 'DEBIT', 'STANDARD', null, 'UNCATEGORIZED'],
  ['Fake Bank', 'Monthly service fee', 'DEBIT', 'FEE', null, 'NEEDS_REVIEW'],
  ['Transfer to savings', 'Online transfer', 'DEBIT', 'TRANSFER', null, 'EXCLUDED'],
] as const;
let ledgers: Map<string, BookkeepingTransactionRow[]> | undefined;
/** The client's mock ledger: lines on its first account over the last weeks; none without one. */
function ledgerOf(c: {
  id: string;
  accounts: { id: string; name: string; mask: string | null }[];
}) {
  ledgers ??= new Map();
  let rows = ledgers.get(c.id);
  if (!rows) {
    const account = c.accounts[0];
    rows = !account
      ? []
      : LEDGER_LINES.flatMap(([payee, description, direction, kind, cat, status], i) =>
          [0, 1].map((round) => {
            const n = i * 2 + round + 1;
            const day = new Date(Date.now() - (n * 3 + round) * 86_400_000)
              .toISOString()
              .slice(0, 10);
            return {
              id: uid('b970', n + Number(c.id.slice(-4)) * 100),
              transactionDate: day,
              description,
              payee,
              amountCents: 1250 + ((n * 7919) % 90000),
              direction,
              kind,
              status,
              account: { id: account.id, name: account.name, mask: account.mask },
              category:
                cat === null
                  ? null
                  : { id: uid('b960', cat + 1), name: LEDGER_CATEGORIES[cat]![0] },
              source: 'SYNC' as const,
              splitCount: 0,
              hasReceipt: n % 5 === 0,
              cleared: status === 'MATCHED',
            };
          }),
        ).sort((a, b) => (a.transactionDate < b.transactionDate ? 1 : -1));
    ledgers.set(c.id, rows);
  }
  return rows;
}

/** Review 3 (Flow-N11): the refunds and settlement the mock Refund and Settlement figures are made of. */
const mockRefundRecords: BookkeepingRefundRow[] = [
  {
    id: uid('b970', 1),
    kind: 'REFUND_ISSUED',
    processor: 'Stripe',
    refundDate: '2026-10-08',
    amountCents: 12_500,
    reason: 'Damaged item',
    method: 'Card',
    status: 'COMPLETED',
    disputeStatus: null,
    includeInReport: true,
    category: null,
    transactionId: null,
  },
  {
    id: uid('b970', 2),
    kind: 'CHARGEBACK',
    processor: 'Stripe',
    refundDate: '2026-10-20',
    amountCents: 4_000,
    reason: null,
    method: null,
    status: 'PENDING',
    disputeStatus: 'OPEN',
    includeInReport: true,
    category: null,
    transactionId: null,
  },
];
const mockSettlementRecords: BookkeepingSettlementRow[] = [
  {
    id: uid('b971', 1),
    processor: 'Stripe',
    periodStart: '2026-10-01',
    periodEnd: '2026-10-14',
    payoutDate: '2026-10-15',
    grossCents: 100_000,
    refundsCents: 2_000,
    chargebacksCents: 0,
    feesCents: 2_900,
    adjustmentsCents: 0,
    netPayoutCents: 95_100,
    status: 'MATCHED',
    depositTransactionId: null,
    note: null,
  },
];

/** BK-RPT part 1: the mock's period for every report's figures. */
const MOCK_REPORT_PERIOD = { start: '2026-10-01', end: '2026-10-31' };
/** The days of a mock report: a summary's quarter or year so far, else the period. */
const mockPeriodOf = (type: string) =>
  type === 'QUARTERLY_REVIEW'
    ? { start: '2026-07-01', end: '2026-09-30' }
    : type === 'YEAR_TO_DATE_SUMMARY'
      ? { start: '2026-01-01', end: '2026-10-31' }
      : MOCK_REPORT_PERIOD;
let reportVersionStore: Map<string, BookkeepingReportVersionRow[]> | undefined;
/** The report versions generated in the page, made on first use. */
const reportVersions = () => (reportVersionStore ??= new Map());
/** The accounts a mock Balance Sheet has no statement for (generating waits for them). */
const mockMissingStatements = (type: string) => (type === 'BALANCE_SHEET' ? ['Business Card'] : []);
/** Review 2 (RP03): the reports that read the P&L, and what they say before its source is set. */
const pnlType = (t: string) =>
  t === 'PROFIT_LOSS' || t === 'QUARTERLY_REVIEW' || t === 'YEAR_TO_DATE_SUMMARY';
/** Review 3 (Flow-N11): a Custom report before its sections are chosen, as the API says. */
const CUSTOM_SETUP_REASON =
  'Set up this custom report first: choose its sections and filters in Edit Custom Report.';
const PNL_SOURCE_REASON =
  "Choose where this client's P&L comes from first, in the client's Settings: the connected accounting software (QuickBooks...) or figures entered in Firmivra from what the client provides. The two are never added together.";
/** Review 2 (RP03): a P&L entered in Firmivra is its period's income and expenses, as the API makes it. */
function enteredPnl(
  basis: 'CASH' | 'ACCRUAL' | null,
  incomeCents: number,
  expensesCents: number,
): BookkeepingReportFigures {
  return {
    type: 'PROFIT_LOSS',
    basis: 'CASH',
    basisNote:
      basis === 'ACCRUAL'
        ? 'Shown as entered: the income and expenses were entered for the period, not worked out from invoices and bills.'
        : null,
    notes: [
      "Made in Firmivra from the income and expenses entered for the period. The ledger's transactions are not added in, so nothing is counted twice.",
    ],
    sections: [
      {
        title: 'Income',
        rows: [{ label: 'Income (entered)', amountCents: incomeCents }],
        totalCents: incomeCents,
      },
      { title: 'Cost of Goods Sold', rows: [], totalCents: 0 },
      {
        title: 'Expenses',
        rows: [{ label: 'Expenses (entered)', amountCents: expensesCents }],
        totalCents: expensesCents,
      },
    ],
    totals: {
      incomeCents,
      costOfGoodsCents: 0,
      expensesCents,
      netIncomeCents: incomeCents - expensesCents,
    },
    lineCount: 1,
    source: 'MANUAL',
  };
}
const ENTER_FIGURES_REASON =
  "Enter the period's income and expenses first: this client's P&L is made in Firmivra from the figures the client provides, so there is nothing to show yet.";
/** Synthetic figures for the types BK-RPT works out; null for the rest. */
/**
 * Review 3 (Flow-N11): a Custom report's figures from its definition, as the API works them out:
 * the P&L's sections and the lines by category (a category filter keeps only its rows), money in
 * and out per chosen account, and the definition's notes.
 */
function mockCustomFigures(
  def: BookkeepingCustomDefinition,
  accounts: readonly BookkeepingAccount[],
): BookkeepingReportFigures {
  const pnl = mockFigures('PROFIT_LOSS')!;
  const detail = mockFigures('TRANSACTION_DETAIL')!;
  const cats = new Set(def.filters.categoryIds);
  const keep = (s: BookkeepingReportFigures['sections'][number]) => {
    const rows = cats.size
      ? s.rows.filter((r) => r.source?.categoryId && cats.has(r.source.categoryId))
      : s.rows;
    return { ...s, rows, totalCents: rows.reduce((n, r) => n + (r.amountCents ?? 0), 0) };
  };
  const [income, cogs, expenses] = pnl.sections.map(keep) as [
    BookkeepingReportFigures['sections'][number],
    BookkeepingReportFigures['sections'][number],
    BookkeepingReportFigures['sections'][number],
  ];
  const chosen = def.filters.accountIds.length
    ? accounts.filter((a) => def.filters.accountIds.includes(a.id))
    : accounts.filter((a) => !a.archived);
  const net = income.totalCents - cogs.totalCents - expenses.totalCents;
  const byAccount = {
    title: 'By account',
    rows: chosen.map((a, i) => ({
      label: a.name,
      amountCents: i === 0 ? net : 0,
      count: i === 0 ? 12 : 0,
      source: { accountId: a.id },
    })),
    totalCents: chosen.length ? net : 0,
  };
  const byKey = {
    INCOME: income,
    COST_OF_GOODS: cogs,
    EXPENSES: expenses,
    BY_CATEGORY: keep(detail.sections[0]!),
    BY_ACCOUNT: byAccount,
    UNCATEGORIZED: cats.size
      ? { title: 'Uncategorized', rows: [], totalCents: 0 }
      : mockFigures('UNCATEGORIZED')!.sections[0]!,
  } as const;
  const totals: Record<string, number> = {};
  if (def.sections.includes('INCOME')) totals['incomeCents'] = income.totalCents;
  if (def.sections.includes('COST_OF_GOODS')) totals['costOfGoodsCents'] = cogs.totalCents;
  if (def.sections.includes('EXPENSES')) totals['expensesCents'] = expenses.totalCents;
  if (['INCOME', 'COST_OF_GOODS', 'EXPENSES'].every((k) => def.sections.includes(k as never)))
    totals['netIncomeCents'] = net;
  const names = LEDGER_CATEGORIES.flatMap((c, i) =>
    cats.has(uid('b960', i + 1)) ? [c[0] as string] : [],
  ).sort();
  return {
    ...pnl,
    type: 'CUSTOM',
    notes: [
      ...(def.filters.accountIds.length
        ? [
            `Only these accounts: ${chosen
              .map((a) => a.name)
              .sort()
              .join(', ')}.`,
          ]
        : []),
      ...(names.length ? [`Only these categories: ${names.join(', ')}.`] : []),
      ...(def.notes?.trim() ? [def.notes.trim()] : []),
    ],
    sections: def.sections.map((k) => byKey[k]),
    totals,
  };
}

function mockFigures(type: string): BookkeepingReportFigures | null {
  const base = {
    basis: 'CASH' as const,
    basisNote: null,
    notes: [] as string[],
    lineCount: 12,
    source: 'LEDGER' as const,
  };
  if (type === 'PROFIT_LOSS') {
    return {
      ...base,
      type,
      sections: [
        {
          title: 'Income',
          // Review 3 (Flow-N11): each row opens its lines (the ledger mock's category ids).
          rows: [
            { label: 'Sales', amountCents: 1_250_000, source: { categoryId: uid('b960', 1) } },
          ],
          totalCents: 1_250_000,
        },
        { title: 'Cost of Goods Sold', rows: [], totalCents: 0 },
        {
          title: 'Expenses',
          rows: [
            {
              label: 'Office Supplies',
              amountCents: 42_000,
              source: { categoryId: uid('b960', 2) },
            },
            { label: 'Rent', amountCents: 300_000, source: { categoryId: uid('b960', 3) } },
          ],
          totalCents: 342_000,
        },
      ],
      totals: {
        incomeCents: 1_250_000,
        costOfGoodsCents: 0,
        expensesCents: 342_000,
        netIncomeCents: 908_000,
      },
    };
  }
  if (type === 'TRIAL_BALANCE') {
    return {
      ...base,
      type,
      sections: [
        {
          title: 'Trial Balance',
          rows: [
            { label: 'Operating Checking', debitCents: 1_250_000, creditCents: 342_000 },
            { label: 'Rent', debitCents: 300_000, creditCents: 0 },
            { label: 'Office Supplies', debitCents: 42_000, creditCents: 0 },
            { label: 'Sales', debitCents: 0, creditCents: 1_250_000 },
          ],
          totalCents: 0,
        },
      ],
      totals: { debitsCents: 1_592_000, creditsCents: 1_592_000 },
    };
  }
  if (type === 'TRANSACTION_DETAIL' || type === 'UNCATEGORIZED') {
    return {
      ...base,
      type,
      lineCount: type === 'UNCATEGORIZED' ? 2 : 12,
      sections: [
        {
          title: type === 'UNCATEGORIZED' ? 'Uncategorized' : 'By category',
          rows: [
            {
              label: 'Uncategorized',
              amountCents: -18_500,
              count: 2,
              source: { status: 'UNCATEGORIZED' as const },
            },
          ],
          totalCents: -18_500,
        },
      ],
      totals: { netCents: -18_500, inCents: 0, outCents: 18_500 },
    };
  }
  // BK-RPT part 2: statements, status and documents (synthetic; the API works them out).
  if (type === 'GENERAL_LEDGER') {
    return {
      ...base,
      type,
      sections: [
        {
          title: 'Bank and Card Accounts',
          rows: [
            { label: 'Operating Checking', debitCents: 1_250_000, creditCents: 342_000, count: 12 },
          ],
          totalCents: 908_000,
        },
        {
          title: 'Income',
          rows: [{ label: 'Sales', debitCents: 0, creditCents: 1_250_000, count: 4 }],
          totalCents: -1_250_000,
        },
        {
          title: 'Expenses',
          rows: [
            { label: 'Office Supplies', debitCents: 42_000, creditCents: 0, count: 6 },
            { label: 'Rent', debitCents: 300_000, creditCents: 0, count: 2 },
          ],
          totalCents: 342_000,
        },
      ],
      totals: { debitsCents: 1_592_000, creditsCents: 1_592_000 },
    };
  }
  if (type === 'BALANCE_SHEET') {
    return {
      ...base,
      type,
      lineCount: 1,
      notes: [
        "Balances are each account's statement ending balance for the period. Other assets, liabilities and owner's equity need opening balances, which are not recorded yet, so net assets stand in for equity.",
        'No statement balance yet for Business Card.',
      ],
      sections: [
        {
          title: 'Assets',
          rows: [{ label: 'Operating Checking', amountCents: 1_408_000 }],
          totalCents: 1_408_000,
        },
        { title: 'Liabilities', rows: [], totalCents: 0 },
      ],
      totals: { assetsCents: 1_408_000, liabilitiesCents: 0, netAssetsCents: 1_408_000 },
    };
  }
  if (type === 'CASH_FLOW') {
    return {
      ...base,
      type,
      sections: [
        {
          title: 'Operating Activities',
          rows: [
            { label: 'Office Supplies', amountCents: -42_000, count: 6 },
            { label: 'Rent', amountCents: -300_000, count: 2 },
            { label: 'Sales', amountCents: 1_250_000, count: 4 },
          ],
          totalCents: 908_000,
        },
        { title: 'Investing Activities', rows: [], totalCents: 0 },
        { title: 'Financing Activities', rows: [], totalCents: 0 },
      ],
      totals: {
        beginningCashCents: 500_000,
        operatingCents: 908_000,
        investingCents: 0,
        financingCents: 0,
        netChangeCents: 908_000,
        endingCashCents: 1_408_000,
        statementEndingCents: 1_408_000,
        differenceCents: 0,
      },
    };
  }
  if (type === 'RECONCILIATION') {
    return {
      ...base,
      type,
      lineCount: 1,
      sections: [
        {
          title: 'Operating Checking (approved)',
          rows: [
            { label: 'Statement beginning balance', amountCents: 500_000 },
            { label: 'Statement ending balance', amountCents: 1_408_000 },
            { label: 'Cleared balance', amountCents: 1_408_000, count: 12 },
            { label: 'Difference', amountCents: 0 },
            { label: 'Open exceptions', count: 0 },
          ],
          totalCents: 0,
        },
        {
          title: 'Refunds and Chargebacks',
          rows: [{ label: 'Refund issued (completed)', amountCents: 12_500, count: 1 }],
          totalCents: 12_500,
        },
        { title: 'Settlements', rows: [], totalCents: 0 },
      ],
      totals: {
        accountsCount: 1,
        approvedCount: 1,
        openCount: 0,
        differenceCents: 0,
        refundsCents: 12_500,
        settlementsNetCents: 0,
      },
    };
  }
  // Review 2 (RP01).
  if (type === 'REFUND') {
    return {
      ...base,
      type,
      lineCount: 2,
      sections: [
        {
          title: 'Refunds Issued to Customers',
          rows: [{ label: 'Completed', amountCents: 12_500, count: 1 }],
          totalCents: 12_500,
        },
        { title: 'Refunds Received from Vendors', rows: [], totalCents: 0 },
        {
          title: 'Chargebacks',
          rows: [{ label: 'Pending', amountCents: 4_000, count: 1 }],
          totalCents: 4_000,
        },
        {
          title: 'By Reason',
          rows: [
            { label: 'Damaged item', amountCents: 12_500, count: 1 },
            { label: 'No reason given', amountCents: 4_000, count: 1 },
          ],
          totalCents: 16_500,
        },
      ],
      totals: {
        refundsIssuedCents: 12_500,
        refundsReceivedCents: 0,
        chargebacksCents: 4_000,
        pendingCount: 1,
      },
    };
  }
  if (type === 'SETTLEMENT') {
    return {
      ...base,
      type,
      lineCount: 1,
      sections: [
        {
          title: 'Payouts',
          rows: [{ label: 'Stripe 2026-10-15 (matched)', amountCents: 95_100 }],
          totalCents: 95_100,
        },
        {
          title: 'Totals',
          rows: [
            { label: 'Gross', amountCents: 100_000, count: 1 },
            { label: 'Refunds', amountCents: -2_000 },
            { label: 'Chargebacks', amountCents: 0 },
            { label: 'Fees', amountCents: -2_900 },
            { label: 'Adjustments', amountCents: 0 },
            { label: 'Not matched to a deposit', count: 0 },
          ],
          totalCents: 95_100,
        },
      ],
      totals: { grossCents: 100_000, feesCents: 2_900, netPayoutCents: 95_100, unmatchedCount: 0 },
    };
  }
  if (type === 'MISSING_DOCUMENTS') {
    return {
      ...base,
      type,
      lineCount: 2,
      sections: [
        {
          title: 'Receipts',
          rows: [{ label: 'Office Supplies', amountCents: 18_500, count: 2 }],
          totalCents: 18_500,
        },
        {
          title: 'Bank and Card Statements',
          rows: [{ label: 'Business Card', count: 1 }],
          totalCents: 0,
        },
      ],
      totals: { receiptsMissing: 2, amountWithoutReceiptCents: 18_500, statementsMissing: 1 },
    };
  }
  if (type === 'BOOKKEEPING_STATUS') {
    return {
      ...base,
      type,
      sections: [
        {
          title: 'Close',
          rows: [
            { label: 'Period: in progress' },
            { label: 'Close steps done', count: 3 },
            { label: 'Close steps open', count: 5 },
          ],
          totalCents: 0,
        },
      ],
      totals: { closeStepsDone: 3, closeStepsOpen: 5 },
    };
  }
  if (type === 'QUARTERLY_REVIEW' || type === 'YEAR_TO_DATE_SUMMARY') {
    // The summaries: the range's Profit & Loss, its net income month by month, and the ledger.
    const months =
      type === 'QUARTERLY_REVIEW'
        ? [
            { label: 'Jul 2026', amountCents: 310_000, count: 4 },
            { label: 'Aug 2026', amountCents: 286_000, count: 4 },
            { label: 'Sep 2026', amountCents: 312_000, count: 4 },
          ]
        : (
            [
              ['Jan', 80_000, 1],
              ['Feb', 85_000, 1],
              ['Mar', 90_000, 1],
              ['Apr', 92_000, 1],
              ['May', 88_000, 1],
              ['Jun', 95_000, 1],
              ['Jul', 93_000, 1],
              ['Aug', 97_000, 2],
              ['Sep', 94_000, 1],
              ['Oct', 94_000, 2],
            ] as const
          ).map(([m, amountCents, count]) => ({ label: `${m} 2026`, amountCents, count }));
    return {
      ...base,
      type,
      sections: [
        {
          title: 'Profit & Loss',
          rows: [
            { label: 'Income', amountCents: 1_250_000 },
            { label: 'Cost of Goods Sold', amountCents: 0 },
            { label: 'Expenses', amountCents: 342_000 },
            { label: 'Net Income', amountCents: 908_000 },
          ],
          totalCents: 908_000,
        },
        { title: 'Net Income by Month', rows: months, totalCents: 908_000 },
        {
          title: 'Ledger',
          rows: [
            { label: 'Lines', count: 12 },
            { label: 'Uncategorized', count: 1 },
            { label: 'Needs review', count: 0 },
            { label: 'Excluded', count: 0 },
          ],
          totalCents: 0,
        },
      ],
      totals: {
        incomeCents: 1_250_000,
        costOfGoodsCents: 0,
        expensesCents: 342_000,
        netIncomeCents: 908_000,
        months: months.length,
        uncategorized: 1,
      },
    };
  }
  return null;
}

/** BK-T01: a category of the mock ledger by id (404 for any other). */
function categoryOf(id: string) {
  const i = LEDGER_CATEGORIES.findIndex((_, n) => uid('b960', n + 1) === id);
  if (i < 0) throw fail(404, 'NOT_FOUND', 'That category was not found.');
  return { id, name: LEDGER_CATEGORIES[i]![0] };
}

/** The bookkeeping statuses in words, as the API writes them in Activity. */
const STATUS_WORDS: Record<BookkeepingClientWorkspace['status'], string> = {
  ON_TRACK: 'On track',
  NEEDS_ATTENTION: 'Needs attention',
  MISSING_DOCUMENTS: 'Missing documents',
  OVERDUE: 'Overdue',
  NOT_STARTED: 'Not started',
};

/** Review 3 follow-up (Dec 17): "today" on the mock firm's clock (LVP is in New York), as the API. */
const mockFirmToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

export function createBookkeepingMock({
  role = 'OWNER',
  empty = false,
}: Options = {}): BookkeepingClient {
  /** A split line's part categories (the mock keeps only the count on the line). */
  const mockSplitCategories = new Map<string, string[]>();
  let next = 9000;
  const id = (block: string) => uid(block, next++);
  const run = async <T>(work: () => T): Promise<T> => {
    await mockDelay();
    return copy(work());
  };
  const manage = () => {
    if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'This action is not permitted');
  };
  // Review 3 (Flow-N4): an Owner or Admin, or the assigned reviewer, approves or sends back.
  const reviews = (row: { reviewRouting: string | null; reviewer: MemberRef | null }) => {
    if (row.reviewRouting === 'ASSIGNED' && row.reviewer?.userId === mockMe.userId) return;
    manage();
  };
  /** Who reviews it, as the API checks it (SELF and NONE for an Owner or Admin). */
  const routed = (body: SetBookkeepingReviewRequest, preparer: string | null) => {
    const input = parseInput(SetBookkeepingReviewRequest, body);
    if (input.reviewRouting !== 'ASSIGNED') {
      manage();
      return { reviewRouting: input.reviewRouting, reviewer: null };
    }
    const who = input.reviewerUserId!;
    if (TEAM.some((m) => m.ref.userId === who) && !reviewersList().some((m) => m.userId === who))
      throw fail(409, 'NOT_A_MEMBER', 'That person cannot review Bookkeeping work.');
    if (preparer && who === preparer)
      throw fail(409, 'REVIEWER_IS_PREPARER', 'Choose a reviewer other than the preparer');
    return { reviewRouting: input.reviewRouting, reviewer: reviewerRef(who) };
  };
  /** An approval's checks and its change (approve, or ready with no review step). */
  const approveRecon = (r: BookkeepingReconciliation) => {
    const { p } = reconAt(r.id);
    applyFigures(p, r);
    if (!r.statementDocumentId)
      throw fail(
        409,
        'STATEMENTS_MISSING',
        'Attach the bank or credit card statement for this account and period, then approve.',
      );
    if (!r.withinTolerance) throw fail(409, 'RECON_DIFFERENCE', 'The difference must be zero.');
    if (r.exceptionsCount > 0) throw fail(409, 'RECON_STATE', 'Resolve the open exceptions first.');
    r.status = 'APPROVED';
    r.approvedAt = nowIso();
    r.approvedBy = mockMe;
    return r;
  };
  let settings: BookkeepingSettings = {
    defaultCadence: 'MONTHLY',
    closeTargetDay: 10,
    upcomingReportDays: 14,
    staleSyncHours: 48,
    reconToleranceCents: 0,
    statusRules: { missingDocumentsAfterDays: 7, overdueAfterDays: 3 },
    reminderDefaults: [{ daysBefore: 3, channels: ['EMAIL', 'PORTAL'] }],
    reportSchedule: [
      { report: 'PROFIT_LOSS', cadence: 'MONTHLY', dueDay: 15, delivery: 'PORTAL_AND_EMAIL' },
      { report: 'BALANCE_SHEET', cadence: 'MONTHLY', dueDay: 15, delivery: 'PORTAL' },
    ],
    documentChecklist: [
      { label: 'Bank statements', cadence: 'MONTHLY' },
      { label: 'Credit card statements', cadence: 'MONTHLY' },
    ],
    closeChecklist: DEFAULT_CLOSE_CHECKLIST.map((c) => ({ ...c })),
    updatedAt: null,
  };

  const clients: Ws[] = [];
  const periods = new Map<string, BookkeepingPeriod>();
  const reports = new Map<string, BookkeepingReportRow>();
  const syncRuns = new Map<string, import('@firmivra/types').BookkeepingSyncRun[]>();
  const activities = new Map<string, BookkeepingActivity[]>();

  const summaryOf = (p: BookkeepingPeriod): BookkeepingPeriodSummary => {
    const {
      bookkeepingClientId: _a,
      client: _b,
      readyForReviewAt: _c,
      readyForReviewBy: _d,
      approvedAt: _e,
      approvedBy: _f,
      closedAt: _g,
      closedBy: _h,
      reopenedAt: _i,
      reopenedBy: _j,
      reopenReason: _k,
      closeItems: _l,
      reconciliations: _m,
      accountsWithoutReconciliation: _n,
      reports: _o,
      ...rest
    } = p;
    void [_a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n, _o];
    return rest;
  };
  const progressOf = (p: BookkeepingPeriod) => {
    const req = p.closeItems.filter((c) => c.required);
    p.progress = {
      done: p.closeItems.filter((c) => c.completed).length,
      total: p.closeItems.length,
      requiredDone: req.filter((c) => c.completed).length,
      requiredTotal: req.length,
    };
  };
  const reconOf = (
    periodId: string,
    acct: BookkeepingAccount,
    start: string,
    end: string,
    begin: number,
    ending: number,
    cleared: number,
    status: BookkeepingReconciliation['status'],
  ): BookkeepingReconciliation => {
    const diff = ending - cleared;
    return {
      id: id('b700'),
      periodId,
      account: { id: acct.id, name: acct.name, type: acct.type, mask: acct.mask },
      statementStart: start,
      statementEnd: end,
      beginningBalanceCents: begin,
      endingBalanceCents: ending,
      clearedBalanceCents: cleared,
      clearedCount: 48,
      differenceCents: diff,
      // Zero tolerance (Oct 26): only a zero difference is approved, as the API does.
      toleranceCents: 0,
      withinTolerance: diff === 0,
      exceptionsCount: diff === 0 ? 0 : 3,
      statementDocumentId: null,
      status,
      readyForReviewAt: status === 'IN_PROGRESS' ? null : nowIso(),
      approvedAt: status === 'APPROVED' ? nowIso() : null,
      approvedBy: status === 'APPROVED' ? mockMe : null,
      reopenedAt: null,
      reopenReason: null,
      discrepancyNote: null,
      updatedAt: nowIso(),
      reviewRouting: null,
      reviewer: null,
    };
  };
  // BK-R01: which reconciliation each ledger line was cleared in, and the figures it gives.
  const clearedIn = new Map<string, string>();
  const reconAt = (rid: string) => {
    const p = [...periods.values()].find((x) => x.reconciliations.some((r) => r.id === rid));
    const r = p?.reconciliations.find((x) => x.id === rid);
    if (!p || !r) throw fail(404, 'NOT_FOUND', 'That reconciliation was not found.');
    return { p, r };
  };
  const accountType = (p: BookkeepingPeriod, r: BookkeepingReconciliation) =>
    findClient(p.bookkeepingClientId).accounts.find((a) => a.id === r.account.id)?.type ??
    r.account.type;
  const effect = (type: BookkeepingAccount['type'], direction: string, cents: number) =>
    (type === 'CREDIT_CARD' || type === 'LOAN') === (direction === 'DEBIT') ? cents : -cents;
  const reconLines = (p: BookkeepingPeriod, r: BookkeepingReconciliation) => {
    const all = ledgerOf(findClient(p.bookkeepingClientId)).filter(
      (t) => t.account.id === r.account.id,
    );
    // A matched feed item is the same money as the line it matched.
    const scope = all.filter(
      (t) =>
        t.transactionDate <= r.statementEnd &&
        t.status !== 'EXCLUDED' &&
        t.status !== 'MATCHED' &&
        (clearedIn.get(t.id) ?? r.id) === r.id,
    );
    return { all, scope };
  };
  const figuresOf = (p: BookkeepingPeriod, r: BookkeepingReconciliation) => {
    const { all, scope } = reconLines(p, r);
    if (!all.length) return null;
    const type = accountType(p, r);
    const cleared = scope.filter((t) => clearedIn.get(t.id) === r.id);
    const clearedBalanceCents =
      r.beginningBalanceCents +
      cleared.reduce((sum, t) => sum + effect(type, t.direction, t.amountCents), 0);
    return {
      clearedCount: cleared.length,
      clearedBalanceCents,
      differenceCents: r.endingBalanceCents - clearedBalanceCents,
      exceptionsCount: 0,
    };
  };
  const applyFigures = (p: BookkeepingPeriod, r: BookkeepingReconciliation) => {
    const f = figuresOf(p, r);
    if (!f) return;
    Object.assign(r, f);
    r.withinTolerance = f.differenceCents === 0;
  };
  const typedRefused = (input: {
    clearedBalanceCents?: number | undefined;
    clearedCount?: number | undefined;
    exceptionsCount?: number | undefined;
  }) => {
    for (const key of ['clearedBalanceCents', 'clearedCount', 'exceptionsCount'] as const)
      if (input[key] !== undefined)
        throw fail(
          400,
          'VALIDATION_FAILED',
          'This account has ledger lines: the figure comes from the lines cleared.',
        );
  };
  const reportRow = (
    c: Ws,
    type: BookkeepingReportRow['reportType'],
    period: BookkeepingPeriodSummary | null,
    status: BookkeepingReportRow['status'],
    dueOn: string | null,
  ): BookkeepingReportRow => {
    const names: Record<string, string> = {
      PROFIT_LOSS: 'Profit & Loss',
      BALANCE_SHEET: 'Balance Sheet',
      CASH_FLOW: 'Cash Flow',
      GENERAL_LEDGER: 'General Ledger',
      TRIAL_BALANCE: 'Trial Balance',
      TRANSACTION_DETAIL: 'Transaction Detail',
      UNCATEGORIZED: 'Uncategorized Transactions',
      RECONCILIATION: 'Reconciliation Report',
      REFUND: 'Refund Report',
      SETTLEMENT: 'Settlement Report',
      QUARTERLY_REVIEW: 'Quarterly Review',
      YEAR_TO_DATE_SUMMARY: 'Year-to-Date Summary',
      BOOKKEEPING_STATUS: 'Bookkeeping Status',
      MISSING_DOCUMENTS: 'Missing Documents',
      CUSTOM: 'Custom Report',
    };
    const r: BookkeepingReportRow = {
      id: id('b800'),
      bookkeepingClientId: c.id,
      client: {
        id: c.client.id,
        displayName: c.client.displayName,
        clientNumber: c.client.clientNumber,
        accountType: c.client.accountType,
      },
      periodId: period?.id ?? null,
      reportType: type,
      name: names[type] ?? type,
      customName: null,
      customDefinition: null,
      periodLabel: period?.label ?? 'Year to date',
      basis: 'ACCRUAL',
      dueOn,
      overdue: !!dueOn && dueOn < day(new Date()) && status !== 'DELIVERED',
      status,
      generatedAt: status === 'NOT_STARTED' ? null : nowIso(),
      generatedBy: status === 'NOT_STARTED' ? null : MAYA,
      reviewedAt: status === 'APPROVED' || status === 'DELIVERED' ? nowIso() : null,
      reviewedBy: status === 'APPROVED' || status === 'DELIVERED' ? mockMe : null,
      reviewNote: null,
      preparerNote: null,
      sentBack: null,
      deliveredAt: status === 'DELIVERED' ? nowIso() : null,
      deliveredBy: status === 'DELIVERED' ? mockMe : null,
      engagementReportId: status === 'DELIVERED' ? id('b900') : null,
      reviewRouting: null,
      reviewer: null,
    };
    reports.set(r.id, r);
    return r;
  };

  const seed = () => {
    SEED.forEach((s, i) => {
      const cid = uid('b100', i + 1);
      const ref = {
        id: uid('b050', i + 1),
        displayName: s.name,
        clientNumber: 1001 + i,
        accountType: s.type,
      };
      const conns: BookkeepingConnection[] = s.sw
        ? [
            {
              id: uid('b200', i + 1),
              provider: s.sw,
              label: BOOKKEEPING_PROVIDERS[s.sw],
              providerCompanyId: `co-${1000 + i}`,
              companyName: s.name,
              status: s.status === 'OVERDUE' ? 'ERROR' : 'CONNECTED',
              syncStatus:
                s.status === 'OVERDUE'
                  ? 'ERROR'
                  : s.status === 'NEEDS_ATTENTION'
                    ? 'STALE'
                    : 'SYNCED',
              lastSyncAt: new Date(Date.now() - (i + 1) * 3_600_000 * 7).toISOString(),
              lastSuccessfulSyncAt: new Date(Date.now() - (i + 1) * 3_600_000 * 7).toISOString(),
              lastErrorCode: s.status === 'OVERDUE' ? 'EXPIRED_TOKEN' : null,
              connectedAt: '2025-01-15T10:00:00.000Z',
              disconnectedAt: null,
            },
          ]
        : [];
      const accounts: BookkeepingAccount[] = s.base
        ? [
            {
              id: uid('b300', i * 10 + 1),
              name: 'Business Checking',
              type: 'BANK',
              institution: 'Chase',
              mask: '4821',
              connectionId: conns[0]?.id ?? null,
              currency: 'USD',
              balanceCents: 1_245_032 + i * 10_000,
              balanceAsOf: nowIso(),
              status: conns[0] ? 'CONNECTED' : 'DISCONNECTED',
              reconcile: true,
              archived: false,
            },
            {
              id: uid('b300', i * 10 + 2),
              name: 'Business Credit Card',
              type: 'CREDIT_CARD',
              institution: 'Amex',
              mask: '1005',
              connectionId: conns[0]?.id ?? null,
              currency: 'USD',
              balanceCents: -234_012,
              balanceAsOf: nowIso(),
              status: conns[0] ? 'CONNECTED' : 'DISCONNECTED',
              reconcile: true,
              archived: false,
            },
          ]
        : [];
      registerServiceEngagement({
        id: uid('b400', i + 1),
        clientId: ref.id,
        clientName: ref.displayName,
        kind: 'BOOKKEEPING',
        title: 'Bookkeeping',
        status: 'ACTIVE',
        workspaceId: cid,
      });
      const ws: Ws = {
        id: cid,
        client: { ...ref, email: `owner${i + 1}@example.test`, phone: `(555) 010-0${i + 1}00` },
        engagementId: uid('b400', i + 1),
        engagementStatus: 'ACTIVE',
        plan: s.plan,
        catalogServiceId: null,
        clientSince: '2024-01-15T10:00:00.000Z',
        assignedTo: i % 2 === 0 ? MAYA : SAM,
        reviewer: mockMe,
        status: s.status,
        statusSource: i === 1 ? 'MANUAL' : 'AUTOMATIC',
        statusReason: {
          ON_TRACK: null,
          NEEDS_ATTENTION: 'Sync is stale',
          MISSING_DOCUMENTS: '3 documents outstanding',
          OVERDUE: 'Sync failed Oct 12',
          NOT_STARTED: null,
        }[s.status],
        statusChangedAt: nowIso(),
        cadence: 'MONTHLY',
        cadenceMonths: null,
        closeTargetDay: settings.closeTargetDay,
        // Review 2 (RP03): the demo clients' P&L comes from their synced ledger.
        pnlSource: 'ACCOUNTING_SOFTWARE',
        nextReportDueOn:
          s.status === 'NOT_STARTED'
            ? null
            : day(new Date(Date.now() + (4 + (i % 3) * 7) * 86_400_000)),
        paused: false,
        pausedAt: null,
        pauseReason: null,
        archived: false,
        portalDefaults: { reports: true, tasks: true, documents: true, notes: false },
        alerts: {
          missingDocuments: true,
          staleSync: true,
          overdueClose: true,
          failedIntegration: true,
        },
        reportSchedule: null,
        documentChecklist: null,
        categorizationRules: i === 0 ? [{ match: 'AMAZON', category: 'Office supplies' }] : [],
        connections: conns,
        providerSetup: {},
        accounts,
        currentPeriod: null,
        kpis: {
          incomeCents: null,
          expensesCents: null,
          netProfitCents: null,
          uncategorizedCount: null,
        },
        yearToDate: null,
        trend: [],
        upcomingReports: [],
        shared: {
          openTasks: 3 + (i % 3),
          overdueTasks: i % 3 === 2 ? 1 : 0,
          documents: 12 + i,
          outstandingDocumentRequests: s.status === 'MISSING_DOCUMENTS' ? 3 : 0,
          notes: 2,
        },
        recentActivity: [],
        _syncRuns: new Map(),
      };
      clients.push(ws);
      activities.set(cid, [
        {
          id: id('ba00'),
          kind: 'STATUS_CHANGE',
          summary: `Status set to ${s.status.replace('_', ' ').toLowerCase()}`,
          actor: MAYA,
          createdAt: nowIso(),
        },
        {
          id: id('ba00'),
          kind: 'DOCUMENT_REQUEST',
          summary: 'Requested August statements',
          actor: SAM,
          createdAt: new Date(Date.now() - 86_400_000 * 4).toISOString(),
        },
      ]);
      if (s.base === 0) return;
      for (let back = 7; back >= 0; back -= 1) {
        const { start, end } = monthOf(back);
        const closed = back >= 2 || (back === 1 && s.status === 'ON_TRACK');
        const pstatus: BookkeepingPeriod['status'] = closed
          ? 'CLOSED'
          : back === 1
            ? 'READY_FOR_REVIEW'
            : 'IN_PROGRESS';
        const wave = 1 + Math.sin((7 - back + i) / 1.7) * 0.12;
        const income = Math.round(s.base * wave) * 100;
        const expenses = Math.round(s.base * wave * (0.58 + (i % 3) * 0.05)) * 100;
        const items = settings.closeChecklist.map((c, k) => ({
          id: id('b500'),
          itemKey: c.key,
          label: c.label,
          required: c.required,
          position: k,
          completed:
            closed ||
            (pstatus === 'READY_FOR_REVIEW' &&
              c.key !== 'reviewer_approval' &&
              c.key !== 'client_delivery') ||
            (back === 0 && k < 4),
          completedAt: null,
          completedBy: null,
          note: null,
        }));
        const periodId = id('b600');
        const p: BookkeepingPeriod = {
          id: periodId,
          kind: 'MONTH',
          periodStart: day(start),
          periodEnd: day(end),
          label: labelOf(start),
          status: pstatus,
          closeByOn: day(
            new Date(
              Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, settings.closeTargetDay),
            ),
          ),
          closeVersion: 1,
          overdue: s.status === 'OVERDUE' && back === 1,
          incomeCents: income,
          expensesCents: expenses,
          netProfitCents: income - expenses,
          figuresSource: i % 2 ? 'IMPORTED' : 'MANUAL',
          figuresAsOf: nowIso(),
          uncategorizedCount: closed ? 0 : 12 - back,
          progress: { done: 0, total: 0, requiredDone: 0, requiredTotal: 0 },
          bookkeepingClientId: cid,
          client: {
            id: ref.id,
            displayName: ref.displayName,
            clientNumber: ref.clientNumber,
            accountType: ref.accountType,
          },
          readyForReviewAt: null,
          readyForReviewBy: null,
          approvedAt: null,
          approvedBy: null,
          closedAt: closed ? nowIso() : null,
          closedBy: closed ? mockMe : null,
          reopenedAt: null,
          reopenedBy: null,
          reopenReason: null,
          sentBack: null,
          closeItems: items,
          reconciliations: [],
          accountsWithoutReconciliation: [],
          reports: [],
        };
        progressOf(p);
        for (const a of accounts) {
          const known = back < 4 || back === 0;
          if (known && back !== 0) {
            p.reconciliations.push(
              reconOf(
                periodId,
                a,
                day(start),
                day(end),
                100_000,
                150_000,
                closed ? 150_000 : 149_000,
                closed ? 'APPROVED' : 'IN_PROGRESS',
              ),
            );
          } else if (back === 0 || !known) {
            p.accountsWithoutReconciliation.push({ id: a.id, name: a.name });
          }
        }
        const due = closed
          ? day(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 15)))
          : ws.nextReportDueOn;
        const sm = summaryOf(p);
        p.reports.push(
          reportRow(
            ws,
            'PROFIT_LOSS',
            sm,
            closed ? 'DELIVERED' : back === 1 ? 'IN_REVIEW' : 'IN_PROGRESS',
            due,
          ),
          reportRow(ws, 'BALANCE_SHEET', sm, closed ? 'DELIVERED' : 'NOT_STARTED', due),
        );
        periods.set(p.id, p);
      }
    });
    for (const c of clients) refreshWs(c);
  };

  /** Recomputes everything a workspace derives from its periods and reports. */
  function refreshWs(c: Ws) {
    const own = [...periods.values()]
      .filter((p) => p.bookkeepingClientId === c.id)
      .sort((a, b) => a.periodStart.localeCompare(b.periodStart));
    const open = [...own].reverse().find((p) => p.status !== 'CLOSED');
    const cur = open ?? own[own.length - 1];
    c.currentPeriod = cur ? summaryOf(cur) : null;
    c.kpis = {
      incomeCents: cur?.incomeCents ?? null,
      expensesCents: cur?.expensesCents ?? null,
      netProfitCents: cur?.netProfitCents ?? null,
      uncategorizedCount: cur?.uncategorizedCount ?? null,
    };
    const yr = String(new Date().getUTCFullYear());
    const withFig = own.filter(
      (p) =>
        p.kind === 'MONTH' &&
        p.periodStart.startsWith(yr) &&
        p.incomeCents !== null &&
        p.expensesCents !== null,
    );
    const inc = withFig.reduce((n, p) => n + (p.incomeCents ?? 0), 0);
    const exp = withFig.reduce((n, p) => n + (p.expensesCents ?? 0), 0);
    c.yearToDate = withFig.length
      ? {
          incomeCents: inc,
          expensesCents: exp,
          netProfitCents: inc - exp,
          expenseRatioPercent: inc ? Math.round((exp / inc) * 1000) / 10 : null,
        }
      : null;
    c.trend = own
      .filter((p) => p.kind === 'MONTH' && p.incomeCents !== null && p.expensesCents !== null)
      .slice(-12)
      .map((p) => ({
        label: p.label,
        month: p.periodStart.slice(0, 7),
        incomeCents: p.incomeCents ?? 0,
        expensesCents: p.expensesCents ?? 0,
      }));
    c.upcomingReports = [...reports.values()]
      .filter((r) => r.bookkeepingClientId === c.id && r.status !== 'DELIVERED')
      .sort((a, b) => (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'))
      .slice(0, 4);
    c.recentActivity = (activities.get(c.id) ?? []).slice(0, 6);
    const lastSync = c.connections[0]?.lastSuccessfulSyncAt;
    void lastSync;
  }

  if (!empty) seed();

  const log = (c: Ws, kind: BookkeepingActivity['kind'], summary: string) => {
    const list = activities.get(c.id) ?? [];
    list.unshift({ id: id('ba00'), kind, summary, actor: mockMe, createdAt: nowIso() });
    activities.set(c.id, list);
  };
  // E01a A01: as the API, the client's Activity page lists this card's events (a note or an
  // upload it copies is listed there from its own record).
  setTimelineSource('bookkeeping', (clientId) =>
    clients
      .filter((c) => c.client.id === clientId)
      .flatMap((c) =>
        (activities.get(c.id) ?? [])
          .filter(
            (a) => a.kind !== 'NOTE' && !/^(Document uploaded|The client uploaded)/.test(a.summary),
          )
          .map((a) => ({
            id: a.id,
            kind: 'OTHER' as const,
            title: a.summary,
            summary: 'Bookkeeping',
            occurredAt: a.createdAt,
            href: `/bookkeeping/clients/${c.id}`,
            createdBy: a.actor,
          })),
      ),
  );
  const findClient = (cid: string) => {
    const c = clients.find((x) => x.id === cid);
    if (!c) throw fail(404, 'NOT_FOUND', 'That bookkeeping client was not found.');
    return c;
  };
  /** BK-T01: one of the client's mock ledger lines (404 for any other). */
  const lineOf = (cid: string, txnId: string) => {
    const t = ledgerOf(findClient(cid)).find((x) => x.id === txnId);
    if (!t) throw fail(404, 'NOT_FOUND', 'That transaction was not found.');
    return t;
  };
  const view = (c: Ws): BookkeepingClientWorkspace => {
    refreshWs(c);
    const { _syncRuns: _unused, ...rest } = c;
    void _unused;
    return { ...rest, providerSetup: providerSetupOf(c.connections) };
  };
  const findPeriod = (pid: string) => {
    const p = periods.get(pid);
    if (!p) throw fail(404, 'NOT_FOUND', 'That period was not found.');
    return p;
  };
  /** BK-RPT, as the API: a period's report never skips its reconciliation, or (delivered) its close. */
  const reportGate = (pid: string | null, close: boolean) => {
    const p = pid ? periods.get(pid) : undefined;
    if (!p) return;
    const open = p.reconciliations.filter((x) => x.status !== 'APPROVED').length;
    if (open)
      throw fail(
        409,
        'RECON_OPEN',
        `Approve every reconciliation of this period first (${open} open).`,
      );
    if (close && p.status !== 'APPROVED' && p.status !== 'CLOSED')
      throw fail(409, 'PERIOD_STATE', "Approve the period's close before delivering its report.");
  };
  const touchPeriod = (p: BookkeepingPeriod) => {
    progressOf(p);
    p.closeVersion += 1;
    const c = findClient(p.bookkeepingClientId);
    refreshWs(c);
    return p;
  };
  const locked = (p: BookkeepingPeriod) => {
    if (p.status === 'CLOSED')
      throw fail(409, 'PERIOD_LOCKED', 'This period is closed. Reopen it to change it.');
  };
  const findReport = (rid: string) => {
    const r = reports.get(rid);
    if (!r) throw fail(404, 'NOT_FOUND', 'That report was not found.');
    return r;
  };
  const syncStamp = (c: Ws) => {
    if (c.connections.length === 0)
      throw fail(409, 'NOT_CONNECTED', 'This client has no accounting software connected.');
    for (const k of c.connections) {
      if (k.status === 'DISCONNECTED') continue;
      k.lastSyncAt = nowIso();
      k.lastSuccessfulSyncAt = nowIso();
      k.syncStatus = 'SYNCED';
      k.status = 'CONNECTED';
      k.lastErrorCode = null;
      const runs = syncRuns.get(k.id) ?? [];
      runs.unshift({
        id: id('bb00'),
        trigger: 'MANUAL',
        outcome: 'SUCCESS',
        startedAt: nowIso(),
        finishedAt: nowIso(),
        errorCode: null,
        message: null,
        counts: { transactions: 42 },
        requestedBy: mockMe,
      });
      syncRuns.set(k.id, runs);
    }
    log(c, 'SYNC', 'Sync requested');
  };

  const rowOf = (c: Ws): BookkeepingClientRow => {
    const sw = c.connections.find((k) => k.status !== 'DISCONNECTED');
    return {
      id: c.id,
      client: {
        id: c.client.id,
        displayName: c.client.displayName,
        clientNumber: c.client.clientNumber,
        accountType: c.client.accountType,
      },
      engagementId: c.engagementId,
      plan: c.plan,
      assignedTo: c.assignedTo,
      software: sw ? { key: sw.provider, label: sw.label, status: sw.status } : null,
      status: c.status,
      statusSource: c.statusSource,
      statusReason: c.statusReason,
      cadence: c.cadence,
      syncStatus: sw?.syncStatus ?? 'NOT_CONNECTED',
      lastSyncedAt: sw?.lastSuccessfulSyncAt ?? null,
      nextReportDueOn: c.nextReportDueOn,
      paused: c.paused,
    };
  };
  const inUpcoming = (d: string | null) => {
    if (!d) return false;
    const t = day(new Date());
    return d >= t && d <= day(new Date(Date.now() + settings.upcomingReportDays * 86_400_000));
  };
  const pct = (cur: number, prev: number | null) =>
    prev && prev !== 0 ? Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10 : null;
  const range = (key: string): { from: string; to: string; pfrom: string; pto: string } => {
    const t = new Date();
    const y = t.getUTCFullYear();
    const m = t.getUTCMonth();
    const utc = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd));
    if (key === 'LAST_MONTH')
      return {
        from: day(utc(y, m - 1, 1)),
        to: day(utc(y, m, 0)),
        pfrom: day(utc(y, m - 2, 1)),
        pto: day(utc(y, m - 1, 0)),
      };
    if (key === 'THIS_QUARTER') {
      const q = Math.floor(m / 3) * 3;
      return {
        from: day(utc(y, q, 1)),
        to: day(utc(y, q + 3, 0)),
        pfrom: day(utc(y, q - 3, 1)),
        pto: day(utc(y, q, 0)),
      };
    }
    if (key === 'THIS_YEAR')
      return {
        from: day(utc(y, 0, 1)),
        to: day(utc(y, 12, 0)),
        pfrom: day(utc(y - 1, 0, 1)),
        pto: day(utc(y - 1, 12, 0)),
      };
    return {
      from: day(utc(y, m, 1)),
      to: day(utc(y, m + 1, 0)),
      pfrom: day(utc(y, m - 1, 1)),
      pto: day(utc(y, m, 0)),
    };
  };

  /** The list's filters, without its tab (as the API's where() without the tab). */
  const filtered = (query: Omit<BookkeepingClientsQuery, 'tab'>) => {
    const term = query.search?.toLowerCase();
    return (
      clients
        // Review 3 (L02): `archived=true` lists only the archived clients.
        .filter((c) => (query.archived === 'true' ? c.archived : !c.archived))
        .filter(
          (c) =>
            (!term ||
              `${c.client.displayName} ${c.client.clientNumber}`.toLowerCase().includes(term)) &&
            (!query.clientType || c.client.accountType === query.clientType) &&
            (!query.plan || c.plan === query.plan) &&
            (!query.assignedUserId || c.assignedTo?.userId === query.assignedUserId) &&
            (!query.paused || String(c.paused) === query.paused) &&
            (!query.status || c.status === query.status),
        )
        .filter((c) => {
          if (!query.software) return true;
          const sw = c.connections.find((k) => k.status !== 'DISCONNECTED');
          return query.software === 'NOT_CONNECTED' ? !sw : sw?.provider === query.software;
        })
        .filter(
          (c) =>
            (!query.reportDueFrom || (c.nextReportDueOn ?? '') >= query.reportDueFrom) &&
            (!query.reportDueTo || (!!c.nextReportDueOn && c.nextReportDueOn <= query.reportDueTo)),
        )
    );
  };
  // Review 2 (D01): ACTIVE and UPCOMING leave paused clients out, as the API does.
  const tabOf = (c: Ws, t: string) =>
    t === 'ALL'
      ? true
      : t === 'ACTIVE'
        ? !c.paused
        : t === 'UPCOMING'
          ? inUpcoming(c.nextReportDueOn) && !c.paused
          : c.status === t;

  // Review 3 (Flow-N1/N10): each report's draft adjustments and evidence (never the ledger's).
  const reportDrafts = new Map<
    string,
    { adjustments: BookkeepingReportAdjustment[]; evidence: BookkeepingReportEvidenceRow[] }
  >();
  const draftStore = (rid: string) => {
    const got = reportDrafts.get(rid) ?? { adjustments: [], evidence: [] };
    reportDrafts.set(rid, got);
    return got;
  };
  /** As the API: a report that lists records or counts takes no adjustments. */
  const takesAdjustments = (f: BookkeepingReportFigures) =>
    f.source === 'LEDGER' &&
    ![
      'UNCATEGORIZED',
      'RECONCILIATION',
      'BOOKKEEPING_STATUS',
      'MISSING_DOCUMENTS',
      'REFUND',
      'SETTLEMENT',
    ].includes(f.type);
  /** The mock's P&L with the adjustments applied by category (other types stay as they are). */
  const revise = (
    f: BookkeepingReportFigures,
    adjustments: readonly BookkeepingReportAdjustment[],
  ): BookkeepingReportFigures => {
    if (f.type !== 'PROFIT_LOSS' || !adjustments.length) return f;
    const sections = f.sections.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r })) }));
    const typeOf = (id: string) =>
      LEDGER_CATEGORIES.find((_, n) => uid('b960', n + 1) === id)?.[1] ?? 'EXPENSE';
    const move = (cat: { id: string; name: string }, cents: number) => {
      const income = typeOf(cat.id) === 'INCOME';
      const section = sections.find((s) => s.title === (income ? 'Income' : 'Expenses'))!;
      let row = section.rows.find((r) => r.source?.categoryId === cat.id);
      if (!row) {
        row = { label: cat.name, amountCents: 0, source: { categoryId: cat.id } };
        section.rows.push(row);
      }
      row.amountCents = (row.amountCents ?? 0) + (income ? -cents : cents);
    };
    for (const a of adjustments) {
      move(a.debitCategory, a.amountCents);
      move(a.creditCategory, -a.amountCents);
    }
    for (const s of sections) s.totalCents = s.rows.reduce((n, r) => n + (r.amountCents ?? 0), 0);
    const [i, c, e] = sections.map((s) => s.totalCents) as [number, number, number];
    return {
      ...f,
      sections,
      totals: {
        ...f.totals,
        incomeCents: i,
        costOfGoodsCents: c,
        expensesCents: e,
        netIncomeCents: i - c - e,
      },
    };
  };
  /** A report's figures from its source, before the draft's adjustments. */
  const sourcePreview = (rid: string) =>
    run((): BookkeepingReportPreview => {
      const r = findReport(rid);
      // Review 2 (RP03): a P&L waits for its source, as the API does.
      if (pnlType(r.reportType) && !findClient(r.bookkeepingClientId).pnlSource) {
        return {
          supported: false,
          reason: PNL_SOURCE_REASON,
          period: mockPeriodOf(r.reportType),
          figures: null,
          missingStatements: [],
        };
      }
      // A P&L entered in Firmivra: its period's figures, or a reason until they are entered.
      const own = r.periodId ? periods.get(r.periodId) : undefined;
      if (
        r.reportType === 'PROFIT_LOSS' &&
        findClient(r.bookkeepingClientId).pnlSource === 'MANUAL' &&
        own
      ) {
        const range = { start: own.periodStart, end: own.periodEnd };
        return own.incomeCents === null || own.expensesCents === null
          ? {
              supported: false,
              reason: ENTER_FIGURES_REASON,
              period: range,
              figures: null,
              missingStatements: [],
            }
          : {
              supported: true,
              reason: null,
              period: range,
              figures: enteredPnl(r.basis, own.incomeCents, own.expensesCents),
              missingStatements: [],
            };
      }
      const figures =
        r.reportType === 'CUSTOM'
          ? r.customDefinition
            ? mockCustomFigures(r.customDefinition, findClient(r.bookkeepingClientId).accounts)
            : null
          : mockFigures(r.reportType);
      return figures
        ? {
            supported: true,
            reason: null,
            period: mockPeriodOf(r.reportType),
            figures,
            missingStatements: mockMissingStatements(r.reportType),
          }
        : {
            supported: false,
            reason: CUSTOM_SETUP_REASON,
            period: MOCK_REPORT_PERIOD,
            figures: null,
            missingStatements: [],
          };
    });
  const draftOf = async (rid: string): Promise<BookkeepingReportDraft> => {
    const r = findReport(rid);
    const p = await sourcePreview(rid);
    const store = draftStore(rid);
    const original = p.figures;
    const adjustable = original !== null && takesAdjustments(original);
    return {
      reportId: rid,
      editable: r.status === 'IN_PROGRESS',
      adjustable,
      reason: p.reason,
      period: p.period,
      original,
      revised: original && adjustable ? revise(original, store.adjustments) : original,
      adjustments: adjustable ? store.adjustments : [],
      evidence: store.evidence,
      sync: {
        provider: 'QuickBooks Online',
        status: 'SYNCED',
        lastSyncedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      },
      missingStatements: p.missingStatements,
      preparerNote: r.preparerNote,
      calculatedAt: nowIso(),
    };
  };
  const draftEditable = (rid: string) => {
    const r = findReport(rid);
    if (r.status !== 'IN_PROGRESS')
      throw fail(409, 'REPORT_STATE', 'A draft changes only while the report is in progress.');
    return r;
  };
  const docRef = (id: string) => {
    const d = mockFirmDocument(id);
    if (!d) throw fail(404, 'NOT_FOUND', 'That could not be found.');
    return { id, fileName: d.fileName };
  };

  const api: BookkeepingClient = {
    overview: (q = {}) =>
      run((): BookkeepingOverview => {
        const query = parseInput(BookkeepingOverviewQuery, q);
        const r = range(query.period);
        const active = clients.filter((c) => !c.paused && !c.archived);
        // Review 2 (D01, D02): with the list's tab, the money cards and the monthly chart total
        // the clients the list shows; without one, the active clients (as the API).
        const tab = query.tab;
        const counted = tab ? filtered(query).filter((c) => tabOf(c, tab)) : active;
        const sum = (from: string, to: string) => {
          let income = 0;
          let expenses = 0;
          let n = 0;
          for (const c of counted) {
            const ps = [...periods.values()].filter(
              (p) =>
                p.bookkeepingClientId === c.id &&
                p.kind === 'MONTH' &&
                p.periodStart >= from &&
                p.periodStart <= to &&
                p.incomeCents !== null &&
                p.expensesCents !== null,
            );
            if (ps.length) n += 1;
            for (const p of ps) {
              income += p.incomeCents ?? 0;
              expenses += p.expensesCents ?? 0;
            }
          }
          return { income, expenses, n };
        };
        const cur = sum(r.from, r.to);
        const prev = sum(r.pfrom, r.pto);
        const kpi = (value: number, previous: number | null) => ({
          value,
          previous,
          changePercent: pct(value, previous),
        });
        const upcoming = [...reports.values()].filter(
          (x) =>
            active.some((c) => c.id === x.bookkeepingClientId) &&
            x.status !== 'DELIVERED' &&
            inUpcoming(x.dueOn),
        );
        const counts = new Map<Status, number>();
        for (const c of clients.filter((x) => !x.archived))
          counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
        const software = new Map<string | null, { label: string; n: number; ok: boolean }>();
        for (const c of clients.filter((x) => !x.archived)) {
          const k = c.connections.find((x) => x.status !== 'DISCONNECTED');
          const key = k?.provider ?? null;
          const e = software.get(key) ?? { label: k?.label ?? 'Not Connected', n: 0, ok: false };
          e.n += 1;
          e.ok = e.ok || k?.status === 'CONNECTED';
          software.set(key, e);
        }
        const year = r.to.slice(0, 4);
        const monthly = Array.from({ length: 12 }, (_, m) => {
          const key = `${year}-${String(m + 1).padStart(2, '0')}`;
          let inc = 0;
          let exp = 0;
          for (const p of periods.values())
            if (
              counted.some((c) => c.id === p.bookkeepingClientId) &&
              p.kind === 'MONTH' &&
              p.periodStart.startsWith(key) &&
              p.incomeCents !== null &&
              p.expensesCents !== null
            ) {
              inc += p.incomeCents;
              exp += p.expensesCents;
            }
          return { month: key, incomeCents: inc, expensesCents: exp };
        }).filter((m) => m.incomeCents + m.expensesCents > 0);
        return {
          period: { key: query.period, from: r.from, to: r.to },
          kpis: {
            activeClients: kpi(active.length, null),
            totalIncomeCents: kpi(cur.income, prev.n ? prev.income : null),
            totalExpensesCents: kpi(cur.expenses, prev.n ? prev.expenses : null),
            netProfitCents: kpi(
              cur.income - cur.expenses,
              prev.n ? prev.income - prev.expenses : null,
            ),
            clientsWithFigures: cur.n,
            clientsWithUpcomingReports: kpi(
              new Set(upcoming.map((x) => x.bookkeepingClientId)).size,
              null,
            ),
          },
          statusBreakdown: {
            total: [...counts.values()].reduce((a, b) => a + b, 0),
            items: [...counts].map(([status, count]) => ({ status, count })),
          },
          monthly,
          software: [...software].map(([key, v]) => ({
            key,
            label: v.label,
            clientCount: v.n,
            connected: v.ok,
          })),
          upcomingReports: upcoming
            .sort((a, b) => (a.dueOn ?? '').localeCompare(b.dueOn ?? ''))
            .slice(0, 8)
            .map((x) => ({
              reportId: x.id,
              bookkeepingClientId: x.bookkeepingClientId,
              clientName: x.client.displayName,
              reportType: x.reportType,
              reportName: x.name,
              periodLabel: x.periodLabel,
              dueOn: x.dueOn ?? r.to,
              status: x.status,
            })),
        };
      }),
    settings: () => run(() => settings),
    saveSettings: (body) =>
      run(() => {
        manage();
        const input = parseInput(SaveBookkeepingSettingsRequest, body);
        settings = { ...input, updatedAt: nowIso() };
        return settings;
      }),

    clients: (q = {}) =>
      run(() => {
        const query = parseInput(BookkeepingClientsQuery, q);
        const base = filtered(query);
        const tabCounts = Object.fromEntries(
          (
            [
              'ALL',
              'ACTIVE',
              'ON_TRACK',
              'NEEDS_ATTENTION',
              'MISSING_DOCUMENTS',
              'OVERDUE',
              'NOT_STARTED',
              'UPCOMING',
            ] as const
          ).map((t) => [t, base.filter((c) => tabOf(c, t)).length]),
        ) as Record<string, number>;
        const rows = base.filter((c) => tabOf(c, query.tab)).map(rowOf);
        const dir = query.direction === 'desc' ? -1 : 1;
        rows.sort((a, b) => {
          const key = {
            clientName: (r: BookkeepingClientRow) => r.client.displayName,
            plan: (r: BookkeepingClientRow) => r.plan ?? '',
            status: (r: BookkeepingClientRow) => r.status,
            nextReportDueOn: (r: BookkeepingClientRow) => r.nextReportDueOn ?? '9',
          }[query.sort];
          return key(a).localeCompare(key(b)) * dir;
        });
        return {
          items: rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
          total: rows.length,
          page: query.page,
          pageSize: query.pageSize,
          tabCounts,
          // Review 3 (D01, D02): the chart counts exactly the rows the list shows (any tab).
          cohortStatus: (() => {
            const counts = new Map<string, number>();
            for (const c of rows) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
            return [...counts].map(([status, count]) => ({ status, count }));
          })(),
        } as never;
      }),
    addClient: (body) =>
      run(() => {
        manage();
        const input = parseInput(AddBookkeepingClientRequest, body);
        if (clients.some((c) => c.client.id === input.clientId))
          throw fail(409, 'ALREADY_BOOKKEEPING_CLIENT', 'This client already has bookkeeping.');
        const chosen = input.catalogServiceId
          ? catalogPlanRef(input.catalogServiceId, 'BOOKKEEPING')
          : null;
        if (input.catalogServiceId && !chosen) throw fail(404, 'NOT_FOUND', 'No such plan');
        const i = clients.length;
        const ws = copy(clients[0] ?? ({} as Ws));
        const base: Ws = {
          ...ws,
          id: id('b100'),
          client: {
            id: input.clientId,
            displayName: `New Client ${i + 1}`,
            clientNumber: 2000 + i,
            accountType: 'BUSINESS',
            email: null,
            phone: null,
          },
          // SH9: a catalog bookkeeping service by id is the plan: its link and its name.
          plan: chosen?.name ?? input.plan ?? null,
          catalogServiceId: chosen?.id ?? null,
          pnlSource: null,
          status: 'NOT_STARTED',
          statusReason: null,
          connections: [],
          providerSetup: {},
          accounts: [],
          currentPeriod: null,
          kpis: {
            incomeCents: null,
            expensesCents: null,
            netProfitCents: null,
            uncategorizedCount: null,
          },
          yearToDate: null,
          trend: [],
          upcomingReports: [],
          nextReportDueOn: null,
          cadence: input.cadence ?? 'MONTHLY',
          recentActivity: [],
        };
        clients.unshift(base);
        activities.set(base.id, []);
        return view(base);
      }),
    syncAll: () =>
      run(() => {
        manage();
        const withSw = clients.filter(
          (c) => !c.archived && c.connections.some((k) => k.status !== 'DISCONNECTED'),
        );
        withSw.forEach(syncStamp);
        return { queued: withSw.length, requestedAt: nowIso() };
      }),
    refreshStatuses: () =>
      run(() => {
        manage();
        const auto = clients.filter((c) => c.statusSource === 'AUTOMATIC');
        return { checked: auto.length, changed: 0 };
      }),
    getClient: (cid) => run(() => view(findClient(cid))),
    updateClient: (cid, body) =>
      run(() => {
        const input = parseInput(UpdateBookkeepingClientRequest, body);
        const managerOnly = [
          'cadence',
          'cadenceMonths',
          'closeTargetDay',
          'reviewerUserId',
          'nextReportDueOn',
          'reportSchedule',
          'documentChecklist',
        ];
        if (Object.keys(input).some((k) => managerOnly.includes(k))) manage();
        const c = findClient(cid);
        if (input.cadence) c.cadence = input.cadence;
        if (input.cadenceMonths !== undefined) c.cadenceMonths = input.cadenceMonths;
        if (input.closeTargetDay !== undefined)
          c.closeTargetDay = input.closeTargetDay ?? settings.closeTargetDay;
        if (input.reviewerUserId !== undefined) c.reviewer = input.reviewerUserId ? mockMe : null;
        if (input.nextReportDueOn !== undefined) c.nextReportDueOn = input.nextReportDueOn;
        if (input.reportSchedule !== undefined) c.reportSchedule = input.reportSchedule;
        if (input.documentChecklist !== undefined) c.documentChecklist = input.documentChecklist;
        if (input.portalDefaults)
          c.portalDefaults = { ...c.portalDefaults, ...input.portalDefaults };
        if (input.alerts) c.alerts = { ...c.alerts, ...input.alerts };
        if (input.categorizationRules) c.categorizationRules = input.categorizationRules;
        if (input.pnlSource) c.pnlSource = input.pnlSource;
        return view(c);
      }),
    setStatus: (cid, body) =>
      run(() => {
        const input = parseInput(BookkeepingStatusRequest, body);
        const c = findClient(cid);
        const before = c.status;
        if (input.status === 'AUTOMATIC') {
          c.statusSource = 'AUTOMATIC';
        } else {
          c.status = input.status;
          c.statusSource = 'MANUAL';
          c.statusReason = input.reason ?? null;
        }
        c.statusChangedAt = nowIso();
        // As the API: the statuses in words, never their codes.
        log(
          c,
          'STATUS_CHANGE',
          input.status === 'AUTOMATIC'
            ? 'Status handed back to the rules'
            : `Status changed from ${STATUS_WORDS[before]} to ${STATUS_WORDS[input.status]}`,
        );
        return view(c);
      }),
    pause: (cid, body) =>
      run(() => {
        manage();
        const input = parseInput(BookkeepingPauseRequest, body);
        const c = findClient(cid);
        if (c.paused) throw fail(409, 'CLIENT_STATE', 'This client is already paused.');
        c.paused = true;
        c.pausedAt = nowIso();
        c.pauseReason = input.reason;
        log(c, 'PAUSE', 'Bookkeeping paused');
        return view(c);
      }),
    resume: (cid) =>
      run(() => {
        manage();
        const c = findClient(cid);
        if (!c.paused) throw fail(409, 'CLIENT_STATE', 'This client is not paused.');
        c.paused = false;
        c.pausedAt = null;
        c.pauseReason = null;
        log(c, 'RESUME', 'Bookkeeping resumed');
        return view(c);
      }),
    archive: (cid, body = {}) =>
      run(() => {
        manage();
        parseInput(BookkeepingReasonRequest, body);
        const c = findClient(cid);
        c.archived = true;
        log(c, 'ARCHIVE', 'Bookkeeping client archived');
        return view(c);
      }),
    restore: (cid) =>
      run(() => {
        manage();
        const c = findClient(cid);
        if (!c.archived)
          throw fail(409, 'CLIENT_STATE', 'This bookkeeping client is not archived.');
        c.archived = false;
        log(c, 'OTHER', 'Bookkeeping client restored');
        return view(c);
      }),
    assign: (cid, body) =>
      run(() => {
        manage();
        const input = parseInput(BookkeepingAssignRequest, body);
        const c = findClient(cid);
        c.assignedTo =
          input.assignedUserId === null
            ? null
            : input.assignedUserId === SAM.userId
              ? SAM
              : input.assignedUserId === MAYA.userId
                ? MAYA
                : // BK-D06: the chosen team member, as the API saves them (not the signed-in one).
                  memberRef(input.assignedUserId);
        log(c, 'ASSIGNMENT', `Assigned to ${c.assignedTo?.name ?? 'no one'}`);
        return view(c);
      }),
    sync: (cid) =>
      run(() => {
        const c = findClient(cid);
        // Review 3 (I01): as the API, no sync while the provider is not set up in Firmivra.
        const pending = c.connections.find(
          (k) =>
            k.status === 'CONNECTED' &&
            (PROVIDER_SETUP[k.provider]?.readiness ?? 'READY') !== 'READY',
        );
        if (pending)
          throw fail(
            409,
            'PROVIDER_SETUP_PENDING',
            `${pending.label} is not set up in Firmivra yet, so this client's connection cannot sync. Integrations shows who acts next.`,
          );
        syncStamp(c);
        return { queued: c.connections.length, requestedAt: nowIso() };
      }),
    activities: (cid, q = {}) =>
      run(() => {
        const query = parseInput(BookkeepingListQuery, q);
        findClient(cid);
        const all = activities.get(cid) ?? [];
        return {
          items: all.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
          total: all.length,
          page: query.page,
          pageSize: query.pageSize,
        };
      }),
    logActivity: (cid, body) =>
      run(() => {
        const input = parseInput(LogBookkeepingActivityRequest, body);
        const c = findClient(cid);
        log(c, input.kind, input.summary);
        return (activities.get(cid) ?? [])[0]!;
      }),

    connections: (cid) => run(() => ({ items: findClient(cid).connections })),
    connect: (cid, body) =>
      run(() => {
        manage();
        const input = parseInput(ConnectBookkeepingRequest, body);
        const c = findClient(cid);
        if (c.connections.some((k) => k.provider === input.provider && k.status !== 'DISCONNECTED'))
          throw fail(
            409,
            'CONNECTION_EXISTS',
            'This client is already connected to that software.',
          );
        if (
          clients.some((o) =>
            o.connections.some(
              (k) =>
                k.providerCompanyId === input.providerCompany &&
                k.provider === input.provider &&
                k.status !== 'DISCONNECTED',
            ),
          )
        )
          throw fail(
            409,
            'COMPANY_ALREADY_CONNECTED',
            'That company is connected to another client.',
          );
        const k: BookkeepingConnection = {
          id: id('b200'),
          provider: input.provider,
          label:
            (BOOKKEEPING_PROVIDERS as Record<string, string>)[input.provider] ?? input.provider,
          providerCompanyId: input.providerCompany,
          companyName: input.companyName ?? null,
          status: 'CONNECTED',
          syncStatus: 'NEVER',
          lastSyncAt: null,
          lastSuccessfulSyncAt: null,
          lastErrorCode: null,
          connectedAt: nowIso(),
          disconnectedAt: null,
        };
        c.connections.push(k);
        log(c, 'SYNC', `Connected to ${k.label}`);
        return k;
      }),
    updateConnection: (kid, body) =>
      run(() => {
        const input = parseInput(UpdateBookkeepingConnectionRequest, body);
        const k = clients.flatMap((c) => c.connections).find((x) => x.id === kid);
        if (!k) throw fail(404, 'NOT_FOUND', 'That connection was not found.');
        if (input.companyName !== undefined) k.companyName = input.companyName;
        return k;
      }),
    disconnect: (kid) =>
      run(() => {
        manage();
        const k = clients.flatMap((c) => c.connections).find((x) => x.id === kid);
        if (!k) throw fail(404, 'NOT_FOUND', 'That connection was not found.');
        k.status = 'DISCONNECTED';
        k.syncStatus = 'NOT_CONNECTED';
        k.disconnectedAt = nowIso();
        return k;
      }),
    reconnect: (kid) =>
      run(() => {
        manage();
        const k = clients.flatMap((c) => c.connections).find((x) => x.id === kid);
        if (!k) throw fail(404, 'NOT_FOUND', 'That connection was not found.');
        k.status = 'CONNECTED';
        k.syncStatus = 'NEVER';
        k.disconnectedAt = null;
        k.lastErrorCode = null;
        return k;
      }),
    syncRuns: (kid, q = {}) =>
      run(() => {
        const query = parseInput(BookkeepingListQuery, q);
        const all = syncRuns.get(kid) ?? [];
        return {
          items: all.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
          total: all.length,
          page: query.page,
          pageSize: query.pageSize,
        };
      }),

    accounts: (cid) => run(() => ({ items: findClient(cid).accounts })),
    // Review 3 (Flow-N11): as the API, the records dated in the days, newest first.
    refunds: (cid, q) =>
      run(() => {
        const { from, to } = recordsRange(parseInput(BookkeepingRecordsQuery, q), mockFirmToday());
        findClient(cid);
        const all = mockRefundRecords
          .filter((r) => r.refundDate >= from && r.refundDate <= to)
          .sort((a, b) => b.refundDate.localeCompare(a.refundDate));
        return {
          items: all.slice(0, BOOKKEEPING_RECORDS_LIMIT),
          more: all.length > BOOKKEEPING_RECORDS_LIMIT,
        };
      }),
    settlements: (cid, q) =>
      run(() => {
        const { from, to } = recordsRange(parseInput(BookkeepingRecordsQuery, q), mockFirmToday());
        findClient(cid);
        const all = mockSettlementRecords
          .filter((r) => r.payoutDate >= from && r.payoutDate <= to)
          .sort((a, b) => b.payoutDate.localeCompare(a.payoutDate));
        return {
          items: all.slice(0, BOOKKEEPING_RECORDS_LIMIT),
          more: all.length > BOOKKEEPING_RECORDS_LIMIT,
        };
      }),
    // BK-T01: a ledger for each client with an account (made on first read), newest first.
    transactions: (cid, q = {}) =>
      run(() => {
        const query = parseInput(ListBookkeepingTransactionsQuery, q);
        const all = ledgerOf(findClient(cid));
        const term = query.search?.toLowerCase();
        const rows = all.filter(
          (t) =>
            // Review 3 follow-up (Dec 17), as the API: a category filter takes split parts
            // too, and leaves EXCLUDED lines out unless a status is chosen.
            (query.status
              ? t.status === query.status
              : !query.categoryId || t.status !== 'EXCLUDED') &&
            (!query.kind || t.kind === query.kind) &&
            (!query.direction || t.direction === query.direction) &&
            (!query.accountId || t.account.id === query.accountId) &&
            (!query.categoryId ||
              t.category?.id === query.categoryId ||
              (mockSplitCategories.get(t.id) ?? []).includes(query.categoryId)) &&
            (!query.from || t.transactionDate >= query.from) &&
            (!query.to || t.transactionDate <= query.to) &&
            (!term || `${t.payee ?? ''} ${t.description}`.toLowerCase().includes(term)),
        );
        const by = (s: string) => all.filter((t) => t.status === s).length;
        return {
          items: rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
          total: rows.length,
          page: query.page,
          pageSize: query.pageSize,
          counts: {
            all: all.length,
            uncategorized: by('UNCATEGORIZED'),
            needsReview: by('NEEDS_REVIEW'),
            categorized: by('CATEGORIZED'),
            matched: by('MATCHED'),
            excluded: by('EXCLUDED'),
          },
        };
      }),
    categories: (cid) =>
      run(() => {
        findClient(cid);
        return {
          items: LEDGER_CATEGORIES.map((c, i) => ({
            id: uid('b960', i + 1),
            name: c[0],
            type: c[1],
            active: true,
          })),
        };
      }),
    // BK-T01 engines on the mock ledger (the API's rules where the mock can tell).
    categorizeTransaction: (cid, txnId, body) =>
      run(() => {
        const input = parseInput(CategorizeBookkeepingTransactionRequest, body);
        const t = lineOf(cid, txnId);
        Object.assign(t, {
          category: categoryOf(input.categoryId),
          status: 'CATEGORIZED',
          splitCount: 0,
          ...(t.kind === 'TRANSFER' ? { kind: 'STANDARD' } : {}),
        });
        return { ...t };
      }),
    splitTransaction: (cid, txnId, body) =>
      run(() => {
        const input = parseInput(SplitBookkeepingTransactionRequest, body);
        const t = lineOf(cid, txnId);
        if (input.parts.reduce((n, p) => n + p.amountCents, 0) !== t.amountCents) {
          throw fail(409, 'SPLIT_TOTAL', 'The parts must add up to the transaction amount');
        }
        input.parts.forEach((p) => categoryOf(p.categoryId));
        mockSplitCategories.set(
          t.id,
          input.parts.map((p) => p.categoryId),
        );
        Object.assign(t, { category: null, status: 'CATEGORIZED', splitCount: input.parts.length });
        return { ...t };
      }),
    transferCandidates: (cid, txnId) =>
      run(() => {
        const t = lineOf(cid, txnId);
        return {
          items: ledgerOf(findClient(cid)).filter(
            (o) =>
              o.id !== t.id &&
              o.amountCents === t.amountCents &&
              o.direction !== t.direction &&
              o.account.id !== t.account.id &&
              o.status !== 'EXCLUDED',
          ),
        };
      }),
    matchTransfer: (cid, txnId, body) =>
      run(() => {
        const input = parseInput(MatchBookkeepingTransferRequest, body);
        const t = lineOf(cid, txnId);
        const o = lineOf(cid, input.pairId);
        if (
          o.id === t.id ||
          o.amountCents !== t.amountCents ||
          o.direction === t.direction ||
          o.account.id === t.account.id
        ) {
          throw fail(
            409,
            'NOT_A_TRANSFER',
            "A transfer's other side is the same amount, the other way, on another account",
          );
        }
        for (const x of [t, o]) {
          Object.assign(x, {
            kind: 'TRANSFER',
            status: 'CATEGORIZED',
            category: null,
            splitCount: 0,
          });
        }
        return { ...t };
      }),
    excludeTransaction: (cid, txnId, body) =>
      run(() => {
        parseInput(ExcludeBookkeepingTransactionRequest, body);
        const t = lineOf(cid, txnId);
        t.status = 'EXCLUDED';
        return { ...t };
      }),
    includeTransaction: (cid, txnId) =>
      run(() => {
        const t = lineOf(cid, txnId);
        t.status = t.category || t.splitCount > 0 ? 'CATEGORIZED' : 'UNCATEGORIZED';
        return { ...t };
      }),
    attachReceipt: (cid, txnId, body) =>
      run(() => {
        const input = parseInput(AttachBookkeepingReceiptRequest, body);
        const t = lineOf(cid, txnId);
        t.hasReceipt = input.documentId !== null;
        return { ...t };
      }),
    bulkTransactions: (cid, body) =>
      run(() => {
        const input = parseInput(BulkBookkeepingTransactionsRequest, body);
        // As the API: every line must be the client's, else nothing changes.
        input.ids.forEach((id) => lineOf(cid, id));
        const refused: { id: string; code: string }[] = [];
        let done = 0;
        for (const id of input.ids) {
          const t = ledgerOf(findClient(cid)).find((x) => x.id === id);
          if (!t) {
            refused.push({ id, code: 'NOT_FOUND' });
            continue;
          }
          if (input.action === 'CATEGORIZE') {
            Object.assign(t, {
              category: categoryOf(input.categoryId!),
              status: 'CATEGORIZED',
              splitCount: 0,
            });
          } else if (input.action === 'EXCLUDE') {
            t.status = 'EXCLUDED';
          } else {
            t.status = t.category || t.splitCount > 0 ? 'CATEGORIZED' : 'UNCATEGORIZED';
          }
          done += 1;
        }
        return { done, refused };
      }),
    addAccount: (cid, body) =>
      run(() => {
        const input = parseInput(AddBookkeepingAccountRequest, body);
        const c = findClient(cid);
        if (
          c.accounts.some((a) => !a.archived && a.name.toLowerCase() === input.name.toLowerCase())
        )
          throw fail(409, 'DUPLICATE', 'An account with this name already exists.');
        const a: BookkeepingAccount = {
          id: id('b300'),
          name: input.name,
          type: input.type,
          institution: input.institution ?? null,
          mask: input.mask ?? null,
          connectionId: null,
          currency: 'USD',
          balanceCents: input.balanceCents ?? null,
          balanceAsOf: input.balanceAsOf ?? null,
          status: 'DISCONNECTED',
          reconcile: input.reconcile,
          archived: false,
        };
        c.accounts.push(a);
        return a;
      }),
    updateAccount: (aid, body) =>
      run(() => {
        const input = parseInput(UpdateBookkeepingAccountRequest, body);
        const a = clients.flatMap((c) => c.accounts).find((x) => x.id === aid);
        if (!a) throw fail(404, 'NOT_FOUND', 'That account was not found.');
        if (input.name !== undefined) a.name = input.name;
        if (input.institution !== undefined) a.institution = input.institution;
        if (input.mask !== undefined) a.mask = input.mask;
        if (input.balanceCents !== undefined) a.balanceCents = input.balanceCents;
        if (input.balanceAsOf !== undefined) a.balanceAsOf = input.balanceAsOf;
        if (input.reconcile !== undefined) a.reconcile = input.reconcile;
        if (input.archived !== undefined) a.archived = input.archived;
        return a;
      }),

    periods: (cid, q = {}) =>
      run(() => {
        const query = parseInput(BookkeepingPeriodsQuery, q);
        findClient(cid);
        const all = [...periods.values()]
          .filter(
            (p) =>
              p.bookkeepingClientId === cid &&
              (!query.status || p.status === query.status) &&
              (!query.year || p.periodStart.startsWith(String(query.year))),
          )
          .sort((a, b) => b.periodStart.localeCompare(a.periodStart))
          .map(summaryOf);
        return {
          items: all.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
          total: all.length,
          page: query.page,
          pageSize: query.pageSize,
        };
      }),
    createPeriod: (cid, body) =>
      run(() => {
        const input = parseInput(CreateBookkeepingPeriodRequest, body);
        const c = findClient(cid);
        if (
          [...periods.values()].some(
            (p) =>
              p.bookkeepingClientId === cid &&
              p.periodStart === input.periodStart &&
              p.periodEnd === input.periodEnd,
          )
        )
          throw fail(409, 'DUPLICATE', 'This period already exists.');
        const start = new Date(`${input.periodStart}T00:00:00Z`);
        const p: BookkeepingPeriod = {
          id: id('b600'),
          kind: input.kind,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          label: input.label ?? labelOf(start),
          status: 'NOT_STARTED',
          closeByOn: input.closeByOn ?? null,
          closeVersion: 1,
          overdue: false,
          incomeCents: null,
          expensesCents: null,
          netProfitCents: null,
          figuresSource: null,
          figuresAsOf: null,
          uncategorizedCount: null,
          progress: { done: 0, total: 0, requiredDone: 0, requiredTotal: 0 },
          bookkeepingClientId: cid,
          client: {
            id: c.client.id,
            displayName: c.client.displayName,
            clientNumber: c.client.clientNumber,
            accountType: c.client.accountType,
          },
          readyForReviewAt: null,
          readyForReviewBy: null,
          approvedAt: null,
          approvedBy: null,
          closedAt: null,
          closedBy: null,
          reopenedAt: null,
          reopenedBy: null,
          reopenReason: null,
          sentBack: null,
          closeItems: settings.closeChecklist.map((k, n) => ({
            id: id('b500'),
            itemKey: k.key,
            label: k.label,
            required: k.required,
            position: n,
            completed: false,
            completedAt: null,
            completedBy: null,
            note: null,
          })),
          reconciliations: [],
          accountsWithoutReconciliation: c.accounts
            .filter((a) => a.reconcile && !a.archived)
            .map((a) => ({ id: a.id, name: a.name })),
          reports: [],
        };
        progressOf(p);
        periods.set(p.id, p);
        refreshWs(c);
        return p;
      }),
    // M11: the period of a close, with the reviewed steps; a task's id for the others (the Tasks
    // mock keeps its own list).
    startWorkflow: async (cid, body) => {
      const input = parseInput(StartBookkeepingWorkflowRequest, body);
      if (input.workflow !== 'MONTHLY_CLOSE' && input.workflow !== 'QUARTERLY_CLOSE')
        return run(() => {
          findClient(cid);
          return { workflow: input.workflow, kind: 'TASK' as const, id: id('b700') };
        });
      const month = input.workflow === 'MONTHLY_CLOSE';
      const year = input.periodStart.slice(0, 4);
      const made = await api.createPeriod(cid, {
        kind: month ? 'MONTH' : 'QUARTER',
        periodStart: input.periodStart,
        periodEnd: workflowPeriodEnd(input.workflow, input.periodStart),
        ...(month ? {} : { label: `Q${(Number(input.periodStart.slice(5, 7)) + 2) / 3} ${year}` }),
      });
      return run(() => {
        const p = findPeriod(made.id);
        p.closeItems = closeItemsFromSteps(input.steps, settings.closeChecklist).map((k, n) => ({
          id: id('b500'),
          itemKey: k.key,
          label: k.label,
          required: k.required,
          position: n,
          completed: false,
          completedAt: null,
          completedBy: null,
          note: null,
        }));
        progressOf(p);
        return { workflow: input.workflow, kind: 'PERIOD' as const, id: p.id };
      });
    },
    getPeriod: (pid) => run(() => findPeriod(pid)),
    updatePeriod: (pid, body) =>
      run(() => {
        const input = parseInput(UpdateBookkeepingPeriodRequest, body);
        const p = findPeriod(pid);
        locked(p);
        if (input.closeByOn !== undefined) p.closeByOn = input.closeByOn;
        if (input.incomeCents !== undefined || input.expensesCents !== undefined) {
          const inc = input.incomeCents === undefined ? p.incomeCents : input.incomeCents;
          const exp = input.expensesCents === undefined ? p.expensesCents : input.expensesCents;
          p.incomeCents = inc;
          p.expensesCents = exp;
          p.netProfitCents = inc !== null && exp !== null ? inc - exp : null;
          p.figuresSource = inc === null ? null : 'MANUAL';
          p.figuresAsOf = inc === null ? null : nowIso();
        }
        if (input.uncategorizedCount !== undefined) p.uncategorizedCount = input.uncategorizedCount;
        return touchPeriod(p);
      }),
    startPeriod: (pid) =>
      run(() => {
        const p = findPeriod(pid);
        if (p.status !== 'NOT_STARTED')
          throw fail(409, 'PERIOD_STATE', 'Only a period that has not started can be started.');
        p.status = 'IN_PROGRESS';
        return touchPeriod(p);
      }),
    markPeriodReady: (pid) =>
      run(() => {
        const p = findPeriod(pid);
        if (p.status !== 'IN_PROGRESS')
          throw fail(409, 'PERIOD_STATE', 'Only a period in progress can go for review.');
        if (
          p.closeItems.some((i) => i.required && !i.completed && i.itemKey !== 'reviewer_approval')
        )
          throw fail(409, 'CLOSE_ITEMS_OPEN', 'Finish the required checklist steps first.');
        p.status = 'READY_FOR_REVIEW';
        p.readyForReviewAt = nowIso();
        p.readyForReviewBy = mockMe;
        p.sentBack = null;
        return touchPeriod(p);
      }),
    sendPeriodBack: (pid, body) =>
      run(() => {
        manage();
        const input = parseInput(SendBookkeepingPeriodBackRequest, body);
        const p = findPeriod(pid);
        if (p.status !== 'READY_FOR_REVIEW' && p.status !== 'APPROVED')
          throw fail(409, 'PERIOD_STATE', 'Only a period in review can be sent back.');
        p.status = 'IN_PROGRESS';
        p.sentBack = { by: mockMe, at: nowIso(), reason: input.reason };
        return touchPeriod(p);
      }),
    approvePeriod: (pid) =>
      run(() => {
        manage();
        const p = findPeriod(pid);
        if (p.status !== 'READY_FOR_REVIEW')
          throw fail(409, 'PERIOD_STATE', 'Only a period in review can be approved.');
        if (p.reconciliations.some((r) => r.status !== 'APPROVED'))
          throw fail(409, 'RECON_STATE', 'Approve every reconciliation first.');
        p.status = 'APPROVED';
        p.approvedAt = nowIso();
        p.approvedBy = mockMe;
        const item = p.closeItems.find((i) => i.itemKey === 'reviewer_approval');
        if (item) item.completed = true;
        return touchPeriod(p);
      }),
    closePeriod: (pid) =>
      run(() => {
        manage();
        const p = findPeriod(pid);
        if (p.status !== 'APPROVED')
          throw fail(409, 'PERIOD_STATE', 'Approve the period before closing it.');
        if (p.closeItems.some((i) => i.required && !i.completed))
          throw fail(409, 'CLOSE_ITEMS_OPEN', 'Finish the required checklist steps first.');
        p.status = 'CLOSED';
        p.closedAt = nowIso();
        p.closedBy = mockMe;
        return touchPeriod(p);
      }),
    reopenPeriod: (pid, body) =>
      run(() => {
        manage();
        const input = parseInput(BookkeepingReopenRequest, body);
        const p = findPeriod(pid);
        if (p.status !== 'CLOSED' && p.status !== 'APPROVED')
          throw fail(409, 'PERIOD_STATE', 'Only an approved or closed period can be reopened.');
        p.status = 'IN_PROGRESS';
        p.closedAt = null;
        p.closedBy = null;
        p.approvedAt = null;
        p.approvedBy = null;
        p.reopenedAt = nowIso();
        p.reopenedBy = mockMe;
        p.reopenReason = input.reason;
        return touchPeriod(p);
      }),
    updateCloseItem: (pid, itemId, body) =>
      run(() => {
        const input = parseInput(UpdateBookkeepingCloseItemRequest, body);
        const p = findPeriod(pid);
        locked(p);
        const item = p.closeItems.find((i) => i.id === itemId);
        if (!item) throw fail(404, 'NOT_FOUND', 'That checklist step was not found.');
        if (input.completed !== undefined) {
          item.completed = input.completed;
          item.completedAt = input.completed ? nowIso() : null;
          item.completedBy = input.completed ? mockMe : null;
        }
        if (input.note !== undefined) item.note = input.note;
        return touchPeriod(p);
      }),

    reconciliations: (pid) => run(() => ({ items: findPeriod(pid).reconciliations })),
    // BK-R01: the ledger lines a reconciliation clears, as the API lists them.
    reconciliationItems: (rid) =>
      run(() => {
        const { p, r } = reconAt(rid);
        const { all, scope } = reconLines(p, r);
        const type = accountType(p, r);
        const f = figuresOf(p, r);
        return {
          items: [...scope]
            .sort((a, b) => (a.transactionDate < b.transactionDate ? -1 : 1))
            .map((t) => ({
              id: t.id,
              transactionDate: t.transactionDate,
              description: t.description,
              payee: t.payee,
              amountCents: t.amountCents,
              direction: t.direction,
              kind: t.kind,
              status: t.status,
              effectCents: effect(type, t.direction, t.amountCents),
              cleared: clearedIn.get(t.id) === r.id,
              exception: null,
            })),
          truncated: false,
          fromLedger: all.length > 0,
          ...(f ?? {
            clearedCount: r.clearedCount,
            clearedBalanceCents: r.clearedBalanceCents,
            differenceCents: r.differenceCents,
            exceptionsCount: r.exceptionsCount,
          }),
        };
      }),
    clearReconciliationItems: (rid, body) =>
      run(() => {
        const input = parseInput(ClearBookkeepingReconciliationItemsRequest, body);
        const { p, r } = reconAt(rid);
        locked(p);
        if (r.status !== 'IN_PROGRESS' && r.status !== 'REOPENED')
          throw fail(409, 'RECON_STATE', 'Reopen this reconciliation to change it.');
        const { all, scope } = reconLines(p, r);
        if (!input.transactionIds.every((t) => all.some((x) => x.id === t)))
          throw fail(409, 'NOT_THIS_CLIENTS', 'That belongs to another client.');
        if (!input.transactionIds.every((t) => scope.some((x) => x.id === t)))
          throw fail(409, 'RECON_STATE', 'That line cannot be cleared here.');
        for (const t of scope.filter((x) => input.transactionIds.includes(x.id))) {
          if (input.cleared) clearedIn.set(t.id, r.id);
          else clearedIn.delete(t.id);
          t.cleared = input.cleared;
        }
        applyFigures(p, r);
        r.updatedAt = nowIso();
        return r;
      }),
    // Flow-N12: the Statement Check. The mock reads no PDF: an account with ledger lines gets a
    // statement made of them (the last one left off it, and a supplies line the ledger lacks), so
    // the screen shows matched, missing and ledger-only lines; an account without lines (Green
    // Leaf's card) gets a scan. Nothing is saved, as in the API.
    readStatement: (rid) =>
      run((): BookkeepingStatementRead => {
        const { p, r } = reconAt(rid);
        if (!r.statementDocumentId)
          throw fail(409, 'RECON_STATE', 'Attach the statement first, then read it.');
        const { all, scope } = reconLines(p, r);
        const type = accountType(p, r);
        const base: BookkeepingStatementRead = {
          reconciliationId: r.id,
          documentId: r.statementDocumentId,
          fileName: 'Synthetic statement.pdf',
          outcome: 'READ',
          pages: 1,
          statementStart: null,
          statementEnd: null,
          beginningBalance: null,
          endingBalance: null,
          lines: [],
          linesTruncated: false,
          linesCheck: null,
          fromLedger: all.length > 0,
          ledgerOnly: [],
        };
        if (!all.length) return { ...base, outcome: 'SCANNED' };
        const printed = (date: string, what: string, cents: number) =>
          `${date.slice(5, 7)}/${date.slice(8, 10)} ${what} ${(Math.abs(cents) / 100).toFixed(2)}`;
        const within = scope.filter(
          (t) => t.transactionDate >= r.statementStart && t.transactionDate <= r.statementEnd,
        );
        // The statement's own dates; an account whose lines fall outside them shows them all.
        const sorted = [...(within.length >= 2 ? within : scope)].sort((a, b) =>
          a.transactionDate < b.transactionDate
            ? -1
            : a.transactionDate > b.transactionDate
              ? 1
              : 0,
        );
        const onStatement = sorted.slice(0, -1);
        const lines: BookkeepingStatementRead['lines'] = onStatement.map((t) => {
          const effectCents = effect(type, t.direction, t.amountCents);
          const description = t.payee ?? t.description;
          return {
            date: t.transactionDate,
            description,
            effectCents,
            signKnown: true,
            source: { page: 1, text: printed(t.transactionDate, description, effectCents) },
            transactionId: t.id,
            cleared: clearedIn.get(t.id) === r.id,
          };
        });
        lines.push({
          date: r.statementEnd,
          description: 'Fake Office Supplies',
          effectCents: -15_433,
          signKnown: true,
          source: { page: 1, text: printed(r.statementEnd, 'Fake Office Supplies', -15_433) },
          transactionId: null,
          cleared: false,
        });
        const begin = 1_000_000;
        const total = lines.reduce((sum, l) => sum + l.effectCents, 0);
        const source = (text: string) => ({ page: 1, text });
        const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
        const period = `Statement Period: ${us(r.statementStart)} - ${us(r.statementEnd)}`;
        return {
          ...base,
          statementStart: {
            value: r.statementStart,
            source: source(period),
          },
          statementEnd: {
            value: r.statementEnd,
            source: source(period),
          },
          beginningBalance: { cents: begin, source: source('Beginning Balance $10,000.00') },
          endingBalance: {
            cents: begin + total,
            source: source(
              `Ending Balance $${((begin + total) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
            ),
          },
          lines,
          linesCheck: { linesTotalCents: total, expectedCents: total, addsUp: true },
          ledgerOnly: sorted.slice(-1).map((t) => ({
            transactionId: t.id,
            date: t.transactionDate,
            description: t.payee ?? t.description,
            effectCents: effect(type, t.direction, t.amountCents),
          })),
        };
      }),
    createReconciliation: (pid, body) =>
      run(() => {
        const input = parseInput(CreateBookkeepingReconciliationRequest, body);
        const p = findPeriod(pid);
        locked(p);
        const c = findClient(p.bookkeepingClientId);
        const a = c.accounts.find((x) => x.id === input.accountId);
        if (!a) throw fail(404, 'NOT_FOUND', 'That account was not found.');
        if (p.reconciliations.some((r) => r.account.id === a.id && r.status !== 'REOPENED'))
          throw fail(409, 'DUPLICATE', 'This account already has a reconciliation in this period.');
        const r = reconOf(
          pid,
          a,
          input.statementStart,
          input.statementEnd,
          input.beginningBalanceCents,
          input.endingBalanceCents,
          input.clearedBalanceCents ?? input.beginningBalanceCents,
          'IN_PROGRESS',
        );
        r.clearedCount = input.clearedCount ?? 0;
        r.exceptionsCount = input.exceptionsCount ?? 0;
        if (reconLines(p, r).all.length) typedRefused(input);
        applyFigures(p, r);
        p.reconciliations.push(r);
        p.accountsWithoutReconciliation = p.accountsWithoutReconciliation.filter(
          (x) => x.id !== a.id,
        );
        touchPeriod(p);
        return r;
      }),
    getReconciliation: (rid) =>
      run(() => {
        const r = [...periods.values()].flatMap((p) => p.reconciliations).find((x) => x.id === rid);
        if (!r) throw fail(404, 'NOT_FOUND', 'That reconciliation was not found.');
        return r;
      }),
    saveReconciliation: (rid, body) =>
      run(() => {
        const input = parseInput(UpdateBookkeepingReconciliationRequest, body);
        const p = [...periods.values()].find((x) => x.reconciliations.some((r) => r.id === rid));
        const r = p?.reconciliations.find((x) => x.id === rid);
        if (!p || !r) throw fail(404, 'NOT_FOUND', 'That reconciliation was not found.');
        locked(p);
        if (r.status === 'APPROVED' || r.status === 'READY_FOR_REVIEW')
          throw fail(409, 'RECON_STATE', 'Reopen this reconciliation to change it.');
        if (input.statementStart) r.statementStart = input.statementStart;
        // Review 2 (R01c): the attached statement, as the API keeps it.
        if (input.statementDocumentId !== undefined)
          r.statementDocumentId = input.statementDocumentId;
        if (input.statementEnd) r.statementEnd = input.statementEnd;
        if (input.beginningBalanceCents !== undefined)
          r.beginningBalanceCents = input.beginningBalanceCents;
        if (input.endingBalanceCents !== undefined) r.endingBalanceCents = input.endingBalanceCents;
        if (input.clearedBalanceCents !== undefined)
          r.clearedBalanceCents = input.clearedBalanceCents;
        if (input.clearedCount !== undefined) r.clearedCount = input.clearedCount;
        if (input.exceptionsCount !== undefined) r.exceptionsCount = input.exceptionsCount;
        // Review 2 (R01): the note, with who wrote it and when.
        if (input.discrepancyNote !== undefined) {
          const note = input.discrepancyNote?.trim();
          r.discrepancyNote = note ? { text: note, by: mockMe, at: nowIso() } : null;
        }
        r.differenceCents = r.endingBalanceCents - r.clearedBalanceCents;
        r.withinTolerance = r.differenceCents === 0;
        if (reconLines(p, r).all.length) {
          typedRefused(input);
          const end = r.statementEnd;
          if (
            ledgerOf(findClient(p.bookkeepingClientId)).some(
              (t) => clearedIn.get(t.id) === r.id && t.transactionDate > end,
            )
          )
            throw fail(409, 'RECON_STATE', 'Lines after the new statement end are cleared.');
          applyFigures(p, r);
        }
        r.updatedAt = nowIso();
        return r;
      }),
    markReconciliationReady: (rid) =>
      run(() => {
        const r = [...periods.values()].flatMap((p) => p.reconciliations).find((x) => x.id === rid);
        if (!r) throw fail(404, 'NOT_FOUND', 'That reconciliation was not found.');
        if (r.status !== 'IN_PROGRESS' && r.status !== 'REOPENED')
          throw fail(409, 'RECON_STATE', 'Only a reconciliation in progress can go for review.');
        if (r.reviewRouting === 'ASSIGNED' && r.reviewer?.userId === mockMe.userId)
          throw fail(409, 'REVIEWER_IS_PREPARER', 'Choose a reviewer other than the preparer');
        if (r.reviewRouting === 'NONE') approveRecon(r);
        else r.status = 'READY_FOR_REVIEW';
        r.readyForReviewAt = nowIso();
        return r;
      }),
    reviewers: () => run(() => ({ items: [mockMe, ...reviewersList()] })),
    setReconciliationReview: (rid, body) =>
      run(() => {
        const r = [...periods.values()].flatMap((p) => p.reconciliations).find((x) => x.id === rid);
        if (!r) throw fail(404, 'NOT_FOUND', 'That reconciliation was not found.');
        if (r.status !== 'IN_PROGRESS' && r.status !== 'REOPENED')
          throw fail(409, 'RECON_STATE', 'The reviewer is chosen before it goes for review.');
        Object.assign(r, routed(body, role === 'STAFF' ? mockMe.userId : null));
        return r;
      }),
    approveReconciliation: (rid) =>
      run(() => {
        const r = [...periods.values()].flatMap((p) => p.reconciliations).find((x) => x.id === rid);
        if (!r) throw fail(404, 'NOT_FOUND', 'That reconciliation was not found.');
        reviews(r);
        if (r.status !== 'READY_FOR_REVIEW')
          throw fail(409, 'RECON_STATE', 'Only a reconciliation in review can be approved.');
        return approveRecon(r);
      }),
    reopenReconciliation: (rid, body) =>
      run(() => {
        const input = parseInput(BookkeepingReopenRequest, body);
        const p = [...periods.values()].find((x) => x.reconciliations.some((r) => r.id === rid));
        const r = p?.reconciliations.find((x) => x.id === rid);
        if (!p || !r) throw fail(404, 'NOT_FOUND', 'That reconciliation was not found.');
        reviews(r);
        locked(p);
        if (r.status !== 'APPROVED' && r.status !== 'READY_FOR_REVIEW')
          throw fail(
            409,
            'RECON_STATE',
            'Only a reconciliation in review or approved can be reopened.',
          );
        r.status = 'REOPENED';
        r.readyForReviewAt = null;
        r.reopenedAt = nowIso();
        r.reopenReason = input.reason;
        r.approvedAt = null;
        r.approvedBy = null;
        return r;
      }),

    reports: (q = {}) =>
      run(() => {
        const query = parseInput(BookkeepingReportsQuery, q);
        const term = query.search?.toLowerCase();
        const all = [...reports.values()]
          .filter(
            (r) =>
              (!query.status || r.status === query.status) &&
              (!query.reportType || r.reportType === query.reportType) &&
              (!query.bookkeepingClientId || r.bookkeepingClientId === query.bookkeepingClientId) &&
              (!query.periodId || r.periodId === query.periodId) &&
              (!query.dueFrom || (r.dueOn ?? '') >= query.dueFrom) &&
              (!query.dueTo || (!!r.dueOn && r.dueOn <= query.dueTo)) &&
              (query.upcoming !== 'true' || (r.status !== 'DELIVERED' && inUpcoming(r.dueOn))) &&
              (query.overdue !== 'true' || r.overdue) &&
              (!term || `${r.name} ${r.client.displayName}`.toLowerCase().includes(term)),
          )
          .sort((a, b) => (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'));
        return {
          items: all.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
          total: all.length,
          page: query.page,
          pageSize: query.pageSize,
        };
      }),
    clientReports: (cid, q = {}) =>
      run(() => {
        const query = parseInput(BookkeepingReportsQuery, q);
        findClient(cid);
        const all = [...reports.values()]
          .filter(
            (r) => r.bookkeepingClientId === cid && (!query.status || r.status === query.status),
          )
          .sort((a, b) => (b.dueOn ?? '').localeCompare(a.dueOn ?? ''));
        return {
          items: all.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
          total: all.length,
          page: query.page,
          pageSize: query.pageSize,
        };
      }),
    addReport: (cid, body) =>
      run(() => {
        const input = parseInput(AddBookkeepingReportRequest, body);
        const c = findClient(cid);
        const r = reportRow(c, input.reportType, null, 'NOT_STARTED', input.dueOn ?? null);
        r.periodLabel = input.periodLabel;
        r.periodId = input.periodId ?? null;
        r.basis = input.basis ?? null;
        r.customName = input.customName ?? null;
        if (input.customName) r.name = input.customName;
        // Review 3 (Flow-N3): the reviewer chosen at setup, else the client's.
        if (input.reviewRouting)
          Object.assign(
            r,
            routed(
              { reviewRouting: input.reviewRouting, reviewerUserId: input.reviewerUserId ?? null },
              null,
            ),
          );
        return r;
      }),
    getReport: (rid) => run(() => findReport(rid)),
    // BK-RPT: synthetic figures (the API works them out from the ledger and statements);
    // versions kept in the page; a Balance Sheet waits for the card's statement.
    reportDraft: (rid) => draftOf(rid),
    saveReportDefinition: async (rid, body) => {
      await run(() => {
        const input = parseInput(SaveBookkeepingCustomDefinitionRequest, body);
        const r = findReport(rid);
        if (r.reportType !== 'CUSTOM')
          throw fail(409, 'NOT_CUSTOM', 'Only a custom report has sections and filters to set up');
        if (r.status !== 'NOT_STARTED' && r.status !== 'IN_PROGRESS')
          throw fail(
            409,
            'REPORT_STATE',
            'A custom report is set up only before it goes for review',
          );
        const c = findClient(r.bookkeepingClientId);
        if (input.filters.accountIds.some((id) => !c.accounts.some((a) => a.id === id)))
          throw fail(404, 'NOT_FOUND', 'That could not be found.');
        if (
          input.filters.categoryIds.some(
            (id) => !LEDGER_CATEGORIES.some((_, i) => uid('b960', i + 1) === id),
          )
        )
          throw fail(404, 'NOT_FOUND', 'That could not be found.');
        const name = input.name.trim();
        if (
          [...reports.values()].some(
            (x) =>
              x.id !== r.id &&
              x.bookkeepingClientId === r.bookkeepingClientId &&
              x.reportType === 'CUSTOM' &&
              x.customName === name &&
              x.periodLabel === r.periodLabel,
          )
        )
          throw fail(
            409,
            'DUPLICATE',
            'This client already has a custom report of that title for the period',
          );
        r.customName = name;
        r.name = name;
        r.customDefinition = {
          sections: input.sections,
          filters: input.filters,
          notes: input.notes?.trim() || null,
        };
      });
      return api.reportPreview(rid);
    },
    addReportAdjustment: async (rid, body) => {
      await run(() => {
        const input = parseInput(AddBookkeepingAdjustmentRequest, body);
        draftEditable(rid);
        const cats = LEDGER_CATEGORIES.map((c, i) => ({ id: uid('b960', i + 1), name: c[0] }));
        const debit = cats.find((c) => c.id === input.debitCategoryId);
        const credit = cats.find((c) => c.id === input.creditCategoryId);
        if (!debit || !credit)
          throw fail(
            409,
            'NOT_THIS_CLIENTS',
            'The category does not belong to this bookkeeping client',
          );
        draftStore(rid).adjustments.push({
          id: crypto.randomUUID(),
          debitCategory: debit,
          creditCategory: credit,
          amountCents: input.amountCents,
          reason: input.reason,
          document: input.documentId ? docRef(input.documentId) : null,
          createdBy: mockMe,
          createdAt: nowIso(),
        });
      });
      return draftOf(rid);
    },
    voidReportAdjustment: async (rid, adjustmentId) => {
      await run(() => {
        draftEditable(rid);
        const store = draftStore(rid);
        const at = store.adjustments.findIndex((a) => a.id === adjustmentId);
        if (at < 0) throw fail(404, 'NOT_FOUND', 'That could not be found.');
        store.adjustments.splice(at, 1);
      });
      return draftOf(rid);
    },
    addReportEvidence: async (rid, body) => {
      await run(() => {
        const input = parseInput(AddBookkeepingEvidenceRequest, body);
        draftEditable(rid);
        const store = draftStore(rid);
        if (store.evidence.some((e) => e.document.id === input.documentId))
          throw fail(409, 'DUPLICATE', 'That document is already attached to this report');
        store.evidence.push({
          id: crypto.randomUUID(),
          document: docRef(input.documentId),
          note: input.note ?? null,
          createdBy: mockMe,
          createdAt: nowIso(),
        });
      });
      return draftOf(rid);
    },
    removeReportEvidence: async (rid, evidenceId) => {
      await run(() => {
        draftEditable(rid);
        const store = draftStore(rid);
        const at = store.evidence.findIndex((e) => e.id === evidenceId);
        if (at < 0) throw fail(404, 'NOT_FOUND', 'That could not be found.');
        store.evidence.splice(at, 1);
      });
      return draftOf(rid);
    },
    reportPreview: async (rid) => {
      const p = await sourcePreview(rid);
      const { adjustments } = draftStore(rid);
      return p.figures && adjustments.length && takesAdjustments(p.figures)
        ? { ...p, figures: revise(p.figures, adjustments) }
        : p;
    },
    generateReport: (rid) =>
      run(() => {
        const r = findReport(rid);
        if (pnlType(r.reportType) && !findClient(r.bookkeepingClientId).pnlSource)
          throw fail(409, 'PNL_SOURCE_NOT_SET', PNL_SOURCE_REASON);
        const figures =
          r.reportType === 'CUSTOM'
            ? r.customDefinition
              ? mockCustomFigures(r.customDefinition, findClient(r.bookkeepingClientId).accounts)
              : null
            : mockFigures(r.reportType);
        if (!figures) throw fail(409, 'REPORT_NOT_SUPPORTED', CUSTOM_SETUP_REASON);
        if (mockMissingStatements(r.reportType).length)
          throw fail(
            409,
            'STATEMENTS_MISSING',
            "Add the period's statement for Business Card first.",
          );
        const list = reportVersions().get(rid) ?? [];
        const v = {
          version: list.length + 1,
          generatedAt: new Date().toISOString(),
          generatedBy: 'Mock User',
          deliveryStatus: 'NOT_SENT' as const,
          sentAt: null,
          period: mockPeriodOf(r.reportType),
          figures,
        };
        reportVersions().set(rid, [v, ...list]);
        return v;
      }),
    reportVersions: (rid) =>
      run(() => {
        findReport(rid);
        return { items: reportVersions().get(rid) ?? [] };
      }),
    updateReport: (rid, body) =>
      run(() => {
        const input = parseInput(UpdateBookkeepingReportRequest, body);
        const r = findReport(rid);
        if (r.status === 'DELIVERED')
          throw fail(409, 'REPORT_STATE', 'A delivered report cannot be changed.');
        if (input.dueOn !== undefined) r.dueOn = input.dueOn;
        if (input.basis !== undefined) r.basis = input.basis;
        if (input.preparerNote !== undefined) r.preparerNote = input.preparerNote;
        return r;
      }),
    startReport: (rid) =>
      run(() => {
        const r = findReport(rid);
        if (r.status !== 'NOT_STARTED')
          throw fail(409, 'REPORT_STATE', 'This report has already started.');
        r.status = 'IN_PROGRESS';
        r.generatedAt = nowIso();
        r.generatedBy = mockMe;
        return r;
      }),
    submitReport: (rid) =>
      run(() => {
        const r = findReport(rid);
        if (r.status !== 'IN_PROGRESS')
          throw fail(409, 'REPORT_STATE', 'Only a report in progress can go for review.');
        const preparer = r.generatedBy?.userId ?? mockMe.userId;
        if (r.reviewRouting === 'ASSIGNED' && r.reviewer?.userId === preparer)
          throw fail(409, 'REVIEWER_IS_PREPARER', 'Choose a reviewer other than the preparer');
        if (r.reviewRouting === 'NONE') {
          reportGate(r.periodId, false);
          r.status = 'APPROVED';
          r.reviewedAt = nowIso();
          r.reviewedBy = mockMe;
        } else r.status = 'IN_REVIEW';
        r.sentBack = null;
        return r;
      }),
    setReportReview: (rid, body) =>
      run(() => {
        const r = findReport(rid);
        if (r.status !== 'NOT_STARTED' && r.status !== 'IN_PROGRESS')
          throw fail(
            409,
            'REPORT_STATE',
            'The reviewer is chosen before the report goes for review.',
          );
        Object.assign(r, routed(body, r.generatedBy?.userId ?? null));
        return r;
      }),
    sendReportBack: (rid, body) =>
      run(() => {
        const input = parseInput(BookkeepingSendBackRequest, body);
        const r = findReport(rid);
        reviews(r);
        if (r.status !== 'IN_REVIEW' && r.status !== 'APPROVED')
          throw fail(409, 'REPORT_STATE', 'Only a report in review can be sent back.');
        r.status = 'IN_PROGRESS';
        r.reviewNote = input.note;
        r.reviewedAt = nowIso();
        r.reviewedBy = mockMe;
        r.sentBack = { by: mockMe, at: r.reviewedAt, reason: input.note };
        return r;
      }),
    approveReport: (rid) =>
      run(() => {
        const r = findReport(rid);
        reviews(r);
        if (r.status !== 'IN_REVIEW')
          throw fail(409, 'REPORT_STATE', 'Only a report in review can be approved.');
        reportGate(r.periodId, false);
        r.status = 'APPROVED';
        r.reviewedAt = nowIso();
        r.reviewedBy = mockMe;
        return r;
      }),
    deliverReport: (rid, body) =>
      run(() => {
        manage();
        const input = parseInput(DeliverBookkeepingReportRequest, body);
        const r = findReport(rid);
        if (r.status !== 'APPROVED')
          throw fail(409, 'REPORT_STATE', 'Approve the report before delivering it.');
        reportGate(r.periodId, true);
        r.status = 'DELIVERED';
        r.deliveredAt = nowIso();
        r.deliveredBy = mockMe;
        r.engagementReportId = input.engagementReportId;
        r.overdue = false;
        const latest = reportVersions().get(rid)?.[0];
        if (latest && latest.deliveryStatus !== 'SENT') {
          latest.deliveryStatus = 'SENT';
          latest.sentAt = nowIso();
        }
        return r;
      }),
  };
  return api;
}
