// Invoices Review 3 R09: which payment has a receipt, what the receipt PDF says, and its file name.
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { MyInvoiceDetail } from '@firmivra/types';
import {
  receiptDay,
  receiptFileName,
  receiptNumber,
  receiptOf,
  receiptRows,
  renderReceiptPdf,
} from '../../src/payments/invoices/receipt-pdf.js';

const card = (id: string, status: string, extra: object = {}) =>
  ({
    id,
    status,
    method: 'CARD',
    amountCents: 5_000,
    tipCents: 0,
    refundedCents: 0,
    currency: 'usd',
    paidAt: '2026-12-02T15:30:00.000Z',
    createdAt: '2026-12-02T15:00:00.000Z',
    ...extra,
  }) as unknown as MyInvoiceDetail['payments'][number];
const invoice = {
  number: 'INV-1004',
  title: 'Fake monthly bookkeeping',
  totalCents: 20_000,
  balanceDueCents: 0,
  payments: [
    card('aaaaaaaa-0000-4000-8000-000000000001', 'SUCCEEDED', { tipCents: 500 }),
    card('aaaaaaaa-0000-4000-8000-000000000002', 'PENDING'),
    card('aaaaaaaa-0000-4000-8000-000000000003', 'FAILED'),
    card('aaaaaaaa-0000-4000-8000-000000000004', 'REFUNDED', {
      method: 'ACH',
      refundedCents: 1_000,
    }),
  ],
  offlinePayments: [
    {
      id: 'bbbbbbbb-0000-4000-8000-00000000000a',
      method: 'CHECK',
      amountCents: 15_000,
      currency: 'usd',
      receivedOn: '2026-12-01',
    },
  ],
} satisfies Partial<MyInvoiceDetail>;

describe('receiptOf', () => {
  it('finds a card payment that went through and a recorded one; none for the rest', () => {
    expect(receiptOf(invoice, 'AAAAAAAA-0000-4000-8000-000000000001')).toMatchObject({
      method: 'Card',
      amountCents: 5_000,
      tipCents: 500,
      paidOn: '2026-12-02T15:30:00.000Z',
    });
    expect(receiptOf(invoice, 'aaaaaaaa-0000-4000-8000-000000000004')).toMatchObject({
      method: 'Bank transfer (ACH)',
      refundedCents: 1_000,
    });
    expect(receiptOf(invoice, 'bbbbbbbb-0000-4000-8000-00000000000a')).toEqual({
      id: 'bbbbbbbb-0000-4000-8000-00000000000a',
      method: 'Check',
      paidOn: '2026-12-01',
      amountCents: 15_000,
      tipCents: 0,
      refundedCents: 0,
    });
    for (const id of [
      'aaaaaaaa-0000-4000-8000-000000000002',
      'aaaaaaaa-0000-4000-8000-000000000003',
      'cccccccc-0000-4000-8000-000000000000',
    ]) {
      expect(receiptOf(invoice, id)).toBeNull();
    }
  });
});

describe('receipt text', () => {
  it('lists the rows in the receipt page order, with a tip and the total charged', () => {
    const r = receiptOf(invoice, 'aaaaaaaa-0000-4000-8000-000000000001')!;
    expect(receiptRows(invoice, r, 'America/New_York')).toEqual([
      ['Invoice', 'INV-1004'],
      ['Service', 'Fake monthly bookkeeping'],
      ['Paid on', 'Dec 2, 2026'],
      ['Payment method', 'Card'],
      ['Amount paid', '$50.00'],
      ['Tip', '$5.00'],
      ['Total charged', '$55.00'],
      ['Invoice total', '$200.00'],
      ['Balance due now', '$0.00'],
    ]);
    const refunded = receiptOf(invoice, 'aaaaaaaa-0000-4000-8000-000000000004')!;
    expect(receiptRows(invoice, refunded, 'America/New_York')).toContainEqual([
      'Refunded',
      '$10.00',
    ]);
  });

  it("reads a card payment's time in the firm's zone and a recorded day as that day", () => {
    expect(receiptDay('2026-12-02T03:30:00.000Z', 'America/New_York')).toBe('Dec 1, 2026');
    expect(receiptDay('2026-12-02T03:30:00.000Z', 'Asia/Dhaka')).toBe('Dec 2, 2026');
    expect(receiptDay('2026-12-01', 'Pacific/Honolulu')).toBe('Dec 1, 2026');
  });

  it('names the file by the invoice number and the short payment number', () => {
    expect(receiptNumber('bbbbbbbb-0000-4000-8000-00000000000a')).toBe('0000000A');
    expect(receiptFileName('INV 2026/0104', 'bbbbbbbb-0000-4000-8000-00000000000a')).toBe(
      'Receipt-INV-2026-0104-0000000A.pdf',
    );
  });
});

describe('renderReceiptPdf', () => {
  it("draws one page titled by the receipt, with the firm's name when there is no logo", async () => {
    const bytes = await renderReceiptPdf({
      invoice,
      receipt: receiptOf(invoice, 'bbbbbbbb-0000-4000-8000-00000000000a')!,
      clientName: 'Fake Client – Bakery',
      firmName: 'Fake Firm',
      issuer: null,
      timeZone: 'America/New_York',
      logo: null,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe('Receipt 0000000A for invoice INV-1004');
    expect(doc.getAuthor()).toBe('Fake Firm');
  });

  it('still draws when the logo file is damaged', async () => {
    const bytes = await renderReceiptPdf({
      invoice,
      receipt: receiptOf(invoice, 'aaaaaaaa-0000-4000-8000-000000000001')!,
      clientName: 'Fake Client',
      firmName: 'Fake Firm',
      issuer: null,
      timeZone: 'America/New_York',
      logo: { type: 'image/png', bytes: new Uint8Array([1, 2, 3]) },
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
});
