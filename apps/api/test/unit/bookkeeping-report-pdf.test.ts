// Review 3 (RP02): a report version as a PDF statement and as the Excel table. Long text wraps
// instead of being cut, and only the columns a report fills are drawn. Synthetic data only.
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { BookkeepingReportFigures } from '@firmivra/types';
import { figuresTable } from '../../src/bookkeeping/bookkeeping-report-versions.service.js';
import {
  reportPdf,
  totalColumn,
  usedValueColumns,
  wrap,
} from '../../src/bookkeeping/report-pdf.js';

const context = {
  client: 'Fake Holdings LLC',
  period: '2026-09-01 to 2026-09-30',
  basis: 'Cash (accrual was chosen; Firmivra figures are cash basis)',
  source: "This client's Firmivra ledger (synced or entered transactions)",
};
const profitLoss = {
  type: 'PROFIT_LOSS',
  basis: 'CASH',
  basisNote: null,
  notes: ['Fake: 2 uncategorized transactions are left out until they are categorized.'],
  sections: [
    { title: 'Income', rows: [{ label: 'Fake Sales', amountCents: 120_000 }], totalCents: 120_000 },
    { title: 'Expenses', rows: [{ label: 'Fake Rent', amountCents: 30_000 }], totalCents: 30_000 },
  ],
  totals: { incomeCents: 120_000, expensesCents: 30_000, netIncomeCents: 90_000 },
  lineCount: 2,
} as unknown as BookkeepingReportFigures;
const trialBalance = {
  type: 'TRIAL_BALANCE',
  basis: 'CASH',
  basisNote: null,
  notes: [],
  sections: [
    {
      title: 'Accounts',
      rows: Array.from({ length: 80 }, (_, i) =>
        i % 2
          ? { label: `Fake account ${i}`, debitCents: 100 }
          : { label: `Fake account ${i}`, creditCents: 100 },
      ),
      totalCents: 0,
    },
  ],
  totals: { debitsCents: 4_000, creditsCents: 4_000 },
  lineCount: 80,
} as unknown as BookkeepingReportFigures;
const info = {
  name: 'Profit & Loss',
  context,
  version: 2,
  generatedAt: new Date('2026-12-21T09:00:00Z'),
  timezone: 'America/New_York',
};

/** Every string the PDF draws (the standard fonts write text as hex strings). */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes);
  const out: string[] = [];
  for (let at = raw.indexOf('stream\n'); at !== -1;) {
    const end = raw.indexOf('endstream', at);
    try {
      const body = inflateSync(raw.subarray(at + 7, end)).toString('latin1');
      for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g))
        out.push(Buffer.from(m[1]!, 'hex').toString('latin1'));
    } catch {
      // A font stream.
    }
    at = raw.indexOf('stream\n', end + 9);
  }
  return out.join('\n');
}

describe('wrap', () => {
  it('keeps every word, splitting long text into lines that fit', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const lines = wrap(context.source, font, 9, 120);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(font.widthOfTextAtSize(l, 9)).toBeLessThanOrEqual(120);
    expect(lines.join(' ')).toBe(context.source);
    // A word longer than the line is split, never dropped.
    expect(wrap('x'.repeat(200), font, 9, 60).join('')).toBe('x'.repeat(200));
    expect(wrap('', font, 9, 60)).toEqual(['']);
  });
});

describe('columns', () => {
  it('are only the ones a report fills, with debit and credit totals under their own', () => {
    expect(usedValueColumns(profitLoss)).toEqual(['amountCents']);
    expect(usedValueColumns(trialBalance)).toEqual(['debitCents', 'creditCents']);
    expect([
      totalColumn('debitsCents'),
      totalColumn('creditsCents'),
      totalColumn('openCount'),
    ]).toEqual(['debitCents', 'creditCents', 'count']);
    expect(figuresTable(profitLoss, context).columns.map((c) => c.key)).toEqual([
      'section',
      'line',
      'amount',
    ]);
    const tb = figuresTable(trialBalance, context);
    expect(tb.columns.map((c) => c.key)).toEqual(['section', 'line', 'debit', 'credit']);
    expect(tb.all.slice(-2).map((r) => r.cells)).toEqual([
      { section: 'Total', line: 'Debits', debit: 4_000, credit: null, amount: null, count: null },
      { section: 'Total', line: 'Credits', debit: null, credit: 4_000, amount: null, count: null },
    ]);
  });

  it('leave nothing but the text when nothing is recorded (no zero totals)', () => {
    const empty = { ...profitLoss, sections: [], lineCount: 0 } as BookkeepingReportFigures;
    expect(usedValueColumns(empty)).toEqual([]);
    const t = figuresTable(empty, context);
    expect(t.columns.map((c) => c.key)).toEqual(['section', 'line']);
    expect(t.all.some((r) => r.cells['section'] === 'Total')).toBe(false);
  });
});

describe('reportPdf', () => {
  it('is a titled PDF statement of one page for a short report', async () => {
    const doc = await PDFDocument.load(await reportPdf(profitLoss, info));
    expect(doc.getTitle()).toBe('Fake Holdings LLC - Profit & Loss');
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });

  it("prints the day it was generated in the firm's time zone", async () => {
    // 8 PM on December 21 in New York.
    const evening = { ...info, generatedAt: new Date('2026-12-22T01:00:00Z') };
    expect(pdfText(await reportPdf(profitLoss, evening))).toContain('generated 2026-12-21');
  });

  it('runs over as many pages as the lines need', async () => {
    const doc = await PDFDocument.load(
      await reportPdf(trialBalance, { ...info, name: 'Trial Balance' }),
    );
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });
});
