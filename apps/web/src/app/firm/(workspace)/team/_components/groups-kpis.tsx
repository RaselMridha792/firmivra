'use client';

import { IconTile, type KpiTone, Skeleton } from '@firmivra/ui';
import { Buildings, type Icon, UserCheck, UsersFour, UsersThree } from '@phosphor-icons/react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { GROUPS } from './groups-shared';
import { STAFF_TOTAL_RULE, staffBreakdownText } from './staff-counts';

/**
 * The four counts above the tabs: Total Departments, Total Teams, Total Staff, Active Staff with
 * its share. The design sets the label above the number (KpiCard sets it below), so the cards are
 * drawn here with the kit's IconTile.
 *
 * Staff Review 3 R09 (owner decision, Dec 23): Total Staff counts every staff account, inactive
 * ones included (the rule of "Total assigned"), and its card names each part ("12 total · 9 active
 * · 2 invited · 1 inactive"). Active Staff keeps its share of that total, and one line under
 * the cards states the rule, so the two numbers never read as the same thing.
 */
export function GroupsKpis() {
  const summary = useApiQuery([...GROUPS, 'summary'], () => api.departments.summary());
  const s = summary.data;
  const share = s && s.staff > 0 ? `${Math.round((s.activeStaff / s.staff) * 100)}% active` : '';
  const cards: [string, Icon, KpiTone, number | undefined, string?, string?][] = [
    ['Total Departments', Buildings, 'blue', s?.departments],
    ['Total Teams', UsersFour, 'blue', s?.teams],
    [
      'Total Staff',
      UsersThree,
      'blue',
      s?.staff,
      undefined,
      s ? staffBreakdownText(s.staffCounts) : undefined,
    ],
    ['Active Staff', UserCheck, 'green', s?.activeStaff, share],
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="groups-kpis">
        {cards.map(([label, icon, tone, value, note, breakdown]) => (
          <div
            key={label}
            className="flex items-center gap-4 rounded-xl border border-divider bg-surface p-4 shadow-sm"
          >
            <IconTile icon={icon} tone={tone} />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-medium text-text">{label}</span>
              {summary.isPending ? (
                <Skeleton className="h-8 w-16" />
              ) : (
                <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  {/* No number without data: a quiet dash, never an invented count. */}
                  <span className="text-3xl leading-none font-bold text-heading">
                    {value ?? '—'}
                  </span>
                  {note ? <span className="text-sm font-semibold text-success">{note}</span> : null}
                </span>
              )}
              {breakdown ? (
                <span data-testid="total-staff-breakdown" className="text-xs text-muted">
                  {breakdown}
                </span>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted" data-testid="staff-total-rule">
        {STAFF_TOTAL_RULE}
      </p>
    </div>
  );
}
