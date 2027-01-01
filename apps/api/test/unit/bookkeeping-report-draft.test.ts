import { describe, expect, it } from 'vitest';
import {
  ADJUSTMENT_ACCOUNT,
  adjustmentLines,
  dollars,
  draftReason,
  takesAdjustments,
  withoutAdjustmentSource,
} from '../../src/bookkeeping/report-draft.js';
import { type FigureLine, reportFigures } from '../../src/bookkeeping/report-figures.js';
import { EMPTY_CONTEXT, type FigureContext } from '../../src/bookkeeping/report-figures-more.js';

// Bookkeeping Review 3 (Flow-N1/N10): a report draft's adjustments are two lines each (a debit and
// a credit on a "Draft adjustments" account), so every report type works them out like the
// client's own lines. Synthetic data only.

const bank = { id: 'a1', name: 'Fake Checking' };
const sales = { id: 'c1', name: 'Fake Sales', type: 'INCOME' };
const rent = { id: 'c3', name: 'Fake Rent', type: 'EXPENSE' };
const supplies = { id: 'c4', name: 'Fake Supplies', type: 'EXPENSE' };

const ledger: FigureLine[] = [
  {
    amountCents: 100_000,
    direction: 'CREDIT',
    status: 'CATEGORIZED',
    kind: 'STANDARD',
    account: bank,
    category: sales,
    splits: [],
  },
  {
    amountCents: 30_000,
    direction: 'DEBIT',
    status: 'CATEGORIZED',
    kind: 'STANDARD',
    account: bank,
    category: rent,
    splits: [],
  },
];

describe('adjustmentLines', () => {
  it('makes a debit and a credit line of the same amount on the adjustments account', () => {
    const lines = adjustmentLines(
      [{ amountCents: 2_500n, debitCategory: supplies, creditCategory: rent }],
      '2026-11-30',
    );
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => [l.direction, l.category?.id, l.amountCents])).toEqual([
      ['DEBIT', 'c4', 2_500],
      ['CREDIT', 'c3', 2_500],
    ]);
    for (const l of lines) {
      expect(l.account).toEqual(ADJUSTMENT_ACCOUNT);
      expect(l.status).toBe('ADJUSTMENT');
      expect(l.kind).toBe('ADJUSTMENT');
    }
  });

  it('none for no adjustments', () => {
    expect(adjustmentLines([], '2026-11-30')).toEqual([]);
  });

  it('a reclass between two expenses moves the amount and keeps the totals', () => {
    const before = reportFigures('PROFIT_LOSS', 'CASH', ledger);
    const after = reportFigures('PROFIT_LOSS', 'CASH', [
      ...ledger,
      ...adjustmentLines(
        [{ amountCents: 2_500, debitCategory: supplies, creditCategory: rent }],
        '2026-11-30',
      ),
    ]);
    expect(after.totals).toEqual(before.totals);
    const expenses = after.sections.find((s) => s.title === 'Expenses')!;
    const amount = (name: string) => expenses.rows.find((r) => r.label === name)?.amountCents;
    expect(amount('Fake Rent')).toBe(27_500);
    expect(amount('Fake Supplies')).toBe(2_500);
  });

  it('a debit to income lowers income, and its credit to an expense lowers that expense', () => {
    const after = reportFigures('PROFIT_LOSS', 'CASH', [
      ...ledger,
      ...adjustmentLines(
        [{ amountCents: 10_000, debitCategory: sales, creditCategory: rent }],
        '2026-11-30',
      ),
    ]);
    expect(after.totals['incomeCents']).toBe(90_000);
    expect(after.totals['expensesCents']).toBe(20_000);
    expect(after.totals['netIncomeCents']).toBe(70_000);
  });
});

describe('Balance Sheet and Cash Flow with draft adjustments (Flow-N10)', () => {
  const account = { id: 'a1', name: 'Fake Checking', type: 'BANK', reconcile: true };
  const ctx: FigureContext = {
    ...EMPTY_CONTEXT,
    accounts: [account],
    reconciliations: [
      {
        account,
        beginningBalanceCents: 0,
        endingBalanceCents: 70_000,
        clearedBalanceCents: 70_000,
        clearedCount: 2,
        differenceCents: 0,
        exceptionsCount: 0,
        status: 'APPROVED',
        hasStatement: true,
      },
    ],
  };
  const bankLines = ledger.map((l) => ({ ...l, account }));
  const equipment = { id: 'c5', name: 'Fake Equipment', type: 'ASSET' };
  const owed = { id: 'c6', name: 'Fake Accrued Rent', type: 'LIABILITY' };
  const run = (
    type: 'BALANCE_SHEET' | 'CASH_FLOW',
    debitCategory?: typeof rent,
    creditCategory?: typeof rent,
  ) =>
    reportFigures(
      type,
      'CASH',
      debitCategory && creditCategory
        ? [
            ...bankLines,
            ...adjustmentLines(
              [{ amountCents: 5_000, debitCategory, creditCategory }],
              '2026-11-30',
            ),
          ]
        : bankLines,
      ctx,
    );

  it('a Balance Sheet shows the asset or liability adjusted, and net assets follow', () => {
    expect(run('BALANCE_SHEET').totals).toMatchObject({ assetsCents: 70_000, liabilitiesCents: 0 });
    const asset = run('BALANCE_SHEET', equipment, rent);
    expect(asset.totals).toMatchObject({ assetsCents: 75_000, netAssetsCents: 75_000 });
    expect(asset.sections[0]!.rows).toContainEqual({
      label: 'Fake Equipment',
      amountCents: 5_000,
    });
    expect(asset.notes.join(' ')).toContain('not a full balance: Fake Equipment.');
    const accrued = run('BALANCE_SHEET', rent, owed);
    expect(accrued.totals).toMatchObject({
      assetsCents: 70_000,
      liabilitiesCents: 5_000,
      netAssetsCents: 65_000,
    });
    // Between two expenses nothing on it changes.
    expect(run('BALANCE_SHEET', supplies, rent)).toEqual(run('BALANCE_SHEET'));
  });

  it('a Cash Flow moves the amount between activities and keeps the change in cash', () => {
    const before = run('CASH_FLOW');
    const after = run('CASH_FLOW', equipment, rent);
    expect(after.totals).toEqual({
      ...before.totals,
      operatingCents: before.totals['operatingCents']! + 5_000,
      investingCents: before.totals['investingCents']! - 5_000,
    });
    expect(after.lineCount).toBe(before.lineCount);
  });
});

describe('takesAdjustments', () => {
  it('by category from the ledger only', () => {
    const of = (type: string, source = 'LEDGER') => takesAdjustments({ type, source });
    for (const type of ['PROFIT_LOSS', 'BALANCE_SHEET', 'CASH_FLOW', 'TRIAL_BALANCE', 'CUSTOM'])
      expect(of(type), type).toBe(true);
    for (const type of ['REFUND', 'SETTLEMENT', 'RECONCILIATION', 'MISSING_DOCUMENTS'])
      expect(of(type), type).toBe(false);
    expect(of('PROFIT_LOSS', 'MANUAL')).toBe(false);
  });
});

describe('withoutAdjustmentSource', () => {
  it('drops the source of the adjustments account row only', () => {
    const f = withoutAdjustmentSource({
      type: 'CASH_ACTIVITY',
      basis: 'CASH',
      basisNote: null,
      notes: [],
      lineCount: 2,
      source: 'LEDGER',
      totals: {},
      sections: [
        {
          title: 'Accounts',
          totalCents: 0,
          rows: [
            { label: 'Fake Checking', amountCents: 100, source: { accountId: 'a1' } },
            {
              label: ADJUSTMENT_ACCOUNT.name,
              amountCents: 0,
              source: { accountId: ADJUSTMENT_ACCOUNT.id },
            },
          ],
        },
      ],
    } as never);
    expect(f.sections[0]!.rows[0]!.source).toEqual({ accountId: 'a1' });
    expect(f.sections[0]!.rows[1]).not.toHaveProperty('source');
  });
});

describe('dollars and draftReason', () => {
  it('writes cents as dollars', () => {
    expect(dollars(123_456)).toBe('$1,234.56');
    expect(dollars(0)).toBe('$0.00');
  });

  it('says why a report has no figures', () => {
    expect(draftReason('type')).toMatch(/^Set up this custom report first/);
    expect(draftReason('period')).toMatch(/^Set the bookkeeping period/);
    expect(draftReason('source')).toMatch(/^Choose where this client's P&L comes from/);
    expect(draftReason('figures')).toMatch(/^Enter the period's income and expenses first/);
  });
});
