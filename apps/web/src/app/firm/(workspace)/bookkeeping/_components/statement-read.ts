import type {
  BookkeepingReconciliation,
  BookkeepingStatementRead,
  StatementReadOutcome,
  StatementSource,
  UpdateBookkeepingReconciliationRequest,
} from '@firmivra/types';

// Bookkeeping Review 3 (Flow-N12): what the Statement Check shows and what its buttons send.
// The proposal is never saved by reading it; "Use These Figures" sends only the figures the
// statement shows, and "Mark Matched Lines Cleared" only the matched lines not cleared yet.

/** Why a statement gave no proposal, in the words staff see. */
export const OUTCOME_TEXT: Record<Exclude<StatementReadOutcome, 'READ'>, string> = {
  SCANNED:
    'This statement is a scan: it has no text to read. Enter the dates and balances by hand.',
  NOT_PDF: 'Only a PDF statement can be read. Enter the dates and balances by hand.',
  TOO_LARGE:
    'This statement is over 10 MB or 50 pages, so it is not read. Enter the figures by hand.',
  LOCKED: 'This statement is protected by a password, so it cannot be read.',
  NOT_CLEAN: 'The statement is still being checked for viruses. Read it again in a moment.',
  UNREADABLE:
    'This statement could not be read. The file may be damaged. Enter the figures by hand.',
};

export interface FigureRow {
  key: 'statementStart' | 'statementEnd' | 'beginningBalanceCents' | 'endingBalanceCents';
  label: string;
  kind: 'date' | 'money';
  /** On the statement, or null when it does not show it. */
  found: { value: string | number; source: StatementSource } | null;
  current: string | number;
  differs: boolean;
}

/** The four statement figures: what the statement shows next to what the reconciliation has. */
export function figureRows(
  read: BookkeepingStatementRead,
  r: Pick<
    BookkeepingReconciliation,
    'statementStart' | 'statementEnd' | 'beginningBalanceCents' | 'endingBalanceCents'
  >,
): FigureRow[] {
  const date = (f: BookkeepingStatementRead['statementStart']) =>
    f ? { value: f.value, source: f.source } : null;
  const amount = (f: BookkeepingStatementRead['beginningBalance']) =>
    f ? { value: f.cents, source: f.source } : null;
  const rows: Omit<FigureRow, 'differs'>[] = [
    {
      key: 'statementStart',
      label: 'Starts',
      kind: 'date',
      found: date(read.statementStart),
      current: r.statementStart,
    },
    {
      key: 'statementEnd',
      label: 'Ends',
      kind: 'date',
      found: date(read.statementEnd),
      current: r.statementEnd,
    },
    {
      key: 'beginningBalanceCents',
      label: 'Beginning balance',
      kind: 'money',
      found: amount(read.beginningBalance),
      current: r.beginningBalanceCents,
    },
    {
      key: 'endingBalanceCents',
      label: 'Ending balance',
      kind: 'money',
      found: amount(read.endingBalance),
      current: r.endingBalanceCents,
    },
  ];
  return rows.map((row) => ({ ...row, differs: !!row.found && row.found.value !== row.current }));
}

/** "Use These Figures": the figures the statement shows that differ, or null when none do. */
export function figuresBody(
  rows: readonly FigureRow[],
): UpdateBookkeepingReconciliationRequest | null {
  const body: Record<string, string | number> = {};
  for (const row of rows) if (row.differs && row.found) body[row.key] = row.found.value;
  if (!Object.keys(body).length) return null;
  const start = (body['statementStart'] ?? rows[0]?.current) as string;
  const end = (body['statementEnd'] ?? rows[1]?.current) as string;
  // Never a statement that ends before it starts: the save would refuse it.
  if (end < start) return null;
  return body as UpdateBookkeepingReconciliationRequest;
}

/**
 * Whether a statement line's ledger line is cleared: from the reconciliation's lines as they are
 * now when the screen has them (they change after the read), else as read.
 */
export const isCleared = (
  l: BookkeepingStatementRead['lines'][number],
  cleared?: ReadonlySet<string>,
): boolean => (l.transactionId ? (cleared ? cleared.has(l.transactionId) : l.cleared) : false);

/** "Mark Matched Lines Cleared": the matched lines not cleared yet, each once. */
export const toClear = (
  read: BookkeepingStatementRead,
  cleared?: ReadonlySet<string>,
): string[] => [
  ...new Set(
    read.lines.flatMap((l) => (l.transactionId && !isCleared(l, cleared) ? [l.transactionId] : [])),
  ),
];

export interface LineCounts {
  read: number;
  matched: number;
  missing: number;
  ledgerOnly: number;
  unsure: number;
}

export const lineCounts = (read: BookkeepingStatementRead): LineCounts => ({
  read: read.lines.length,
  matched: read.lines.filter((l) => l.transactionId).length,
  missing: read.fromLedger ? read.lines.filter((l) => !l.transactionId).length : 0,
  ledgerOnly: read.ledgerOnly.length,
  unsure: read.lines.filter((l) => !l.signKnown && !l.transactionId).length,
});

/** The check of the lines against the balances, or null without both balances. */
export function checkText(
  read: BookkeepingStatementRead,
  money: (cents: number) => string,
): { tone: 'success' | 'warning'; text: string } | null {
  const c = read.linesCheck;
  if (!c) return null;
  if (c.addsUp)
    return {
      tone: 'success',
      text: 'The lines read add up: the beginning balance plus the lines is the ending balance.',
    };
  return {
    tone: 'warning',
    text: `The lines read come to ${money(c.linesTotalCents)}, but the balances differ by ${money(c.expectedCents)}. Some lines may be missing or read wrongly: check them against the statement.`,
  };
}
