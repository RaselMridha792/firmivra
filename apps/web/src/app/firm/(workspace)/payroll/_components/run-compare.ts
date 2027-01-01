import type { PayrollRunLine, PayrollRunRow } from '@firmivra/types';

/**
 * Payroll Review 3 (Flow-N2 "What Changed"): the run being prepared compared with the last
 * completed regular run of the same payroll client, before the provider's final approval: who was
 * added or removed, pay-rate changes, bonuses (other earnings), unusual hours and an unusual total.
 * Pure, so the screen and its tests read it the same way.
 */

const OPEN = [
  'NOT_STARTED',
  'DRAFT',
  'IN_PROGRESS',
  'READY_FOR_REVIEW',
  'APPROVED',
  'NEEDS_ATTENTION',
];
/** Hours that move this much (and at least 5 hours) are flagged. */
export const HOURS_CHANGE = 0.25;
/** A total that moves this much is flagged. */
export const TOTAL_CHANGE = 0.2;

/** The run being prepared (the newest open one) and the last completed run before it. */
export function pickRuns(runs: PayrollRunRow[]): {
  current: PayrollRunRow | null;
  previous: PayrollRunRow | null;
} {
  const byEnd = [...runs].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  const current = byEnd.find((r) => OPEN.includes(r.status)) ?? null;
  const previous =
    byEnd.find(
      (r) => r.status === 'COMPLETED' && (!current || r.periodEnd < current.periodStart),
    ) ?? null;
  return { current, previous };
}

export interface RunComparison {
  added: string[];
  removed: string[];
  rates: { name: string; from: number | null; to: number | null }[];
  bonuses: { name: string; cents: number; before: number }[];
  hours: { name: string; from: number; to: number }[];
  total: { from: number; to: number; change: number | null; unusual: boolean };
}

const pct = (from: number, to: number) => (from === 0 ? null : (to - from) / from);
/**
 * The rate a run actually paid: regular pay per hour (a line names the worker's current rate, the
 * same in every run), else the worker's rate when the line has no hours.
 */
const paidRate = (l: PayrollRunLine): number | null =>
  l.hours > 0 ? Math.round(l.regularPayCents / l.hours) : (l.worker.rateCents ?? null);

export function compareRuns(current: PayrollRunLine[], previous: PayrollRunLine[]): RunComparison {
  const before = new Map(previous.map((l) => [l.worker.id, l]));
  const now = new Map(current.map((l) => [l.worker.id, l]));
  const added = current.filter((l) => !before.has(l.worker.id)).map((l) => l.worker.displayName);
  const removed = previous.filter((l) => !now.has(l.worker.id)).map((l) => l.worker.displayName);
  const rates: RunComparison['rates'] = [];
  const bonuses: RunComparison['bonuses'] = [];
  const hours: RunComparison['hours'] = [];
  for (const l of current) {
    const p = before.get(l.worker.id);
    if (!p) {
      if (l.otherEarningsCents > 0)
        bonuses.push({ name: l.worker.displayName, cents: l.otherEarningsCents, before: 0 });
      continue;
    }
    const was = paidRate(p);
    const is = paidRate(l);
    if (was !== is) rates.push({ name: l.worker.displayName, from: was, to: is });
    if (l.otherEarningsCents > p.otherEarningsCents) {
      bonuses.push({
        name: l.worker.displayName,
        cents: l.otherEarningsCents,
        before: p.otherEarningsCents,
      });
    }
    const change = pct(p.hours, l.hours);
    if (Math.abs(l.hours - p.hours) >= 5 && (change === null || Math.abs(change) >= HOURS_CHANGE)) {
      hours.push({ name: l.worker.displayName, from: p.hours, to: l.hours });
    }
  }
  const sum = (lines: PayrollRunLine[]) => lines.reduce((t, l) => t + l.totalPayCents, 0);
  const from = sum(previous);
  const to = sum(current);
  const change = pct(from, to);
  return {
    added,
    removed,
    rates,
    bonuses,
    hours,
    total: { from, to, change, unusual: change !== null && Math.abs(change) >= TOTAL_CHANGE },
  };
}
