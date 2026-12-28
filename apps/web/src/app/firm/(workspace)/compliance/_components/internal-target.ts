import type { ComplianceInternalTarget } from '@firmivra/types';
import { dayText, timeText } from './day-text';

/** P18 / D05: "Jan 13, 2027 by 3:00 PM": the firm's target, with its cut-off when it has one. */
export const targetText = (t: ComplianceInternalTarget): string =>
  `${dayText(t.on)}${t.cutoffTime ? ` by ${timeText(t.cutoffTime)}` : ''}`;

const SETTING = {
  PAYROLL_LEAD_TIME: 'Payroll Settings',
  TAX_PAYMENT_LEAD_TIME: 'Tax Payment Settings',
} as const;

/** Where the target comes from, and that it has gone by on an open deadline. */
export function targetBasis(t: ComplianceInternalTarget): string {
  const days = t.leadBusinessDays ?? 0;
  const from =
    t.basis === 'FIRM_DATE'
      ? 'The due date your firm set on this deadline.'
      : days === 0
        ? `The official day itself, from ${SETTING[t.basis]}.`
        : `${days} business ${days === 1 ? 'day' : 'days'} before the official date, from ${SETTING[t.basis]}.`;
  return t.passed ? `${from} This target has passed.` : from;
}
