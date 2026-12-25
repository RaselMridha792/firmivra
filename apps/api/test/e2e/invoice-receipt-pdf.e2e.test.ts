// Invoices Review 3 R09: the portal's Download Receipt
// (GET /portal/{firmSlug}/me/invoices/{id}/receipts/{paymentId}/pdf). One recorded payment's
// receipt as a PDF behind a short-lived link, apart from the invoice's PDF: for a payment the firm
// recorded or a card payment that went through, on one of the client's own invoices only. A
// pending card payment, a voided recorded payment, another invoice's payment, another client's
// and another firm's are 404. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { Invoice, InvoicePdfLink } from '@firmivra/types';
import { codeOf, expectOk, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r09rcpt');
});
afterAll(async () => {
  await t.app.close();
});

const sent = async (clientId: string, cents = 30_000) => {
  const invoice = Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId,
        lines: [{ description: 'Fake bookkeeping month', unitAmountCents: cents }],
        dueOn: nyDay(30),
      }),
    ).body,
  );
  expectOk(await t.firm('post', `/${invoice.id}/send`, t.people.ownerA, {}));
  return invoice;
};
const recordCash = async (invoiceId: string, amountCents: number) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', `/${invoiceId}/offline-payments`, t.people.ownerA, {
        method: 'CHECK',
        reference: '1001',
        amountCents,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
      }),
    ).body,
  ).offlinePayments.find((p) => p.amountCents === amountCents)!.id;
/** A card payment as Stripe's webhook leaves it: SUCCEEDED (with its event), or still PENDING. */
const cardPayment = (invoiceId: string, status: 'SUCCEEDED' | 'PENDING', tipCents = 0) =>
  t.inScope(t.ids.firmA, async (tx) => {
    const { accountId } = await tx.stripeAccount.findUniqueOrThrow({
      where: { businessId: t.ids.firmA },
    });
    const row = await tx.payment.create({
      data: {
        businessId: t.ids.firmA,
        invoiceId,
        amountCents: 5_000,
        tipCents,
        currency: 'usd',
        processorRef: `cs_test_${randomUUID().replaceAll('-', '')}`,
        accountId,
      },
    });
    if (status === 'SUCCEEDED') {
      await tx.paymentEvent.create({
        data: {
          businessId: t.ids.firmA,
          processorEventId: `evt_test_${randomUUID().replaceAll('-', '')}`,
          accountId,
          type: 'checkout.session.completed',
          paymentId: row.id,
          processedAt: new Date(),
        },
      });
      await tx.payment.update({
        where: { id: row.id },
        data: { status: 'SUCCEEDED', paidAt: new Date(), methodType: 'card' },
      });
    }
    return row.id;
  });
const receipt = (invoiceId: string, paymentId: string, who = t.people.primary, slug?: string) =>
  t.portal('get', `/${invoiceId}/receipts/${paymentId}/pdf`, who, undefined, slug);
const refused = async (res: Promise<unknown>, status: number, code: string) => {
  const r = (await res) as { status: number };
  expect([r.status, codeOf(r as never)]).toEqual([status, code]);
};
const pdfText = (key: string) => Buffer.from(t.files.objects.get(key)!).toString('latin1');

describe('GET /portal/{firmSlug}/me/invoices/{id}/receipts/{paymentId}/pdf (R09)', () => {
  it("saves a recorded payment's receipt as its own PDF, apart from the invoice", async () => {
    const invoice = await sent(t.ids.one);
    const paymentId = await recordCash(invoice.id, 30_000);
    for (const who of [t.people.primary, t.people.spouse]) {
      const link = InvoicePdfLink.parse(expectOk(await receipt(invoice.id, paymentId, who)).body);
      expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());
      // Under the firm's own reports prefix, saved as a receipt (never the invoice's file name).
      const [key, name] = link.url.replace(/^memory:/, '').split('?name=');
      expect(key).toMatch(new RegExp(`^tenant/${t.ids.firmA}/reports/receipt-[0-9a-f-]+\\.pdf$`));
      const short = paymentId.replace(/-/g, '').slice(-8).toUpperCase();
      expect(decodeURIComponent(name!)).toBe(`Receipt-${invoice.number}-${short}.pdf`);
      const doc = await PDFDocument.load(t.files.objects.get(key!)!);
      expect(doc.getTitle()).toBe(`Receipt ${short} for invoice ${invoice.number}`);
      expect(doc.getPageCount()).toBe(1);
      expect(pdfText(key!)).not.toContain('Fake bookkeeping month');
    }
    const audit = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: invoice.id, action: 'my_invoice.receipt_pdf_exported' },
        select: { metadata: true },
      }),
    );
    expect(audit).toHaveLength(2);
    expect(audit[0]!.metadata).toEqual({ paymentId });
  });

  it('gives a card payment that went through its receipt; a pending one has none', async () => {
    const invoice = await sent(t.ids.one, 20_000);
    const paid = await cardPayment(invoice.id, 'SUCCEEDED', 500);
    expectOk(await receipt(invoice.id, paid));
    const pending = await cardPayment(invoice.id, 'PENDING');
    await refused(receipt(invoice.id, pending), 404, 'NOT_FOUND');
  });

  it("is 404 for a voided payment, another invoice's, another client's or firm's; 400 for bad ids", async () => {
    const invoice = await sent(t.ids.one);
    const voided = await recordCash(invoice.id, 1_000);
    expectOk(
      await t.firm('post', `/${invoice.id}/offline-payments/${voided}/void`, t.people.ownerA, {
        reason: 'Recorded by mistake',
      }),
    );
    await refused(receipt(invoice.id, voided), 404, 'NOT_FOUND');
    const kept = await recordCash(invoice.id, 2_000);
    // The payment is this invoice's: another invoice of the same client does not reach it.
    const other = await sent(t.ids.one);
    await refused(receipt(other.id, kept), 404, 'NOT_FOUND');
    await refused(receipt(invoice.id, randomUUID()), 404, 'NOT_FOUND');
    // Another client of the firm, and another firm's client.
    await refused(receipt(invoice.id, kept, t.people.other), 404, 'NOT_FOUND');
    await refused(receipt(invoice.id, kept, t.people.clientB, t.ids.slugB), 404, 'NOT_FOUND');
    expect((await receipt(invoice.id, 'not-an-id')).status).toBe(400);
    expect(
      (await t.portal('get', `/not-an-id/receipts/${kept}/pdf`, t.people.primary)).status,
    ).toBe(400);
  });

  it("is for clients only: the firm's staff get none", async () => {
    const invoice = await sent(t.ids.one);
    const paymentId = await recordCash(invoice.id, 3_000);
    const staff = await t.portal(
      'get',
      `/${invoice.id}/receipts/${paymentId}/pdf`,
      t.people.ownerA,
    );
    expect([401, 403, 404]).toContain(staff.status);
  });
});
