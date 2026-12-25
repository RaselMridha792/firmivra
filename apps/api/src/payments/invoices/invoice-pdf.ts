import {
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import { type Invoice, paymentTermLabel } from '@firmivra/types';
import type { PdfLogo } from './invoice-logo.js';

// IP-F09 (Octavia, Oct 27): an invoice as a PDF, the firm's Download PDF. What the client is
// billed: the firm, the client, the number and dates, the lines and the amounts, and what is
// still to pay. Firm-only things (notes, history, the "client sees" status) are never on it.

/** The standard fonts draw WinAnsi only: anything else becomes "?" rather than failing. */
const winAnsi = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

const money = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const dayText = (d: string | null) =>
  d
    ? new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`))
    : '-';

const PAGE = { width: 612, height: 792, margin: 48 };
const NAVY = rgb(0.06, 0.13, 0.33);
const GREY = rgb(0.4, 0.42, 0.47);
const INK = rgb(0.1, 0.1, 0.12);
const RULE = rgb(0.85, 0.87, 0.9);

const STATUS: Record<Invoice['status'], string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  OPEN: 'Open',
  PAID: 'Paid',
  CANCELED: 'Canceled',
};

function fit(text: string, font: PDFFont, size: number, width: number): string {
  const t = winAnsi(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  let cut = t;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}...`, size) > width)
    cut = cut.slice(0, -1);
  return `${cut}...`;
}

/** Wrap client-visible text without losing a long word or silently clipping the invoice. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = winAnsi(text).trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (font.widthOfTextAtSize(word, size) > width) {
      if (line) lines.push(line);
      let part = '';
      for (const char of word) {
        if (part && font.widthOfTextAtSize(part + char, size) > width) {
          lines.push(part);
          part = char;
        } else part += char;
      }
      line = part;
      continue;
    }
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * The amounts at the foot of the PDF, as label, cents and bold: Subtotal, Discount, Tax (R55's
 * IP-F03 rate on the taxable lines), Total, Paid and Balance due. Subtotal - Discount + Tax is the
 * Total, as on the invoice page; the tax is worded as the client's portal words it.
 */
export function pdfTotals(
  invoice: Pick<
    Invoice,
    'subtotalCents' | 'discountCents' | 'tax' | 'totalCents' | 'amountPaidCents' | 'balanceDueCents'
  >,
): (readonly [string, number, boolean])[] {
  return [
    ['Subtotal', invoice.subtotalCents, false],
    ...(invoice.discountCents > 0 ? [['Discount', -invoice.discountCents, false] as const] : []),
    ...(invoice.tax
      ? [[`Tax (${invoice.tax.rateBps / 100}%)`, invoice.tax.cents, false] as const]
      : []),
    ['Total', invoice.totalCents, true],
    ...(invoice.amountPaidCents > 0 ? [['Paid', -invoice.amountPaidCents, false] as const] : []),
    ['Balance due', invoice.balanceDueCents, true],
  ];
}

/**
 * Invoices Review 3 R04: the text printed under the amounts, as heading and body, in the order
 * the client's invoice page shows it: Payment terms, Notes (the note to the client), then the
 * template's memo and its footer (no heading). Empty ones are left out; `internalNote` is never
 * among them.
 */
export function pdfClientText(
  invoice: Pick<Invoice, 'paymentTerms' | 'notesToClient' | 'memo' | 'footer'>,
): (readonly [string, string])[] {
  const text = (v: string | null | undefined) => v?.trim() ?? '';
  return [
    ['Payment terms', invoice.paymentTerms ? paymentTermLabel(invoice.paymentTerms) : ''] as const,
    ['Notes', text(invoice.notesToClient)] as const,
    ['', text(invoice.memo)] as const,
    ['', text(invoice.footer)] as const,
  ].filter(([, body]) => body.length > 0);
}

/** The wrapped lines of one description, for the tests: nothing of it is dropped. */
export async function pdfDescriptionLines(description: string, width = 276): Promise<string[]> {
  const doc = await PDFDocument.create();
  return wrap(description, await doc.embedFont(StandardFonts.Helvetica), 10, width);
}

/** The logo's box at the top left of the first page, in points. */
const LOGO_BOX = { width: 160, height: 48 };

/** The logo scaled to fit its box, never stretched; null when the file can't be drawn. */
async function embedLogo(doc: PDFDocument, logo: PdfLogo | null | undefined) {
  if (!logo) return null;
  let image: PDFImage;
  try {
    image =
      logo.type === 'image/png' ? await doc.embedPng(logo.bytes) : await doc.embedJpg(logo.bytes);
  } catch {
    return null; // a damaged file: the firm's name stands alone, as with no logo
  }
  const scale = Math.min(LOGO_BOX.width / image.width, LOGO_BOX.height / image.height);
  return { image, width: image.width * scale, height: image.height * scale };
}

export function pdfIssuerAddressLines(issuer: Invoice['issuer']): string[] {
  if (!issuer) return [];
  const cityLine = [issuer.city, issuer.state, issuer.postalCode]
    .filter((part) => Boolean(part?.trim()))
    .join(', ');
  const addressLine1 = issuer.addressLine1;
  const addressLine2 = issuer.addressLine2;
  const hasAddress = [addressLine1, addressLine2, cityLine].some((line) => Boolean(line?.trim()));
  return [addressLine1, addressLine2, cityLine || null, hasAddress ? issuer.country : null].filter(
    (line): line is string => Boolean(line?.trim()),
  );
}

/**
 * Client Portal Review 3 R10: the firm's logo heads the PDF, as on the client's invoice page, with
 * the firm's name under it; with no logo (or one the PDF can't draw) the name stands alone.
 */
export async function renderInvoicePdf(
  invoice: Invoice,
  firmName: string,
  logo?: PdfLogo | null,
): Promise<Uint8Array> {
  const issuer = invoice.issuer;
  const issuerName = issuer?.legalName || firmName;
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsi(`Invoice ${invoice.number}`));
  doc.setAuthor(winAnsi(issuerName));
  doc.setProducer('Firmivra');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - PAGE.margin;
  const right = PAGE.width - PAGE.margin;
  const write = (s: string, x: number, size: number, font: PDFFont, color = INK) =>
    page.drawText(s, { x, y, size, font, color });
  const writeRight = (s: string, xEnd: number, size: number, font: PDFFont, color = INK) =>
    write(s, xEnd - font.widthOfTextAtSize(s, size), size, font, color);

  const drawn = await embedLogo(doc, logo);
  // The firm's name line under a logo: 'Billed to' starts a clear gap below it, however tall the
  // logo is (the lead's Dec 13 review: a square logo put the name on top of it).
  let nameLine = y;
  if (drawn) {
    const top = y + 14;
    page.drawImage(drawn.image, {
      x: PAGE.margin,
      y: top - drawn.height,
      width: drawn.width,
      height: drawn.height,
    });
    nameLine = top - drawn.height - 12;
    page.drawText(fit(issuerName, regular, 10, 300), {
      x: PAGE.margin,
      y: nameLine,
      size: 10,
      font: regular,
      color: GREY,
    });
  } else {
    write(fit(issuerName, bold, 16, 300), PAGE.margin, 16, bold, NAVY);
  }
  writeRight('INVOICE', right, 22, bold, NAVY);
  y -= 26;
  writeRight(winAnsi(invoice.number), right, 11, bold);
  y -= 30;
  const addressLines = pdfIssuerAddressLines(issuer);
  if (addressLines.length > 0) {
    let addressY = nameLine - 14;
    for (const line of addressLines) {
      page.drawText(fit(winAnsi(line), regular, 8, 300), {
        x: PAGE.margin,
        y: addressY,
        size: 8,
        font: regular,
        color: GREY,
      });
      addressY -= 11;
    }
    y = Math.min(y, addressY - 6);
  } else {
    y = Math.min(y, nameLine - 24);
  }

  write('Billed to', PAGE.margin, 9, regular, GREY);
  const facts: [string, string][] = [
    ['Status', STATUS[invoice.status]],
    ['Issued', dayText(invoice.issuedAt)],
    ['Due', dayText(invoice.dueOn)],
  ];
  facts.forEach(([label, value], i) => {
    const yy = y - i * 14;
    page.drawText(label, { x: right - 170, y: yy, size: 9, font: regular, color: GREY });
    const v = winAnsi(value);
    page.drawText(v, {
      x: right - bold.widthOfTextAtSize(v, 10),
      y: yy,
      size: 10,
      font: bold,
      color: INK,
    });
  });
  y -= 14;
  write(fit(invoice.client.displayName, bold, 12, 300), PAGE.margin, 12, bold);
  if (invoice.service) {
    y -= 14;
    write(fit(invoice.service.title, regular, 10, 300), PAGE.margin, 10, regular, GREY);
  }
  y -= 46;

  // The lines.
  const cols = { item: PAGE.margin, qty: right - 210, unit: right - 120, amount: right };
  const header = () => {
    write('Description', cols.item, 9, bold, NAVY);
    writeRight('Qty', cols.qty + 30, 9, bold, NAVY);
    writeRight('Unit price', cols.unit + 50, 9, bold, NAVY);
    writeRight('Amount', cols.amount, 9, bold, NAVY);
    y -= 6;
    page.drawLine({
      start: { x: PAGE.margin, y },
      end: { x: right, y },
      thickness: 0.8,
      color: NAVY,
    });
    y -= 14;
  };
  header();
  for (const line of invoice.lines) {
    // Invoices Review 3 R04: the whole description, wrapped; never cut short with "...".
    const text = wrap(line.description, regular, 10, cols.qty - cols.item - 30);
    if (y - (text.length - 1) * 12 < PAGE.margin + 140) {
      page = doc.addPage([PAGE.width, PAGE.height]);
      y = PAGE.height - PAGE.margin;
      header();
    }
    for (const part of text.slice(0, -1)) {
      write(part, cols.item, 10, regular);
      y -= 12;
    }
    write(text.at(-1) ?? '', cols.item, 10, regular);
    writeRight(String(line.quantity), cols.qty + 30, 10, regular);
    writeRight(money(line.unitAmountCents), cols.unit + 50, 10, regular);
    writeRight(money(line.amountCents), cols.amount, 10, regular);
    y -= 6;
    page.drawLine({
      start: { x: PAGE.margin, y },
      end: { x: right, y },
      thickness: 0.4,
      color: RULE,
    });
    y -= 14;
  }

  // The amounts.
  y -= 6;
  const totals = pdfTotals(invoice);
  const discountReasonLines =
    invoice.discountCents > 0 && invoice.discountReason
      ? wrap(invoice.discountReason, regular, 9, 200)
      : [];
  const totalsHeight =
    totals.length * 18 +
    (discountReasonLines.length ? (discountReasonLines.length + 1) * 12 : 0) +
    (invoice.status === 'CANCELED' ? 20 : 0);
  if (y < PAGE.margin + totalsHeight) {
    page = doc.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - PAGE.margin;
  }
  for (const [label, cents, strong] of totals) {
    const font = strong ? bold : regular;
    page.drawText(label, { x: right - 200, y, size: 10, font, color: strong ? NAVY : GREY });
    writeRight(money(cents), right, strong ? 11 : 10, font);
    y -= 18;
    if (label === 'Discount' && discountReasonLines.length) {
      page.drawText('Discount reason', {
        x: right - 200,
        y,
        size: 9,
        font: bold,
        color: GREY,
      });
      y -= 12;
      for (const line of discountReasonLines) {
        page.drawText(line, { x: right - 200, y, size: 9, font: regular, color: INK });
        y -= 12;
      }
    }
  }
  if (invoice.status === 'CANCELED') {
    y -= 10;
    write('This invoice was canceled.', PAGE.margin, 10, bold, rgb(0.7, 0.1, 0.1));
    y -= 14;
  }
  // R04: what the client reads under the amounts, as on their invoice page: the terms, the note
  // to them and the template's memo and footer. The firm's internal note is never read here.
  for (const [heading, body] of pdfClientText(invoice)) {
    const lines = body.split(/\r?\n/).flatMap((p) => {
      const wrapped = wrap(p, regular, 10, right - PAGE.margin);
      return wrapped.length ? wrapped : [''];
    });
    y -= 12;
    if (y - 14 < PAGE.margin) {
      page = doc.addPage([PAGE.width, PAGE.height]);
      y = PAGE.height - PAGE.margin;
    }
    if (heading) {
      write(heading, PAGE.margin, 9, bold, NAVY);
      y -= 14;
    }
    for (const line of lines) {
      if (y < PAGE.margin) {
        page = doc.addPage([PAGE.width, PAGE.height]);
        y = PAGE.height - PAGE.margin;
      }
      write(line, PAGE.margin, 10, regular, heading ? INK : GREY);
      y -= 13;
    }
  }
  return doc.save();
}
