import type { FilingStatus } from '@firmivra/types';

/**
 * Client Portal Review 3 R14: "Will your spouse itemize deductions?" for Married Filing
 * Separately, asked the same way on every calculator: Yes, No or Unsure ('' until answered).
 */
export type SpouseItemizes = '' | 'YES' | 'NO' | 'UNSURE';

/** Only Yes takes the standard deduction away; Unsure is estimated as No, with the note below. */
export const spouseItemizes = (status: FilingStatus, answer: SpouseItemizes): boolean =>
  status === 'MARRIED_SEPARATE' && answer === 'YES';

/** True when the estimate rests on the Unsure guess, so the page says what changes if it's wrong. */
export const spouseUnsure = (status: FilingStatus, answer: SpouseItemizes): boolean =>
  status === 'MARRIED_SEPARATE' && answer === 'UNSURE';

export const UNSURE_SPOUSE_NOTE =
  'This estimate assumes your spouse does not itemize. If your spouse itemizes, your standard deduction is $0 and your estimated tax would be higher.';
