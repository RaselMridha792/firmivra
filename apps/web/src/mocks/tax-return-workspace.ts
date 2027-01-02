import {
  AmendTaxReturnRequest,
  ApiRequestError,
  CorrectTaxYearRequest,
  RecordTaxExtensionRequest,
  type TaxAmountHistory,
  ApproveTaxApprovalRequest,
  CarryForwardTaxReturnRequest,
  ChangeTaxReturnStatusRequest,
  CreateTaxApprovalRequest,
  AddTaxChecklistFromTemplateRequest,
  CreateTaxChecklistItemRequest,
  CreateTaxValidationIssueRequest,
  CreateWorkspaceTaxReturnRequest,
  EfileReportQuery,
  LinkTaxAuthorizationRequest,
  LinkTaxReturnDocumentRequest,
  PaperFiledRequest,
  RecordTaxFilingAttemptRequest,
  ReturnTaxApprovalRequest,
  SetTaxAuthorizationsRequest,
  SetTaxReturnFilingsRequest,
  TaxReturnsQuery,
  TaxReturnSummaryQuery,
  UpdateTaxChecklistItemRequest,
  UpdateTaxValidationIssueRequest,
  UpdateTaxFilingAttemptRequest,
  UpdateTaxReturnDetailsRequest,
  CorrectTaxReturnBusinessIdentityRequest,
  type TaxReturnBusinessIdentity,
  UpdateTaxReturnFilingRequest,
  WetSignatureRequest,
  parseInput,
  type MemberRef,
  type TaxApproval,
  type TaxAuthorization,
  type TaxChecklistItem,
  type TaxReturnActivityList,
  type TaxReturnBlocker,
  type TaxReturnDetail,
  type TaxReturnDocument,
  type TaxReturnFiling,
  type TaxReturnHistoryList,
  type TaxReturn,
  type TaxReturnRow,
  type TaxReturnWorkflowStatus,
  type TaxReturnWorkspaceClient,
  type TaxValidationIssue,
  TAX_RETURN_IN_PROGRESS_STATUSES,
  canSeeFullTaxId,
} from '@firmivra/types';
import { mockClientUploadsFor, mockFirmDocument } from './documents';
import { esignStore } from './esign';
import { registerServiceEngagement } from './service-engagements';
import { mockDelay } from '../lib/mock';
import { clientFixtures } from './clients';
import { TAX_RETURN_PEOPLE, taxReturnPersonId } from './tax-return-people';
import { mockTaxAmountRounding } from './settings';
import { teamFixtures } from './team';

/**
 * As the API (Review 3 Missing 04): the daily queues over every return, not one page. The
 * deadline is the extended one when there is one.
 */
function inQueue(
  r: {
    workflowStatus: string;
    dueOn: string | null;
    extendedDueOn?: string | null;
    preparer: unknown;
    reviewer: unknown;
  },
  queue: 'due_soon' | 'overdue' | 'unassigned' | undefined,
): boolean {
  if (!queue) return true;
  if (queue === 'unassigned') return !r.preparer && !r.reviewer;
  if (r.workflowStatus === 'ACCEPTED' || r.workflowStatus === 'CLOSED') return false;
  const due = r.extendedDueOn ?? r.dueOn;
  if (!due) return false;
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  return queue === 'overdue' ? due < today : due >= today && due <= soon;
}

/** As the API's toDollar: any cents up to the next whole dollar. */
const roundUp = (cents: number) => Math.ceil(cents / 100) * 100;

/**
 * Mock data for `api.taxReturnWorkspace` (R55 contract, the Tax Returns module). Synthetic
 * clients only, dated around today. It checks input with the contract's schemas and keeps the
 * API's rules: Staff see only their own clients' returns (Sam Staff's), going back a step needs a
 * reason, Ready to File waits for validation, approvals and signatures (409 STATUS_BLOCKED with
 * the blockers), an e-file filing follows its newest transmission, and a filed return is never
 * deleted or unlinked. Firmivra tracks filing; nothing here transmits. `empty: true`
 * (NEXT_PUBLIC_API_MOCK_EMPTY=taxReturnWorkspace) starts with no returns.
 */
type MockRole = 'OWNER' | 'ADMIN' | 'STAFF';
interface Options {
  role?: MockRole;
  empty?: boolean;
}

const fail = (status: number, code: string, message: string, details?: unknown) =>
  new ApiRequestError(status, code, message, undefined, undefined, undefined, details);
const notFound = () => fail(404, 'NOT_FOUND', 'Not found');
const copy = <T>(v: T): T => structuredClone(v);
const DAY = 86_400_000;
const nowIso = () => new Date().toISOString();
const ago = (days: number, hour = 10) => {
  const d = new Date(Date.now() - days * DAY);
  d.setUTCHours(hour, 15, 0, 0);
  return d.toISOString();
};
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const uid = (block: string, n: number) =>
  `0199c1a0-${block}-7000-8000-${String(n).padStart(12, '0')}`;
let seq = 1000;
const newId = (block: string) => uid(block, ++seq);

const team = () => teamFixtures().filter((m) => m.status === 'ACTIVE');
const ref = (n: number): MemberRef => {
  const m = team()[n]!;
  return { userId: m.user.id, name: m.user.name };
};
const OLIVIA = () => ref(0);
const ADAM = () => ref(1);
const SAM = () => ref(2);

interface MockClient {
  id: string;
  name: string;
  accountType: 'INDIVIDUAL' | 'BUSINESS';
  last4: string | null;
  email: string | null;
  phone: string | null;
  /** Staff see a client's returns only when it is assigned to them. */
  staffs: boolean;
}

function mockClients(): MockClient[] {
  const fixtures = clientFixtures().filter((c) => !c.archivedAt);
  const own = fixtures.map((c, i) => ({
    id: c.id,
    name: c.displayName,
    accountType: c.accountType,
    last4: i === 0 ? '0001' : i === 1 ? '0002' : null,
    email: c.email ?? null,
    phone: c.phone ?? null,
    staffs: true,
  }));
  return [
    ...own,
    ...TAX_RETURN_PEOPLE.map(([name, accountType, last4], i) => ({
      id: taxReturnPersonId(i),
      name,
      accountType,
      last4,
      email: `${name.split(' ')[0]!.toLowerCase()}@example.test`,
      phone: '+14045550100',
      staffs: i % 3 === 0,
    })),
  ];
}

/** A tax return's client is the firm's too: the messages mock reaches it (TR-4, row Send Message). */
export const taxReturnMockClient = (clientId: string) =>
  mockClients().some((c) => c.id === clientId);

const maskedOf = (c: MockClient) =>
  c.last4 ? (c.accountType === 'BUSINESS' ? `**-***${c.last4}` : `***-**-${c.last4}`) : null;

interface Stored {
  /** A business return's own copy of the business, once corrected (as the API, #1176). */
  identity?: Omit<TaxReturnBusinessIdentity, 'correctable'>;
  id: string;
  clientId: string;
  taxYear: number;
  filingType: 'INDIVIDUAL' | 'BUSINESS';
  quarter: number | null;
  formType: string | null;
  workflowStatus: TaxReturnWorkflowStatus;
  statusReason: string | null;
  filingStatus: TaxReturnDetail['filingStatus'];
  preparer: MemberRef | null;
  reviewer: MemberRef | null;
  dueOn: string | null;
  amendsReturnId: string | null;
  amendReason: string | null;
  estimate: TaxReturnRow['estimate'];
  archivedAt: string | null;
  finalValidatedAt: string | null;
  finalValidatedBy: MemberRef | null;
  firstFiledAt: string | null;
  /** TX-F08: false for a return whose service is not set up yet (no engagement). */
  serviceSetUp?: boolean;
  /** TX-F16: the year it was first filed under (as the database stamps it). */
  filedTaxYear?: number | null;
  /** Review 2 (File Extension): recorded together. */
  extensionFiledOn?: string | null;
  extendedDueOn?: string | null;
  /** Client Portal Review 3 R09: the client copy, the one PDF the client sees in Tax Returns. */
  document?: { id: string; fileName: string } | null;
  filedOn: string | null;
  createdAt: string;
  updatedAt: string;
  filings: TaxReturnFiling[];
  checklist: TaxChecklistItem[];
  approvals: TaxApproval[];
  authorizations: TaxAuthorization[];
  documents: TaxReturnDocument[];
  history: TaxReturnHistoryList['items'];
  activity: TaxReturnActivityList['items'];
  /** TX-F19: the reviewer's validation issues (none seeded); `canResolve` is worked out on read. */
  issues?: TaxValidationIssue[];
}

/** TX-F20: an unresolved Error issue blocks Ready to File and every filing. */
const openErrors = (r: Stored) =>
  (r.issues ?? []).some((i) => i.severity === 'ERROR' && !i.resolvedAt);
// As the API (review.service.ts notBlockedByIssues): its reason and its blockers.
const issuesBlock = () =>
  fail(409, 'STATUS_BLOCKED', 'Resolve the validation errors first', {
    blockers: ['VALIDATION_ISSUES_OPEN'],
  });

const STEP: Partial<Record<TaxReturnWorkflowStatus, number>> = {
  IN_PREPARATION: 1,
  IN_CORRECTION: 1,
  READY_FOR_REVIEW: 2,
  READY_FOR_SIGNATURE: 3,
  READY_TO_FILE: 4,
  TRANSMITTED: 5,
  REJECTED: 6,
  ACCEPTED: 7,
  CLOSED: 8,
};
const ALL: TaxReturnWorkflowStatus[] = [
  'IN_PREPARATION',
  'WAITING_ON_CLIENT',
  'READY_FOR_REVIEW',
  'READY_FOR_SIGNATURE',
  'READY_TO_FILE',
  'TRANSMITTED',
  'ACCEPTED',
  'REJECTED',
  'IN_CORRECTION',
  'CLOSED',
];
// As the API (Review 2): In Correction only after Rejected, and never Rejected → Ready for Review.
const canMoveTo = (from: TaxReturnWorkflowStatus): TaxReturnWorkflowStatus[] =>
  from === 'TRANSMITTED'
    ? ['ACCEPTED', 'REJECTED', 'CLOSED']
    : from === 'ACCEPTED'
      ? ['CLOSED']
      : from === 'CLOSED'
        ? []
        : from === 'REJECTED'
          ? ['IN_CORRECTION']
          : ALL.filter((s) => s !== from && s !== 'IN_CORRECTION');
const isBackward = (from: TaxReturnWorkflowStatus, to: TaxReturnWorkflowStatus) =>
  STEP[from] !== undefined && STEP[to] !== undefined && STEP[to]! < STEP[from]!;
const coarse = (w: TaxReturnWorkflowStatus): TaxReturnRow['status'] =>
  w === 'TRANSMITTED'
    ? 'FILED'
    : w === 'ACCEPTED'
      ? 'ACCEPTED'
      : w === 'REJECTED'
        ? 'REJECTED'
        : w === 'CLOSED'
          ? 'COMPLETED'
          : 'IN_PROGRESS';

function blockersOf(r: Stored, all: Stored[]): TaxReturnBlocker[] {
  const out: TaxReturnBlocker[] = [];
  const step = STEP[r.workflowStatus] ?? 0;
  if (step < 4) {
    const checks = r.checklist.filter((c) => c.section === 'VALIDATION');
    if (checks.length > 0) {
      if (!r.finalValidatedAt) out.push('VALIDATION_NOT_RUN');
      if (checks.some((c) => c.result === 'ERROR')) out.push('VALIDATION_ERRORS');
      if (checks.some((c) => c.result === 'WARNING' && !c.acknowledgedAt)) {
        out.push('WARNINGS_NOT_ACKNOWLEDGED');
      }
    }
    if (r.approvals.some((a) => a.status === 'PENDING')) out.push('APPROVAL_PENDING');
    if (r.approvals.some((a) => a.status === 'RETURNED')) out.push('APPROVAL_RETURNED');
    if (
      r.authorizations.some((a) => a.required && a.status !== 'SIGNED' && a.status !== 'COMPLETED')
    ) {
      out.push('AUTHORIZATION_UNSIGNED');
    }
  }
  const required = r.filings.filter((f) => f.required);
  if (required.length > 0) {
    const done = (s: string) => s === 'ACCEPTED' || s === 'PAPER_FILED';
    if (step === 4 && !required.some((f) => f.status === 'TRANSMITTED' || done(f.status))) {
      out.push('NO_FILING_TRANSMITTED');
    }
    if ((step === 5 || step === 6) && !required.every((f) => done(f.status))) {
      out.push('FILINGS_NOT_ACCEPTED');
    }
  }
  const original = r.amendsReturnId ? all.find((x) => x.id === r.amendsReturnId) : undefined;
  if (original && !original.firstFiledAt) out.push('ORIGINAL_NOT_FILED');
  if (
    openErrors(r) &&
    (step < 5 ||
      r.workflowStatus === 'REJECTED' ||
      r.filings.some((f) => f.required && f.status !== 'ACCEPTED' && f.status !== 'PAPER_FILED'))
  ) {
    out.push('VALIDATION_ISSUES_OPEN');
  }
  return out;
}

/** What a move to `to` needs (the database's check), before the move happens. */
function blockersFor(r: Stored, to: TaxReturnWorkflowStatus, all: Stored[]): TaxReturnBlocker[] {
  const at = STEP[to] ?? 0;
  const now = blockersOf({ ...r, workflowStatus: 'IN_PREPARATION' }, all).filter(
    (b) => b !== 'NO_FILING_TRANSMITTED' && b !== 'FILINGS_NOT_ACCEPTED',
  );
  const required = r.filings.filter((f) => f.required);
  const done = (s: string) => s === 'ACCEPTED' || s === 'PAPER_FILED';
  const out: TaxReturnBlocker[] = [];
  // The pre-filing checks hold when a return first reaches Ready to File, not on later moves.
  if (at >= 4 && (STEP[r.workflowStatus] ?? 0) < 4) out.push(...now);
  if (
    at === 5 &&
    required.length &&
    !required.some((f) => f.status === 'TRANSMITTED' || done(f.status))
  ) {
    out.push('NO_FILING_TRANSMITTED');
  }
  if (
    (to === 'ACCEPTED' || to === 'CLOSED') &&
    required.length &&
    !required.every((f) => done(f.status))
  ) {
    out.push('FILINGS_NOT_ACCEPTED');
  }
  // As the API (TX-F20): Ready to File, or Transmitted or Accepted without a transmission.
  if (
    openErrors(r) &&
    (to === 'READY_TO_FILE' ||
      ((to === 'TRANSMITTED' || to === 'ACCEPTED') && r.workflowStatus !== 'TRANSMITTED'))
  ) {
    out.push('VALIDATION_ISSUES_OPEN');
  }
  return [...new Set(out)];
}

/** Seeds one return with the parts a workspace shows, from a short description. */
function seed(
  clients: MockClient[],
  n: number,
  c: number,
  over: Partial<Stored> & { workflowStatus: TaxReturnWorkflowStatus },
): Stored {
  const client = clients[c % clients.length]!;
  const id = uid('0d00', n);
  const updatedAt = ago(Math.floor(n / 2), 9 + (n % 7));
  const base: Stored = {
    id,
    clientId: client.id,
    taxYear: new Date().getUTCFullYear() - 1,
    filingType: client.accountType,
    quarter: null,
    formType: client.accountType === 'BUSINESS' ? '1120S' : '1040',
    statusReason: null,
    filingStatus: client.accountType === 'INDIVIDUAL' ? 'SINGLE' : null,
    preparer: [SAM(), ADAM(), OLIVIA()][n % 3]!,
    reviewer: n % 2 ? ADAM() : OLIVIA(),
    dueOn: day(30 + n * 3),
    amendsReturnId: null,
    amendReason: null,
    estimate: null,
    archivedAt: null,
    finalValidatedAt: null,
    finalValidatedBy: null,
    firstFiledAt: null,
    filedOn: null,
    createdAt: ago(40 + n),
    updatedAt,
    filings: [],
    checklist: [],
    approvals: [],
    authorizations: [],
    documents: [],
    history: [],
    activity: [],
    ...over,
  };
  if (!base.quarter) {
    base.filings = [
      filing(id, 'US', base, 1),
      ...(base.filingType === 'INDIVIDUAL' ? [filing(id, 'GA', base, 2)] : []),
    ];
    base.checklist = checklist(id);
    base.approvals = approvals(id, base);
    base.authorizations = authorizations(id, base);
    base.documents = documents(id, base);
  }
  base.history = [
    {
      at: base.updatedAt,
      workflowStatus: base.workflowStatus,
      preparer: base.preparer,
      reviewer: base.reviewer,
      reason: base.statusReason,
      by: base.preparer,
    },
    {
      at: base.createdAt,
      workflowStatus: 'IN_PREPARATION',
      preparer: base.preparer,
      reviewer: base.reviewer,
      reason: null,
      by: OLIVIA(),
    },
  ];
  base.activity = [
    {
      id: newId('0e00'),
      at: base.updatedAt,
      kind: 'STATUS',
      label: 'Status changed',
      by: base.preparer?.name ?? null,
    },
    {
      id: newId('0e00'),
      at: ago(Math.floor(n / 2) + 2),
      kind: 'DOCUMENT',
      label: 'Document linked: W-2',
      by: base.preparer?.name ?? null,
    },
    {
      id: newId('0e00'),
      at: base.createdAt,
      kind: 'CREATED',
      label: 'Return created',
      by: 'Olivia Owner',
    },
  ];
  return base;
}

const filed = (s: TaxReturnWorkflowStatus) => (STEP[s] ?? 0) >= 5;

function filing(id: string, jurisdiction: string, r: Stored, k: number): TaxReturnFiling {
  const sent = filed(r.workflowStatus);
  const ack =
    r.workflowStatus === 'REJECTED'
      ? ('REJECTED' as const)
      : r.workflowStatus === 'ACCEPTED' || r.workflowStatus === 'CLOSED'
        ? ('ACCEPTED' as const)
        : ('PENDING' as const);
  return {
    id: uid(`0f0${k}`, Number(id.slice(-4))),
    jurisdiction,
    filingMethod: 'EFILE',
    required: true,
    status: sent ? (ack === 'PENDING' ? 'TRANSMITTED' : ack) : 'NOT_FILED',
    paperFiledOn: null,
    refundCents: jurisdiction === 'US' ? 284_200 : 31_600,
    amountDueCents: null,
    amountStatus: sent ? 'FINAL' : 'ESTIMATED',
    amountSource: sent ? 'TAX_SOFTWARE' : 'STAFF_ESTIMATE',
    amountVersion: 1,
    mailTrackingNumber: null,
    extensionFiledOn: null,
    extendedDueOn: null,
    extensionConfirmation: null,
    attempts: sent
      ? [
          {
            id: uid(`0a0${k}`, Number(id.slice(-4))),
            submissionId: `${jurisdiction}-SUB-${id.slice(-6)}`,
            transmittedAt: ago(5),
            ackStatus: ack,
            acknowledgedAt: ack === 'PENDING' ? null : ago(3),
            rejectCode: ack === 'REJECTED' ? 'IND-031-04' : null,
            rejectDescription:
              ack === 'REJECTED' ? 'The prior-year AGI does not match the agency record.' : null,
            rejectingAgency:
              ack === 'REJECTED' ? (jurisdiction === 'US' ? 'IRS' : jurisdiction) : null,
            correctiveAction: null,
            recordedBy: r.preparer,
            correctiveTask: null,
            createdAt: ago(5),
          },
        ]
      : [],
  };
}

function checklist(id: string): TaxChecklistItem[] {
  const item = (
    k: number,
    section: TaxChecklistItem['section'],
    label: string,
    result: TaxChecklistItem['result'],
  ): TaxChecklistItem => ({
    id: uid('0b00', Number(id.slice(-4)) * 20 + k),
    section,
    label,
    sortOrder: k,
    result,
    note: null,
    acknowledgedAt: null,
    acknowledgedBy: null,
    updatedAt: ago(3),
  });
  return [
    item(1, 'PREPARATION', 'Enter W-2 income', 'DONE'),
    item(2, 'PREPARATION', 'Enter 1099 income', 'DONE'),
    item(3, 'PREPARATION', 'Review deductions and credits', 'OPEN'),
    item(4, 'REVIEW', 'Compare with prior-year return', 'OPEN'),
    item(5, 'VALIDATION', 'SSN matches IRS format', 'VALID'),
    item(6, 'VALIDATION', 'Required fields completed', 'VALID'),
    item(7, 'VALIDATION', 'W-2 income matches forms', 'VALID'),
    item(8, 'VALIDATION', 'EIC eligibility verified', 'WARNING'),
    item(9, 'VALIDATION', 'State withholding verified', 'VALID'),
  ];
}

function approvals(id: string, r: Stored): TaxApproval[] {
  const done = (STEP[r.workflowStatus] ?? 0) >= 3;
  return [
    {
      id: uid('0c10', Number(id.slice(-4)) * 2),
      step: 'Preparer Review',
      sortOrder: 1,
      assignedTo: r.preparer,
      status: (STEP[r.workflowStatus] ?? 0) >= 2 ? 'APPROVED' : 'PENDING',
      decidedAt: (STEP[r.workflowStatus] ?? 0) >= 2 ? ago(2, 16) : null,
      decidedBy: (STEP[r.workflowStatus] ?? 0) >= 2 ? r.preparer : null,
      approvedDocument: null,
      note: null,
      createdAt: ago(10),
      canDecide: false,
    },
    {
      id: uid('0c10', Number(id.slice(-4)) * 2 + 1),
      step: 'Final Review / Approval',
      sortOrder: 2,
      assignedTo: r.reviewer,
      status: done ? 'APPROVED' : 'PENDING',
      decidedAt: done ? ago(1, 11) : null,
      decidedBy: done ? r.reviewer : null,
      approvedDocument: null,
      note: null,
      createdAt: ago(10),
      canDecide: false,
    },
  ];
}

function authorizations(id: string, r: Stored): TaxAuthorization[] {
  const signed = (STEP[r.workflowStatus] ?? 0) >= 4;
  const line = (
    k: number,
    kind: TaxAuthorization['kind'],
    jurisdiction: string | null,
    status: TaxAuthorization['status'],
  ): TaxAuthorization => ({
    id: uid('0c20', Number(id.slice(-4)) * 3 + k),
    kind,
    jurisdiction,
    required: true,
    status,
    esignRequestId: null,
    signedOn: status === 'SIGNED' ? day(-4) : null,
    document: null,
    updatedAt: ago(4),
  });
  return [
    line(0, 'FEDERAL_EFILE', null, signed ? 'SIGNED' : 'NOT_SENT'),
    ...(r.filingType === 'INDIVIDUAL'
      ? [line(1, 'STATE_EFILE', 'GA', signed ? 'SIGNED' : 'NOT_SENT')]
      : []),
    line(2, 'CLIENT_CONSENT', null, 'SIGNED'),
  ];
}

function documents(id: string, r: Stored): TaxReturnDocument[] {
  const doc = (
    k: number,
    kind: TaxReturnDocument['kind'],
    fileName: string,
  ): TaxReturnDocument => ({
    id: uid('0c30', Number(id.slice(-4)) * 4 + k),
    kind,
    jurisdiction: null,
    document: { id: uid('0c40', Number(id.slice(-4)) * 4 + k), fileName, scanStatus: 'CLEAN' },
    addedBy: r.preparer,
    createdAt: ago(6 - k),
  });
  return [
    doc(0, 'DRAFT_RETURN', `${r.taxYear}_Tax_Return_Draft.pdf`),
    doc(1, 'SIGNATURE_FORM', 'Form 8879.pdf'),
  ];
}

function seedAll(): Stored[] {
  const clients = mockClients();
  const year = new Date().getUTCFullYear() - 1;
  const rows: Stored[] = [];
  const plan: [number, TaxReturnWorkflowStatus, Partial<Stored>?][] = [
    [3, 'IN_PREPARATION'],
    [4, 'WAITING_ON_CLIENT', { statusReason: 'Waiting for the second W-2' }],
    [5, 'READY_FOR_REVIEW'],
    [6, 'READY_TO_FILE', { formType: '1065' }],
    [7, 'ACCEPTED', { taxYear: year - 1, firstFiledAt: ago(300), filedOn: day(-300) }],
    [8, 'REJECTED', { firstFiledAt: ago(5), filedOn: day(-5) }],
    [9, 'TRANSMITTED', { taxYear: year - 2, firstFiledAt: ago(5), filedOn: day(-5) }],
    [10, 'WAITING_ON_CLIENT'],
    [11, 'READY_FOR_SIGNATURE'],
    [12, 'ACCEPTED', { firstFiledAt: ago(20), filedOn: day(-20) }],
    [0, 'IN_PREPARATION'],
    [1, 'READY_FOR_REVIEW'],
    [
      2,
      'CLOSED',
      // TX-F08: its service was never set up (Set Up Service on its documents).
      { taxYear: year - 1, firstFiledAt: ago(320), filedOn: day(-320), serviceSetUp: false },
    ],
  ];
  plan.forEach(([c, status, over], i) =>
    rows.push(seed(clients, i + 1, c, { workflowStatus: status, ...over })),
  );
  // Quarterly estimates for two clients, and an amendment of a filed return.
  [1, 2, 3, 4].forEach((q) =>
    rows.push(
      seed(clients, 20 + q, 8, {
        workflowStatus: q < 3 ? 'CLOSED' : 'IN_PREPARATION',
        taxYear: year + 1,
        quarter: q,
        formType: '1040-ES',
        dueOn: day(-200 + q * 90),
        estimate: {
          amountCents: 125_000,
          status: q < 3 ? 'PAID' : q === 3 ? 'SENT_TO_CLIENT' : 'CALCULATED',
          paidOn: q < 3 ? day(-200 + q * 90) : null,
          overdue: false,
        },
      }),
    ),
  );
  const original = rows.find(
    (r) => r.workflowStatus === 'ACCEPTED' && r.filingType === 'INDIVIDUAL',
  );
  if (original) {
    rows.push(
      seed(
        clients,
        30,
        clients.findIndex((c) => c.id === original.clientId),
        {
          workflowStatus: 'IN_PREPARATION',
          taxYear: original.taxYear,
          formType: '1040-X',
          amendsReturnId: original.id,
          amendReason: 'A corrected 1099-B arrived after filing',
        },
      ),
    );
  }
  return rows;
}

/** Each return opened in this mock session, with its client: a request may name it (TR-2). */
let openedReturns: Map<string, { clientId: string; taxYear: number; label: string }> | undefined;
const opened = () => (openedReturns ??= new Map());
/** As the API: a request names only a return of the same client (404 otherwise). */
export const taxReturnMockOf = (clientId: string, returnId: string) =>
  opened().get(returnId)?.clientId === clientId;
/** F10b: a request names the return's year and "2025 1040 Return", as the API does. */
export const taxReturnMockRef = (returnId: string) => {
  const r = opened().get(returnId);
  return r ? { taxYear: r.taxYear, taxReturn: { id: returnId, label: r.label } } : null;
};

/** A return's tax engagement in mock mode, registered so Upload and Request in place work. */
function engagementOf(
  returnId: string,
  taxYear: number,
  c: { id: string; name: string },
  formType: string | null,
) {
  opened().set(returnId, {
    clientId: c.id,
    taxYear,
    label: `${taxYear} ${formType ?? 'Tax'} Return`,
  });
  const id = `0199c1e0-0000-7000-8000-${returnId.slice(-12)}`;
  const title = `${taxYear} Tax Return`;
  registerServiceEngagement({
    id,
    clientId: c.id,
    clientName: c.name,
    kind: 'ANNUAL_TAX',
    title,
    status: 'ACTIVE',
  });
  return { id, title };
}

let releaseCopy: ((id: string, documentId: string | null) => TaxReturn | undefined) | undefined;

/**
 * Client Portal Review 3 R09: the tax returns mock's PATCH with documentId alone, on a return of
 * the workspace mock (the API keeps both in one table). Undefined: not one of its returns.
 */
export const releaseWorkspaceCopy = (id: string, documentId: string | null) =>
  releaseCopy?.(id, documentId);

export function createTaxReturnWorkspaceMock(options: Options = {}): TaxReturnWorkspaceClient {
  const role = options.role ?? 'OWNER';
  const me = role === 'STAFF' ? SAM() : role === 'ADMIN' ? ADAM() : OLIVIA();
  /** Review 2: each filing's saved amount versions, newest first. */
  const amountLog = new Map<string, TaxAmountHistory['items']>();
  const clients = mockClients();
  let rows: Stored[] = options.empty ? [] : seedAll();

  const clientOf = (r: Stored) => clients.find((c) => c.id === r.clientId)!;
  const reachable = (r: Stored) => role !== 'STAFF' || clientOf(r).staffs;
  // TX-F18: a step is the assignee's (no assignee: the return's reviewer); Owner and Admin may
  // decide any as the override.
  const decidable = (r: Stored) =>
    copy(r.approvals).map((a) => ({
      ...a,
      canDecide:
        a.status === 'PENDING' &&
        (role !== 'STAFF' || (a.assignedTo ?? r.reviewer)?.userId === me.userId),
    }));
  // Review 2 (TX-F21): the return's preparer or reviewer; Owner and Admin as the override.
  // An Error resolved or lowered past Ready for Review goes back there, with the reason.
  const backToReview = (r: Stored, reason: string) => {
    if (r.workflowStatus !== 'READY_FOR_SIGNATURE' && r.workflowStatus !== 'READY_TO_FILE') return;
    r.workflowStatus = 'READY_FOR_REVIEW';
    r.statusReason = `Re-review after an error changed: ${reason}`.slice(0, 500);
    r.history.unshift({
      at: nowIso(),
      workflowStatus: 'READY_FOR_REVIEW',
      preparer: r.preparer,
      reviewer: r.reviewer,
      reason: r.statusReason,
      by: me,
    });
  };
  const CHECK_RANK: Record<string, number> = { VALID: 0, INFO: 1, WARNING: 2, ERROR: 3 };
  const ORDER = ['ERROR', 'MANUAL_WARNING', 'INFO'];
  const issuesOf = (r: Stored) =>
    copy(r.issues ?? [])
      .sort(
        (a, b) =>
          Number(!!a.resolvedAt) - Number(!!b.resolvedAt) ||
          ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) ||
          b.createdAt.localeCompare(a.createdAt),
      )
      .map((i) => ({
        ...i,
        canResolve:
          role !== 'STAFF' || r.preparer?.userId === me.userId || r.reviewer?.userId === me.userId,
      }));
  const find = (id: string) => {
    const r = rows.find((x) => x.id === id);
    if (!r || !reachable(r)) throw notFound();
    return r;
  };
  // Client Portal Review 3 R09: PATCH /business/tax-returns/{id} with documentId alone, on a
  // return of this store (as the API, one table): set or clear its client copy.
  releaseCopy = (id, documentId) => {
    const r = rows.find((x) => x.id === id);
    if (!r || !reachable(r)) return undefined;
    if (documentId) {
      const linked = r.documents.find((d) => d.document.id === documentId);
      const file = mockFirmDocument(documentId);
      if (file && file.clientId !== r.clientId) {
        throw fail(409, 'INVALID_DOCUMENT', "This file is not this client's");
      }
      if (file?.direction === 'INTERNAL' || linked?.document.internal) {
        throw fail(409, 'INVALID_DOCUMENT', 'A staff-only file cannot be shown to the client');
      }
      const fileName = file?.fileName ?? linked?.document.fileName;
      if (!fileName) throw notFound();
      r.document = { id: documentId, fileName };
    } else {
      r.document = null;
    }
    touch(r, 'DOCUMENT', documentId ? 'Client copy released' : 'Client copy no longer shown');
    return copy({
      id: r.id,
      clientId: r.clientId,
      engagementId: null,
      taxYear: r.taxYear,
      filingType: r.filingType,
      quarter: r.quarter,
      formType: r.formType,
      status: coarse(r.workflowStatus),
      filedOn: r.filedOn,
      document: r.document,
      preparer: r.preparer,
      reviewer: r.reviewer,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    });
  };
  const touch = (
    r: Stored,
    kind: TaxReturnActivityList['items'][number]['kind'],
    label: string,
  ) => {
    r.updatedAt = nowIso();
    r.activity.unshift({ id: newId('0e00'), at: r.updatedAt, kind, label, by: me.name });
  };
  const toRow = (r: Stored): TaxReturnRow => {
    const c = clientOf(r);
    const overdue = !!r.estimate && r.estimate.status !== 'PAID' && !!r.dueOn && r.dueOn < day(0);
    return copy({
      id: r.id,
      client: { id: c.id, name: c.name, accountType: c.accountType, maskedId: maskedOf(c) },
      taxYear: r.taxYear,
      filingType: r.filingType,
      quarter: r.quarter,
      formType: r.formType,
      workflowStatus: r.workflowStatus,
      status: coarse(r.workflowStatus),
      preparer: r.preparer,
      reviewer: r.reviewer,
      dueOn: r.dueOn,
      extendedDueOn: r.extendedDueOn ?? null,
      amendsReturnId: r.amendsReturnId,
      estimate: r.estimate ? { ...r.estimate, overdue } : null,
      archivedAt: r.archivedAt,
      updatedAt: r.updatedAt,
      waitingOn: waitingOn(r),
    });
  };
  // As the API's waitingOnOf (Review 3 Missing 04). The mock keeps no document requests.
  const waitingOn = (r: Stored): TaxReturnRow['waitingOn'] => {
    const out: TaxReturnRow['waitingOn'] = [];
    const open = r.workflowStatus !== 'ACCEPTED' && r.workflowStatus !== 'CLOSED';
    const signedBy = ['TRANSMITTED', 'ACCEPTED', 'REJECTED', 'IN_CORRECTION', 'CLOSED'];
    if (
      !signedBy.includes(r.workflowStatus) &&
      r.authorizations.some((a) => a.required && a.status !== 'SIGNED' && a.status !== 'COMPLETED')
    )
      out.push('SIGNATURE');
    if (open && openErrors(r)) out.push('ERRORS');
    if (r.filings.some((f) => f.required && f.status === 'TRANSMITTED')) out.push('AGENCY');
    return out;
  };
  const toDetail = (r: Stored): TaxReturnDetail => {
    const c = clientOf(r);
    const amends = r.amendsReturnId ? rows.find((x) => x.id === r.amendsReturnId) : undefined;
    return {
      ...toRow(r),
      client: {
        id: c.id,
        name: c.name,
        accountType: c.accountType,
        maskedId: maskedOf(c),
        email: c.email,
        phone: c.phone,
      },
      // TX-F08 to F10 (SH3): the return's engagement, known to the documents mock.
      engagement: r.serviceSetUp === false ? null : engagementOf(r.id, r.taxYear, c, r.formType),
      statusReason: r.statusReason,
      filingStatus: r.filingStatus,
      amends: amends ? { id: amends.id, taxYear: amends.taxYear, formType: amends.formType } : null,
      amendReason: r.amendReason,
      amendedBy: rows
        .filter((x) => x.amendsReturnId === r.id)
        .map((x) => ({ id: x.id, workflowStatus: x.workflowStatus })),
      finalValidatedAt: r.finalValidatedAt,
      finalValidatedBy: r.finalValidatedBy,
      importSource: null,
      importedAt: null,
      filedOn: r.filedOn,
      firstFiledAt: r.firstFiledAt,
      filedTaxYear: r.filedTaxYear ?? (r.firstFiledAt ? r.taxYear : null),
      extensionFiledOn: r.extensionFiledOn ?? null,
      extendedDueOn: r.extendedDueOn ?? null,
      document: r.document ?? null,
      canMoveTo: canMoveTo(r.workflowStatus),
      // TX-F18: the reviewer, or an Owner or Admin as the override.
      canFinalize: role !== 'STAFF' || r.reviewer?.userId === me.userId,
      // Tax Returns F31/F32, as the API: Owner and Admin may see the business EIN in full.
      taxIdFullViewAllowed: canSeeFullTaxId(role),
      blockers: blockersOf(r, rows),
      // As the API: copied from the client at creation, correctable until the first filing.
      businessIdentity:
        r.filingType === 'BUSINESS'
          ? {
              ...(r.identity ?? {
                name: c.name,
                einLast4: maskedOf(c)?.slice(-4) ?? null,
                addressLine1: null,
                addressLine2: null,
                city: null,
                state: null,
                postalCode: null,
              }),
              // Review 3 F32: locked at the first filing recorded for any jurisdiction.
              correctable:
                r.firstFiledAt === null && !r.filings.some((f) => f.status !== 'NOT_FILED'),
            }
          : null,
      amountRounding: mockTaxAmountRounding(),
      createdAt: r.createdAt,
    };
  };
  const tabOf = (r: Stored, tab: string) => {
    const year = new Date().getUTCFullYear();
    if (tab === 'personal') return r.filingType === 'INDIVIDUAL' && !r.quarter && !r.amendsReturnId;
    if (tab === 'business') return r.filingType === 'BUSINESS' && !r.quarter && !r.amendsReturnId;
    if (tab === 'quarterly') return r.quarter !== null;
    if (tab === 'amended') return r.amendsReturnId !== null;
    if (tab === 'prior_year') return r.taxYear < year - 1;
    return true;
  };
  const move = (r: Stored, to: TaxReturnWorkflowStatus, reason: string | null) => {
    if (!canMoveTo(r.workflowStatus).includes(to)) {
      throw fail(409, 'STATUS_BLOCKED', 'This move is not allowed');
    }
    if (isBackward(r.workflowStatus, to) && !reason) {
      throw fail(400, 'REASON_REQUIRED', 'Going back a step needs a reason');
    }
    const blockers = blockersFor(r, to, rows);
    if (blockers.length) throw fail(409, 'STATUS_BLOCKED', 'Blocked', { blockers });
    // As the API (TX-F22): Rejected only with a rejection recorded on a newest transmission.
    if (to === 'REJECTED' && !r.filings.some((f) => f.attempts[0]?.ackStatus === 'REJECTED')) {
      throw fail(
        409,
        'REJECTION_NOT_RECORDED',
        "Record the agency's rejection of a transmission first",
      );
    }
    r.workflowStatus = to;
    r.statusReason = reason;
    if (filed(to) && !r.firstFiledAt) {
      r.firstFiledAt = nowIso();
      r.filedOn = day(0);
    }
    r.history.unshift({
      at: nowIso(),
      workflowStatus: to,
      preparer: r.preparer,
      reviewer: r.reviewer,
      reason,
      by: me,
    });
    touch(r, 'STATUS', 'Status changed');
  };
  const syncFilingStatus = (f: TaxReturnFiling) => {
    if (f.filingMethod === 'PAPER') return;
    const newest = f.attempts[0];
    f.status = !newest
      ? 'NOT_FILED'
      : newest.ackStatus === 'PENDING'
        ? 'TRANSMITTED'
        : newest.ackStatus;
  };
  const filingOf = (r: Stored, filingId: string) => {
    const f = r.filings.find((x) => x.id === filingId);
    if (!f) throw notFound();
    return f;
  };
  const memberRef = (userId: string | null | undefined): MemberRef | null => {
    if (!userId) return null;
    const m = team().find((t) => t.user.id === userId);
    if (!m) throw fail(409, 'NOT_A_MEMBER', 'Not an active member');
    return { userId, name: m.user.name };
  };
  /** As the API: the person an active member, the version a draft return, the line the return's. */
  const raise = (
    r: Stored,
    b: ReturnType<typeof CreateTaxValidationIssueRequest.parse>,
  ): TaxValidationIssue => {
    const draft = b.draftDocumentId
      ? r.documents.find((d) => d.kind === 'DRAFT_RETURN' && d.document.id === b.draftDocumentId)
      : undefined;
    if (b.draftDocumentId && !draft) {
      throw fail(409, 'INVALID_DOCUMENT', "Choose one of this return's draft returns");
    }
    const line = b.checklistItemId
      ? r.checklist.find((c) => c.id === b.checklistItemId)
      : undefined;
    if (b.checklistItemId && !line) {
      throw fail(400, 'VALIDATION_FAILED', "Choose one of this return's checklist lines");
    }
    const issue: TaxValidationIssue = {
      id: newId('0f10'),
      severity: b.severity,
      note: b.note,
      responsible: memberRef(b.responsibleUserId),
      draft: draft ? { id: draft.document.id, fileName: draft.document.fileName } : null,
      step: line ? { id: line.id, label: line.label } : null,
      raisedBy: me,
      createdAt: nowIso(),
      resolvedAt: null,
      resolvedBy: null,
      canResolve: true,
    };
    (r.issues ??= []).push(issue);
    touch(r, 'VALIDATION', 'Validation issue raised');
    return issue;
  };

  return {
    list: async (query = {}) => {
      await mockDelay();
      const q = parseInput(TaxReturnsQuery, query);
      const s = q.search?.trim().toLowerCase();
      const filtered = rows.filter((r) => {
        const c = clientOf(r);
        return (
          reachable(r) &&
          (q.archived ? r.archivedAt !== null : r.archivedAt === null) &&
          tabOf(r, q.tab) &&
          (!q.workflowStatus || r.workflowStatus === q.workflowStatus) &&
          (q.workflowGroup !== 'IN_PROGRESS' ||
            (TAX_RETURN_IN_PROGRESS_STATUSES as readonly string[]).includes(r.workflowStatus)) &&
          // The mock keeps no status history: Accepted dates use the last update.
          (!q.acceptedFrom || r.updatedAt.slice(0, 10) >= q.acceptedFrom) &&
          (!q.acceptedTo || r.updatedAt.slice(0, 10) <= q.acceptedTo) &&
          (!q.taxYear || r.taxYear === q.taxYear) &&
          (!q.formType || r.formType?.toLowerCase() === q.formType.toLowerCase()) &&
          (!q.clientType || c.accountType === q.clientType) &&
          (!q.assignedUserId ||
            r.preparer?.userId === q.assignedUserId ||
            r.reviewer?.userId === q.assignedUserId) &&
          (!q.updatedFrom || r.updatedAt.slice(0, 10) >= q.updatedFrom) &&
          (!q.updatedTo || r.updatedAt.slice(0, 10) <= q.updatedTo) &&
          inQueue(r, q.queue) &&
          (!s ||
            c.name.toLowerCase().includes(s) ||
            (r.formType ?? '').toLowerCase().includes(s) ||
            c.last4 === s ||
            r.id === s)
        );
      });
      const key: Record<string, (r: Stored) => string | number> = {
        updated: (r) => -Date.parse(r.updatedAt),
        client: (r) => clientOf(r).name.toLowerCase(),
        due: (r) => r.dueOn ?? '9999',
        year: (r) => -r.taxYear,
        status: (r) => ALL.indexOf(r.workflowStatus),
      };
      const by = key[q.sort]!;
      filtered.sort((a, b) => {
        const x = by(a);
        const y = by(b);
        return x < y ? -1 : x > y ? 1 : b.id.localeCompare(a.id);
      });
      const start = (q.page - 1) * q.pageSize;
      return {
        items: filtered.slice(start, start + q.pageSize).map(toRow),
        total: filtered.length,
        page: q.page,
        pageSize: q.pageSize,
      };
    },
    summary: async (query = {}) => {
      await mockDelay();
      const q = parseInput(TaxReturnSummaryQuery, query);
      const live = rows.filter((r) => reachable(r) && !r.archivedAt);
      const latest = Math.max(0, ...live.map((r) => r.taxYear));
      const taxYear = q.taxYear ?? (latest || new Date().getUTCFullYear() - 1);
      const year = live.filter((r) => r.taxYear === taxYear);
      const count = (statuses: TaxReturnWorkflowStatus[] | null) => {
        const value = year.filter((r) => !statuses || statuses.includes(r.workflowStatus)).length;
        // A month ago: fewer returns, mostly earlier in the workflow (synthetic).
        return { value, previous: year.length ? Math.max(0, Math.round(value * 0.85)) : null };
      };
      return {
        taxYear,
        total: count(null),
        inPreparation: count(['IN_PREPARATION']),
        waitingOnClient: count(['WAITING_ON_CLIENT']),
        readyForReviewOrFile: count(['READY_FOR_REVIEW', 'READY_FOR_SIGNATURE', 'READY_TO_FILE']),
        transmitted: count(['TRANSMITTED']),
        accepted: count(['ACCEPTED']),
        rejected: count(['REJECTED']),
        progress: ALL.map((workflowStatus) => ({
          workflowStatus,
          count: year.filter((r) => r.workflowStatus === workflowStatus).length,
        })).filter((p) => p.count > 0),
      };
    },
    create: async (body) => {
      await mockDelay();
      const b = parseInput(CreateWorkspaceTaxReturnRequest, body);
      const client = clients.find((c) => c.id === b.clientId);
      if (!client || (role === 'STAFF' && !client.staffs)) throw notFound();
      const duplicate = rows.some(
        (r) =>
          r.clientId === b.clientId &&
          r.taxYear === b.taxYear &&
          (r.formType ?? '') === (b.formType ?? '') &&
          r.quarter === (b.quarter ?? null) &&
          !r.archivedAt,
      );
      if (duplicate && !b.allowDuplicate) {
        throw fail(409, 'DUPLICATE_RETURN', 'This client already has this return');
      }
      if (b.amendsReturnId) {
        const original = rows.find((r) => r.id === b.amendsReturnId && r.clientId === b.clientId);
        if (!original) throw notFound();
        if (!original.firstFiledAt) throw fail(409, 'ORIGINAL_NOT_FILED', 'Not filed yet');
      }
      const id = newId('0d00');
      const at = nowIso();
      const r: Stored = {
        id,
        clientId: b.clientId,
        taxYear: b.taxYear,
        filingType: b.filingType,
        quarter: b.quarter ?? null,
        formType: b.formType ?? null,
        workflowStatus: 'IN_PREPARATION',
        statusReason: null,
        filingStatus: b.filingStatus ?? null,
        preparer: memberRef(b.preparerUserId),
        reviewer: memberRef(b.reviewerUserId),
        dueOn: b.dueOn ?? null,
        amendsReturnId: b.amendsReturnId ?? null,
        amendReason: b.amendReason ?? null,
        estimate: b.quarter
          ? { amountCents: null, status: 'NOT_STARTED', paidOn: null, overdue: false }
          : null,
        archivedAt: null,
        finalValidatedAt: null,
        finalValidatedBy: null,
        firstFiledAt: null,
        filedOn: null,
        createdAt: at,
        updatedAt: at,
        filings: b.quarter
          ? []
          : ['US', ...(b.states ?? [])].map((jurisdiction) => ({
              id: newId('0f00'),
              jurisdiction,
              filingMethod: 'EFILE' as const,
              required: true,
              status: 'NOT_FILED' as const,
              paperFiledOn: null,
              refundCents: null,
              amountDueCents: null,
              amountStatus: null,
              amountSource: null,
              amountVersion: null,
              mailTrackingNumber: null,
              extensionFiledOn: null,
              extendedDueOn: null,
              extensionConfirmation: null,
              attempts: [],
            })),
        checklist: [],
        approvals: [],
        authorizations: [],
        documents: [],
        history: [
          {
            at,
            workflowStatus: 'IN_PREPARATION',
            preparer: memberRef(b.preparerUserId),
            reviewer: memberRef(b.reviewerUserId),
            reason: null,
            by: me,
          },
        ],
        activity: [
          { id: newId('0e00'), at, kind: 'CREATED', label: 'Return created', by: me.name },
        ],
      };
      rows = [r, ...rows];
      return toDetail(r);
    },
    mailingReport: async (query = {}) => {
      await mockDelay();
      const q = parseInput(EfileReportQuery, query);
      const live = rows.filter((r) => reachable(r) && !r.archivedAt);
      const taxYear =
        q.taxYear ?? Math.max(new Date().getUTCFullYear() - 1, ...live.map((r) => r.taxYear));
      return {
        taxYear,
        rows: live
          .filter((r) => r.taxYear === taxYear)
          .flatMap((r) =>
            r.filings
              .filter((f) => f.filingMethod === 'PAPER')
              .map((f) => ({
                taxReturnId: r.id,
                clientName: clientOf(r).name,
                filingType: r.filingType,
                jurisdiction: f.jurisdiction,
                status: f.status,
                paperFiledOn: f.paperFiledOn,
                mailTrackingNumber: f.mailTrackingNumber,
              })),
          ),
      };
    },
    efileReport: async (query = {}) => {
      await mockDelay();
      const q = parseInput(EfileReportQuery, query);
      const live = rows.filter((r) => reachable(r) && !r.archivedAt);
      const taxYear =
        q.taxYear ?? Math.max(new Date().getUTCFullYear() - 1, ...live.map((r) => r.taxYear));
      const year = live.filter((r) => r.taxYear === taxYear);
      const filings = year.flatMap((r) => r.filings.map((f) => ({ r, f })));
      const jurisdictions = [...new Set(filings.map((x) => x.f.jurisdiction))].sort((a, b) =>
        a === 'US' ? -1 : b === 'US' ? 1 : a.localeCompare(b),
      );
      return {
        taxYear,
        byJurisdiction: jurisdictions.map((jurisdiction) => {
          const of = filings.filter((x) => x.f.jurisdiction === jurisdiction);
          const n = (s: string) => of.filter((x) => x.f.status === s).length;
          return {
            jurisdiction,
            notFiled: n('NOT_FILED'),
            transmitted: n('TRANSMITTED'),
            accepted: n('ACCEPTED'),
            rejected: n('REJECTED'),
            paperFiled: n('PAPER_FILED'),
          };
        }),
        rejections: filings
          .filter((x) => x.f.status === 'REJECTED')
          .map((x) => ({
            taxReturnId: x.r.id,
            clientName: clientOf(x.r).name,
            jurisdiction: x.f.jurisdiction,
            rejectCode: x.f.attempts[0]?.rejectCode ?? null,
            acknowledgedAt: x.f.attempts[0]?.acknowledgedAt ?? nowIso(),
          })),
      };
    },
    exportList: async (query = {}) => {
      await mockDelay();
      parseInput(TaxReturnsQuery, query);
      if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'Exports need the export permission');
      const csv = 'Client,Return Type,Tax Year,Status\n';
      return {
        url: `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        fileName: 'tax-returns.csv',
        rowCount: rows.filter(reachable).length,
      };
    },

    get: async (id) => {
      await mockDelay();
      return toDetail(find(id));
    },
    // Tax Returns F31/F32: one view of the return's own EIN. Synthetic: zeros, then the last 4.
    revealBusinessEin: async (id) => {
      await mockDelay();
      const r = find(id);
      if (!canSeeFullTaxId(role)) {
        throw fail(
          403,
          'TAX_ID_FULL_VIEW_DENIED',
          'Only the Owner, an Admin or a Tax Preparer can see the full number.',
        );
      }
      const last4 = toDetail(r).businessIdentity?.einLast4;
      if (!last4) throw fail(404, 'NOT_FOUND', 'No business EIN is on file for this return.');
      return { field: 'ein', value: `98765${last4}` };
    },
    correctBusinessIdentity: async (id, body) => {
      await mockDelay();
      const b = parseInput(CorrectTaxReturnBusinessIdentityRequest, body);
      const r = find(id);
      if (r.filingType !== 'BUSINESS') {
        throw fail(400, 'VALIDATION_FAILED', 'Only a business return has a business identity');
      }
      if (r.archivedAt) throw fail(409, 'RETURN_LOCKED', 'Restore the return first');
      if (r.firstFiledAt || r.filings.some((f) => f.status !== 'NOT_FILED')) {
        throw fail(409, 'RETURN_LOCKED', 'A filed return keeps its business identity');
      }
      const now = toDetail(r).businessIdentity!;
      const { correctable: _c, ...current } = now;
      r.identity = {
        ...current,
        ...(b.name !== undefined ? { name: b.name } : {}),
        ...(b.ein !== undefined ? { einLast4: b.ein === null ? null : b.ein.slice(-4) } : {}),
        ...(b.addressLine1 !== undefined ? { addressLine1: b.addressLine1 } : {}),
        ...(b.addressLine2 !== undefined ? { addressLine2: b.addressLine2 } : {}),
        ...(b.city !== undefined ? { city: b.city } : {}),
        ...(b.state !== undefined ? { state: b.state } : {}),
        ...(b.postalCode !== undefined ? { postalCode: b.postalCode } : {}),
      };
      touch(r, 'UPDATED', 'Business identity corrected');
      return toDetail(r);
    },
    // TX-F16: Correct Tax Year, as the API: never over another return; a filed one keeps its year.
    correctTaxYear: async (id, body) => {
      await mockDelay();
      const b = parseInput(CorrectTaxYearRequest, body);
      const r = find(id);
      if (b.taxYear === r.taxYear) throw fail(400, 'VALIDATION_FAILED', 'Choose a different year');
      const same = rows.find(
        (x) =>
          x.id !== r.id &&
          !x.archivedAt &&
          x.clientId === r.clientId &&
          x.taxYear === b.taxYear &&
          (x.formType ?? '').toLowerCase() === (r.formType ?? '').toLowerCase() &&
          x.quarter === r.quarter,
      );
      if (same) {
        throw new ApiRequestError(
          409,
          'DUPLICATE_RETURN',
          'This client already has this return for that year',
          undefined,
          undefined,
          undefined,
          { taxReturnId: same.id },
        );
      }
      if (r.firstFiledAt && r.filedTaxYear == null) r.filedTaxYear = r.taxYear;
      r.taxYear = b.taxYear;
      touch(r, 'UPDATED', `Tax year corrected: ${b.reason}`);
      return toDetail(r);
    },
    recordExtension: async (id, body) => {
      await mockDelay();
      const b = parseInput(RecordTaxExtensionRequest, body);
      const r = find(id);
      if (r.archivedAt) throw fail(409, 'RETURN_LOCKED', 'Restore the return first');
      if (r.firstFiledAt) {
        throw fail(
          409,
          'RETURN_FILED',
          'The return is filed; an extension is for one not filed yet',
        );
      }
      if (b.extensionFiledOn > day(0)) {
        throw fail(400, 'VALIDATION_FAILED', 'The extension was filed on or before today');
      }
      if ((r.dueOn && b.extendedDueOn <= r.dueOn) || b.extendedDueOn <= b.extensionFiledOn) {
        throw fail(400, 'VALIDATION_FAILED', 'The extended deadline must be after the due date');
      }
      // Review 3 Correction-N1: the jurisdiction's own, on its filing; the federal one is also the
      // return's deadline.
      const jurisdiction = b.jurisdiction ?? 'US';
      const filing = r.filings.find((f) => f.jurisdiction === jurisdiction);
      if (!filing && jurisdiction !== 'US') {
        throw fail(400, 'VALIDATION_FAILED', `${jurisdiction} is not one of this return's filings`);
      }
      const confirmation = b.confirmationNumber ?? null;
      if (filing) {
        filing.extensionFiledOn = b.extensionFiledOn;
        filing.extendedDueOn = b.extendedDueOn;
        filing.extensionConfirmation = confirmation;
      }
      if (jurisdiction === 'US') {
        r.extensionFiledOn = b.extensionFiledOn;
        r.extendedDueOn = b.extendedDueOn;
      }
      touch(
        r,
        'UPDATED',
        `Extension recorded (${jurisdiction}): due ${b.extendedDueOn}${
          confirmation ? ` (confirmation ${confirmation})` : ''
        }`,
      );
      return toDetail(r);
    },
    updateDetails: async (id, body) => {
      await mockDelay();
      const b = parseInput(UpdateTaxReturnDetailsRequest, body);
      const r = find(id);
      if (b.formType !== undefined) r.formType = b.formType || null;
      if (b.filingStatus !== undefined) r.filingStatus = b.filingStatus;
      if (b.dueOn !== undefined) r.dueOn = b.dueOn;
      // TX-F08: Set Up Service names the return's engagement.
      if (b.engagementId) r.serviceSetUp = true;
      const assigned = b.preparerUserId !== undefined || b.reviewerUserId !== undefined;
      if (b.preparerUserId !== undefined) r.preparer = memberRef(b.preparerUserId);
      if (b.reviewerUserId !== undefined) r.reviewer = memberRef(b.reviewerUserId);
      if (r.estimate) {
        if (b.estimateAmountCents !== undefined)
          r.estimate.amountCents =
            typeof b.estimateAmountCents === 'number' &&
            mockTaxAmountRounding() === 'ROUND_TO_DOLLAR'
              ? roundUp(b.estimateAmountCents)
              : b.estimateAmountCents;
        if (b.estimateStatus !== undefined) r.estimate.status = b.estimateStatus;
        if (b.estimatePaidOn !== undefined) r.estimate.paidOn = b.estimatePaidOn;
      }
      if (assigned) {
        r.history.unshift({
          at: nowIso(),
          workflowStatus: r.workflowStatus,
          preparer: r.preparer,
          reviewer: r.reviewer,
          reason: null,
          by: me,
        });
      }
      touch(
        r,
        assigned ? 'ASSIGNED' : 'UPDATED',
        assigned ? 'Assignment changed' : 'Details updated',
      );
      return toDetail(r);
    },
    changeStatus: async (id, body) => {
      await mockDelay();
      const b = parseInput(ChangeTaxReturnStatusRequest, body);
      const r = find(id);
      move(r, b.workflowStatus, b.reason ?? null);
      // As the API (Review 3 Missing 07): a rejection is staff-only unless the client is told.
      if (b.workflowStatus === 'REJECTED' && b.notifyClient !== true) {
        move(r, 'IN_CORRECTION', 'Rejected by the agency (staff-only): corrections in progress');
      }
      return toDetail(r);
    },
    history: async (id) => {
      await mockDelay();
      return copy(find(id).history);
    },
    activity: async (id) => {
      await mockDelay();
      return copy(find(id).activity);
    },
    archive: async (id) => {
      await mockDelay();
      const r = find(id);
      r.archivedAt = nowIso();
      touch(r, 'ARCHIVED', 'Return archived');
      return toDetail(r);
    },
    restore: async (id) => {
      await mockDelay();
      const r = find(id);
      r.archivedAt = null;
      touch(r, 'RESTORED', 'Return restored');
      return toDetail(r);
    },
    amend: async (id, body) => {
      await mockDelay();
      const b = parseInput(AmendTaxReturnRequest, body);
      const r = find(id);
      if (!r.firstFiledAt) throw fail(409, 'ORIGINAL_NOT_FILED', 'Not filed yet');
      const created = seed(clients, ++seq, clients.indexOf(clientOf(r)), {
        workflowStatus: 'IN_PREPARATION',
        taxYear: r.taxYear,
        formType: r.filingType === 'INDIVIDUAL' ? '1040-X' : r.formType,
        amendsReturnId: r.id,
        amendReason: b.reason,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      rows = [created, ...rows];
      return toDetail(created);
    },
    carryForward: async (id, body) => {
      await mockDelay();
      const b = parseInput(CarryForwardTaxReturnRequest, body);
      const r = find(id);
      if (
        rows.some(
          (x) =>
            x.clientId === r.clientId &&
            x.taxYear === b.taxYear &&
            x.formType === r.formType &&
            x.quarter === r.quarter,
        )
      ) {
        throw fail(409, 'DUPLICATE_RETURN', 'This client already has this return');
      }
      const created = seed(clients, ++seq, clients.indexOf(clientOf(r)), {
        workflowStatus: 'IN_PREPARATION',
        taxYear: b.taxYear,
        formType: r.formType,
        preparer: r.preparer,
        reviewer: r.reviewer,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      rows = [created, ...rows];
      return toDetail(created);
    },

    filings: async (id) => {
      await mockDelay();
      return copy(find(id).filings);
    },
    setFilings: async (id, body) => {
      await mockDelay();
      const b = parseInput(SetTaxReturnFilingsRequest, body);
      const r = find(id);
      const next: TaxReturnFiling[] = b.filings.map((f) => {
        const had = r.filings.find((x) => x.jurisdiction === f.jurisdiction);
        return had
          ? {
              ...had,
              required: f.required,
              filingMethod: had.attempts.length ? had.filingMethod : f.filingMethod,
            }
          : {
              id: newId('0f00'),
              jurisdiction: f.jurisdiction,
              filingMethod: f.filingMethod,
              required: f.required,
              status: 'NOT_FILED',
              paperFiledOn: null,
              refundCents: null,
              amountDueCents: null,
              amountStatus: null,
              amountSource: null,
              amountVersion: null,
              mailTrackingNumber: null,
              extensionFiledOn: null,
              extendedDueOn: null,
              extensionConfirmation: null,
              attempts: [],
            };
      });
      for (const old of r.filings) {
        if (!next.some((x) => x.jurisdiction === old.jurisdiction) && old.attempts.length) {
          next.push({ ...old, required: false });
        }
      }
      r.filings = next;
      touch(r, 'FILING', 'Jurisdictions updated');
      return copy(r.filings);
    },
    amountHistory: async (id, filingId) => {
      await mockDelay();
      const r = find(id);
      if (!r.filings.some((f) => f.id === filingId)) throw fail(404, 'NOT_FOUND', 'Not found');
      return copy(amountLog.get(filingId) ?? []);
    },
    updateFiling: async (id, filingId, body) => {
      await mockDelay();
      const b = parseInput(UpdateTaxReturnFilingRequest, body);
      const r = find(id);
      const f = filingOf(r, filingId);
      if (b.filingMethod && f.attempts.length)
        throw fail(409, 'RETURN_LOCKED', 'Already transmitted');
      // As the API (TX-F28): an amount names its source, and each change is a new version.
      const amountSent = (
        ['refundCents', 'amountDueCents', 'amountStatus', 'amountSource'] as const
      ).some((k) => b[k] !== undefined);
      const status = b.amountStatus !== undefined ? b.amountStatus : f.amountStatus;
      const source =
        status === null ? null : b.amountSource !== undefined ? b.amountSource : f.amountSource;
      if (amountSent && status !== null && !source) {
        throw fail(400, 'VALIDATION_FAILED', 'Say where the amount came from');
      }
      // As the API (Review 2 rounding, Review 3 F29): a firm that rounds takes cents up.
      if (mockTaxAmountRounding() === 'ROUND_TO_DOLLAR') {
        if (typeof b.refundCents === 'number') b.refundCents = roundUp(b.refundCents);
        if (typeof b.amountDueCents === 'number') b.amountDueCents = roundUp(b.amountDueCents);
      }
      Object.assign(f, b);
      if (amountSent) {
        f.amountSource = source;
        f.amountVersion = status === null ? null : (f.amountVersion ?? 0) + 1;
        // Review 2: each saved version, as the API reads them back from its audit.
        amountLog.set(f.id, [
          {
            version: f.amountVersion,
            refundCents: f.refundCents,
            amountDueCents: f.amountDueCents,
            amountStatus: f.amountStatus,
            amountSource: f.amountSource,
            by: me,
            at: nowIso(),
          },
          ...(amountLog.get(f.id) ?? []),
        ]);
      }
      touch(r, 'FILING', `${f.jurisdiction} filing updated`);
      return copy(r.filings);
    },
    recordAttempt: async (id, filingId, body) => {
      await mockDelay();
      const b = parseInput(RecordTaxFilingAttemptRequest, body);
      const r = find(id);
      const f = filingOf(r, filingId);
      // As the API (Review 2, TX-F22): corrected and reviewed before it is sent again.
      if (r.workflowStatus === 'REJECTED' || r.workflowStatus === 'IN_CORRECTION') {
        throw fail(409, 'STATUS_BLOCKED', 'Correct the return and take it through review first');
      }
      if (openErrors(r)) throw issuesBlock();
      if (f.attempts[0] && f.attempts[0].ackStatus !== 'REJECTED') {
        throw fail(409, 'ATTEMPT_PENDING', 'Wait for the last transmission');
      }
      f.attempts.unshift({
        id: newId('0a00'),
        submissionId: b.submissionId,
        transmittedAt: b.transmittedAt,
        ackStatus: 'PENDING',
        acknowledgedAt: null,
        rejectCode: null,
        rejectDescription: null,
        rejectingAgency: null,
        correctiveAction: null,
        recordedBy: me,
        correctiveTask: null,
        createdAt: nowIso(),
      });
      syncFilingStatus(f);
      touch(r, 'TRANSMISSION', `${f.jurisdiction} transmission recorded`);
      return copy(r.filings);
    },
    updateAttempt: async (id, attemptId, body) => {
      await mockDelay();
      const b = parseInput(UpdateTaxFilingAttemptRequest, body);
      const r = find(id);
      const f = r.filings.find((x) => x.attempts.some((a) => a.id === attemptId));
      const a = f?.attempts.find((x) => x.id === attemptId);
      if (!f || !a) throw notFound();
      if (b.ackStatus === 'NOTE') a.correctiveAction = b.correctiveAction ?? null;
      else {
        if (a.ackStatus !== 'PENDING') throw fail(409, 'RETURN_LOCKED', 'Already answered');
        a.ackStatus = b.ackStatus;
        a.acknowledgedAt = b.acknowledgedAt;
        if (b.ackStatus === 'REJECTED') {
          if (!b.rejectCode && !b.rejectDescription) {
            throw fail(400, 'VALIDATION_FAILED', 'Enter the reject code or what was rejected');
          }
          a.rejectingAgency = b.rejectingAgency;
          a.rejectCode = b.rejectCode ?? null;
          a.rejectDescription = b.rejectDescription ?? null;
          a.correctiveAction = b.correctiveAction;
          // TX-F24: the corrective task, for the return's preparer (as the API).
          a.correctiveTask = {
            id: `0199b6af-0000-7000-8000-${String(Date.now() % 1e12).padStart(12, '0')}`,
            title: `Correct the ${b.rejectingAgency} rejection${b.rejectCode ? ` ${b.rejectCode}` : ''}`,
            status: 'OPEN',
            owner: r.preparer,
          };
        }
      }
      syncFilingStatus(f);
      touch(r, 'TRANSMISSION', `${f.jurisdiction} acknowledgment recorded`);
      return copy(r.filings);
    },
    paperFiled: async (id, filingId, body) => {
      await mockDelay();
      const b = parseInput(PaperFiledRequest, body);
      const r = find(id);
      const f = filingOf(r, filingId);
      if (f.filingMethod !== 'PAPER') throw fail(409, 'RETURN_LOCKED', 'Only a paper filing');
      if (openErrors(r)) throw issuesBlock();
      f.paperFiledOn = b.paperFiledOn;
      f.mailTrackingNumber = b.mailTrackingNumber;
      f.status = 'PAPER_FILED';
      touch(r, 'FILING', `${f.jurisdiction} paper filing recorded`);
      return copy(r.filings);
    },

    checklist: async (id) => {
      await mockDelay();
      return copy(find(id).checklist);
    },
    addChecklistItem: async (id, body) => {
      await mockDelay();
      const b = parseInput(CreateTaxChecklistItemRequest, body);
      const r = find(id);
      r.checklist.push({
        id: newId('0b00'),
        section: b.section,
        label: b.label,
        sortOrder: r.checklist.length + 1,
        result: b.result ?? (b.section === 'VALIDATION' ? 'VALID' : 'OPEN'),
        note: b.note ?? null,
        acknowledgedAt: null,
        acknowledgedBy: null,
        updatedAt: nowIso(),
      });
      if (b.section === 'VALIDATION') {
        r.finalValidatedAt = null;
        r.finalValidatedBy = null;
      }
      touch(r, 'CHECKLIST', 'Checklist item added');
      return copy(r.checklist);
    },
    // M10, as the API: open lines after the list's own; one it already has is not repeated.
    addChecklistFromTemplate: async (id, body) => {
      await mockDelay();
      const b = parseInput(AddTaxChecklistFromTemplateRequest, body);
      const r = find(id);
      const seen = new Set(
        r.checklist.filter((c) => c.section === b.section).map((c) => c.label.toLowerCase()),
      );
      for (const label of b.labels) {
        if (seen.has(label.toLowerCase())) continue;
        seen.add(label.toLowerCase());
        r.checklist.push({
          id: newId('0b00'),
          section: b.section,
          label,
          sortOrder: r.checklist.length + 1,
          result: 'OPEN',
          note: null,
          acknowledgedAt: null,
          acknowledgedBy: null,
          updatedAt: nowIso(),
        });
      }
      touch(r, 'CHECKLIST', 'Checklist items added from a template');
      return copy(r.checklist);
    },
    updateChecklistItem: async (id, itemId, body) => {
      await mockDelay();
      const b = parseInput(UpdateTaxChecklistItemRequest, body);
      const r = find(id);
      const item = r.checklist.find((x) => x.id === itemId);
      if (!item) throw notFound();
      if (b.label !== undefined) item.label = b.label;
      if (b.note !== undefined) item.note = b.note ?? null;
      if (b.sortOrder !== undefined) item.sortOrder = b.sortOrder;
      if (b.result !== undefined && b.result !== item.result) {
        if (item.section === 'VALIDATION') {
          if (!b.reason) throw fail(400, 'VALIDATION_FAILED', 'Say why the result changes');
          const lower = (CHECK_RANK[b.result] ?? 0) < (CHECK_RANK[item.result] ?? 0);
          const own =
            role !== 'STAFF' ||
            r.preparer?.userId === me.userId ||
            r.reviewer?.userId === me.userId;
          if (lower && !own) throw fail(403, 'FORBIDDEN', 'Only the preparer or reviewer');
          if (item.result === 'ERROR') backToReview(r, b.reason);
        }
        item.result = b.result;
        item.acknowledgedAt = null;
        item.acknowledgedBy = null;
        if (item.section === 'VALIDATION') {
          r.finalValidatedAt = null;
          r.finalValidatedBy = null;
        }
      }
      if (b.acknowledge) {
        item.acknowledgedAt = nowIso();
        item.acknowledgedBy = me;
      }
      item.updatedAt = nowIso();
      touch(
        r,
        item.section === 'VALIDATION' ? 'VALIDATION' : 'CHECKLIST',
        'Checklist item updated',
      );
      return copy(r.checklist);
    },
    removeChecklistItem: async (id, itemId) => {
      await mockDelay();
      const r = find(id);
      const item = r.checklist.find((x) => x.id === itemId);
      if (!item) throw notFound();
      // As the API (Review 2, TX-F21): a validation line is resolved, never removed.
      if (item.section === 'VALIDATION') {
        throw fail(409, 'VALIDATION_LINE', 'Resolve it instead: a validation line stays');
      }
      r.checklist = r.checklist.filter((x) => x.id !== itemId);
      touch(r, 'CHECKLIST', 'Checklist item removed');
      return copy(r.checklist);
    },
    finalValidation: async (id) => {
      await mockDelay();
      const r = find(id);
      const checks = r.checklist.filter((c) => c.section === 'VALIDATION');
      if (checks.some((c) => c.result === 'ERROR')) {
        throw fail(409, 'STATUS_BLOCKED', 'Errors remain');
      }
      if (checks.some((c) => c.result === 'WARNING' && !c.acknowledgedAt)) {
        throw fail(409, 'STATUS_BLOCKED', 'Warnings');
      }
      if (openErrors(r)) throw issuesBlock();
      r.finalValidatedAt = nowIso();
      r.finalValidatedBy = me;
      touch(r, 'VALIDATION', 'Final validation recorded');
      return toDetail(r);
    },

    approvals: async (id) => {
      await mockDelay();
      return decidable(find(id));
    },
    addApproval: async (id, body) => {
      await mockDelay();
      const b = parseInput(CreateTaxApprovalRequest, body);
      const r = find(id);
      r.approvals.push({
        id: newId('0c10'),
        step: b.step,
        sortOrder: r.approvals.length + 1,
        assignedTo: memberRef(b.assignedUserId),
        status: 'PENDING',
        decidedAt: null,
        decidedBy: null,
        approvedDocument: null,
        note: null,
        createdAt: nowIso(),
        canDecide: false,
      });
      touch(r, 'APPROVAL', 'Approval step added');
      return decidable(r);
    },
    approve: async (id, approvalId, body = {}) => {
      await mockDelay();
      const b = parseInput(ApproveTaxApprovalRequest, body);
      const r = find(id);
      const a = r.approvals.find((x) => x.id === approvalId);
      if (!a) throw notFound();
      if (a.status !== 'PENDING') throw fail(409, 'RETURN_LOCKED', 'Already decided');
      a.status = 'APPROVED';
      a.decidedAt = nowIso();
      a.decidedBy = me;
      a.note = b.note ?? null;
      const doc = b.approvedDocumentId
        ? r.documents.find((d) => d.document.id === b.approvedDocumentId)
        : undefined;
      a.approvedDocument = doc ? { id: doc.document.id, fileName: doc.document.fileName } : null;
      touch(r, 'APPROVAL', `${a.step} approved`);
      return decidable(r);
    },
    returnToPreparer: async (id, approvalId, body) => {
      await mockDelay();
      const b = parseInput(ReturnTaxApprovalRequest, body);
      const r = find(id);
      const a = r.approvals.find((x) => x.id === approvalId);
      if (!a) throw notFound();
      if (a.status !== 'PENDING') throw fail(409, 'RETURN_LOCKED', 'Already decided');
      // TX-F19: the open issues named must be this return's; a new one is raised with it.
      for (const issueId of b.issueIds ?? []) {
        const i = (r.issues ?? []).find((x) => x.id === issueId);
        if (!i) throw notFound();
        if (i.resolvedAt) throw fail(400, 'VALIDATION_FAILED', 'Name only the issues still open');
      }
      if (b.issue) raise(r, b.issue);
      a.status = 'RETURNED';
      a.decidedAt = nowIso();
      a.decidedBy = me;
      a.note = b.note;
      if ((STEP[r.workflowStatus] ?? 0) > 1) {
        r.workflowStatus = 'IN_PREPARATION';
        r.statusReason = b.note;
      }
      touch(r, 'APPROVAL', `${a.step} returned to the preparer`);
      return decidable(r);
    },

    issues: async (id) => {
      await mockDelay();
      return issuesOf(find(id));
    },
    raiseIssue: async (id, body) => {
      await mockDelay();
      const r = find(id);
      raise(r, parseInput(CreateTaxValidationIssueRequest, body));
      return issuesOf(r);
    },
    updateIssue: async (id, issueId, body) => {
      await mockDelay();
      const b = parseInput(UpdateTaxValidationIssueRequest, body);
      const r = find(id);
      const i = (r.issues ?? []).find((x) => x.id === issueId);
      if (!i) throw notFound();
      if (b.resolved !== undefined && b.resolved !== !!i.resolvedAt) {
        if (!issuesOf(r).find((x) => x.id === issueId)!.canResolve) {
          throw fail(403, 'FORBIDDEN', "Only the return's preparer or reviewer can resolve this");
        }
        if (b.resolved && i.severity === 'ERROR') backToReview(r, b.reason ?? '');
        i.resolvedAt = b.resolved ? nowIso() : null;
        i.resolvedBy = b.resolved ? me : null;
        touch(
          r,
          'VALIDATION',
          b.resolved ? 'Validation issue resolved' : 'Validation issue reopened',
        );
      }
      if (
        b.responsibleUserId !== undefined &&
        b.responsibleUserId !== (i.responsible?.userId ?? null)
      ) {
        i.responsible = memberRef(b.responsibleUserId);
        touch(r, 'VALIDATION', 'Validation issue reassigned');
      }
      return issuesOf(r);
    },

    authorizations: async (id) => {
      await mockDelay();
      return copy(find(id).authorizations);
    },
    setAuthorizations: async (id, body) => {
      await mockDelay();
      const b = parseInput(SetTaxAuthorizationsRequest, body);
      const r = find(id);
      r.authorizations = b.items.map((i) => {
        const had = r.authorizations.find(
          (a) => a.kind === i.kind && a.jurisdiction === (i.jurisdiction ?? null),
        );
        return had
          ? { ...had, required: i.required }
          : {
              id: newId('0c20'),
              kind: i.kind,
              jurisdiction: i.jurisdiction ?? null,
              required: i.required,
              status: 'NOT_SENT' as const,
              esignRequestId: null,
              signedOn: null,
              document: null,
              updatedAt: nowIso(),
            };
      });
      touch(r, 'AUTHORIZATION', 'Authorizations updated');
      return copy(r.authorizations);
    },
    linkAuthorization: async (id, authorizationId, body) => {
      await mockDelay();
      const b = parseInput(LinkTaxAuthorizationRequest, body);
      const r = find(id);
      const a = r.authorizations.find((x) => x.id === authorizationId);
      if (!a) throw notFound();
      a.esignRequestId = b.esignRequestId;
      a.status = 'SENT';
      // As the API: the request must exist, and be this return's client's.
      const request = esignStore().details.find((d) => d.id === b.esignRequestId);
      if (!request) throw notFound();
      if (request.client && request.client.id !== r.clientId)
        throw fail(409, 'INVALID_DOCUMENT', "This request is not this client's");
      a.updatedAt = nowIso();
      touch(r, 'AUTHORIZATION', 'Signature request linked');
      return copy(r.authorizations);
    },
    wetSignature: async (id, authorizationId, body) => {
      await mockDelay();
      const b = parseInput(WetSignatureRequest, body);
      const r = find(id);
      const a = r.authorizations.find((x) => x.id === authorizationId);
      if (!a) throw notFound();
      a.status = 'SIGNED';
      a.signedOn = b.signedOn;
      const doc = r.documents.find((d) => d.document.id === b.documentId);
      a.document = doc ? { id: doc.document.id, fileName: doc.document.fileName } : null;
      a.updatedAt = nowIso();
      touch(r, 'AUTHORIZATION', 'Signed on paper');
      return copy(r.authorizations);
    },

    documents: async (id) => {
      await mockDelay();
      // As the API, each linked file is read from the client's documents: its name and scan now.
      return copy(find(id).documents).map((d) => {
        const file = mockFirmDocument(d.document.id);
        return file
          ? {
              ...d,
              document: {
                ...d.document,
                fileName: file.fileName,
                scanStatus: file.scanStatus,
                internal: file.direction === 'INTERNAL',
              },
            }
          : d;
      });
    },
    // R09, as the API: the client's uploads for this return that are not linked to it yet.
    clientUploads: async (id) => {
      await mockDelay();
      const linked = new Set(find(id).documents.map((d) => d.document.id));
      return mockClientUploadsFor(id)
        .filter((d) => !linked.has(d.id))
        .map((d) => ({
          id: d.id,
          fileName: d.fileName,
          scanStatus: d.scanStatus,
          createdAt: d.createdAt,
        }));
    },
    linkDocument: async (id, body) => {
      await mockDelay();
      const b = parseInput(LinkTaxReturnDocumentRequest, body);
      const r = find(id);
      // As the API: the same file the client's documents hold, and only one of this client's.
      const file = mockFirmDocument(b.documentId);
      if (file && file.clientId !== r.clientId) {
        throw fail(409, 'INVALID_DOCUMENT', "This file is not this client's");
      }
      r.documents.push({
        id: newId('0c30'),
        kind: b.kind,
        jurisdiction: b.jurisdiction ?? null,
        document: {
          id: b.documentId,
          fileName: file?.fileName ?? 'Linked document.pdf',
          scanStatus: file?.scanStatus ?? 'CLEAN',
          internal: file?.direction === 'INTERNAL',
        },
        addedBy: me,
        createdAt: nowIso(),
      });
      touch(r, 'DOCUMENT', 'Document linked');
      return copy(r.documents);
    },
    // F18, as the API: only a document linked to this return (404 otherwise).
    documentDownload: async (id, documentId) => {
      await mockDelay();
      const r = find(id);
      const linked = r.documents.find((x) => x.document.id === documentId);
      const upload = mockClientUploadsFor(id).find((d) => d.id === documentId);
      const fileName = linked?.document.fileName ?? upload?.fileName;
      if (!fileName) throw notFound();
      // As the documents mock: a data link the browser does not open as a page.
      return {
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(`Mock file: ${fileName}`)}`,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      };
    },
    unlinkDocument: async (id, documentId) => {
      await mockDelay();
      const r = find(id);
      const d = r.documents.find((x) => x.document.id === documentId);
      if (!d) throw notFound();
      if (d.kind === 'FILED_RETURN' || d.kind === 'ACKNOWLEDGMENT') {
        throw fail(409, 'DOCUMENT_LOCKED', 'This document stays linked');
      }
      r.documents = r.documents.filter((x) => x !== d);
      touch(r, 'DOCUMENT', 'Document unlinked');
      return { ok: true };
    },
  };
}
