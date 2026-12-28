// Invoices Review 3 R10: which invoices are a failed send in the billing work queue.
import { describe, expect, it } from 'vitest';
import {
  failedSends,
  type LatestEmail,
  NEXT_ACTION,
} from '../../src/payments/invoices/invoice-work-queue.js';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 15, minute));
const email = (
  invoiceId: string,
  recipientUserId: string,
  status: string,
  minute: number,
  type = 'invoice.sent',
): LatestEmail => ({ invoiceId, recipientUserId, status, type, at: at(minute) });

describe('failedSends', () => {
  it('is the invoices whose newest email to a recipient failed, with that failure', () => {
    const out = failedSends([
      email('inv-1', 'u-1', 'SENT', 1),
      email('inv-1', 'u-1', 'FAILED', 5, 'invoice.reminder'),
      email('inv-2', 'u-2', 'FAILED', 2),
      email('inv-2', 'u-2', 'SENT', 6),
      email('inv-3', 'u-3', 'FAILED', 3),
      email('inv-3', 'u-3', 'QUEUED', 7),
    ]);
    expect([...out.keys()]).toEqual(['inv-1']);
    expect(out.get('inv-1')).toMatchObject({ type: 'invoice.reminder', at: at(5) });
  });

  it('keeps a failure to one recipient even when another recipient got theirs', () => {
    const out = failedSends([
      email('inv-1', 'primary', 'SENT', 4),
      email('inv-1', 'second', 'FAILED', 4),
    ]);
    expect(out.get('inv-1')?.recipientUserId).toBe('second');
  });

  it('shows the newest failure when several recipients failed, in any order', () => {
    const out = failedSends([email('inv-1', 'b', 'FAILED', 9), email('inv-1', 'a', 'FAILED', 2)]);
    expect(out.get('inv-1')?.recipientUserId).toBe('b');
    expect(failedSends([])).toEqual(new Map());
  });
});

describe('NEXT_ACTION', () => {
  it('names one next action per view', () => {
    expect(NEXT_ACTION).toEqual({
      DRAFTS: 'SEND',
      SCHEDULED: 'WAIT_FOR_SEND',
      OVERDUE: 'REMIND_OR_RECORD',
      FAILED_SENDS: 'RESEND',
    });
  });
});
