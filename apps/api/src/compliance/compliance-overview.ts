import type { ComplianceDueDates } from '@firmivra/types';
import { adjustForHoliday, day, isoDay } from './compliance.shared.js';

/** The stored dates the four due dates come from. */
export interface DueDateFields {
  statutoryDueOn: Date | null;
  dueOn: Date;
  extensionFiledOn: Date | null;
  extendedDueOn: Date | null;
  paymentDueOn: Date | null;
}

/**
 * D05 (Compliance Review 3): the original, weekend/holiday-adjusted, extended filing and payment
 * due dates, each on its own. The original is the statutory date when one is on file (otherwise
 * the due date as entered) and is never moved; the adjusted date is the next business day when
 * the original falls on a weekend or a US federal holiday; a filing extension never moves the
 * payment date.
 */
export function dueDatesOf(d: DueDateFields): ComplianceDueDates {
  const original = d.statutoryDueOn ?? d.dueOn;
  const moved = adjustForHoliday(original, 'NEXT_BUSINESS_DAY');
  const weekday = original.getUTCDay();
  // Moved off a weekday only for a federal holiday (adjustForHoliday moves nothing else).
  const movedFor =
    moved.getTime() === original.getTime()
      ? null
      : weekday === 0 || weekday === 6
        ? 'WEEKEND'
        : 'HOLIDAY';
  return {
    original: {
      date: isoDay(original),
      basis: d.statutoryDueOn ? 'STATUTORY' : 'ENTERED',
    },
    adjusted: { date: movedFor ? isoDay(moved) : null, movedFor },
    extendedFiling: { date: day(d.extendedDueOn), filedOn: day(d.extensionFiledOn) },
    payment: {
      date: day(d.paymentDueOn),
      filingExtensionDoesNotApply: d.paymentDueOn !== null && d.extendedDueOn !== null,
    },
  };
}
