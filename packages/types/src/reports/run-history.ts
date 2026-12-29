import type { ReportDeliveryStatus, ReportRunStatus } from '../db-enums.js';

// Reports Review 3 rows 02 and 03: what a scheduled run came to, in words. The API and the mock
// share these, so a screen never says "Delivered" for something nothing confirmed.

/**
 * Making a report and delivering it are two things. QUEUED: still to be made or sent. SENT: the
 * email service took it, and nothing confirms it arrived. DELIVERED: every delivery is confirmed.
 * FAILED: it was not made, or at least one delivery failed. NOT_SENT: made with nobody to send it
 * to (Run Now).
 */
export type ReportRunOutcome = 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'CANCELED' | 'NOT_SENT';

export function reportRunOutcome(
  status: ReportRunStatus,
  deliveries: readonly ReportDeliveryStatus[],
): ReportRunOutcome {
  if (status === 'CANCELED' || status === 'FAILED') return status;
  if (status !== 'SUCCEEDED') return 'QUEUED';
  if (deliveries.length === 0) return 'NOT_SENT';
  for (const s of ['QUEUED', 'FAILED', 'SENT', 'CANCELED'] as const)
    if (deliveries.includes(s)) return s;
  return 'DELIVERED';
}

/** Why a run or a delivery failed, and what to do about it. Never an address or report data. */
export const REPORT_RUN_REASONS = {
  missed:
    'Reports were not running at this time, so this one was skipped. Use Run Now if you still need it.',
  interrupted: 'The run stopped before it finished. Use Run Now to try again.',
  storage_failed: 'The report file could not be saved. Use Run Now to try again.',
  generation_failed: 'The report could not be made. Open the report to check it, then use Run Now.',
  owner_not_active:
    'The person who made this schedule is no longer active. Schedule the report again from an active account.',
  report_not_allowed:
    'The person who made this schedule can no longer open this report. An Owner or Admin can schedule it again.',
  report_unavailable:
    'The report was archived or can no longer be opened. Restore it, or delete this schedule.',
  report_failed: 'The report was not made, so nothing was sent.',
  recipient_not_active: 'Their account is not active. Edit the schedule to choose someone else.',
  recipient_not_allowed:
    'They may not open this report. Share it with them, or edit the schedule to remove them.',
  email_failed: 'The email service did not accept the message. Check their email address.',
  email_off: 'Email is turned off, so no email was sent. Use the in-app notice instead.',
  bell_failed: 'The in-app notice could not be saved.',
  too_late: 'It could not be sent in time, so it was not sent late.',
} as const;
export type ReportRunReasonCode = keyof typeof REPORT_RUN_REASONS;

/** The words for a stored code; a code this version does not know still says it failed. */
export const reportRunReason = (code: string | null): string | null =>
  code === null
    ? null
    : ((REPORT_RUN_REASONS as Record<string, string>)[code] ?? 'It did not finish. Try Run Now.');
