import type { MyInvoiceDetail } from '@firmivra/types';

// Client Portal Review 3 R10 and client-portal-N1: a receipt for each payment, apart from the
// invoice. Every receipt comes from the invoice the API returns (GET .../me/invoices/:id): card
// payments that went through, and the check, cash and other payments the firm recorded.

export interface Receipt {
  id: string;
  /** "Card", "Check", "Cash", "Bank transfer (ACH)" or "Other". */
  method: string;
  /** The card payment's time, or the day the firm received an offline payment. */
  paidOn: string;
  amountCents: number;
  /** A card payment's tip, charged with it; never part of what the invoice was paid. */
  tipCents: number;
  refundedCents: number;
  currency: string;
}

const OFFLINE_METHODS: Readonly<Record<string, string>> = {
  CHECK: 'Check',
  CASH: 'Cash',
  ACH: 'Bank transfer (ACH)',
  CARD: 'Card',
  OTHER: 'Other',
};

/**
 * R10: how a payment still processing (or failed) was made. Stripe says so for a bank debit; a
 * checkout that is not finished has no method yet, so it isn't called a card.
 */
export const pendingMethod = (p: Pick<MyInvoiceDetail['payments'][number], 'method'>) =>
  p.method === 'ACH' ? 'Bank transfer (ACH)' : p.method === 'CARD' ? 'Card' : 'Online payment';

/** Every payment that has a receipt, newest first. A pending or failed card payment has none. */
export function receiptsOf(
  invoice: Pick<MyInvoiceDetail, 'payments' | 'offlinePayments'>,
): Receipt[] {
  const cards: Receipt[] = invoice.payments
    .filter((p) => p.status === 'SUCCEEDED' || p.status === 'REFUNDED')
    .map((p) => ({
      id: p.id,
      // R10: a bank debit says so; an older payment Stripe never described stays Card.
      method: p.method === 'ACH' ? 'Bank transfer (ACH)' : 'Card',
      paidOn: p.paidAt ?? p.createdAt,
      amountCents: p.amountCents,
      tipCents: p.tipCents,
      refundedCents: p.refundedCents,
      currency: p.currency,
    }));
  const offline: Receipt[] = invoice.offlinePayments.map((p) => ({
    id: p.id,
    method: OFFLINE_METHODS[p.method] ?? 'Other',
    paidOn: p.receivedOn,
    amountCents: p.amountCents,
    tipCents: 0,
    refundedCents: 0,
    currency: p.currency,
  }));
  return [...cards, ...offline].sort((a, b) => sortKey(b.paidOn).localeCompare(sortKey(a.paidOn)));
}

/** A day ("2026-12-01") sorts as that day's noon, as the page shows it. */
const sortKey = (when: string) => (when.length === 10 ? `${when}T12:00:00` : when);

/** The receipt for one payment of this invoice, or null when it has none. */
export function receiptFor(invoice: MyInvoiceDetail, paymentId: string): Receipt | null {
  return receiptsOf(invoice).find((r) => r.id === paymentId) ?? null;
}

/**
 * N1: the invoice is paid, so its page says "Already paid" with the receipt and never asks for
 * another payment.
 */
export const alreadyPaid = (invoice: Pick<MyInvoiceDetail, 'status' | 'balanceDueCents'>) =>
  invoice.status === 'PAID' && invoice.balanceDueCents === 0;
