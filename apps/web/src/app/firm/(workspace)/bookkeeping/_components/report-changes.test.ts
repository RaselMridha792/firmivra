import type { BookkeepingReportFigures } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { figureChanges, rowCents } from './report-changes';

const figures = (sections: BookkeepingReportFigures['sections']): BookkeepingReportFigures => ({
  type: 'PROFIT_LOSS',
  basis: 'CASH',
  basisNote: null,
  notes: [],
  sections,
  totals: {},
  lineCount: 0,
  source: 'LEDGER',
});

describe('figureChanges (Bookkeeping Review 3, Flow-N11 Refresh)', () => {
  it('lists the rows whose amount or count moved, and the rows added and removed', () => {
    const before = figures([
      {
        title: 'Expenses',
        rows: [
          { label: 'Rent', amountCents: 150_000, count: 1 },
          { label: 'Supplies', amountCents: 8_000, count: 2 },
          { label: 'Travel', amountCents: 3_000, count: 1 },
        ],
        totalCents: 161_000,
      },
    ]);
    const after = figures([
      {
        title: 'Expenses',
        rows: [
          { label: 'Rent', amountCents: 150_000, count: 1 },
          { label: 'Supplies', amountCents: 9_500, count: 3 },
          { label: 'Meals', amountCents: 2_000, count: 1 },
        ],
        totalCents: 161_500,
      },
    ]);
    expect(figureChanges(before, after)).toEqual([
      {
        section: 'Expenses',
        label: 'Supplies',
        kind: 'CHANGED',
        beforeCents: 8_000,
        afterCents: 9_500,
        beforeCount: 2,
        afterCount: 3,
      },
      { section: 'Expenses', label: 'Meals', kind: 'ADDED', afterCents: 2_000, afterCount: 1 },
      { section: 'Expenses', label: 'Travel', kind: 'REMOVED', beforeCents: 3_000, beforeCount: 1 },
    ]);
  });

  it('says nothing changed for the same figures', () => {
    const f = figures([
      { title: 'Income', rows: [{ label: 'Sales', amountCents: 10 }], totalCents: 10 },
    ]);
    expect(figureChanges(f, structuredClone(f))).toEqual([]);
  });

  it('keeps a repeated label in its place, and reads a debit and credit row as one figure', () => {
    const before = figures([
      {
        title: 'Lines',
        rows: [
          { label: 'Fake Rent', debitCents: 500 },
          { label: 'Fake Rent', debitCents: 700 },
        ],
        totalCents: 1_200,
      },
    ]);
    const after = figures([
      {
        title: 'Lines',
        rows: [
          { label: 'Fake Rent', debitCents: 500 },
          { label: 'Fake Rent', creditCents: 700 },
        ],
        totalCents: -200,
      },
    ]);
    expect(figureChanges(before, after)).toEqual([
      {
        section: 'Lines',
        label: 'Fake Rent',
        kind: 'CHANGED',
        beforeCents: 700,
        afterCents: -700,
      },
    ]);
    expect(rowCents({ label: 'x', debitCents: 3, creditCents: 1 })).toBe(2);
  });
});
