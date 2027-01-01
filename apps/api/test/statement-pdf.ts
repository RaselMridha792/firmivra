// Flow-N12 tests: a synthetic statement PDF with real text, built with pdf-lib. Each line is its
// cells as [x, text]; lines run down the page from the top, and `pageBreaks` starts new pages.
// Synthetic data only: fake banks, fake payees.
import { PDFDocument, StandardFonts } from 'pdf-lib';

export type PdfLine = readonly (readonly [number, string])[];

export async function statementPdf(
  lines: readonly PdfLine[],
  options: { pageBreaks?: readonly number[]; pages?: number } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let page = doc.addPage([612, 792]);
  let y = 750;
  lines.forEach((line, i) => {
    if (options.pageBreaks?.includes(i)) {
      page = doc.addPage([612, 792]);
      y = 750;
    }
    for (const [x, text] of line) page.drawText(text, { x, y, size: 9, font });
    y -= 16;
  });
  // Blank pages after, to reach a page count.
  while (doc.getPageCount() < (options.pages ?? 0)) doc.addPage([612, 792]);
  return doc.save();
}

/** A PDF with pages and no text at all: what a scanned statement looks like to a reader. */
export async function scannedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 50, y: 600, width: 400, height: 120 });
  return doc.save();
}

/** Fake Bank of Example, January 2040: $10,000.00 to $12,345.67 over three lines. */
export const BANK_STATEMENT: readonly PdfLine[] = [
  [[50, 'Fake Bank of Example']],
  [[50, 'Business Checking Account ending 9876']],
  [[50, 'Statement Period: 01/01/2040 - 01/31/2040']],
  [
    [50, 'Beginning Balance'],
    [450, '$10,000.00'],
  ],
  [
    [50, 'Ending Balance'],
    [450, '$12,345.67'],
  ],
  [
    [50, 'Date'],
    [110, 'Description'],
    [380, 'Amount'],
    [470, 'Balance'],
  ],
  [
    [50, '01/05'],
    [110, 'Fake Deposit Payroll'],
    [380, '3,000.00'],
    [470, '13,000.00'],
  ],
  [
    [50, '01/12'],
    [110, 'Fake Rent Payment'],
    [380, '500.00'],
    [470, '12,500.00'],
  ],
  [
    [50, '01/20'],
    [110, 'Fake Office Supplies'],
    [380, '154.33'],
    [470, '12,345.67'],
  ],
];
