import { describe, expect, it } from 'vitest';
import { readAmount } from './amount-input';

describe('readAmount (Tax Returns Review 3 F29)', () => {
  it('keeps dollars and cents exactly when the firm keeps them', () => {
    expect(readAmount('2.35', 'EXACT')).toEqual({ cents: 235, saves: 235, error: null });
    expect(readAmount('$1,200.5', 'EXACT')).toEqual({ cents: 120050, saves: 120050, error: null });
    expect(readAmount('7', 'EXACT')).toEqual({ cents: 700, saves: 700, error: null });
  });
  it('refuses a third decimal instead of rounding it away', () => {
    expect(readAmount('2.345', 'EXACT').error).toBe(
      'Enter dollars and cents: at most 2 decimal places',
    );
    expect(readAmount('2.345', 'ROUND_TO_DOLLAR').cents).toBeNull();
  });
  it('shows what a rounding firm saves: cents up to the next dollar', () => {
    expect(readAmount('2.35', 'ROUND_TO_DOLLAR')).toEqual({ cents: 235, saves: 300, error: null });
    expect(readAmount('100.01', 'ROUND_TO_DOLLAR').saves).toBe(10_100);
    expect(readAmount('100', 'ROUND_TO_DOLLAR').saves).toBe(10_000);
  });
  it('refuses negatives and text; an empty box clears', () => {
    expect(readAmount('-1', 'EXACT').error).toBe('Enter an amount of zero or more');
    expect(readAmount('abc', 'EXACT').error).toBe('Enter an amount of zero or more');
    expect(readAmount('  ', 'EXACT')).toEqual({ cents: null, saves: null, error: null });
  });
});
