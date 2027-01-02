import type { Invoice } from '@firmivra/types';

/** What a message about this invoice is for (Templates M07). */
export type InvoiceMessagePurpose = 'ISSUED' | 'REMINDER' | 'OVERDUE' | 'RECEIPT' | 'FAILED';

export const INVOICE_MESSAGE_PURPOSES: Record<
  InvoiceMessagePurpose,
  { label: string; fits: RegExp }
> = {
  ISSUED: { label: 'Invoice issued', fits: /issued|new invoice/i },
  // Not an overdue one: "Payment Overdue — Final Reminder" is the overdue notice's.
  REMINDER: { label: 'Payment reminder', fits: /^(?!.*overdue).*(due soon|reminder)/i },
  OVERDUE: { label: 'Overdue notice', fits: /overdue/i },
  RECEIPT: { label: 'Receipt', fits: /receipt|received/i },
  FAILED: { label: 'Failed payment', fits: /fail|declin/i },
};

type PurposeInput = Pick<Invoice, 'status' | 'overdue' | 'balanceDueCents'> & {
  payments: Pick<Invoice['payments'][number], 'status'>[];
  offlinePayments: Pick<Invoice['offlinePayments'][number], 'voidedAt'>[];
};

/**
 * Templates M07: the messages that fit this invoice now. An open invoice: issued, and a reminder
 * before the due date or an overdue notice after it; a successful or recorded payment (not a voided
 * one): its receipt; an open invoice whose newest payment failed: the failed-payment message. A
 * draft, scheduled or canceled invoice has none.
 */
export function invoiceMessagePurposes(i: PurposeInput): InvoiceMessagePurpose[] {
  if (i.status === 'DRAFT' || i.status === 'SCHEDULED' || i.status === 'CANCELED') return [];
  const out: InvoiceMessagePurpose[] = [];
  if (i.status === 'OPEN') {
    out.push('ISSUED');
    if (i.balanceDueCents > 0) out.push(i.overdue ? 'OVERDUE' : 'REMINDER');
  }
  if (
    i.payments.some((p) => p.status === 'SUCCEEDED') ||
    i.offlinePayments.some((p) => !p.voidedAt)
  )
    out.push('RECEIPT');
  // Newest first: a payment after the failed one makes that message untrue.
  if (i.status === 'OPEN' && i.payments[0]?.status === 'FAILED') out.push('FAILED');
  return out;
}

/**
 * The one chosen first: what most needs saying now (a failed payment, then overdue, a reminder, a
 * receipt, and last the issued notice the invoice's own send already covers).
 */
const FIRST: InvoiceMessagePurpose[] = ['FAILED', 'OVERDUE', 'REMINDER', 'RECEIPT', 'ISSUED'];
export const firstInvoiceMessagePurpose = (purposes: InvoiceMessagePurpose[]) =>
  FIRST.find((p) => purposes.includes(p)) ?? null;
