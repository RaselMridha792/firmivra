import type { FilingStatus } from '@firmivra/types';

/**
 * Client Portal Review 3 R14: "Will your spouse itemize deductions?" for Married Filing
 * Separately, asked the same way on every calculator: Yes, No or Unsure ('' until answered).
 */
export type SpouseItemizes = '' | 'YES' | 'NO' | 'UNSURE';

/** Only Yes takes the standard deduction away; Unsure is estimated as No, with the note below. */
export const spouseItemizes = (status: FilingStatus, answer: SpouseItemizes): boolean =>
  status === 'MARRIED_SEPARATE' && answer === 'YES';

export const UNSURE_SPOUSE_NOTE =
  'This estimate assumes your spouse does not itemize. If your spouse itemizes, your standard deduction is $0 and your estimated tax would be higher.';

/** R14: unknown is not No. Until the question is answered, the page says the estimate assumes it. */
export const UNANSWERED_SPOUSE_NOTE = `Answer "Will your spouse itemize deductions?" above. ${UNSURE_SPOUSE_NOTE}`;

/**
 * What the page says when the estimate rests on a guess about the spouse (Married Filing
 * Separately only): Unsure, or not answered yet (the lead's Dec 13 review: a blank answer was
 * quietly estimated as No). Null when the answer is Yes or No, or the status is another.
 */
export const spouseNote = (status: FilingStatus, answer: SpouseItemizes): string | null =>
  status !== 'MARRIED_SEPARATE'
    ? null
    : answer === 'UNSURE'
      ? UNSURE_SPOUSE_NOTE
      : answer === ''
        ? UNANSWERED_SPOUSE_NOTE
        : null;
