import {
  type PayrollClientWorkspace,
  type PayrollFrequency,
  scheduledPayDate,
} from '@firmivra/types';

export const FREQUENCY_LABEL: Record<PayrollFrequency, string> = {
  WEEKLY: 'Weekly',
  BIWEEKLY: 'Biweekly',
  SEMI_MONTHLY: 'Semi-Monthly',
  MONTHLY: 'Monthly',
};

/**
 * F01: Upcoming Payroll Runs with no run yet. With a frequency and an authorized provider, the
 * next pay date from the frequency (or the one set), "first sync pending" until data came; else
 * only what is truly missing. The frequency's date is on or after the firm's `today` (Review 3
 * F06), so with that day not known yet there is no date.
 */
export function scheduleOf(
  w: Pick<PayrollClientWorkspace, 'frequency' | 'provider' | 'nextPayrollOn' | 'lastSyncedAt'>,
  today: string | undefined,
): { on: string | null; text: string } {
  if (w.frequency && w.provider?.connected) {
    const on = w.nextPayrollOn ?? (today ? scheduledPayDate(w.frequency, today) : null);
    // Flow-N7: with no connector that syncs the provider, no sync is promised.
    const after = !w.provider.syncable
      ? `Firmivra can't sync ${w.provider.label} yet (no connector)`
      : w.lastSyncedAt
        ? 'runs appear with the next sync'
        : 'first sync pending';
    return { on, text: `${FREQUENCY_LABEL[w.frequency]} · ${after}` };
  }
  const missing = [
    w.frequency ? null : 'set a pay frequency',
    w.provider ? null : 'choose a payroll provider',
    w.provider && !w.provider.connected ? `connect ${w.provider.label} in Integrations` : null,
  ].filter(Boolean);
  const list =
    missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0];
  return { on: null, text: `To see the schedule, ${list}.` };
}
