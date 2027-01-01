// Client Portal Review 3 R10: the portal's Download PDF (GET /portal/{firmSlug}/me/invoices/{id}/pdf).
// The firm's IP-F09 PDF of what the client is billed, behind a short-lived link, for one of the
// client's own sent invoices only: a draft, another client's or another firm's is 404. Synthetic
// data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { Invoice, InvoicePdfLink } from '@firmivra/types';
import { codeOf, expectOk, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r10pdf');
});
afterAll(async () => {
  await t.app.close();
});

const create = async (clientId: string) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId,
        lines: [{ description: 'Fake tax return', unitAmountCents: 30_000 }],
        dueOn: nyDay(30),
      }),
    ).body,
  );
const sent = async (clientId: string) => {
  const invoice = await create(clientId);
  expectOk(await t.firm('post', `/${invoice.id}/send`, t.people.ownerA, {}));
  return invoice;
};
const refused = async (res: Promise<unknown>, status: number, code: string) => {
  const r = (await res) as { status: number };
  expect([r.status, codeOf(r as never)]).toEqual([status, code]);
};

describe('GET /portal/{firmSlug}/me/invoices/{id}/pdf (R10)', () => {
  it("saves the client's own sent invoice as the firm's PDF, behind a short-lived link", async () => {
    const invoice = await sent(t.ids.one);
    for (const who of [t.people.primary, t.people.spouse]) {
      const link = InvoicePdfLink.parse(
        expectOk(await t.portal('get', `/${invoice.id}/pdf`, who)).body,
      );
      expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());
      // Under the firm's own reports prefix, saved under the invoice's number.
      const [key, name] = link.url.replace(/^memory:/, '').split('?name=');
      expect(key).toMatch(new RegExp(`^tenant/${t.ids.firmA}/reports/invoice-[0-9a-f-]+\\.pdf$`));
      expect(decodeURIComponent(name!)).toBe(`${invoice.number}.pdf`);
      const doc = await PDFDocument.load(t.files.objects.get(key!)!);
      expect(doc.getTitle()).toBe(`Invoice ${invoice.number}`);
      expect(doc.getPageCount()).toBe(1);
    }
    const audit = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: invoice.id, action: 'my_invoice.pdf_exported' },
        select: { action: true },
      }),
    );
    expect(audit).toHaveLength(2);
  });

  it("is 404 for a draft, another client's invoice and another firm's, 400 for a bad id", async () => {
    const draft = await create(t.ids.one);
    await refused(t.portal('get', `/${draft.id}/pdf`, t.people.primary), 404, 'NOT_FOUND');
    const theirs = await sent(t.ids.two);
    await refused(t.portal('get', `/${theirs.id}/pdf`, t.people.primary), 404, 'NOT_FOUND');
    const mine = await sent(t.ids.one);
    await refused(t.portal('get', `/${mine.id}/pdf`, t.people.other), 404, 'NOT_FOUND');
    await refused(
      t.portal('get', `/${mine.id}/pdf`, t.people.clientB, undefined, t.ids.slugB),
      404,
      'NOT_FOUND',
    );
    const bad = await t.portal('get', '/not-an-id/pdf', t.people.primary);
    expect(bad.status).toBe(400);
  });
});
