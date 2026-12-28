'use client';

import type { GenerateSuggestionsResult } from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import { dayText } from './compliance-shared';

const BASIS_TEXT = {
  FISCAL_YEAR: 'saved on the client',
  CALENDAR_FALLBACK: 'calendar-year fallback: no fiscal year-end saved',
  UNKNOWN: 'unknown: no fiscal year-end saved',
} as const;
const DECISION_TEXT = {
  SUGGESTED: 'Suggested',
  NEEDS_REVIEW: 'Needs review',
  CONFIRMED: 'Deadline added',
} as const;

/**
 * Compliance Review 3, R08: each client the last Generate decided for, with the fiscal year-end
 * its date counts from (and where that came from) and the resulting due date.
 */
export function GeneratedList({
  rule,
  result,
}: {
  rule: string;
  result: GenerateSuggestionsResult;
}) {
  const perClient = result.items.some((i) => i.basis !== null);
  return (
    <div className="mt-3 rounded-lg bg-canvas p-3 text-sm" data-testid="generate-results">
      <p className="font-semibold text-heading">
        {rule}:{' '}
        {perClient
          ? "each client's due date from their own fiscal year-end"
          : result.dueOn
            ? `due ${dayText(result.dueOn)}`
            : 'generated'}
      </p>
      {result.items.length === 0 ? (
        <p className="mt-1 text-text">
          No new suggestions: every matching client already has one for this deadline.
        </p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left">
            <caption className="sr-only">Clients decided by the last Generate</caption>
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 pr-3 font-medium">Client</th>
                {perClient ? <th className="py-1 pr-3 font-medium">Fiscal year-end</th> : null}
                <th className="py-1 pr-3 font-medium">Due date</th>
                <th className="py-1 font-medium">Result</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((i) => (
                <tr key={i.client.id} className="border-t border-border" data-basis={i.basis ?? ''}>
                  <td className="py-1 pr-3 font-medium text-heading">{i.client.displayName}</td>
                  {perClient ? (
                    <td className="py-1 pr-3 text-text">
                      {i.basis === 'UNKNOWN' || !i.fiscalYearEnd
                        ? 'Unknown'
                        : dayText(i.fiscalYearEnd)}
                      {i.basis ? (
                        <span className="block text-xs text-muted">{BASIS_TEXT[i.basis]}</span>
                      ) : null}
                    </td>
                  ) : null}
                  <td className="py-1 pr-3 text-text">
                    {dayText(i.dueOn)}
                    {i.basis === 'UNKNOWN' ? (
                      <span className="block text-xs text-muted">calendar-year date, to check</span>
                    ) : null}
                  </td>
                  <td className="py-1">
                    <Badge tone={i.decision === 'NEEDS_REVIEW' ? 'warning' : 'info'}>
                      {DECISION_TEXT[i.decision]}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
