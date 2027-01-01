import { z } from 'zod';

// Bookkeeping Review 3 (Flow-N12, Octavia): read the statement PDF attached to a reconciliation
// and propose its dates, balances and lines, each with the page and the printed text it came
// from. Nothing is saved: staff check the proposal, and only "Use these figures" (the
// reconciliation's own save) or "Mark matched lines cleared" (its lines) change anything. Text
// PDFs only: a scan has no text, and the answer says so instead of guessing.

const CalendarDate = z.iso.date();
const Int = z.number().int();

/** Where a value was printed: the page (from 1) and the line as it reads there. */
export const StatementSource = z.object({ page: Int.min(1), text: z.string() });
export type StatementSource = z.infer<typeof StatementSource>;

export const StatementDateFound = z.object({ value: CalendarDate, source: StatementSource });
export type StatementDateFound = z.infer<typeof StatementDateFound>;

export const StatementAmountFound = z.object({ cents: Int, source: StatementSource });
export type StatementAmountFound = z.infer<typeof StatementAmountFound>;

/**
 * Why there is no proposal: READ has one. SCANNED has no text to read (a scan or a photo),
 * NOT_PDF is another kind of file, TOO_LARGE is over 10 MB or 50 pages, LOCKED needs a password,
 * NOT_CLEAN has not passed the virus scan yet (or failed it), UNREADABLE is a damaged file or
 * one that took too long.
 */
export const StatementReadOutcome = z.enum([
  'READ',
  'SCANNED',
  'NOT_PDF',
  'TOO_LARGE',
  'LOCKED',
  'NOT_CLEAN',
  'UNREADABLE',
]);
export type StatementReadOutcome = z.infer<typeof StatementReadOutcome>;

/** A statement line and what it is in the ledger. */
export const StatementReadLine = z.object({
  date: CalendarDate,
  description: z.string(),
  /**
   * The line's effect on the balance the statement shows, as the ledger counts it: money in the
   * bank (a deposit adds), or owed on a card or loan (a charge adds).
   */
  effectCents: Int,
  /** The sign comes from the statement (a column, a minus, CR/DR or the running balance). */
  signKnown: z.boolean(),
  source: StatementSource,
  /** The ledger line it matches (same effect, dated within 3 days), or null: not in the ledger. */
  transactionId: z.uuid().nullable(),
  /** That ledger line is already cleared in this reconciliation. */
  cleared: z.boolean(),
});
export type StatementReadLine = z.infer<typeof StatementReadLine>;

/** A ledger line dated within the statement that no statement line matches. */
export const StatementLedgerOnly = z.object({
  transactionId: z.uuid(),
  date: CalendarDate,
  description: z.string(),
  effectCents: Int,
});
export type StatementLedgerOnly = z.infer<typeof StatementLedgerOnly>;

/** POST /business/bookkeeping/reconciliations/{id}/statement/read: the proposal, never saved. */
export const BookkeepingStatementRead = z.object({
  reconciliationId: z.uuid(),
  documentId: z.uuid(),
  fileName: z.string(),
  outcome: StatementReadOutcome,
  pages: Int.min(0),
  statementStart: StatementDateFound.nullable(),
  statementEnd: StatementDateFound.nullable(),
  beginningBalance: StatementAmountFound.nullable(),
  endingBalance: StatementAmountFound.nullable(),
  lines: z.array(StatementReadLine),
  /** More lines than the 500 listed. */
  linesTruncated: z.boolean(),
  /** Beginning plus the lines, against the ending balance: null without both balances. */
  linesCheck: z
    .object({ linesTotalCents: Int, expectedCents: Int, addsUp: z.boolean() })
    .nullable(),
  /** The account has ledger lines to compare with; without them nothing is matched. */
  fromLedger: z.boolean(),
  ledgerOnly: z.array(StatementLedgerOnly),
});
export type BookkeepingStatementRead = z.infer<typeof BookkeepingStatementRead>;
