import type { MyInvoiceDetail } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { alreadyPaid, pendingMethod, receiptFor, receiptsOf } from './receipts';

// Client Portal Review 3 R10 and client-portal-N1. Synthetic data only.
const card = (
  id: string,
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED',
  paidAt: string | null,
  extra: Partial<{ tipCents: number; refundedCents: number; method: 'CARD' | 'ACH' | null }> = {},
) => ({
  id,
  method: extra.method ?? null,
  amountCents: 10_000,
  currency: 'usd',
  status,
  tipCents: extra.tipCents ?? 0,
  refundedCents: extra.refundedCents ?? 0,
  paidAt,
  createdAt: '2026-11-01T10:00:00.000Z',
});

const invoice = (over: Partial<MyInvoiceDetail> = {}): MyInvoiceDetail =>
  ({
    id: 'inv-1',
    number: 'INV-0001',
    status: 'PAID',
    balanceDueCents: 0,
    payments: [],
    offlinePayments: [],
    ...over,
  }) as unknown as MyInvoiceDetail;

describe('pendingMethod', () => {
  it('says a settling bank debit is a bank transfer, and never guesses a card', () => {
    expect(pendingMethod({ method: 'ACH' })).toBe('Bank transfer (ACH)');
    expect(pendingMethod({ method: 'CARD' })).toBe('Card');
    expect(pendingMethod({ method: null })).toBe('Online payment');
  });
});

describe('receiptsOf', () => {
  // The lead's Dec 13 review: a bank debit made on the invoice was labelled Card.
  it('labels a bank (ACH) payment made on the invoice as a bank transfer, and a card one Card', () => {
    const list = receiptsOf(
      invoice({
        payments: [
          card('c-ach', 'SUCCEEDED', '2026-12-03T15:00:00.000Z', { method: 'ACH' }),
          card('c-card', 'SUCCEEDED', '2026-12-02T15:00:00.000Z', { method: 'CARD' }),
          card('c-old', 'SUCCEEDED', '2026-12-01T15:00:00.000Z'),
        ],
      }),
    );
    expect(list.map((r) => [r.id, r.method])).toEqual([
      ['c-ach', 'Bank transfer (ACH)'],
      ['c-card', 'Card'],
      ['c-old', 'Card'],
    ]);
  });

  it('gives a receipt to every card payment that went through and every recorded payment, newest first', () => {
    const list = receiptsOf(
      invoice({
        payments: [
          card('c-ok', 'SUCCEEDED', '2026-12-02T15:00:00.000Z', { tipCents: 500 }),
          card('c-pending', 'PENDING', null),
          card('c-failed', 'FAILED', null),
          card('c-refunded', 'REFUNDED', '2026-11-20T15:00:00.000Z', { refundedCents: 10_000 }),
        ],
        offlinePayments: [
          {
            id: 'o-check',
            method: 'CHECK',
            amountCents: 2_500,
            currency: 'usd',
            receivedOn: '2026-12-05',
          },
          {
            id: 'o-ach',
            method: 'ACH',
            amountCents: 1_000,
            currency: 'usd',
            receivedOn: '2026-11-01',
          },
        ],
      }),
    );
    expect(list.map((r) => r.id)).toEqual(['o-check', 'c-ok', 'c-refunded', 'o-ach']);
    expect(list.map((r) => r.method)).toEqual(['Check', 'Card', 'Card', 'Bank transfer (ACH)']);
    expect(list[1]).toMatchObject({ tipCents: 500, amountCents: 10_000 });
    expect(list[2]).toMatchObject({ refundedCents: 10_000 });
  });

  it('has none for an invoice nobody paid', () => {
    expect(receiptsOf(invoice({ status: 'DUE_SOON', balanceDueCents: 10_000 }))).toEqual([]);
  });
});

describe('receiptFor', () => {
  const paid = invoice({
    payments: [
      card('c-ok', 'SUCCEEDED', '2026-12-02T15:00:00.000Z'),
      card('c-pending', 'PENDING', null),
    ],
  });
  it('finds a receipt by its payment', () => {
    expect(receiptFor(paid, 'c-ok')?.method).toBe('Card');
  });
  it('has none for a payment still processing, or one of another invoice', () => {
    expect(receiptFor(paid, 'c-pending')).toBeNull();
    expect(receiptFor(paid, 'someone-else')).toBeNull();
  });
});

describe('alreadyPaid (N1)', () => {
  it('is true only for a paid invoice with nothing left to pay', () => {
    expect(alreadyPaid(invoice())).toBe(true);
    expect(alreadyPaid(invoice({ status: 'DUE_SOON', balanceDueCents: 5_000 }))).toBe(false);
    expect(alreadyPaid(invoice({ status: 'CANCELED', balanceDueCents: 0 }))).toBe(false);
  });
});
