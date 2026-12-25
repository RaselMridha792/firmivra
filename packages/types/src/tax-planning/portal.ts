import { z } from 'zod';
import { type ApiRequest, parseInput } from '../client.js';
import { portalMe } from '../clients/client.js';
import { CalendarDate } from '../clients/schemas.js';
import { DownloadLink } from '../documents/schemas.js';
import { PlanClientFile, TaxPlanId } from './schemas.js';

/**
 * P4-8 (Tax Planning Review 2, approved workflow: information requests and client approval): the
 * signed-in client's tax plans in the portal. A plan is listed once the firm sent it (for review
 * or delivered); it opens read-only at the exact version sent. The client approves that version,
 * or asks a question, requests a revision or requests a meeting: a request moves a plan waiting
 * on the client to Needs Review, and the plan's assigned staff get a bell item. The client never
 * sees the firm's screening, figures' notes or internal notes.
 *
 * Review 3 R12: what the firm asked of the client (information or a document) shows in the portal
 * too, on a plan not sent yet as well, and the client answers it there: the answer is kept with
 * the request, the plan moves to Needs Review and the assigned staff get a bell item.
 *
 * Review 3 R04: the plan shows the note the firm wrote for the client and the plan's files the
 * firm shared with them, as they were when the version was sent; a file the firm stops sharing is
 * gone at once. A file the firm did not share is never listed and never opens (404).
 */

const DateTime = z.iso.datetime({ offset: true });

/** Where the plan stands, as the client sees it. */
export const MyTaxPlanState = z.enum([
  /** Sent for the client's review: Approve, or ask. */
  'AWAITING_REVIEW',
  /** The client asked (a question, a revision or a meeting): the firm answers. */
  'REQUEST_WITH_FIRM',
  /** The client approved the version sent (the firm may now carry it out). */
  'APPROVED',
  /** The firm is preparing a new version. */
  'IN_PREPARATION',
  'CLOSED',
]);
export type MyTaxPlanState = z.infer<typeof MyTaxPlanState>;

export const MY_TAX_PLAN_STATE_LABELS: Record<MyTaxPlanState, string> = {
  AWAITING_REVIEW: 'Awaiting your review',
  REQUEST_WITH_FIRM: 'Your request is with the firm',
  APPROVED: 'Approved',
  IN_PREPARATION: 'The firm is preparing a new version',
  CLOSED: 'Closed',
};

/** What the client may ask from the portal. */
export const MyTaxPlanRequestKind = z.enum(['QUESTION', 'REVISION', 'MEETING']);
export type MyTaxPlanRequestKind = z.infer<typeof MyTaxPlanRequestKind>;

export const MY_TAX_PLAN_REQUEST_LABELS: Record<MyTaxPlanRequestKind, string> = {
  QUESTION: 'Question',
  REVISION: 'Revision request',
  MEETING: 'Meeting request',
};

/**
 * R12: what the firm asked of the client on a plan: a written answer (INFORMATION) or a document.
 * The plan's name and link only once the plan was sent (`planId` and `planName` null until then).
 */
export const MyTaxPlanFirmRequest = z.object({
  id: z.uuid(),
  /** The plan it is about, as the answer route takes it. */
  onPlanId: TaxPlanId,
  planId: TaxPlanId.nullable(),
  planName: z.string().nullable(),
  planYear: z.number().int(),
  kind: z.enum(['INFORMATION', 'DOCUMENT']),
  body: z.string(),
  status: z.enum(['OPEN', 'ANSWERED', 'CLOSED']),
  /** The answer kept with the request. */
  response: z.string().nullable(),
  /** The client's own document given with the answer. */
  documentId: z.uuid().nullable(),
  createdAt: DateTime,
  answeredAt: DateTime.nullable(),
  /** Open, on a plan that is not closed: the client may answer. */
  canAnswer: z.boolean(),
});
export type MyTaxPlanFirmRequest = z.infer<typeof MyTaxPlanFirmRequest>;

export const MyTaxPlanFirmRequestList = z.object({ items: z.array(MyTaxPlanFirmRequest) });
export type MyTaxPlanFirmRequestList = z.infer<typeof MyTaxPlanFirmRequestList>;

export const MyTaxPlanRow = z.object({
  id: TaxPlanId,
  name: z.string(),
  planYear: z.number().int(),
  /** The version sent (the newest the client was sent or delivered). */
  version: z.number().int().min(1),
  sentAt: DateTime,
  state: MyTaxPlanState,
});
export type MyTaxPlanRow = z.infer<typeof MyTaxPlanRow>;

export const MyTaxPlanList = z.object({ items: z.array(MyTaxPlanRow) });
export type MyTaxPlanList = z.infer<typeof MyTaxPlanList>;

export const MyTaxPlan = MyTaxPlanRow.extend({
  /** What the plan recommends, as sent: each strategy and its estimated savings. */
  strategies: z.array(
    z.object({
      name: z.string(),
      category: z.string().nullable(),
      /** Null: no estimate could be made. */
      estimatedSavingsCents: z.number().int().nullable(),
    }),
  ),
  projectedSavingsCents: z.number().int().nullable(),
  disclaimer: z.string(),
  /** R04: the note the firm wrote for the client with this version; null when there is none. */
  clientNotes: z.string().nullable(),
  /** R04: the plan's files the firm shared with the client, as sent with this version. */
  documents: z.array(PlanClientFile),
  /** The client's approval of this plan, of exactly one version. */
  approval: z
    .object({
      version: z.number().int().min(1),
      approvedOn: CalendarDate,
      method: z.enum(['PORTAL', 'MANUAL']),
    })
    .nullable(),
  /** The client's own requests on the plan, newest first (the firm's answer comes by message). */
  requests: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum(['QUESTION', 'INFORMATION', 'REVISION', 'MEETING']),
      body: z.string(),
      status: z.enum(['OPEN', 'ANSWERED', 'CLOSED']),
      createdAt: DateTime,
    }),
  ),
  /** R12: what the firm asked of the client on this plan, newest first. */
  firmRequests: z.array(MyTaxPlanFirmRequest),
  can: z.object({
    /** This version was sent for review and is not approved yet. */
    approve: z.boolean(),
    /** The plan is open: the client may ask. */
    request: z.boolean(),
  }),
});
export type MyTaxPlan = z.infer<typeof MyTaxPlan>;

/** POST .../tax-plans/:id/requests: the client's question, revision request or meeting request. */
export const CreateMyTaxPlanRequest = z.strictObject({
  kind: MyTaxPlanRequestKind,
  body: z.string().trim().min(1, 'Write your request').max(4000, 'Keep it under 4,000 characters'),
});
export type CreateMyTaxPlanRequest = z.input<typeof CreateMyTaxPlanRequest>;

/** POST .../tax-plans/:id/approve: the exact version the client read. */
export const ApproveMyTaxPlanRequest = z.strictObject({ version: z.number().int().min(1) });
export type ApproveMyTaxPlanRequest = z.input<typeof ApproveMyTaxPlanRequest>;

/**
 * R12: POST .../tax-plans/:id/requests/:requestId/answer, the client's answer to what the firm
 * asked: the words, and optionally one of the client's own portal documents.
 */
export const AnswerMyTaxPlanRequest = z.strictObject({
  response: z
    .string()
    .trim()
    .min(1, 'Write your answer')
    .max(4000, 'Keep it under 4,000 characters'),
  documentId: z.uuid().nullable().optional(),
});
export type AnswerMyTaxPlanRequest = z.input<typeof AnswerMyTaxPlanRequest>;

const post = (body?: unknown) => ({ method: 'POST', ...(body === undefined ? {} : { body }) });

/**
 * `api.myTaxPlans(slug)`: the signed-in client's tax plans at this firm (portal). Another client's
 * plan, or one never sent, is 404. Approving a version that is not the one awaiting review, or
 * one already approved, is 409 INVALID_STATUS; a closed plan takes no request (409). A request of
 * the firm is answered once (409 after that); another client's, or a document not the client's
 * own, is 404.
 */
export function createMyTaxPlansClient(request: ApiRequest, firmSlug: string) {
  const base = () => `${portalMe(firmSlug)}/tax-plans`;
  const one = (id: string) => `${base()}/${parseInput(TaxPlanId, id)}`;
  return {
    list: async (): Promise<MyTaxPlanRow[]> => (await request(MyTaxPlanList, base())).items,
    get: (id: string): Promise<MyTaxPlan> => request(MyTaxPlan, one(id)),
    ask: (id: string, body: CreateMyTaxPlanRequest): Promise<MyTaxPlan> =>
      request(MyTaxPlan, `${one(id)}/requests`, post(parseInput(CreateMyTaxPlanRequest, body))),
    approve: (id: string, body: ApproveMyTaxPlanRequest): Promise<MyTaxPlan> =>
      request(MyTaxPlan, `${one(id)}/approve`, post(parseInput(ApproveMyTaxPlanRequest, body))),
    /**
     * R04: a short-lived link to a file the firm shared with the plan. `view` opens a PDF or an
     * image in the tab. 404 for a file not shared with this client.
     */
    documentLink: (id: string, documentId: string, view = false): Promise<DownloadLink> =>
      request(
        DownloadLink,
        `${one(id)}/documents/${parseInput(z.uuid(), documentId)}/download${view ? '?view=1' : ''}`,
      ),
    /** What the firm asked of the client, on every plan of theirs (sent or not), newest first. */
    firmRequests: async (): Promise<MyTaxPlanFirmRequest[]> =>
      (await request(MyTaxPlanFirmRequestList, `${base()}/firm-requests`)).items,
    answer: async (
      id: string,
      requestId: string,
      body: AnswerMyTaxPlanRequest,
    ): Promise<MyTaxPlanFirmRequest> =>
      request(
        MyTaxPlanFirmRequest,
        `${one(id)}/requests/${parseInput(z.uuid(), requestId)}/answer`,
        post(parseInput(AnswerMyTaxPlanRequest, body)),
      ),
  };
}
export type MyTaxPlansClient = ReturnType<typeof createMyTaxPlansClient>;
