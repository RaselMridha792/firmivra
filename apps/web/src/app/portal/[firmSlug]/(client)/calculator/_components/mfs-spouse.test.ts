import { describe, expect, it } from 'vitest';
import { spouseItemizes, spouseUnsure } from './mfs-spouse';

// Client Portal Review 3 R14: the spouse question means the same on every calculator.
describe('the Married Filing Separately spouse question', () => {
  it('takes the standard deduction away only on Yes', () => {
    expect(spouseItemizes('MARRIED_SEPARATE', 'YES')).toBe(true);
    for (const answer of ['', 'NO', 'UNSURE'] as const) {
      expect(spouseItemizes('MARRIED_SEPARATE', answer)).toBe(false);
    }
  });

  it('marks an estimate that rests on Unsure', () => {
    expect(spouseUnsure('MARRIED_SEPARATE', 'UNSURE')).toBe(true);
    expect(spouseUnsure('MARRIED_SEPARATE', 'YES')).toBe(false);
  });

  it('ignores an answer left over from another filing status', () => {
    expect(spouseItemizes('SINGLE', 'YES')).toBe(false);
    expect(spouseUnsure('MARRIED_JOINT', 'UNSURE')).toBe(false);
  });
});
