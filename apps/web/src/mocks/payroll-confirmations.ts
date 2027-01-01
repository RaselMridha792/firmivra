import {
  AnswerPayrollConfirmationRequest,
  ApiRequestError,
  type MyPayrollConfirmation,
  type MyPayrollConfirmationsClient,
  parseInput,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';

// Payroll Review 3 Flow-N3 (portal): the signed-in client's pay periods to confirm, as the API
// lists them (Awaiting first). One Awaiting period and one answered one; an answer is final.

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const day = (days: number) => iso(days).slice(0, 10);

/** Per firm, made on first use. */
let store: Map<string, MyPayrollConfirmation[]> | undefined;

function seed(): MyPayrollConfirmation[] {
  const base = {
    payrollClientId: '0199c0f0-c0f2-7000-8000-000000000001',
    clientName: 'Green Leaf Bakery',
    changesNote: null,
    canAnswer: true,
  };
  return [
    {
      ...base,
      id: '0199c0f0-c0f3-7000-8000-000000000001',
      runId: '0199c0f0-c0f4-7000-8000-000000000001',
      periodStart: day(-13),
      periodEnd: day(0),
      payDate: day(5),
      status: 'AWAITING',
      requestedAt: iso(-1),
      respondedByName: null,
      respondedAt: null,
    },
    {
      ...base,
      id: '0199c0f0-c0f3-7000-8000-000000000002',
      runId: '0199c0f0-c0f4-7000-8000-000000000002',
      periodStart: day(-27),
      periodEnd: day(-14),
      payDate: day(-9),
      status: 'NO_CHANGES',
      requestedAt: iso(-16),
      respondedByName: 'Jordan Smith',
      respondedAt: iso(-15),
      canAnswer: false,
    },
  ];
}

export function myPayrollConfirmationsMock(firmSlug: string): MyPayrollConfirmationsClient {
  const list = () => {
    store ??= new Map();
    if (!store.has(firmSlug)) store.set(firmSlug, seed());
    return store.get(firmSlug)!;
  };
  return {
    list: async () => {
      await mockDelay();
      return structuredClone(list());
    },
    answer: async (id, body) => {
      await mockDelay();
      const parsed = parseInput(AnswerPayrollConfirmationRequest, body);
      const row = list().find((c) => c.id === id);
      if (!row) throw new ApiRequestError(404, 'NOT_FOUND', 'That pay period was not found.');
      if (row.status !== 'AWAITING')
        throw new ApiRequestError(409, 'ALREADY_ANSWERED', 'This pay period was already answered.');
      row.status = parsed.answer;
      row.changesNote = parsed.answer === 'CHANGES_SUBMITTED' ? parsed.note : null;
      row.respondedByName = 'Jordan Smith';
      row.respondedAt = new Date().toISOString();
      row.canAnswer = false;
      return structuredClone(row);
    },
  };
}
