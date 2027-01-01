import { BookkeepingCustomDefinition } from '@firmivra/types';
import {
  type FigureLine,
  type FigureRow,
  type FigureSection,
  type ReportFigures,
  reportFigures,
} from './report-figures.js';

// Bookkeeping Review 3 (Flow-N11, option B, approved by Rasel Dec 17): a Custom report's figures,
// worked out from the client's ledger lines for its period with the report's own definition: its
// sections in order, its account and category filters and its notes. Pure: the service loads the
// lines and the filter names, and stores the result as a version like any other report.

/** A report's stored definition, or null when there is none (or it no longer reads). */
export function customDefinitionOf(stored: unknown): BookkeepingCustomDefinition | null {
  if (stored === null || stored === undefined) return null;
  const parsed = BookkeepingCustomDefinition.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** The filters' names, for the notes (a filter with no lines in the period still says so). */
export interface CustomFilterNames {
  accounts: readonly string[];
  categories: readonly string[];
}

/** The lines the filters keep. A split keeps only its parts in the chosen categories. */
export function customLines(
  lines: readonly FigureLine[],
  filters: BookkeepingCustomDefinition['filters'],
): FigureLine[] {
  const accounts = new Set(filters.accountIds);
  const categories = new Set(filters.categoryIds);
  const kept: FigureLine[] = [];
  for (const l of lines) {
    if (accounts.size && !accounts.has(l.account.id)) continue;
    if (!categories.size) {
      kept.push(l);
      continue;
    }
    // A category filter: a transfer or a line waiting for a category is in none.
    if (l.kind === 'TRANSFER') continue;
    if (l.splits.length) {
      const splits = l.splits.filter((s) => categories.has(s.category.id));
      if (!splits.length) continue;
      kept.push({ ...l, splits, amountCents: splits.reduce((n, s) => n + s.amountCents, 0) });
    } else if (l.category && categories.has(l.category.id)) {
      kept.push(l);
    }
  }
  return kept;
}

/** Money in and out per bank or card account (a credit line is money in). */
function byAccount(lines: readonly FigureLine[]): FigureSection {
  const rows = new Map<string, FigureRow>();
  for (const l of lines) {
    const row = rows.get(l.account.id) ?? {
      label: l.account.name,
      amountCents: 0,
      count: 0,
      source: { accountId: l.account.id },
    };
    row.amountCents = (row.amountCents ?? 0) + (l.direction === 'CREDIT' ? 1 : -1) * l.amountCents;
    row.count = (row.count ?? 0) + 1;
    rows.set(l.account.id, row);
  }
  const list = [...rows.values()].sort((a, b) => a.label.localeCompare(b.label));
  return {
    title: 'By account',
    rows: list,
    totalCents: list.reduce((n, r) => n + (r.amountCents ?? 0), 0),
  };
}

const PNL_SECTION = { INCOME: 0, COST_OF_GOODS: 1, EXPENSES: 2 } as const;
const PNL_TOTAL = {
  INCOME: 'incomeCents',
  COST_OF_GOODS: 'costOfGoodsCents',
  EXPENSES: 'expensesCents',
} as const;

/** A Custom report's figures from its definition. */
export function customFigures(
  definition: BookkeepingCustomDefinition,
  basis: 'CASH' | 'ACCRUAL' | null,
  lines: readonly FigureLine[],
  names: CustomFilterNames = { accounts: [], categories: [] },
): ReportFigures {
  const kept = customLines(lines, definition.filters);
  const counted = kept.filter((l) => l.status !== 'EXCLUDED');
  const pnl = reportFigures('PROFIT_LOSS', basis, kept);
  const detail = reportFigures('TRANSACTION_DETAIL', basis, kept);
  const totals: Record<string, number> = {};
  const sections = definition.sections.map((s): FigureSection => {
    if (s === 'INCOME' || s === 'COST_OF_GOODS' || s === 'EXPENSES') {
      totals[PNL_TOTAL[s]] = pnl.totals[PNL_TOTAL[s]] ?? 0;
      return pnl.sections[PNL_SECTION[s]]!;
    }
    if (s === 'BY_CATEGORY') return detail.sections[0]!;
    if (s === 'UNCATEGORIZED') return reportFigures('UNCATEGORIZED', basis, kept).sections[0]!;
    return byAccount(counted);
  });
  // Net income only when all three parts of the P&L are in the report.
  if (Object.keys(PNL_SECTION).every((s) => definition.sections.includes(s as never)))
    totals['netIncomeCents'] = pnl.totals['netIncomeCents'] ?? 0;
  totals['inCents'] = detail.totals['inCents'] ?? 0;
  totals['outCents'] = detail.totals['outCents'] ?? 0;
  totals['netCents'] = detail.totals['netCents'] ?? 0;

  const notes: string[] = [];
  if (names.accounts.length) notes.push(`Only these accounts: ${names.accounts.join(', ')}.`);
  if (names.categories.length) notes.push(`Only these categories: ${names.categories.join(', ')}.`);
  if (definition.notes?.trim()) notes.push(definition.notes.trim());
  return {
    type: 'CUSTOM',
    basis: 'CASH',
    basisNote: pnl.basisNote,
    notes,
    sections,
    totals,
    lineCount: counted.length,
    source: 'LEDGER',
  };
}
