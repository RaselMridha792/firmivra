import type { BookkeepingReportFigures } from '@firmivra/types';

// Bookkeeping Review 3 (Flow-N11 Refresh): after a source line is corrected, the figures are worked
// out again; this says, row by row, what differs from the version generated before, so staff see
// what the correction moved before (and after) they generate the new version.

type Row = BookkeepingReportFigures['sections'][number]['rows'][number];

export interface FigureChange {
  section: string;
  label: string;
  kind: 'ADDED' | 'REMOVED' | 'CHANGED';
  /** The row's amount before and after (undefined: the row was not there). */
  beforeCents?: number;
  afterCents?: number;
  beforeCount?: number;
  afterCount?: number;
}

/** A row's one figure: its amount, else its debit less its credit (a Trial Balance row). */
export const rowCents = (r: Row): number =>
  r.amountCents ?? (r.debitCents ?? 0) - (r.creditCents ?? 0);

/** Rows keyed by section and label; a label repeated in a section keeps its place (#2, #3...). */
function keyed(f: BookkeepingReportFigures) {
  const rows = new Map<string, { section: string; label: string; row: Row }>();
  for (const s of f.sections) {
    const seen = new Map<string, number>();
    for (const row of s.rows) {
      const n = (seen.get(row.label) ?? 0) + 1;
      seen.set(row.label, n);
      rows.set(`${s.title}\u0000${row.label}\u0000${n}`, {
        section: s.title,
        label: row.label,
        row,
      });
    }
  }
  return rows;
}

/** What differs between two versions' figures, row by row, in the newer figures' order. */
export function figureChanges(
  before: BookkeepingReportFigures,
  after: BookkeepingReportFigures,
): FigureChange[] {
  const old = keyed(before);
  const now = keyed(after);
  const changes: FigureChange[] = [];
  for (const [key, { section, label, row }] of now) {
    const was = old.get(key);
    const afterCount = row.count;
    if (!was) {
      changes.push({
        section,
        label,
        kind: 'ADDED',
        afterCents: rowCents(row),
        ...(afterCount === undefined ? {} : { afterCount }),
      });
      continue;
    }
    const beforeCents = rowCents(was.row);
    const afterCents = rowCents(row);
    const beforeCount = was.row.count;
    if (beforeCents !== afterCents || beforeCount !== afterCount) {
      changes.push({
        section,
        label,
        kind: 'CHANGED',
        beforeCents,
        afterCents,
        ...(beforeCount === undefined ? {} : { beforeCount }),
        ...(afterCount === undefined ? {} : { afterCount }),
      });
    }
  }
  for (const [key, { section, label, row }] of old) {
    if (now.has(key)) continue;
    changes.push({
      section,
      label,
      kind: 'REMOVED',
      beforeCents: rowCents(row),
      ...(row.count === undefined ? {} : { beforeCount: row.count }),
    });
  }
  return changes;
}
