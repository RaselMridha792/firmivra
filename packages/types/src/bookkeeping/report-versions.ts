import { z } from 'zod';

// BK-RPT part 1 (Octavia's Oct 25 Bookkeeping review): a report's figures, worked out from the
// client's ledger for its period, previewed, then generated as an immutable numbered version and
// downloaded as CSV. Part 1 covers Profit & Loss, Trial Balance, Transaction Detail and
// Uncategorized; part 2 the General Ledger, Balance Sheet and Cash Flow (from the period's
// statements), Reconciliation (with refunds and settlements), Bookkeeping Status and Missing
// Documents. The ledger is bank and card lines, so figures are on the cash basis (an accrual
// report says so). The Quarterly Review and Year to Date Summary (Nov 10) take their days from
// their period or their label ("Q3 2026", "2026"). Errors: 404 NOT_FOUND; 409
// REPORT_NOT_SUPPORTED (custom reports, for now), NO_PERIOD (a report with no bookkeeping period to cover) and
// STATEMENTS_MISSING (a Balance Sheet or Cash Flow with a reconciled account that has no
// statement for the period).

const Int = z.number().int();

/**
 * Bookkeeping Review 3 (Flow-N11): the client's lines a row is made of, as the Transactions tab
 * filters them (with the report's dates), so a row opens its source lines. Absent on rows that
 * are not one filter (a split, a statement balance) and on versions made before Review 3.
 */
export const BookkeepingFigureSource = z.object({
  categoryId: z.uuid().optional(),
  accountId: z.uuid().optional(),
  status: z.literal('UNCATEGORIZED').optional(),
  kind: z.literal('TRANSFER').optional(),
});
export type BookkeepingFigureSource = z.infer<typeof BookkeepingFigureSource>;

export const BookkeepingFigureRow = z.object({
  label: z.string(),
  debitCents: Int.optional(),
  creditCents: Int.optional(),
  amountCents: Int.optional(),
  count: Int.optional(),
  source: BookkeepingFigureSource.optional(),
});
export const BookkeepingReportFigures = z.object({
  type: z.enum([
    'PROFIT_LOSS',
    'TRIAL_BALANCE',
    'TRANSACTION_DETAIL',
    'UNCATEGORIZED',
    'GENERAL_LEDGER',
    'BALANCE_SHEET',
    'CASH_FLOW',
    'RECONCILIATION',
    'BOOKKEEPING_STATUS',
    'MISSING_DOCUMENTS',
    // Rasel (Nov 10): the summaries, by their period or label.
    'QUARTERLY_REVIEW',
    'YEAR_TO_DATE_SUMMARY',
    // Review 2 (RP01): the period's refunds and chargebacks, and its processor settlements.
    'REFUND',
    'SETTLEMENT',
    // Review 3 (Flow-N11): a Custom report, from its definition.
    'CUSTOM',
  ]),
  basis: z.literal('CASH'),
  basisNote: z.string().nullable(),
  /** What the figures leave out or rest on (part 2; a part-1 version has none). */
  notes: z.array(z.string()).default([]),
  sections: z.array(
    z.object({ title: z.string(), rows: z.array(BookkeepingFigureRow), totalCents: Int }),
  ),
  totals: z.record(z.string(), Int),
  lineCount: Int,
  /**
   * Review 2 (RP03): where the figures come from. LEDGER, the client's Firmivra ledger (synced or
   * entered transactions); MANUAL, a P&L made from the income and expenses entered for the
   * period(s). Never both. A version made before Review 2 is the ledger's.
   */
  source: z.enum(['LEDGER', 'MANUAL']).default('LEDGER'),
  /**
   * Review 3 (Flow-N10): a version made from a draft with adjustments keeps the source figures
   * before them (original) and what changed (changes); its own sections and totals are the
   * revised figures. Absent when there were no adjustments.
   */
  original: z
    .object({
      sections: z.array(
        z.object({ title: z.string(), rows: z.array(BookkeepingFigureRow), totalCents: Int }),
      ),
      totals: z.record(z.string(), Int),
    })
    .optional(),
  changes: z
    .array(
      z.object({ debit: z.string(), credit: z.string(), amountCents: Int, reason: z.string() }),
    )
    .optional(),
});
export type BookkeepingReportFigures = z.infer<typeof BookkeepingReportFigures>;

/** GET /business/bookkeeping/reports/{id}/preview: what generating would store, not stored. */
export const BookkeepingReportPreview = z.object({
  supported: z.boolean(),
  /** Why there are no figures (a Custom report not set up yet, or no period). */
  reason: z.string().nullable(),
  period: z.object({ start: z.iso.date(), end: z.iso.date() }).nullable(),
  figures: BookkeepingReportFigures.nullable(),
  /** Part 2: the accounts a Balance Sheet or Cash Flow has no statement for; generating waits. */
  missingStatements: z.array(z.string()).default([]),
});
export type BookkeepingReportPreview = z.infer<typeof BookkeepingReportPreview>;

/** One generated version: never changed after; a new one is generated instead. */
export const BookkeepingReportVersionRow = z.object({
  version: Int,
  generatedAt: z.iso.datetime({ offset: true }),
  generatedBy: z.string().nullable(),
  deliveryStatus: z.enum(['NOT_SENT', 'SENT', 'FAILED']),
  /** When it went to the client: delivering the report sends its latest version. */
  sentAt: z.iso.datetime({ offset: true }).nullable().default(null),
  period: z.object({ start: z.iso.date(), end: z.iso.date() }),
  figures: BookkeepingReportFigures,
});
export type BookkeepingReportVersionRow = z.infer<typeof BookkeepingReportVersionRow>;
export const BookkeepingReportVersionList = z.object({
  items: z.array(BookkeepingReportVersionRow),
});
export type BookkeepingReportVersionList = z.infer<typeof BookkeepingReportVersionList>;
