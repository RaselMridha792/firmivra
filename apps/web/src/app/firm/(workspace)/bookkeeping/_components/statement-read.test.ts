import type { BookkeepingStatementRead } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  checkText,
  figureRows,
  figuresBody,
  isCleared,
  lineCounts,
  toClear,
} from './statement-read';

// Bookkeeping Review 3 (Flow-N12): the Statement Check's figures, buttons and counts.
const src = (text: string) => ({ page: 1, text });
const read = (over: Partial<BookkeepingStatementRead> = {}): BookkeepingStatementRead => ({
  reconciliationId: '0199c0f0-b700-7000-8000-000000000001',
  documentId: '0199c0f0-b800-7000-8000-000000000001',
  fileName: 'Fake statement.pdf',
  outcome: 'READ',
  pages: 1,
  statementStart: { value: '2040-01-01', source: src('Statement Period: 01/01/2040 - 01/31/2040') },
  statementEnd: { value: '2040-01-31', source: src('Statement Period: 01/01/2040 - 01/31/2040') },
  beginningBalance: { cents: 1_000_000, source: src('Beginning Balance $10,000.00') },
  endingBalance: { cents: 1_234_567, source: src('Ending Balance $12,345.67') },
  lines: [
    {
      date: '2040-01-05',
      description: 'Fake Deposit',
      effectCents: 300_000,
      signKnown: true,
      source: src('01/05 Fake Deposit 3,000.00'),
      transactionId: 'a',
      cleared: true,
    },
    {
      date: '2040-01-12',
      description: 'Fake Rent',
      effectCents: -50_000,
      signKnown: true,
      source: src('01/12 Fake Rent 500.00'),
      transactionId: 'b',
      cleared: false,
    },
    {
      date: '2040-01-20',
      description: 'Fake Supplies',
      effectCents: -15_433,
      signKnown: false,
      source: src('01/20 Fake Supplies 154.33'),
      transactionId: null,
      cleared: false,
    },
  ],
  linesTruncated: false,
  linesCheck: { linesTotalCents: 234_567, expectedCents: 234_567, addsUp: true },
  fromLedger: true,
  ledgerOnly: [],
  ...over,
});
const recon = {
  statementStart: '2040-01-01',
  statementEnd: '2040-01-31',
  beginningBalanceCents: 0,
  endingBalanceCents: 1_234_567,
};

describe('figureRows and figuresBody', () => {
  it('shows each figure next to the reconciliation and sends only the ones that differ', () => {
    const rows = figureRows(read(), recon);
    expect(rows.map((r) => [r.label, r.found?.value ?? null, r.current, r.differs])).toEqual([
      ['Starts', '2040-01-01', '2040-01-01', false],
      ['Ends', '2040-01-31', '2040-01-31', false],
      ['Beginning balance', 1_000_000, 0, true],
      ['Ending balance', 1_234_567, 1_234_567, false],
    ]);
    expect(figuresBody(rows)).toEqual({ beginningBalanceCents: 1_000_000 });
  });

  it('sends nothing when the figures already match, when none are found, or when it would end before it starts', () => {
    const same = { ...recon, beginningBalanceCents: 1_000_000 };
    expect(figuresBody(figureRows(read(), same))).toBeNull();
    const none = read({
      statementStart: null,
      statementEnd: null,
      beginningBalance: null,
      endingBalance: null,
    });
    const rows = figureRows(none, recon);
    expect(rows.every((r) => !r.found && !r.differs)).toBe(true);
    expect(figuresBody(rows)).toBeNull();
    const backwards = read({ statementStart: { value: '2040-03-01', source: src('x') } });
    expect(figuresBody(figureRows(backwards, recon))).toBeNull();
  });
});

describe('lines', () => {
  it('counts what was read and clears only matched lines not cleared yet', () => {
    expect(lineCounts(read())).toEqual({
      read: 3,
      matched: 2,
      missing: 1,
      ledgerOnly: 0,
      unsure: 1,
    });
    expect(toClear(read())).toEqual(['b']);
    // The screen's lines as they are now win over the read.
    expect(toClear(read(), new Set(['b']))).toEqual(['a']);
    expect(isCleared(read().lines[0]!, new Set())).toBe(false);
    expect(isCleared(read().lines[2]!, new Set(['a', 'b']))).toBe(false);
    // Without a ledger nothing is missing from it.
    expect(lineCounts(read({ fromLedger: false })).missing).toBe(0);
  });

  it('says whether the lines add up to the balances', () => {
    const money = (c: number) => `$${(c / 100).toFixed(2)}`;
    expect(checkText(read(), money)?.tone).toBe('success');
    expect(
      checkText(
        read({ linesCheck: { linesTotalCents: 200_000, expectedCents: 234_567, addsUp: false } }),
        money,
      ),
    ).toEqual({
      tone: 'warning',
      text: 'The lines read come to $2000.00, but the balances differ by $2345.67. Some lines may be missing or read wrongly: check them against the statement.',
    });
    expect(checkText(read({ linesCheck: null }), money)).toBeNull();
  });
});
