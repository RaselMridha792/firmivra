// Invoices Review 3 R04: the PDF is the client-facing invoice in full. Each line's whole
// description is printed (wrapped, never cut short), the payment terms, the note to the client
// and the template's memo and footer follow the amounts, and the firm's internal note is never on
// it. Synthetic data only.
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Invoice } from '@firmivra/types';
import { pdfClientText, renderInvoicePdf } from '../../src/payments/invoices/invoice-pdf.js';

/** Every string the PDF draws, in order (the standard fonts write text as hex strings). */
function pdfText(bytes: Uint8Array): string[] {
  const raw = Buffer.from(bytes);
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const start = raw.indexOf('stream\n', at);
    if (start === -1) break;
    const end = raw.indexOf('endstream', start);
    at = end + 9;
    let body: string;
    try {
      body = inflateSync(raw.subarray(start + 7, end)).toString('latin1');
    } catch {
      continue; // a font or image stream
    }
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
      out.push(Buffer.from(m[1]!, 'hex').toString('latin1'));
    }
  }
  return out;
}

const LONG =
  'Monthly bookkeeping for the fake bakery: bank and card reconciliation, payroll journal entries, sales tax workpapers and the month-end close review with the owner';

const invoice = (over: Partial<Invoice> = {}): Invoice =>
  ({
    id: '0198c0de-0000-7000-8000-000000000001',
    number: 'INV-2026-0042',
    client: { id: '0198c0de-0000-7000-8000-000000000002', displayName: 'Jamie Sample' },
    service: null,
    title: 'Fake bookkeeping',
    status: 'OPEN',
    currency: 'usd',
    issuedAt: '2026-11-02T15:00:00.000Z',
    dueOn: '2026-12-02',
    issuer: null,
    lines: [
      {
        id: '0198c0de-0000-7000-8000-000000000003',
        description: LONG,
        quantity: 1,
        unitAmountCents: 45_000,
        amountCents: 45_000,
        taxable: false,
      },
    ],
    subtotalCents: 45_000,
    discountCents: 0,
    discountReason: null,
    tax: null,
    totalCents: 45_000,
    amountPaidCents: 0,
    balanceDueCents: 45_000,
    paymentTerms: 'net_30',
    notesToClient: 'Thank you for your business.\nPlease keep this copy.',
    internalNote: 'INTERNAL: client asked for a discount next year',
    memo: 'Fake memo for every invoice',
    footer: 'Fake Firm LLC, licensed in NY',
    ...over,
  }) as unknown as Invoice;

describe('pdfClientText', () => {
  it('lists the terms, the note, the memo and the footer in that order, never the internal note', () => {
    const text = pdfClientText(invoice());
    expect(text).toEqual([
      ['Payment terms', 'Net 30'],
      ['Notes', 'Thank you for your business.\nPlease keep this copy.'],
      ['', 'Fake memo for every invoice'],
      ['', 'Fake Firm LLC, licensed in NY'],
    ]);
    expect(JSON.stringify(text)).not.toContain('INTERNAL');
  });

  it('leaves out what the invoice does not have', () => {
    expect(
      pdfClientText(invoice({ paymentTerms: null, notesToClient: '  ', memo: null, footer: null })),
    ).toEqual([]);
    expect(pdfClientText(invoice({ memo: undefined, footer: undefined }))).toHaveLength(2);
  });
});

describe('renderInvoicePdf', () => {
  it('prints the whole description, the terms, the note, the memo and the footer', async () => {
    const drawn = pdfText(await renderInvoicePdf(invoice(), 'Fake Firm'));
    const all = drawn.join(' ');
    expect(all).toContain(LONG);
    expect(all).not.toContain('...');
    expect(drawn).toContain('Payment terms');
    expect(drawn).toContain('Net 30');
    expect(drawn).toContain('Notes');
    expect(drawn).toContain('Thank you for your business.');
    expect(drawn).toContain('Please keep this copy.');
    expect(drawn).toContain('Fake memo for every invoice');
    expect(drawn).toContain('Fake Firm LLC, licensed in NY');
    expect(drawn).toContain('$450.00');
  });

  it('wraps a long description over several lines', async () => {
    const drawn = pdfText(await renderInvoicePdf(invoice(), 'Fake Firm'));
    expect(drawn).not.toContain(LONG);
    expect(drawn.filter((line) => LONG.includes(line) && line.length > 20).length).toBeGreaterThan(
      1,
    );
  });

  it('breaks one very long word instead of dropping it', async () => {
    const word = 'X'.repeat(120);
    const lines = [{ ...invoice().lines[0]!, description: word }];
    const drawn = pdfText(await renderInvoicePdf(invoice({ lines }), 'Fake Firm'));
    const parts = drawn.filter((line) => /^X+$/.test(line));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join('')).toBe(word);
  });

  it("never prints the firm's internal note", async () => {
    const all = pdfText(await renderInvoicePdf(invoice(), 'Fake Firm')).join(' ');
    expect(all).not.toContain('INTERNAL');
    expect(all).not.toContain('discount next year');
  });

  it('moves to another page rather than dropping lines or text', async () => {
    const lines = Array.from({ length: 40 }, (_, n) => ({
      id: `0198c0de-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`,
      description: `${LONG} (${n + 1})`,
      quantity: 1,
      unitAmountCents: 1_000,
      amountCents: 1_000,
      taxable: false,
    }));
    const bytes = await renderInvoicePdf(
      invoice({ lines, notesToClient: Array(30).fill(LONG).join('\n') }),
      'Fake Firm',
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(2);
    const all = pdfText(bytes).join(' ');
    for (let n = 1; n <= 40; n += 1) expect(all).toContain(`(${n})`);
  });
});
