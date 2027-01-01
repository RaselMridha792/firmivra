import type { StaffAssignedCounts } from '@firmivra/types';
import { notActiveText } from './staff-counts';

/**
 * A table cell's staff counts (Staff Review 3 R09): the active count and the total assigned on
 * their own lines, each with its name, then who in the total is not active. Lines, not one long
 * sentence, so a narrow column never breaks a number from its label.
 */
export function StaffCountsCell({
  counts,
  wrap = false,
}: {
  counts: StaffAssignedCounts;
  /** In a narrow card the lines may wrap; in a list they stay whole. */
  wrap?: boolean;
}) {
  const others = notActiveText(counts);
  return (
    <span
      className={`inline-flex flex-col ${wrap ? '' : 'whitespace-nowrap'}`}
      data-testid="staff-counts"
    >
      <span>{counts.active} active</span>
      <span>{counts.total} total assigned</span>
      {others ? <span className="text-xs text-muted">{others}</span> : null}
    </span>
  );
}
