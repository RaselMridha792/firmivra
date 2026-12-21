// IP-F09 (Octavia's Invoices & Payments review, Oct 27): the row menu's Add Note and Log Activity
// (an invoice's firm-only history) and Download PDF (what the client is billed, behind a
// short-lived link). Owner and Admin write; Staff read their clients' only; another firm none.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { Invoice, InvoiceHistory, InvoiceHistoryItem, InvoicePdfLink } from '@firmivra/types';
import { pdfTotals } from '../../src/payments/invoices/invoice-pdf.js';
import { codeOf, expectOk, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r56hist');
});
afterAll(async () => {
  await t.app.close();
});

const refused = async (res: Promise<unknown>, status: number, code: string) => {
  const r = (await res) as { status: number };
  expect([r.status, codeOf(r as never)]).toEqual([status, code]);
};

describe('an invoice’s history (IP-F09)', () => {
  it('keeps notes and logged activity, newest first, firm only and audited', async () => {
    const mine = await t.draft(t.ids.one, { status: 'OPEN' });
    const add = (body: object, who = t.people.ownerA) =>
      t.firm('post', `/${mine.id}/history`, who, body);
    const note = InvoiceHistoryItem.parse(
      expectOk(await add({ type: 'NOTE', body: 'Fake: client will pay Friday' }), 201).body,
    );
    expect(note).toMatchObject({
      type: 'NOTE',
      body: 'Fake: client will pay Friday',
      actor: { userId: t.people.ownerA.id },
    });
    expectOk(
      await add(
        { type: 'ACTIVITY_LOGGED', body: 'Fake: called about the invoice' },
        t.people.adminA,
      ),
      201,
    );
    await refused(add({ type: 'NOTE', body: '' }), 400, 'VALIDATION_FAILED');
    await refused(add({ type: 'SENT', body: 'x' }), 400, 'VALIDATION_FAILED');
    await refused(add({ type: 'NOTE', body: 'x'.repeat(2001) }), 400, 'VALIDATION_FAILED');
    await refused(add({ type: 'NOTE', body: 'x' }, t.people.staffA), 403, 'FORBIDDEN');

    const history = InvoiceHistory.parse(
      expectOk(await t.firm('get', `/${mine.id}/history`, t.people.ownerA)).body,
    );
    expect(history.items.map((i) => i.type)).toEqual(['ACTIVITY_LOGGED', 'NOTE']);
    // Staff read the history of their own client's invoice, not another client's.
    expect(
      InvoiceHistory.parse(
        expectOk(await t.firm('get', `/${mine.id}/history`, t.people.staffA)).body,
      ).items,
    ).toHaveLength(2);
    const theirs = await t.draft(t.ids.two, { status: 'OPEN' });
    await refused(t.firm('get', `/${theirs.id}/history`, t.people.staffA), 404, 'NOT_FOUND');
    await refused(
      t.firm('get', `/${mine.id}/history`, t.people.ownerB, undefined, t.ids.firmB),
      404,
      'NOT_FOUND',
    );
    const audit = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.findMany({ where: { entityId: mine.id }, select: { action: true } }),
    );
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['invoice.note_added', 'invoice.activity_logged']),
    );
  });
});

describe('Download PDF (IP-F09)', () => {
  it('makes a PDF of what the client is billed, behind a short-lived link', async () => {
    const inv = await t.draft(t.ids.one, {
      status: 'OPEN',
      lines: [
        { description: 'Fake tax return', unitAmountCents: 50_000 },
        { description: 'Fake “quoted” extra — line', unitAmountCents: 2_500 },
      ],
    });
    const link = InvoicePdfLink.parse(
      expectOk(await t.firm('get', `/${inv.id}/pdf`, t.people.ownerA)).body,
    );
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());
    // The file is under the firm's own reports prefix, saved under the invoice's number.
    const [key, name] = link.url.replace(/^memory:/, '').split('?name=');
    expect(key).toMatch(new RegExp(`^tenant/${t.ids.firmA}/reports/invoice-[0-9a-f-]+\\.pdf$`));
    expect(decodeURIComponent(name!)).toBe(`${inv.number}.pdf`);
    const doc = await PDFDocument.load(t.files.objects.get(key!)!);
    expect(doc.getTitle()).toBe(`Invoice ${inv.number}`);
    expect(doc.getPageCount()).toBe(1);
    // Staff: their client's invoice only.
    expectOk(await t.firm('get', `/${inv.id}/pdf`, t.people.staffA));
    // A taxed invoice (R55's IP-F03) has a Tax row, and its rows add up to the Total.
    const rate = await t.inScope(t.ids.firmA, (tx) =>
      tx.invoiceTaxRate.create({
        data: { businessId: t.ids.firmA, name: `Fake State Tax ${t.run}`, rateBps: 825 },
        select: { id: true },
      }),
    );
    const taxed = Invoice.parse(
      expectOk(
        await t.firm('post', '', t.people.ownerA, {
          clientId: t.ids.one,
          lines: [
            { description: 'Fake tax return', unitAmountCents: 10_000, taxable: true },
            { description: 'Fake advice', unitAmountCents: 5_000 },
          ],
          discountCents: 1_500,
          discountReason: 'Fake early payment courtesy applied to this invoice',
          taxRateId: rate.id,
          dueOn: nyDay(30),
        }),
      ).body,
    );
    const rows = pdfTotals(taxed);
    expect(rows.map(([label]) => label)).toEqual([
      'Subtotal',
      'Discount',
      'Tax (8.25%)',
      'Total',
      'Balance due',
    ]);
    const [subtotal, discount, tax, total] = rows.map(([, cents]) => cents);
    expect(subtotal! + discount! + tax!).toBe(total);
    expect(total).toBe(14_243);
    const taxedLink = InvoicePdfLink.parse(
      expectOk(await t.firm('get', `/${taxed.id}/pdf`, t.people.ownerA)).body,
    );
    const [taxedKey] = taxedLink.url.replace(/^memory:/, '').split('?name=');
    const taxedPdf = await PDFDocument.load(t.files.objects.get(taxedKey!)!);
    expect(taxedPdf.getPageCount()).toBe(1);
    const contents = taxedPdf.getPages().flatMap((page) => {
      const refs = page.node.Contents();
      const streams = refs instanceof PDFArray ? refs.asArray() : [refs];
      return streams.map((ref) => {
        const stream = taxedPdf.context.lookup(ref!) as PDFRawStream;
        return stream.dict.get(PDFName.of('Filter'))
          ? inflateSync(stream.contents).toString('latin1')
          : Buffer.from(stream.contents).toString('latin1');
      });
    });
    const decoded = contents.join('\n');
    const rendered = [...decoded.matchAll(/<([0-9A-F]+)> Tj/g)]
      .map((match) => Buffer.from(match[1]!, 'hex').toString('latin1'))
      .join(' ');
    expect(rendered).toContain(
      'Discount reason Fake early payment courtesy applied to this invoice',
    );
    expect(rendered.indexOf('Discount reason')).toBeGreaterThan(rendered.indexOf('Discount'));
    expect(rendered.indexOf('Discount reason')).toBeLessThan(rendered.indexOf('Tax (8.25%)'));
    const other = await t.draft(t.ids.two, { status: 'OPEN' });
    await refused(t.firm('get', `/${other.id}/pdf`, t.people.staffA), 404, 'NOT_FOUND');
  });

  it('R10: the firm’s own logo heads the PDF; without a readable one it is the name only', async () => {
    const inv = await t.draft(t.ids.one, {
      status: 'OPEN',
      lines: [{ description: 'Fake bookkeeping', unitAmountCents: 10_000 }],
    });
    const businessId = t.ids.firmA;
    const key = `tenant/${businessId}/logo/r10-${t.run}.png`;
    const before = await t.inScope(businessId, (tx) =>
      tx.businessSettings.findUnique({ where: { businessId }, select: { logoLightKey: true } }),
    );
    const setLogo = (logoLightKey: string | null) =>
      t.inScope(businessId, (tx) =>
        tx.businessSettings.upsert({
          where: { businessId },
          create: { businessId, logoLightKey },
          update: { logoLightKey },
        }),
      );
    await setLogo(key);
    try {
      t.logos.set(key, PNG);
      const withLogo = await pdfOf(inv.id);
      expect(imagesIn(withLogo)).toBeGreaterThan(0);
      expect(withLogo.getPageCount()).toBe(1);
      // The file is gone from the store: the PDF still comes, with the firm's name only.
      t.logos.delete(key);
      expect(imagesIn(await pdfOf(inv.id))).toBe(0);
      // A WebP can't be drawn in a PDF: name only, never a failed download.
      t.logos.set(key, WEBP);
      expect(imagesIn(await pdfOf(inv.id))).toBe(0);
      // A stored key outside the firm's own folder is never read.
      const foreign = `tenant/${t.ids.firmB}/logo/r10-${t.run}.png`;
      t.logos.set(foreign, PNG);
      await setLogo(foreign);
      expect(imagesIn(await pdfOf(inv.id))).toBe(0);
    } finally {
      await setLogo(before?.logoLightKey ?? null);
    }
  });
});

/** A 1x1 PNG and the first bytes of a WebP, synthetic. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');

const pdfOf = async (invoiceId: string) => {
  const link = InvoicePdfLink.parse(
    expectOk(await t.firm('get', `/${invoiceId}/pdf`, t.people.ownerA)).body,
  );
  const [key] = link.url.replace(/^memory:/, '').split('?name=');
  return PDFDocument.load(t.files.objects.get(key!)!);
};

/** How many images the PDF holds (a PNG with transparency is two: the picture and its mask). */
const imagesIn = (doc: PDFDocument) =>
  doc.context
    .enumerateIndirectObjects()
    .filter(
      ([, o]) =>
        o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
    ).length;
