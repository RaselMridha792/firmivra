import {
  AnswerMyTaxPlanRequest,
  ApiRequestError,
  ApproveMyTaxPlanRequest,
  CreateMyTaxPlanRequest,
  DOCUMENT_ERRORS,
  type MyTaxPlan,
  type MyTaxPlanFirmRequest,
  type MyTaxPlansClient,
  parseInput,
  TaxPlanId,
} from '@firmivra/types';
import { mockDelay, mockViewOnly } from '../lib/mock';

// P4-8: the signed-in client's tax plans in mock mode, as the API (my-tax-plans.service.ts) keeps
// them: listed once sent, read-only at the version sent, Approve for exactly the version awaiting
// review, and a question, revision or meeting request that moves a plan waiting on the client to
// the firm (Needs Review). A closed plan takes no request; another plan id is 404. Review 3 R12:
// what the firm asked of the client (on the plan under review, and on a plan not sent yet) and the
// client's answer, which sends the plan to the firm too. Synthetic data.

const copy = <T>(value: T): T => structuredClone(value);
const notFound = () => new ApiRequestError(404, 'NOT_FOUND', 'Not found');
const invalid = (message: string) => new ApiRequestError(409, 'INVALID_STATUS', message);

export const MY_TAX_PLAN_IDS = {
  review: '0199d500-0000-7000-8000-000000000001',
  approved: '0199d500-0000-7000-8000-000000000002',
  closed: '0199d500-0000-7000-8000-000000000003',
  /** A plan the firm still prepares: never listed, only what the firm asked about it. */
  unsent: '0199d500-0000-7000-8000-000000000004',
} as const;

/** R04: the files the firm shared with the plan under review (fake ids). */
export const MY_TAX_PLAN_FILE_IDS = {
  summary: '0199d502-0000-7000-8000-000000000001',
  worksheet: '0199d502-0000-7000-8000-000000000002',
  /** Attached to the plan but never shared: it never opens for the client. */
  internal: '0199d502-0000-7000-8000-000000000009',
} as const;

export const MY_TAX_PLAN_REQUEST_IDS = {
  information: '0199d501-0000-7000-8000-000000000001',
  document: '0199d501-0000-7000-8000-000000000002',
} as const;

const DISCLAIMER =
  'These are estimates from the information you gave us and the current tax law. They are not a guarantee of tax savings.';

/** Each plan with the version awaiting review (null when none is). */
type Plan = MyTaxPlan & { awaiting: number | null };

function seed(): Plan[] {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const base = {
    disclaimer: DISCLAIMER,
    clientNotes: null,
    documents: [],
    requests: [],
    firmRequests: [],
    approval: null,
    can: { approve: false, request: true },
  };
  return [
    {
      ...base,
      id: MY_TAX_PLAN_IDS.review,
      name: '2026 Tax Strategy (sample)',
      planYear: 2026,
      version: 2,
      sentAt: day(2),
      state: 'AWAITING_REVIEW',
      strategies: [
        {
          name: 'Retirement contributions',
          category: 'RETIREMENT',
          estimatedSavingsCents: 410_000,
        },
        { name: 'Home office deduction', category: 'DEDUCTIONS', estimatedSavingsCents: 125_000 },
        { name: 'Charitable bunching', category: 'ESTATE_OTHER', estimatedSavingsCents: null },
      ],
      projectedSavingsCents: 535_000,
      // R04: the note the firm wrote for the client and the files it shared with this version.
      clientNotes:
        'We focused on your retirement accounts this year. Please read the summary before our call. (sample)',
      documents: [
        {
          documentId: MY_TAX_PLAN_FILE_IDS.summary,
          fileName: 'Plan_Summary_2026_sample.pdf',
          category: 'Summary',
        },
        {
          documentId: MY_TAX_PLAN_FILE_IDS.worksheet,
          fileName: 'Retirement_Worksheet_sample.pdf',
          category: null,
        },
      ],
      awaiting: 2,
    },
    {
      ...base,
      id: MY_TAX_PLAN_IDS.approved,
      name: '2025 Year-End Plan (sample)',
      planYear: 2025,
      version: 1,
      sentAt: day(120),
      state: 'APPROVED',
      strategies: [
        { name: 'Health savings account', category: 'DEDUCTIONS', estimatedSavingsCents: 98_000 },
      ],
      projectedSavingsCents: 98_000,
      approval: { version: 1, approvedOn: day(110).slice(0, 10), method: 'PORTAL' },
      awaiting: null,
    },
    {
      ...base,
      id: MY_TAX_PLAN_IDS.closed,
      name: '2024 Plan (sample)',
      planYear: 2024,
      version: 1,
      sentAt: day(400),
      state: 'CLOSED',
      strategies: [],
      projectedSavingsCents: null,
      awaiting: null,
      can: { approve: false, request: false },
    },
  ];
}

/** What the firm asked: one on the plan under review, one on a plan not sent yet. */
function seedFirmRequests(): MyTaxPlanFirmRequest[] {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const open = {
    status: 'OPEN',
    response: null,
    documentId: null,
    answeredAt: null,
    canAnswer: true,
  } as const;
  return [
    {
      ...open,
      id: MY_TAX_PLAN_REQUEST_IDS.information,
      onPlanId: MY_TAX_PLAN_IDS.review,
      planId: MY_TAX_PLAN_IDS.review,
      planName: '2026 Tax Strategy (sample)',
      planYear: 2026,
      kind: 'INFORMATION',
      body: 'How much did you pay for child care this year? (sample)',
      createdAt: day(1),
    },
    {
      ...open,
      id: MY_TAX_PLAN_REQUEST_IDS.document,
      onPlanId: MY_TAX_PLAN_IDS.unsent,
      planId: null,
      planName: null,
      planYear: 2027,
      kind: 'DOCUMENT',
      body: 'Please send your latest retirement account statement. (sample)',
      createdAt: day(3),
    },
  ];
}

/** The types a browser tab shows, by the name (the mock keeps no content type). */
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp)$/i;

/** An in-memory `api.myTaxPlans(slug)`. */
export function createMyTaxPlansMock(): MyTaxPlansClient {
  let plans: Plan[] | undefined;
  let asked: MyTaxPlanFirmRequest[] | undefined;
  const all = () => (plans ??= seed());
  const firmAsked = () => (asked ??= seedFirmRequests());
  const find = (id: string) => {
    const p = all().find((x) => x.id === parseInput(TaxPlanId, id));
    if (!p) throw notFound();
    return p;
  };
  const view = (p: Plan): MyTaxPlan => {
    const { awaiting, ...rest } = p;
    const open = p.state !== 'CLOSED';
    return copy({
      ...rest,
      documents: p.documents.map((d) => ({
        ...d,
        ...(mockViewOnly(d.fileName) && { viewOnly: true }),
        ...(!VIEWABLE.test(d.fileName) && { downloadOnly: true }),
      })),
      firmRequests: firmAsked()
        .filter((r) => r.planId === p.id)
        .map((r) => ({ ...r, canAnswer: r.status === 'OPEN' && open })),
      can: {
        approve: open && awaiting !== null && p.approval?.version !== awaiting,
        request: open,
      },
    });
  };
  return {
    list: async () => {
      await mockDelay();
      return all()
        .slice()
        .sort((a, b) => b.planYear - a.planYear)
        .map(({ id, name, planYear, version, sentAt, state }) =>
          copy({ id, name, planYear, version, sentAt, state }),
        );
    },
    get: async (id) => {
      await mockDelay();
      return view(find(id));
    },
    ask: async (id, body) => {
      await mockDelay();
      const p = find(id);
      const input = parseInput(CreateMyTaxPlanRequest, body);
      if (p.state === 'CLOSED')
        throw invalid('This plan is closed: send the firm a message instead');
      p.requests.unshift({
        id: crypto.randomUUID(),
        kind: input.kind,
        body: input.body.trim(),
        status: 'OPEN',
        createdAt: new Date().toISOString(),
      });
      // As the API: a plan waiting on the client (or approved by them) goes to the firm.
      if (p.state === 'AWAITING_REVIEW' || p.state === 'APPROVED') p.state = 'REQUEST_WITH_FIRM';
      return view(p);
    },
    // R04: only a file the firm shared with the plan opens; any other id is 404.
    documentLink: async (id, documentId, view) => {
      await mockDelay();
      const file = find(id).documents.find((d) => d.documentId === documentId);
      if (!file) throw notFound();
      if (mockViewOnly(file.fileName) && !(view && VIEWABLE.test(file.fileName)))
        throw new ApiRequestError(403, 'VIEW_ONLY', DOCUMENT_ERRORS.VIEW_ONLY);
      return {
        url: `data:application/pdf,${encodeURIComponent(file.fileName)}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      };
    },
    firmRequests: async () => {
      await mockDelay();
      return copy(firmAsked());
    },
    answer: async (id, requestId, body) => {
      await mockDelay();
      const input = parseInput(AnswerMyTaxPlanRequest, body);
      const r = firmAsked().find(
        (x) => x.id === requestId && x.onPlanId === parseInput(TaxPlanId, id),
      );
      if (!r) throw notFound();
      const p = all().find((x) => x.id === r.onPlanId);
      if (p?.state === 'CLOSED')
        throw invalid('This plan is closed: send the firm a message instead');
      if (r.status !== 'OPEN') throw invalid('This request was already answered: reload the page');
      r.status = 'ANSWERED';
      r.response = input.response.trim();
      r.documentId = input.documentId ?? null;
      r.answeredAt = new Date().toISOString();
      r.canAnswer = false;
      if (p) {
        // As the API: the answer is the client's own information on the plan, and the plan goes
        // to the firm (Needs Review); the version sent stays up for approval.
        p.requests.unshift({
          id: crypto.randomUUID(),
          kind: 'INFORMATION',
          body: r.response,
          status: 'OPEN',
          createdAt: r.answeredAt,
        });
        if (p.state === 'AWAITING_REVIEW' || p.state === 'APPROVED') p.state = 'REQUEST_WITH_FIRM';
      }
      return copy(r);
    },
    approve: async (id, body) => {
      await mockDelay();
      const p = find(id);
      const input = parseInput(ApproveMyTaxPlanRequest, body);
      if (p.awaiting === null || p.state === 'CLOSED')
        throw invalid('This plan is not waiting for your approval');
      if (p.awaiting !== input.version)
        throw invalid(
          `Version ${input.version} is not the one awaiting your approval: reload the plan`,
        );
      if (p.approval?.version === p.awaiting)
        throw invalid(`Version ${p.awaiting} is already approved`);
      p.approval = {
        version: p.awaiting,
        approvedOn: new Date().toISOString().slice(0, 10),
        method: 'PORTAL',
      };
      p.state = 'APPROVED';
      p.awaiting = null;
      return view(p);
    },
  };
}

let mocks: Map<string, MyTaxPlansClient> | undefined;

/** `api.myTaxPlans(slug)` in mock mode: one mock per firm (by lower-cased slug), kept for the page. */
export function myTaxPlansMock(firmSlug: string): MyTaxPlansClient {
  mocks ??= new Map();
  const key = firmSlug.toLowerCase();
  const found = mocks.get(key);
  if (found) return found;
  const created = createMyTaxPlansMock();
  mocks.set(key, created);
  return created;
}
