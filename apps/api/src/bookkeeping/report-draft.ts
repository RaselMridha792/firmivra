import type { BookkeepingReportFigures } from '@firmivra/types';
import type { FigureLine } from './report-figures.js';

// Bookkeeping Review 3 (Flow-N1/N10): a report's draft adjustments as ledger lines, so every
// report type works them out the way it works out the client's own lines. An adjustment moves its
// amount from one category (credited) to another (debited): a debit line on the first and a
// credit line on the second, both on a "Draft adjustments" account that nets to zero. The lines
// live only in the draft's figures; the ledger and the period are never written.

/** The draft adjustments' account: not one of the client's accounts, so it opens no lines. */
export const ADJUSTMENT_ACCOUNT = {
  id: '00000000-0000-4000-8000-00000000ad00',
  name: 'Draft adjustments',
  type: 'OTHER',
} as const;

export interface DraftAdjustment {
  amountCents: bigint | number;
  debitCategory: { id: string; name: string; type: string };
  creditCategory: { id: string; name: string; type: string };
}

/** Reports that list records or counts, not category amounts: an adjustment would change nothing. */
const NO_ADJUSTMENTS: readonly string[] = [
  'UNCATEGORIZED',
  'RECONCILIATION',
  'BOOKKEEPING_STATUS',
  'MISSING_DOCUMENTS',
  'REFUND',
  'SETTLEMENT',
];
/** Whether a draft with these figures takes adjustments: ledger figures, by category. */
export const takesAdjustments = (f: { type: string; source?: string | undefined }) =>
  f.source === 'LEDGER' && !NO_ADJUSTMENTS.includes(f.type);

/** Two lines per adjustment, dated the report's last day. */
export function adjustmentLines(adjustments: readonly DraftAdjustment[], on: string): FigureLine[] {
  return adjustments.flatMap((a) => {
    const amountCents = Number(a.amountCents);
    const line = (direction: 'DEBIT' | 'CREDIT', category: DraftAdjustment['debitCategory']) => ({
      amountCents,
      direction,
      // Not a ledger status: the close's counts leave it out.
      status: 'ADJUSTMENT',
      kind: 'ADJUSTMENT',
      account: { ...ADJUSTMENT_ACCOUNT },
      category: { id: category.id, name: category.name, type: category.type },
      splits: [],
      hasReceipt: true,
      on,
    });
    return [line('DEBIT', a.debitCategory), line('CREDIT', a.creditCategory)];
  });
}

/** The adjustments' account row opens nothing in Transactions, so it has no source. */
export function withoutAdjustmentSource(f: BookkeepingReportFigures): BookkeepingReportFigures {
  return {
    ...f,
    sections: f.sections.map((s) => ({
      ...s,
      rows: s.rows.map((row) => {
        if (row.source?.accountId !== ADJUSTMENT_ACCOUNT.id) return row;
        const { source: _source, ...rest } = row;
        return rest;
      }),
    })),
  };
}

/** $1,234.56 */
export const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Why a report has no figures, in the words the preview uses. */
export function draftReason(reason: 'type' | 'period' | 'source' | 'figures'): string {
  return reason === 'type'
    ? 'Set up this custom report first: choose its sections and filters in Edit Custom Report.'
    : reason === 'source'
      ? "Choose where this client's P&L comes from first, in the client's Settings: the connected accounting software (QuickBooks...) or figures entered in Firmivra from what the client provides. The two are never added together."
      : reason === 'figures'
        ? "Enter the period's income and expenses first: this client's P&L is made in Firmivra from the figures the client provides, so there is nothing to show yet."
        : 'Set the bookkeeping period this report covers first (a Quarterly Review or Year to Date Summary can say it in its label instead, such as "Q3 2026" or "2026").';
}
