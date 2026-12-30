import { describe, expect, it } from 'vitest';
import {
  customDefinitionOf,
  customFigures,
  customLines,
} from '../../src/bookkeeping/report-custom.js';
import type { FigureLine } from '../../src/bookkeeping/report-figures.js';

// Bookkeeping Review 3 (Flow-N11): a Custom report's figures from its definition. Synthetic data.

const checking = { id: 'a1', name: 'Fake Checking' };
const card = { id: 'a2', name: 'Fake Card' };
const sales = { id: 'c1', name: 'Fake Sales', type: 'INCOME' };
const rent = { id: 'c3', name: 'Fake Rent', type: 'EXPENSE' };
const supplies = { id: 'c4', name: 'Fake Supplies', type: 'EXPENSE' };

const line = (over: Partial<FigureLine>): FigureLine => ({
  amountCents: 0,
  direction: 'DEBIT',
  status: 'CATEGORIZED',
  kind: 'STANDARD',
  account: checking,
  category: null,
  splits: [],
  ...over,
});
const lines: FigureLine[] = [
  line({ amountCents: 100_000, direction: 'CREDIT', category: sales }),
  line({ amountCents: 30_000, category: rent }),
  line({ amountCents: 4_000, category: rent, account: card }),
  line({
    amountCents: 8_000,
    splits: [
      { amountCents: 5_000, category: rent },
      { amountCents: 3_000, category: supplies },
    ],
  }),
  line({ amountCents: 2_500, status: 'UNCATEGORIZED' }),
  line({ amountCents: 9_000, kind: 'TRANSFER' }),
  line({ amountCents: 9_999, status: 'EXCLUDED', category: rent }),
];
const all = { accountIds: [], categoryIds: [] };

describe('customLines', () => {
  it('keeps every line with no filters', () => {
    expect(customLines(lines, all)).toHaveLength(lines.length);
  });

  it('keeps one account', () => {
    const kept = customLines(lines, { accountIds: ['a2'], categoryIds: [] });
    expect(kept.map((l) => l.amountCents)).toEqual([4_000]);
  });

  it('keeps a split only by its parts in the chosen categories, and no transfer or uncategorized line', () => {
    const kept = customLines(lines, { accountIds: [], categoryIds: ['c4'] });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ amountCents: 3_000, splits: [{ amountCents: 3_000 }] });
  });
});

describe('customFigures', () => {
  it('shows the chosen sections in order, with their totals; net income needs all three', () => {
    const f = customFigures(
      { sections: ['EXPENSES', 'INCOME'], filters: all, notes: null },
      'CASH',
      lines,
    );
    expect(f.type).toBe('CUSTOM');
    expect(f.sections.map((s) => s.title)).toEqual(['Expenses', 'Income']);
    expect(f.totals).toMatchObject({ incomeCents: 100_000, expensesCents: 42_000 });
    expect(f.totals).not.toHaveProperty('netIncomeCents');
    const full = customFigures(
      { sections: ['INCOME', 'COST_OF_GOODS', 'EXPENSES'], filters: all, notes: null },
      'CASH',
      lines,
    );
    expect(full.totals['netIncomeCents']).toBe(58_000);
  });

  it('money in and out by account, and the lines waiting for a category', () => {
    const f = customFigures(
      { sections: ['BY_ACCOUNT', 'UNCATEGORIZED', 'BY_CATEGORY'], filters: all, notes: null },
      'CASH',
      lines,
    );
    expect(f.sections[0]).toEqual({
      title: 'By account',
      rows: [
        { label: 'Fake Card', amountCents: -4_000, count: 1, source: { accountId: 'a2' } },
        {
          label: 'Fake Checking',
          amountCents: 100_000 - 30_000 - 8_000 - 2_500 - 9_000,
          count: 5,
          source: { accountId: 'a1' },
        },
      ],
      totalCents: 100_000 - 30_000 - 8_000 - 2_500 - 9_000 - 4_000,
    });
    expect(f.sections[1]).toMatchObject({ title: 'Uncategorized', totalCents: -2_500 });
    expect(f.sections[2]!.title).toBe('By category');
    // Excluded lines never count.
    expect(f.lineCount).toBe(6);
  });

  it('says what the filters keep, then the notes', () => {
    const f = customFigures(
      {
        sections: ['EXPENSES'],
        filters: { accountIds: ['a1'], categoryIds: ['c3'] },
        notes: '  Fake: for the lender.  ',
      },
      'ACCRUAL',
      lines,
      { accounts: ['Fake Checking'], categories: ['Fake Rent'] },
    );
    expect(f.totals['expensesCents']).toBe(35_000);
    expect(f.notes).toEqual([
      'Only these accounts: Fake Checking.',
      'Only these categories: Fake Rent.',
      'Fake: for the lender.',
    ]);
    expect(f.basisNote).toMatch(/cash basis/);
  });
});

describe('customDefinitionOf', () => {
  it('reads a stored definition, and nothing else', () => {
    expect(customDefinitionOf(null)).toBeNull();
    expect(customDefinitionOf({ sections: [] })).toBeNull();
    expect(customDefinitionOf({ sections: ['INCOME'], filters: {} })).toEqual({
      sections: ['INCOME'],
      filters: { accountIds: [], categoryIds: [] },
      notes: null,
    });
  });
});
