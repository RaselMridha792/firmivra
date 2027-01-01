// Tax Planning Review 3 R12: the portal contract for what the firm asked of the client and the
// client's answer (packages/types/src/tax-planning/portal.ts).
import { describe, expect, it } from 'vitest';
import {
  AnswerMyTaxPlanRequest,
  MyTaxPlanFirmRequest,
  RecordPlanApprovalRequest,
  createMyTaxPlansClient,
  createRequest,
} from '../../src/index.js';

const planId = '0199c0e0-0a00-7000-8000-000000000001';
const requestId = '0199c0e0-0a00-7000-8000-000000000002';
const documentId = '0199c0e0-0a00-7000-8000-000000000003';

function fakeFetch(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const asked = {
  id: requestId,
  onPlanId: planId,
  planId: null,
  planName: null,
  planYear: 2026,
  kind: 'DOCUMENT',
  body: 'Your W-2 (fake).',
  status: 'OPEN',
  response: null,
  documentId: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  answeredAt: null,
  canAnswer: true,
};

describe("the client's answer to the firm (R12)", () => {
  it('needs words, at most 4,000 characters, and takes one document', () => {
    expect(AnswerMyTaxPlanRequest.parse({ response: '  $4,200 (fake).  ' })).toEqual({
      response: '$4,200 (fake).',
    });
    expect(AnswerMyTaxPlanRequest.safeParse({ response: '   ' }).success).toBe(false);
    expect(AnswerMyTaxPlanRequest.safeParse({ response: 'x'.repeat(4001) }).success).toBe(false);
    expect(AnswerMyTaxPlanRequest.safeParse({ response: 'Attached', documentId }).success).toBe(
      true,
    );
    expect(AnswerMyTaxPlanRequest.safeParse({ response: 'x', documentId: 'nope' }).success).toBe(
      false,
    );
    // The client and the plan never come from the body.
    expect(AnswerMyTaxPlanRequest.safeParse({ response: 'x', clientId: planId }).success).toBe(
      false,
    );
  });

  it('a request on a plan not sent yet carries no plan name or link', () => {
    expect(MyTaxPlanFirmRequest.parse(asked)).toMatchObject({ planId: null, planName: null });
    expect(MyTaxPlanFirmRequest.safeParse({ ...asked, kind: 'QUESTION' }).success).toBe(false);
  });

  it('calls the portal routes of the contract', async () => {
    const list = fakeFetch({ items: [asked] });
    const mine = createMyTaxPlansClient(
      createRequest({ fetch: list.fn, baseUrl: '/api/v1' }),
      'lvp',
    );
    expect(await mine.firmRequests()).toHaveLength(1);
    expect(list.calls[0]?.url).toBe('/api/v1/portal/lvp/me/tax-plans/firm-requests');

    const answer = fakeFetch({ ...asked, status: 'ANSWERED', response: 'Here', canAnswer: false });
    const client = createMyTaxPlansClient(
      createRequest({ fetch: answer.fn, baseUrl: '/api/v1' }),
      'lvp',
    );
    const saved = await client.answer(planId, requestId, { response: 'Here', documentId });
    expect(saved.status).toBe('ANSWERED');
    expect(answer.calls[0]?.url).toBe(
      `/api/v1/portal/lvp/me/tax-plans/${planId}/requests/${requestId}/answer`,
    );
    expect(answer.calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(answer.calls[0]?.init.body))).toEqual({
      response: 'Here',
      documentId,
    });
    // Bad input never leaves the browser.
    await expect(client.answer(planId, 'nope', { response: 'Here' })).rejects.toThrow();
    await expect(client.answer(planId, requestId, { response: ' ' })).rejects.toThrow();
    expect(answer.calls).toHaveLength(1);
  });
});

describe('Record Client Approval (R11)', () => {
  it('needs the date and how it was given, for one exact version', () => {
    const body = {
      manualMethod: 'PHONE',
      approvedOn: '2026-12-01',
      note: 'Confirmed on a call (fake).',
      etag: 'e1',
    };
    expect(RecordPlanApprovalRequest.safeParse({ ...body, version: 2 }).success).toBe(true);
    // Review 3 R11-R12: how the approval reached the firm is chosen, never assumed.
    expect(RecordPlanApprovalRequest.safeParse({ ...body, manualMethod: undefined }).success).toBe(
      false,
    );
    expect(RecordPlanApprovalRequest.safeParse({ ...body, manualMethod: 'FAX' }).success).toBe(
      false,
    );
    for (const manualMethod of ['EMAIL', 'PHONE', 'IN_PERSON', 'SIGNED_DOCUMENT', 'OTHER'])
      expect(RecordPlanApprovalRequest.safeParse({ ...body, manualMethod }).success).toBe(true);
    expect(RecordPlanApprovalRequest.safeParse({ ...body, note: ' ' }).success).toBe(false);
    expect(RecordPlanApprovalRequest.safeParse({ ...body, version: 0 }).success).toBe(false);
    expect(RecordPlanApprovalRequest.safeParse({ ...body, approvedOn: 'today' }).success).toBe(
      false,
    );
  });
});
