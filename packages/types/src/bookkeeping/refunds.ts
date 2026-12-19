import { z } from 'zod';
import {
  BookkeepingDisputeStatus,
  BookkeepingRefundKind,
  BookkeepingRefundStatus,
  BookkeepingSettlementStatus,
} from '../db-enums.js';

// Bookkeeping Review 3 (Flow-N11): the client's refunds, chargebacks and processor settlements,
// read only, so the Refund and Settlement reports' rows open the records they are made of. They
// were read only by the report engine before. Everyone with Bookkeeping's view reads; Staff only
// their clients' (404 otherwise). Errors: 400 VALIDATION_FAILED, 404 NOT_FOUND.

const CalendarDate = z.iso.date();
const Int = z.number().int();

/**
 * GET .../clients/{id}/refunds and .../settlements: the days, both ends included (at most a year).
 * Without To, today; without From, the 365 days up to To.
 */
export const BookkeepingRecordsQuery = z
  .strictObject({ from: CalendarDate.optional(), to: CalendarDate.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'From must be on or before To',
    path: ['to'],
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.to) - Date.parse(q.from) <= 366 * 86_400_000, {
    message: 'Choose a range of a year or less',
    path: ['to'],
  });
export type BookkeepingRecordsQuery = z.input<typeof BookkeepingRecordsQuery>;

/** The days a records query covers, its defaults filled in (`today` as YYYY-MM-DD). */
export function recordsRange(
  q: BookkeepingRecordsQuery,
  today: string,
): { from: string; to: string } {
  const to = q.to ?? today;
  const from = q.from ?? new Date(Date.parse(to) - 365 * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

/** One refund or chargeback, dated in the range; `includeInReport` says if reports count it. */
export const BookkeepingRefundRow = z.object({
  id: z.uuid(),
  kind: BookkeepingRefundKind,
  processor: z.string().nullable(),
  refundDate: CalendarDate,
  /** Positive cents. */
  amountCents: Int,
  reason: z.string().nullable(),
  method: z.string().nullable(),
  status: BookkeepingRefundStatus,
  disputeStatus: BookkeepingDisputeStatus.nullable(),
  includeInReport: z.boolean(),
  category: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** The ledger line it was paid on, when it is matched. */
  transactionId: z.uuid().nullable(),
});
export type BookkeepingRefundRow = z.infer<typeof BookkeepingRefundRow>;

/** The most records one list returns; `more` says the range holds more than that. */
export const BOOKKEEPING_RECORDS_LIMIT = 500;

/** Review 3 follow-up (Dec 17): `more` is true when the range holds more than the limit. */
export const BookkeepingRefundList = z.object({
  items: z.array(BookkeepingRefundRow),
  more: z.boolean(),
});
export type BookkeepingRefundList = z.infer<typeof BookkeepingRefundList>;

/** One processor payout, paid out in the range, with the parts its net is made of. */
export const BookkeepingSettlementRow = z.object({
  id: z.uuid(),
  processor: z.string(),
  periodStart: CalendarDate,
  periodEnd: CalendarDate,
  payoutDate: CalendarDate,
  grossCents: Int,
  refundsCents: Int,
  chargebacksCents: Int,
  feesCents: Int,
  /** Signed: a credit adds, a debit subtracts. */
  adjustmentsCents: Int,
  netPayoutCents: Int,
  status: BookkeepingSettlementStatus,
  /** The bank deposit it is matched to. */
  depositTransactionId: z.uuid().nullable(),
  note: z.string().nullable(),
});
export type BookkeepingSettlementRow = z.infer<typeof BookkeepingSettlementRow>;

export const BookkeepingSettlementList = z.object({
  items: z.array(BookkeepingSettlementRow),
  more: z.boolean(),
});
export type BookkeepingSettlementList = z.infer<typeof BookkeepingSettlementList>;
