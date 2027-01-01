// Bookkeeping Review 3 (Flow-N12): reading a statement PDF's text, turning its lines into a
// proposal, and comparing the proposal with the ledger. Synthetic statements only.
import { describe, expect, it } from 'vitest';
import {
  matchLines,
  parseStatement,
  type ParsedLine,
} from '../../src/bookkeeping/statement-parse.js';
import {
  STATEMENT_LIMITS,
  linesOf,
  readStatementText,
  type StatementTextLine,
} from '../../src/bookkeeping/statement-text.js';
import { BANK_STATEMENT, scannedPdf, statementPdf, type PdfLine } from '../statement-pdf.js';

/** Printed lines as the reader gives them, one cell per [x, text], about 5 points a character. */
const printed = (lines: readonly PdfLine[], page = 1): StatementTextLine[] =>
  lines.map((cells) => ({
    page,
    cells: cells.map(([x, text]) => ({ text, x, w: text.length * 5 })),
  }));

const brief = (l: ParsedLine) => [l.date, l.description, l.effectCents, l.signKnown];

describe('linesOf', () => {
  it('groups text items into lines top to bottom, cells left to right, and drops blanks', () => {
    const lines = linesOf(2, [
      { str: '13,000.00', x: 470, y: 630.4, w: 44 },
      { str: '01/05', x: 50, y: 630, w: 25 },
      { str: ' ', x: 75, y: 630, w: 45 },
      { str: 'Fake  Deposit', x: 110, y: 631, w: 60 },
      { str: 'Fake Bank of Example', x: 50, y: 740, w: 100 },
    ]);
    expect(lines.map((l) => [l.page, l.cells.map((c) => c.text)])).toEqual([
      [2, ['Fake Bank of Example']],
      [2, ['01/05', 'Fake Deposit', '13,000.00']],
    ]);
  });
});

describe('parseStatement', () => {
  it('reads the period, the balances and each line with its sign from the running balance', () => {
    const p = parseStatement(printed(BANK_STATEMENT), 'BANK', '2040-01-31');
    expect(p.statementStart?.value).toBe('2040-01-01');
    expect(p.statementEnd?.value).toBe('2040-01-31');
    expect(p.statementEnd?.source).toEqual({
      page: 1,
      text: 'Statement Period: 01/01/2040 - 01/31/2040',
    });
    expect(p.beginningBalance?.cents).toBe(1_000_000);
    expect(p.endingBalance).toEqual({
      cents: 1_234_567,
      source: { page: 1, text: 'Ending Balance $12,345.67' },
    });
    expect(p.lines.map(brief)).toEqual([
      ['2040-01-05', 'Fake Deposit Payroll', 300_000, true],
      ['2040-01-12', 'Fake Rent Payment', -50_000, true],
      ['2040-01-20', 'Fake Office Supplies', -15_433, true],
    ]);
    expect(p.lines[1]!.source).toEqual({
      page: 1,
      text: '01/12 Fake Rent Payment 500.00 12,500.00',
    });
  });

  it('takes the sign from Deposits and Withdrawals columns, a minus, brackets or CR/DR', () => {
    const p = parseStatement(
      printed([
        [[50, 'Statement period January 1, 2040 through January 31, 2040']],
        [
          [50, 'Date'],
          [110, 'Description'],
          [330, 'Withdrawals'],
          [420, 'Deposits'],
        ],
        [
          [50, '01/03'],
          [110, 'Fake Coffee Supplier'],
          [330, '45.10'],
        ],
        [
          [50, '01/04'],
          [110, 'Fake Customer Payment'],
          [420, '1,200.00'],
        ],
        [[50, '01/06 Fake Bank Fee (12.00)']],
        [[50, '01/07 Fake Card Refund 30.00 CR']],
        [[50, '01/08 Fake Wire Out -2,000.00']],
      ]),
      'BANK',
      '2040-01-31',
    );
    expect([p.statementStart?.value, p.statementEnd?.value]).toEqual(['2040-01-01', '2040-01-31']);
    expect(p.lines.map(brief)).toEqual([
      ['2040-01-03', 'Fake Coffee Supplier', -4_510, true],
      ['2040-01-04', 'Fake Customer Payment', 120_000, true],
      ['2040-01-06', 'Fake Bank Fee', -1_200, true],
      ['2040-01-07', 'Fake Card Refund', 3_000, true],
      ['2040-01-08', 'Fake Wire Out', -200_000, true],
    ]);
  });

  it('counts a card the other way round: a purchase adds to what is owed, a payment takes away', () => {
    const p = parseStatement(
      printed([
        [[50, 'Billing Period: 12/15/2040 - 01/14/2041']],
        [
          [50, 'Previous Balance'],
          [450, '$800.00'],
        ],
        [
          [50, 'New Balance'],
          [450, '$1,050.00'],
        ],
        [[50, 'Payments and Credits']],
        [[50, '12/20 Fake Payment Thank You 300.00']],
        [[50, 'Purchases']],
        [[50, '12/28 Fake Hardware Store 250.00']],
        [[50, '01/03 Fake Fuel Station 300.00']],
      ]),
      'CREDIT_CARD',
      '2041-01-14',
    );
    expect(p.beginningBalance?.cents).toBe(80_000);
    expect(p.endingBalance?.cents).toBe(105_000);
    // December lines take the year before the statement's end.
    expect(p.lines.map(brief)).toEqual([
      ['2040-12-20', 'Fake Payment Thank You', -30_000, true],
      ['2040-12-28', 'Fake Hardware Store', 25_000, true],
      ['2041-01-03', 'Fake Fuel Station', 30_000, true],
    ]);
  });

  it('marks a line whose sign the statement does not show, and skips totals and daily balances', () => {
    const p = parseStatement(
      printed([
        [[50, 'Account Summary']],
        [[50, '01/09 Fake Mystery Line 75.00']],
        [[50, '01/10 Total deposits 75.00']],
        [[50, 'Daily Ending Balance']],
        [[50, '01/09 Fake Daily 9,925.00']],
      ]),
      'BANK',
      '2040-01-31',
    );
    // No period printed: the year comes from the reconciliation's statement end.
    expect(p.statementStart).toBeNull();
    expect(p.lines.map(brief)).toEqual([['2040-01-09', 'Fake Mystery Line', -7_500, false]]);
  });

  it('finds nothing in text that is not a statement', () => {
    const p = parseStatement(
      printed([[[50, 'Fake letter about nothing in particular']]]),
      'BANK',
      '2040-01-31',
    );
    expect(p).toEqual({
      statementStart: null,
      statementEnd: null,
      beginningBalance: null,
      endingBalance: null,
      lines: [],
    });
  });
});

describe('matchLines', () => {
  const line = (date: string, effectCents: number, signKnown = true): ParsedLine => ({
    date,
    description: 'Fake line',
    effectCents,
    signKnown,
    source: { page: 1, text: 'Fake line' },
  });
  const ledger = (id: string, date: string, effectCents: number, cleared = false) => ({
    id,
    date,
    description: `Fake ${id}`,
    effectCents,
    cleared,
  });

  it('matches the same effect within 3 days, closest first, each ledger line once', () => {
    const range = { start: '2040-01-01', end: '2040-01-31' };
    const result = matchLines(
      [line('2040-01-05', 300_000), line('2040-01-12', -50_000), line('2040-01-20', -9_999)],
      [
        ledger('far', '2040-01-01', 300_000),
        ledger('near', '2040-01-06', 300_000, true),
        ledger('rent', '2040-01-14', -50_000),
        ledger('wrong-sign', '2040-01-20', 9_999),
        ledger('outside', '2040-02-02', -1_000),
      ],
      range,
    );
    expect(result.lines.map((l) => [l.transactionId, l.cleared])).toEqual([
      ['near', true],
      ['rent', false],
      [null, false],
    ]);
    expect(result.ledgerOnly.map((t) => t.id)).toEqual(['far', 'wrong-sign']);
  });

  it('matches an unsigned line on the amount and takes the ledger sign', () => {
    const result = matchLines(
      [line('2040-01-09', -7_500, false)],
      [ledger('refund', '2040-01-10', 7_500)],
      { start: '2040-01-01', end: '2040-01-31' },
    );
    expect(result.lines[0]).toMatchObject({ transactionId: 'refund', effectCents: 7_500 });
    expect(result.ledgerOnly).toEqual([]);
  });
});

describe('readStatementText', () => {
  it('reads a text PDF page by page', async () => {
    const bytes = await statementPdf(BANK_STATEMENT, { pageBreaks: [5] });
    const text = await readStatementText(bytes);
    expect(text.kind).toBe('TEXT');
    if (text.kind !== 'TEXT') return;
    expect(text.pages).toBe(2);
    expect(text.lines.find((l) => l.cells[0]?.text === '01/12')).toMatchObject({ page: 2 });
    const p = parseStatement(text.lines, 'BANK', '2040-01-31');
    expect(p.lines.map((l) => l.effectCents)).toEqual([300_000, -50_000, -15_433]);
    expect(p.endingBalance?.cents).toBe(1_234_567);
  });

  it('finds no text in a scan, refuses more than 50 pages, and calls a damaged file unreadable', async () => {
    const scan = await readStatementText(await scannedPdf());
    expect(scan).toMatchObject({ kind: 'TEXT', pages: 1, characters: 0, lines: [] });
    const long = await readStatementText(
      await statementPdf(BANK_STATEMENT, { pages: STATEMENT_LIMITS.maxPages + 1 }),
    );
    expect(long).toEqual({ kind: 'TOO_LARGE', pages: 51 });
    const broken = new TextEncoder().encode('%PDF-1.7\nnot really a pdf at all');
    expect(await readStatementText(broken)).toEqual({ kind: 'UNREADABLE' });
  });
});
