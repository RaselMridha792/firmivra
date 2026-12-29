import type { PayrollRunLine } from '@firmivra/types';

/**
 * M12: the hourly workers of a run whose hours are still missing. Someone on leave, inactive or
 * left out of the run owes none, and a salary or commission has none to send.
 */
export const missingHours = (lines: readonly PayrollRunLine[]): string[] =>
  lines
    .filter(
      (l) =>
        l.worker.payType === 'HOURLY' &&
        l.hours === 0 &&
        l.status !== 'EXCLUDED' &&
        l.worker.status !== 'ON_LEAVE' &&
        l.worker.status !== 'INACTIVE',
    )
    .map((l) => l.worker.displayName);
