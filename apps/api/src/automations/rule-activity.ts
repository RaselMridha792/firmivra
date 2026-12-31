import type { TxClient } from '@firmivra/db';
import { zonedInstant } from '../appointments/calendar.js';
import type { BusinessCalendar } from './business-days.js';
import { ON_DATE } from './logic.js';
import { type Candidate, happenedAt, missedSince, type Timing } from './matching.js';

// Automations Review 3 (#81, Dec 29): when a rule was not acting. Pausing, resuming and the
// day a date rule was checked are already in the rule's audit history, so they are read there.

/** A time the rule was paused, from the pause to the resume. */
export interface Pause {
  from: number;
  to: number;
}

const PAUSED = ['automation_rule.paused', 'automation_rule.expired'];
const RESUMED = 'automation_rule.activated';
/** Written once per version after the first scan of a date rule's day. */
export const DATE_CHECKED = 'automation_rule.date_checked';

/** Each rule's ended pauses. One still open needs none: a paused rule is not scanned. */
export async function pausesOf(
  tx: TxClient,
  businessId: string,
  ruleIds: readonly string[],
): Promise<Map<string, Pause[]>> {
  const out = new Map<string, Pause[]>();
  if (ruleIds.length === 0) return out;
  const rows = await tx.auditLog.findMany({
    where: {
      businessId,
      entityType: 'automation_rule',
      entityId: { in: [...ruleIds] },
      action: { in: [...PAUSED, RESUMED] },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { entityId: true, action: true, createdAt: true },
  });
  const open = new Map<string, number>();
  for (const r of rows) {
    const id = r.entityId!;
    if (r.action !== RESUMED) {
      if (!open.has(id)) open.set(id, r.createdAt.getTime());
      continue;
    }
    const from = open.get(id);
    if (from === undefined) continue;
    open.delete(id);
    out.set(id, [...(out.get(id) ?? []), { from, to: r.createdAt.getTime() }]);
  }
  return out;
}

/**
 * Whether this occurrence came due, or its event happened, while the rule was paused. An event of
 * the pause stays one when its delay ends later. A date rule's day counts only when the pause ran
 * past its end: resumed on the day, the rule still acts that day.
 */
export function duringPause(
  pauses: readonly Pause[] | undefined,
  event: string,
  timing: Timing,
  c: Pick<Candidate, 'at' | 'changedAt'>,
  timezone: string,
  calendar?: BusinessCalendar,
): boolean {
  if (!pauses?.length) return false;
  if (event === ON_DATE) {
    if (!c.at) return false;
    const end = zonedInstant(timezone, c.at.toISOString().slice(0, 10), 1_440);
    return pauses.some((p) => p.from < end && end <= p.to);
  }
  const inside = (at: number | null) =>
    at !== null && pauses.some((p) => at >= p.from && at < p.to);
  return inside(missedSince(event, timing, c, timezone, calendar)) || inside(happenedAt(event, c));
}

/** A date rule's own day, when it is over in the firm's zone: its end; else null. */
export const dayOver = (onDate: string | null | undefined, today: string, timezone: string) =>
  onDate && onDate < today ? zonedInstant(timezone, onDate, 1_440) : null;

/** Whether a scan already looked at this version's day. */
export async function dateChecked(
  tx: TxClient,
  businessId: string,
  ruleId: string,
  versionId: string,
): Promise<boolean> {
  const rows = await tx.auditLog.findMany({
    where: {
      businessId,
      entityType: 'automation_rule',
      entityId: ruleId,
      action: DATE_CHECKED,
    },
    select: { metadata: true },
  });
  return rows.some((r) => (r.metadata as { versionId?: unknown } | null)?.versionId === versionId);
}
