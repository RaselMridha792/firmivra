import { PDFDocument, type PDFFont, type PDFImage, rgb, StandardFonts } from 'pdf-lib';
import type { BusinessEntityInvoiceIdentity, MyInvoiceDetail } from '@firmivra/types';
import type { PdfLogo } from './invoice-logo.js';
import { pdfIssuerAddressLines } from './invoice-pdf.js';

// Invoices Review 3 R09 (ViaPlush, Dec 2026): "Download Receipt" for one recorded payment, apart
// from the invoice's PDF. The receipt is what the portal's receipt page shows: the firm, the
// invoice it paid, when, how, how much (with a tip and a refund when there is one) and what is
// still due. Firm-only things (notes, history, who recorded it) are never on it.

/** One payment's receipt, as the client sees it on the portal (the same rules as its page). */
export interface PortalReceipt {
  id: string;
  /** "Card", "Check", "Cash", "Bank transfer (ACH)" or "Other". */
  method: string;
  /** The card payment's time, or the day the firm received an offline payment. */
  paidOn: string;
  amountCents: number;
  tipCents: number;
  refundedCents: number;
}

const OFFLINE_METHODS: Readonly<Record<string, string>> = {
  CHECK: 'Check',
  CASH: 'Cash',
  ACH: 'Bank transfer (ACH)',
  CARD: 'Card',
  OTHER: 'Other',
};

/**
 * The receipt for one payment of the client's invoice, or null when it has none: a card payment
 * that went through (refunded or not) or a live payment the firm recorded. A pending, failed or
 * left checkout, a voided recorded payment and another invoice's payment have none.
 */
export function receiptOf(
  invoice: Pick<MyInvoiceDetail, 'payments' | 'offlinePayments'>,
  paymentId: string,
): PortalReceipt | null {
  const id = paymentId.toLowerCase();
  const card = invoice.payments.find(
    (p) => p.id === id && (p.status === 'SUCCEEDED' || p.status === 'REFUNDED'),
  );
  if (card) {
    return {
      id: card.id,
      method: card.method === 'ACH' ? 'Bank transfer (ACH)' : 'Card',
      paidOn: card.paidAt ?? card.createdAt,
      amountCents: card.amountCents,
      tipCents: card.tipCents,
      refundedCents: card.refundedCents,
    };
  }
  const offline = invoice.offlinePayments.find((p) => p.id === id);
  return offline
    ? {
        id: offline.id,
        method: OFFLINE_METHODS[offline.method] ?? 'Other',
        paidOn: offline.receivedOn,
        amountCents: offline.amountCents,
        tipCents: 0,
        refundedCents: 0,
      }
    : null;
}

/** "Receipt for payment 1A2B3C4D": the payment's id, short, as the receipt page says it. */
export const receiptNumber = (paymentId: string) =>
  paymentId.replace(/-/g, '').slice(-8).toUpperCase();

/** The file name the receipt is saved under: `Receipt-INV-1004-1A2B3C4D.pdf`. */
export const receiptFileName = (invoiceNumber: string, paymentId: string) =>
  `Receipt-${invoiceNumber.replace(/[^A-Za-z0-9-]+/g, '-')}-${receiptNumber(paymentId)}.pdf`;

const money = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/**
 * A day as the portal shows it. A card payment's time is read in the firm's time zone; a recorded
 * payment's day ("2026-12-01") is that day.
 */
export function receiptDay(when: string, timeZone: string): string {
  const dateOnly = when.length === 10;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: dateOnly ? 'UTC' : timeZone,
  }).format(new Date(dateOnly ? `${when}T00:00:00Z` : when));
}

/**
 * The receipt's rows, label and value, in the receipt page's order: the invoice and its service,
 * the day and the method, the amount (and a tip with what was charged in all, a refund), then the
 * invoice's total and what is due on it now.
 */
export function receiptRows(
  invoice: Pick<MyInvoiceDetail, 'number' | 'title' | 'totalCents' | 'balanceDueCents'>,
  receipt: PortalReceipt,
  timeZone: string,
): [string, string][] {
  return [
    ['Invoice', invoice.number],
    ['Service', invoice.title],
    ['Paid on', receiptDay(receipt.paidOn, timeZone)],
    ['Payment method', receipt.method],
    ['Amount paid', money(receipt.amountCents)],
    ...(receipt.tipCents > 0
      ? ([
          ['Tip', money(receipt.tipCents)],
          ['Total charged', money(receipt.amountCents + receipt.tipCents)],
        ] as [string, string][])
      : []),
    ...(receipt.refundedCents > 0
      ? ([['Refunded', money(receipt.refundedCents)]] as [string, string][])
      : []),
    ['Invoice total', money(invoice.totalCents)],
    ['Balance due now', money(invoice.balanceDueCents)],
  ];
}

/** The standard fonts draw WinAnsi only: anything else becomes "?" rather than failing. */
const winAnsi = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

function fit(text: string, font: PDFFont, size: number, width: number): string {
  const t = winAnsi(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  let cut = t;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}...`, size) > width)
    cut = cut.slice(0, -1);
  return `${cut}...`;
}

const PAGE = { width: 612, height: 792, margin: 48 };
const NAVY = rgb(0.06, 0.13, 0.33);
const GREY = rgb(0.4, 0.42, 0.47);
const INK = rgb(0.1, 0.1, 0.12);
const RULE = rgb(0.85, 0.87, 0.9);
const LOGO_BOX = { width: 160, height: 48 };

async function embedLogo(doc: PDFDocument, logo: PdfLogo | null) {
  if (!logo) return null;
  let image: PDFImage;
  try {
    image =
      logo.type === 'image/png' ? await doc.embedPng(logo.bytes) : await doc.embedJpg(logo.bytes);
  } catch {
    return null; // a damaged file: the firm's name stands alone, as on the invoice PDF
  }
  const scale = Math.min(LOGO_BOX.width / image.width, LOGO_BOX.height / image.height);
  return { image, width: image.width * scale, height: image.height * scale };
}

/**
 * R09: the receipt as a one-page PDF, headed by the firm's logo (R04's branded rule: the same logo
 * as the invoice PDF) with its name and address, then "PAYMENT RECEIPT", the client and the rows.
 */
export async function renderReceiptPdf(input: {
  invoice: Pick<MyInvoiceDetail, 'number' | 'title' | 'totalCents' | 'balanceDueCents'>;
  receipt: PortalReceipt;
  clientName: string;
  firmName: string;
  issuer: BusinessEntityInvoiceIdentity | null;
  timeZone: string;
  logo: PdfLogo | null;
}): Promise<Uint8Array> {
  const { invoice, receipt, issuer } = input;
  const issuerName = issuer?.legalName || input.firmName;
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsi(`Receipt ${receiptNumber(receipt.id)} for invoice ${invoice.number}`));
  doc.setAuthor(winAnsi(issuerName));
  doc.setProducer('Firmivra');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([PAGE.width, PAGE.height]);
  const right = PAGE.width - PAGE.margin;
  let y = PAGE.height - PAGE.margin;
  const write = (s: string, x: number, size: number, font: PDFFont, color = INK) =>
    page.drawText(s, { x, y, size, font, color });
  const writeRight = (s: string, size: number, font: PDFFont, color = INK) =>
    write(s, right - font.widthOfTextAtSize(s, size), size, font, color);

  const drawn = await embedLogo(doc, input.logo);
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
  writeRight('PAYMENT RECEIPT', 20, bold, NAVY);
  y -= 24;
  writeRight(`Receipt for payment ${receiptNumber(receipt.id)}`, 10, regular, GREY);
  let addressY = nameLine - 14;
  for (const line of pdfIssuerAddressLines(issuer)) {
    page.drawText(fit(line, regular, 8, 300), {
      x: PAGE.margin,
      y: addressY,
      size: 8,
      font: regular,
      color: GREY,
    });
    addressY -= 11;
  }
  y = Math.min(y - 30, addressY - 10);

  write('Received from', PAGE.margin, 9, regular, GREY);
  y -= 15;
  write(fit(input.clientName, bold, 12, 300), PAGE.margin, 12, bold);
  y -= 34;

  for (const [label, value] of receiptRows(invoice, receipt, input.timeZone)) {
    const strong = label === 'Amount paid' || label === 'Total charged';
    page.drawText(label, { x: PAGE.margin, y, size: 10, font: regular, color: GREY });
    const font = strong ? bold : regular;
    const v = fit(value, font, strong ? 12 : 10, right - PAGE.margin - 160);
    writeRight(v, strong ? 12 : 10, font, strong ? NAVY : INK);
    y -= 8;
    page.drawLine({
      start: { x: PAGE.margin, y },
      end: { x: right, y },
      thickness: 0.4,
      color: RULE,
    });
    y -= 16;
  }
  y -= 10;
  write('Thank you for your payment.', PAGE.margin, 11, bold, NAVY);
  return doc.save();
}
