import type { MembershipStatus, StaffAssignedCounts } from '@firmivra/types';

export const NONE_ASSIGNED: StaffAssignedCounts = {
  active: 0,
  invited: 0,
  locked: 0,
  inactive: 0,
  total: 0,
};

const FIELD: Record<MembershipStatus, 'active' | 'invited' | 'locked' | 'inactive'> = {
  ACTIVE: 'active',
  INVITED: 'invited',
  LOCKED: 'locked',
  DEACTIVATED: 'inactive',
};

/**
 * Staff Review 3 R09: the staff who hold each department or team, by account status. One rule for
 * the list, the details and the Staff Directory: Active is the active accounts only; Total
 * assigned is every status added up, so an inactive account that still holds the group is counted
 * there and nowhere else.
 */
export function assignedCounts(
  rows: readonly { group: string; status: MembershipStatus }[],
): Map<string, StaffAssignedCounts> {
  const out = new Map<string, StaffAssignedCounts>();
  for (const row of rows) {
    const counts = out.get(row.group) ?? { ...NONE_ASSIGNED };
    counts[FIELD[row.status]] += 1;
    counts.total += 1;
    out.set(row.group, counts);
  }
  return out;
}

/**
 * Staff Review 3 R09 (owner decision, Dec 23): the firm's whole staff by account status, for the
 * Total Staff card. The same rule as a group's "Total assigned": every account counts once,
 * inactive ones included, and Active is the active accounts only.
 */
export function firmStaffCounts(
  byStatus: readonly { status: MembershipStatus; count: number }[],
): StaffAssignedCounts {
  const counts = { ...NONE_ASSIGNED };
  for (const row of byStatus) {
    counts[FIELD[row.status]] += row.count;
    counts.total += row.count;
  }
  return counts;
}
