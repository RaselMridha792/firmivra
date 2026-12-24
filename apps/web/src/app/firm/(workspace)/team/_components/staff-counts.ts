import type { StaffAssignedCounts } from '@firmivra/types';

/**
 * Staff Review 3 R09: one rule for the department list, the details, the teams and the Staff
 * Directory. Active is the active accounts only. Total assigned is everyone who holds the
 * department or team, whatever their status, so an inactive account still assigned is counted
 * there (and named), never under Active.
 */
export const STAFF_COUNT_RULE =
  'Active counts staff whose account is active. Total assigned counts everyone who holds the assignment: active, invited, locked and inactive staff, the same people the Staff Directory lists.';

/** "1 invited, 1 inactive": the assigned staff who are not active, or '' when all are. */
export function notActiveText(counts: StaffAssignedCounts): string {
  return [
    [counts.invited, 'invited'],
    [counts.locked, 'locked'],
    [counts.inactive, 'inactive'],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(', ');
}

/** "4 total assigned (1 invited, 1 inactive)". */
export function totalAssignedText(counts: StaffAssignedCounts): string {
  const others = notActiveText(counts);
  return `${counts.total} total assigned${others ? ` (${others})` : ''}`;
}

/** "2 active · 4 total assigned (1 invited, 1 inactive)": both numbers, each with its name. */
export const staffCountText = (counts: StaffAssignedCounts) =>
  `${counts.active} active · ${totalAssignedText(counts)}`;
