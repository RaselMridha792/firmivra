'use client';

import type { BookkeepingReportFigures } from '@firmivra/types';
import { money } from './bookkeeping-shared';
import { type FigureChange, figureChanges } from './report-changes';

// Bookkeeping Review 3 (Flow-N11 Refresh): the rows that differ between two sets of figures.

const counted = (cents: number | undefined, count: number | undefined) =>
  cents === undefined ? '–' : `${money(cents)}${count === undefined ? '' : ` (${count})`}`;

const KIND_TEXT: Record<FigureChange['kind'], string> = {
  ADDED: 'New row',
  REMOVED: 'No longer in the report',
  CHANGED: 'Changed',
};

export function FigureChangeList({
  before,
  after,
  empty,
  testId,
}: {
  before: BookkeepingReportFigures;
  after: BookkeepingReportFigures;
  empty: string;
  testId: string;
}) {
  const changes = figureChanges(before, after);
  // A label can repeat in a section (two lines of one payee): number each one for its key.
  const seen = new Map<string, number>();
  const keyed = changes.map((c) => {
    const base = `${c.kind}|${c.section}|${c.label}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { c, key: `${base}|${n}` };
  });
  if (changes.length === 0) {
    return (
      <p className="text-sm text-muted" data-testid={testId}>
        {empty}
      </p>
    );
  }
  return (
    <div className="overflow-x-auto" data-testid={testId}>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-divider">
            <th className="py-1 pr-2 text-left font-medium text-muted">Row</th>
            <th className="py-1 pr-2 text-left font-medium text-muted">Change</th>
            <th className="py-1 pr-2 text-right font-medium text-muted">Before</th>
            <th className="py-1 pr-2 text-right font-medium text-muted">Now</th>
          </tr>
        </thead>
        <tbody>
          {keyed.map(({ c, key }) => (
            <tr key={key} className="border-b border-divider" data-testid="figure-change">
              <td className="py-1 pr-2 wrap-anywhere">
                {c.label}
                <span className="block text-xs text-muted">{c.section}</span>
              </td>
              <td className="py-1 pr-2">{KIND_TEXT[c.kind]}</td>
              <td className="py-1 pr-2 text-right">{counted(c.beforeCents, c.beforeCount)}</td>
              <td className="py-1 pr-2 text-right">{counted(c.afterCents, c.afterCount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
