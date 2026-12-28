// Compliance Review 3 (firmivra-team #91), R08 and R09: a formula date from the client's saved
// fiscal year-end, and the liability year a rule needs. Pure functions, unit-tested.

import { dayText } from './compliance.shared.js';

/** How a formula date was found for a client. */
export type FiscalBasis = 'FISCAL_YEAR' | 'CALENDAR_FALLBACK' | 'UNKNOWN';

export interface FiscalDue {
  /** The due date (`YYYY-MM-DD`). */
  dueOn: string;
  /** The year-end the date counts from (`YYYY-MM-DD`). */
  yearEnd: string;
  /**
   * FISCAL_YEAR: the client's saved fiscal year-end. CALENDAR_FALLBACK: none saved, and the client
   * files by the calendar year (an individual), so Dec 31 is used and labelled. UNKNOWN: none
   * saved for a business, so the calendar-year date is only shown until staff check it.
   */
  basis: FiscalBasis;
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const dayOf = (year: number, month: number, day: number) =>
  `${year}-${pad(month)}-${pad(Math.min(day, lastDay(year, month)))}`;

/**
 * R08: the `day` of the month `monthsAfterYearEnd` months after the client's year-end, for the
 * year-end whose due date falls in the calendar's effective year (a calendar is one year's dates).
 * A day past the month's end is its last day (the 31st of a 30-day month is the 30th).
 */
export function fiscalDueDate(
  rule: { monthsAfterYearEnd: number; day: number },
  effectiveYear: number,
  facts: {
    fiscalYearEndMonth: number | null;
    fiscalYearEndDay: number | null;
  } | null,
  accountType: string,
): FiscalDue {
  const month = facts?.fiscalYearEndMonth ?? null;
  const basis: FiscalBasis =
    month !== null ? 'FISCAL_YEAR' : accountType === 'INDIVIDUAL' ? 'CALENDAR_FALLBACK' : 'UNKNOWN';
  const endMonth = month ?? 12;
  const endDay = month !== null ? (facts?.fiscalYearEndDay ?? 31) : 31;
  // Months from the January of the year-end to the due month: the due date falls in the
  // calendar's year, so the year-end is that many whole years before it.
  const offset = endMonth - 1 + rule.monthsAfterYearEnd;
  return {
    dueOn: dayOf(effectiveYear, (offset % 12) + 1, rule.day),
    yearEnd: dayOf(effectiveYear - Math.floor(offset / 12), endMonth, endDay),
    basis,
  };
}

/** R08: the basis of a formula date, in the words the suggestion keeps. */
export function fiscalReason(due: FiscalDue): string {
  switch (due.basis) {
    case 'FISCAL_YEAR':
      return `fiscal year-end ${dayText(due.yearEnd)} (saved on the client), due ${dayText(due.dueOn)}`;
    case 'CALENDAR_FALLBACK':
      return `calendar-year fallback: no fiscal year-end saved, so the year ending ${dayText(due.yearEnd)} is used, due ${dayText(due.dueOn)}`;
    case 'UNKNOWN':
      return `fiscal year-end unknown: none is saved on the client; the calendar-year date ${dayText(due.dueOn)} is shown until one is saved`;
  }
}

/**
 * How the date of a recorded suggestion was found, read from the words fiscalReason kept in its
 * reason; null when the date was given, or was not a formula's.
 */
export function fiscalBasisOf(reason: string): FiscalBasis | null {
  if (/; fiscal year-end unknown: /.test(reason)) return 'UNKNOWN';
  if (/; calendar-year fallback: /.test(reason)) return 'CALENDAR_FALLBACK';
  if (/; fiscal year-end \w{3} \d{1,2}, \d{4} \(saved on the client\), due /.test(reason)) {
    return 'FISCAL_YEAR';
  }
  return null;
}

/** The criteria key that names the liability year a rule needs (R09). */
export const LIABILITY_YEAR_KEY = 'liabilityTaxYear';

/**
 * R09: whether the client's prior-year liability is for the year the rule needs. Null when it is
 * (or the rule names no year); otherwise why the client needs review: an amount for another year
 * is never compared with the rule's threshold.
 */
export function liabilityYearIssue(
  required: number | null,
  clientYear: number | null | undefined,
): string | null {
  if (required === null) return null;
  if (clientYear === null || clientYear === undefined) {
    return `the year of the client's prior-year liability is not recorded (the rule needs the ${required} liability)`;
  }
  if (clientYear !== required) {
    return `the client's prior-year liability is for ${clientYear}; this rule needs the ${required} liability`;
  }
  return null;
}

/** The liability year a rule's criteria name, or null. */
export function requiredLiabilityYear(criteria: Record<string, unknown>): number | null {
  const v = criteria[LIABILITY_YEAR_KEY];
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}
