import { describe, expect, it } from 'vitest';
import {
  spouseItemizes,
  spouseNote,
  UNANSWERED_SPOUSE_NOTE,
  UNSURE_SPOUSE_NOTE,
} from './mfs-spouse';

// Client Portal Review 3 R14: the spouse question means the same on every calculator.
describe('the Married Filing Separately spouse question', () => {
  it('takes the standard deduction away only on Yes', () => {
    expect(spouseItemizes('MARRIED_SEPARATE', 'YES')).toBe(true);
    for (const answer of ['', 'NO', 'UNSURE'] as const) {
      expect(spouseItemizes('MARRIED_SEPARATE', answer)).toBe(false);
    }
  });

  it('says when the estimate rests on Unsure', () => {
    expect(spouseNote('MARRIED_SEPARATE', 'UNSURE')).toBe(UNSURE_SPOUSE_NOTE);
    expect(spouseNote('MARRIED_SEPARATE', 'YES')).toBeNull();
    expect(spouseNote('MARRIED_SEPARATE', 'NO')).toBeNull();
  });

  it('never treats a blank answer as a quiet No: it asks for the answer', () => {
    expect(spouseNote('MARRIED_SEPARATE', '')).toBe(UNANSWERED_SPOUSE_NOTE);
    expect(UNANSWERED_SPOUSE_NOTE).toContain('Will your spouse itemize deductions?');
  });

  it('ignores an answer left over from another filing status', () => {
    expect(spouseItemizes('SINGLE', 'YES')).toBe(false);
    expect(spouseNote('MARRIED_JOINT', 'UNSURE')).toBeNull();
    expect(spouseNote('SINGLE', '')).toBeNull();
  });
});
