import type { TaxAmountRounding } from '@firmivra/types';

/**
 * Tax Returns Review 3 F29: an amount typed in a return's dialog, read the way the firm keeps
 * amounts (Settings › Tax Statuses). Dollars and cents only: a third decimal is refused instead
 * of being rounded away without a word (2.345 was saved as 2.35). When the firm rounds, `saves`
 * is what Save keeps: any cents up to the next whole dollar, as the API does.
 */
export interface AmountInput {
  /** What was typed, in cents; null when the box is empty or the text is not an amount. */
  cents: number | null;
  /** What Save keeps, in cents (the rounded figure when the firm rounds). */
  saves: number | null;
  error: string | null;
}

export function readAmount(text: string, rounding: TaxAmountRounding): AmountInput {
  const t = text.trim().replace(/[$,\s]/g, '');
  if (t === '') return { cents: null, saves: null, error: null };
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(t)) {
    return { cents: null, saves: null, error: 'Enter an amount of zero or more' };
  }
  const [, decimals = ''] = t.split('.');
  if (decimals.length > 2) {
    return {
      cents: null,
      saves: null,
      error: 'Enter dollars and cents: at most 2 decimal places',
    };
  }
  const [whole = '0', part = ''] = t.split('.');
  const cents = Number(whole || '0') * 100 + Number(part.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents)) {
    return { cents: null, saves: null, error: 'Enter an amount of zero or more' };
  }
  const saves = rounding === 'ROUND_TO_DOLLAR' ? Math.ceil(cents / 100) * 100 : cents;
  return { cents, saves, error: null };
}

/** The line under the amount box: how this firm keeps amounts. */
export const roundingHint = (rounding: TaxAmountRounding) =>
  rounding === 'ROUND_TO_DOLLAR'
    ? 'Your firm rounds up figures: any cents go up to the next whole dollar ($2.35 is saved as $3). Owners and Admins change this in Settings › Tax Statuses.'
    : 'Kept exactly as entered, to the cent. Owners and Admins can choose to round up figures in Settings › Tax Statuses.';
