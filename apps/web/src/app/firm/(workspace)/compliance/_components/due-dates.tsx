'use client';

import type { ComplianceDueDates } from '@firmivra/types';
import type { ReactNode } from 'react';
import { dayText } from './compliance-shared';

/** A date with what it is based on, or a field that does not apply and why. */
function DateValue({ date, note, testId }: { date: string | null; note: string; testId: string }) {
  return (
    <span data-testid={testId} data-applies={date ? 'yes' : 'no'}>
      {date ? <span className="font-medium">{dayText(date)}</span> : 'Does not apply'}
      <span className="block text-xs text-muted">{note}</span>
    </span>
  );
}

/**
 * D05 (Compliance Review 3): the four due dates, each labelled on its own: the original date (kept
 * as it is), the date moved off a weekend or federal holiday, the extended filing date and the
 * payment due date (which a filing extension never moves). A field that does not apply says so.
 */
export function dueDateRows(dates: ComplianceDueDates): [string, ReactNode][] {
  const { original, adjusted, extendedFiling, payment } = dates;
  return [
    [
      'Original due date',
      <DateValue
        key="original"
        testId="due-original"
        date={original.date}
        note={
          original.basis === 'STATUTORY'
            ? 'The statutory date on file. It never changes.'
            : 'The due date as entered. It never changes.'
        }
      />,
    ],
    [
      'Weekend/holiday-adjusted',
      <DateValue
        key="adjusted"
        testId="due-adjusted"
        date={adjusted.date}
        note={
          adjusted.movedFor === 'WEEKEND'
            ? `${dayText(original.date)} falls on a weekend: moved to the next business day.`
            : adjusted.movedFor === 'HOLIDAY'
              ? `${dayText(original.date)} is a federal holiday: moved to the next business day.`
              : adjusted.applies
                ? `${dayText(original.date)} is a business day, so it is not moved.`
                : 'A firm date, or one its recurring schedule keeps as is, is never moved off a weekend or holiday.'
        }
      />,
    ],
    [
      'Extended filing due date',
      <DateValue
        key="extended"
        testId="due-extended"
        date={extendedFiling.date}
        note={
          extendedFiling.date
            ? `Filing extension${extendedFiling.filedOn ? ` filed ${dayText(extendedFiling.filedOn)}` : ''}. It extends the time to file only.`
            : 'No filing extension has been filed.'
        }
      />,
    ],
    [
      'Payment due date',
      <DateValue
        key="payment"
        testId="due-payment"
        date={payment.date}
        note={
          payment.date
            ? payment.filingExtensionDoesNotApply
              ? 'Still due on this date: the filing extension does not extend the time to pay.'
              : 'The date payment is due.'
            : 'No payment date is on file for this deadline.'
        }
      />,
    ],
  ];
}
