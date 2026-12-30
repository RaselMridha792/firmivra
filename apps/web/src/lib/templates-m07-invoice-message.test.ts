import { STARTER_TEMPLATES } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  firstInvoiceMessagePurpose,
  INVOICE_MESSAGE_PURPOSES,
  invoiceMessagePurposes,
} from '../app/firm/(workspace)/invoices/_components/invoice-message-purposes';

// Templates M07: which messages an invoice's state offers, which is chosen first, and which of
// the Invoice & Payment starters each one suggests.
type Input = Parameters<typeof invoiceMessagePurposes>[0];
const inv = (over: Partial<Input> = {}): Input => ({
  status: 'OPEN',
  overdue: false,
  balanceDueCents: 10_000,
  payments: [],
  ...over,
});

describe('invoiceMessagePurposes', () => {
  it('an open invoice: issued, and a reminder before the due date or an overdue notice after', () => {
    expect(invoiceMessagePurposes(inv())).toEqual(['ISSUED', 'REMINDER']);
    expect(invoiceMessagePurposes(inv({ overdue: true }))).toEqual(['ISSUED', 'OVERDUE']);
    // Nothing left to pay: no reminder.
    expect(invoiceMessagePurposes(inv({ balanceDueCents: 0 }))).toEqual(['ISSUED']);
  });

  it('payments add a receipt or a failed-payment message', () => {
    expect(
      invoiceMessagePurposes(
        inv({ status: 'PAID', balanceDueCents: 0, payments: [{ status: 'SUCCEEDED' }] }),
      ),
    ).toEqual(['RECEIPT']);
    expect(invoiceMessagePurposes(inv({ payments: [{ status: 'FAILED' }] }))).toEqual([
      'ISSUED',
      'REMINDER',
      'FAILED',
    ]);
  });

  it('a draft, scheduled or canceled invoice has nothing to message about', () => {
    for (const status of ['DRAFT', 'SCHEDULED', 'CANCELED'] as const) {
      expect(invoiceMessagePurposes(inv({ status, payments: [{ status: 'FAILED' }] }))).toEqual([]);
    }
  });

  it('chooses what most needs saying first', () => {
    expect(firstInvoiceMessagePurpose(['ISSUED', 'OVERDUE'])).toBe('OVERDUE');
    expect(firstInvoiceMessagePurpose(['ISSUED', 'REMINDER', 'FAILED'])).toBe('FAILED');
    expect(firstInvoiceMessagePurpose(['RECEIPT'])).toBe('RECEIPT');
    expect(firstInvoiceMessagePurpose([])).toBeNull();
  });
});

describe('suggested Invoice & Payment starters', () => {
  const names = STARTER_TEMPLATES.filter((s) => s.kind === 'INVOICE_PAYMENT').map((s) => s.name);
  const suggested = (p: keyof typeof INVOICE_MESSAGE_PURPOSES) =>
    names.filter((n) => INVOICE_MESSAGE_PURPOSES[p].fits.test(n));

  it('each purpose finds its starters, and none other', () => {
    expect(suggested('ISSUED')).toEqual(['Invoice Issued']);
    expect(suggested('REMINDER')).toEqual(['Payment Due Soon']);
    expect(suggested('OVERDUE')).toEqual([
      'Payment Overdue — First Notice',
      'Payment Overdue — Final Reminder',
    ]);
    expect(suggested('RECEIPT')).toEqual(['Payment Received / Receipt']);
    // There is no failed-payment starter; a firm's own one is suggested by its name.
    expect(suggested('FAILED')).toEqual([]);
    expect(INVOICE_MESSAGE_PURPOSES.FAILED.fits.test('Card Payment Failed')).toBe(true);
  });
});
