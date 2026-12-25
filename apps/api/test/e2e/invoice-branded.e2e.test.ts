// Invoices Review 3 R04: one branded client-facing invoice. The firm's view, the client's portal
// view and the PDF both of them download carry the same things: the issuer's logo (unless the
// invoice's template says no logo), every line in full, the note to the client and the template's
// memo and footer. The firm's internal note reaches the firm's view only. Synthetic data only.
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { Invoice, InvoicePdfLink, MyInvoiceDetail } from '@firmivra/types';
import { expectOk, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
let logoKey = '';
const template = { withLogo: '', noLogo: '' };
beforeAll(async () => {
  t = await startInvoiceApp('r04brand');
  const businessId = t.ids.firmA;
  logoKey = `tenant/${businessId}/logo/r04-${t.run}.png`;
  t.logos.set(logoKey, PNG);
  await t.inScope(businessId, async (tx) => {
    await tx.businessSettings.update({ where: { businessId }, data: { logoLightKey: logoKey } });
    const make = (name: string, showLogo: boolean) =>
      tx.invoiceTemplate.create({
        data: { businessId, name, memo: MEMO, footer: FOOTER, showLogo },
        select: { id: true },
      });
    template.withLogo = (await make(`Branded ${t.run}`, true)).id;
    template.noLogo = (await make(`Plain ${t.run}`, false)).id;
  });
});
afterAll(async () => {
  await t.app.close();
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const LONG =
  'Monthly bookkeeping for the fake bakery: bank and card reconciliation, payroll journal entries, sales tax workpapers and the month-end close review with the owner';
const NOTE = 'Thank you for your business (fake).';
const INTERNAL = 'INTERNAL-ONLY fake note';
const MEMO = 'Fake memo printed on every invoice';
const FOOTER = 'Fake Firm LLC, a synthetic footer';

const sent = async (templateId: string | null) => {
  const invoice = Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines: [{ description: LONG, unitAmountCents: 45_000 }],
        dueOn: nyDay(30),
        paymentTerms: 'net_30',
        notesToClient: NOTE,
        internalNote: INTERNAL,
        templateId,
      }),
    ).body,
  );
  expectOk(await t.firm('post', `/${invoice.id}/send`, t.people.ownerA, {}));
  return invoice;
};

const pdfBytes = (url: string) => {
  const [key] = url.replace(/^memory:/, '').split('?name=');
  return t.files.objects.get(key!)!;
};
/** Every string the PDF draws (the standard fonts write text as hex strings). */
function pdfText(bytes: Uint8Array): string {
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
      continue;
    }
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
      out.push(Buffer.from(m[1]!, 'hex').toString('latin1'));
    }
  }
  return out.join(' ');
}
const imagesIn = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).context
    .enumerateIndirectObjects()
    .filter(
      ([, o]) =>
        o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
    ).length;

describe('the client-facing invoice (R04)', () => {
  it('is the same for the firm, the client and both PDFs, with the logo and the full text', async () => {
    const made = await sent(template.withLogo);
    const firm = Invoice.parse(expectOk(await t.firm('get', `/${made.id}`, t.people.ownerA)).body);
    const mine = MyInvoiceDetail.parse(
      expectOk(await t.portal('get', `/${made.id}`, t.people.primary)).body,
    );
    for (const view of [firm, mine]) {
      expect(view.issuer?.logoUrl).toBe(`/api/v1/portal/${t.ids.slugA}/logo?variant=light`);
      expect(view.lines.map((l) => l.description)).toEqual([LONG]);
      expect(view.notesToClient).toBe(NOTE);
      expect(view.paymentTerms).toBe('net_30');
      expect(view.memo).toBe(MEMO);
      expect(view.footer).toBe(FOOTER);
      expect(view.totalCents).toBe(45_000);
    }
    // The firm's own note: the firm's view only.
    expect(firm.internalNote).toBe(INTERNAL);
    expect(JSON.stringify(mine)).not.toContain('INTERNAL-ONLY');

    const firmPdf = pdfBytes(
      InvoicePdfLink.parse(expectOk(await t.firm('get', `/${made.id}/pdf`, t.people.ownerA)).body)
        .url,
    );
    const clientPdf = pdfBytes(
      InvoicePdfLink.parse(
        expectOk(await t.portal('get', `/${made.id}/pdf`, t.people.primary)).body,
      ).url,
    );
    for (const bytes of [firmPdf, clientPdf]) {
      const text = pdfText(bytes);
      expect(text).toContain(LONG);
      expect(text).toContain(NOTE);
      expect(text).toContain('Net 30');
      expect(text).toContain(MEMO);
      expect(text).toContain(FOOTER);
      expect(text).toContain('$450.00');
      expect(text).not.toContain('INTERNAL-ONLY');
      // The PDF is the invoice only: no link to pay is printed on it.
      expect(text).not.toMatch(/https?:\/\//);
      expect(await imagesIn(bytes)).toBeGreaterThan(0);
    }
    expect(pdfText(firmPdf)).toBe(pdfText(clientPdf));
  });

  it('prints the name alone, everywhere, for a template set to no logo', async () => {
    const made = await sent(template.noLogo);
    const firm = Invoice.parse(expectOk(await t.firm('get', `/${made.id}`, t.people.ownerA)).body);
    const mine = MyInvoiceDetail.parse(
      expectOk(await t.portal('get', `/${made.id}`, t.people.primary)).body,
    );
    expect(firm.issuer?.logoUrl).toBeNull();
    expect(mine.issuer?.logoUrl).toBeNull();
    expect(firm.template?.name).toBe(`Plain ${t.run}`);
    const bytes = pdfBytes(
      InvoicePdfLink.parse(expectOk(await t.firm('get', `/${made.id}/pdf`, t.people.ownerA)).body)
        .url,
    );
    expect(await imagesIn(bytes)).toBe(0);
    expect(pdfText(bytes)).toContain(MEMO);
  });

  it('has no memo or footer without a template, and keeps the logo', async () => {
    const made = await sent(null);
    const mine = MyInvoiceDetail.parse(
      expectOk(await t.portal('get', `/${made.id}`, t.people.primary)).body,
    );
    expect([mine.memo, mine.footer]).toEqual([null, null]);
    expect(mine.issuer?.logoUrl).toContain('/logo?variant=light');
  });

  it("never shows another client's or another firm's invoice", async () => {
    const made = await sent(template.withLogo);
    expect((await t.portal('get', `/${made.id}`, t.people.other)).status).toBe(404);
    expect(
      (await t.portal('get', `/${made.id}`, t.people.clientB, undefined, t.ids.slugB)).status,
    ).toBe(404);
    expect(
      (await t.firm('get', `/${made.id}`, t.people.ownerB, undefined, t.ids.firmB)).status,
    ).toBe(404);
  });
});
