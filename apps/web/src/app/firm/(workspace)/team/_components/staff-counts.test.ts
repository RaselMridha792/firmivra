import { describe, expect, it } from 'vitest';
import { notActiveText, staffCountText, totalAssignedText } from './staff-counts';

// Staff Review 3 R09: the two numbers always carry their own names.
describe('staff counts', () => {
  it('names the active count and the total, and who in the total is not active', () => {
    const counts = { active: 2, invited: 1, locked: 0, inactive: 1, total: 4 };
    expect(notActiveText(counts)).toBe('1 invited, 1 inactive');
    expect(totalAssignedText(counts)).toBe('4 total assigned (1 invited, 1 inactive)');
    expect(staffCountText(counts)).toBe('2 active · 4 total assigned (1 invited, 1 inactive)');
  });

  it('shows an inactive account as assigned, never as active', () => {
    expect(staffCountText({ active: 0, invited: 0, locked: 0, inactive: 1, total: 1 })).toBe(
      '0 active · 1 total assigned (1 inactive)',
    );
  });

  it('adds nothing in brackets when everyone assigned is active', () => {
    const counts = { active: 3, invited: 0, locked: 0, inactive: 0, total: 3 };
    expect(notActiveText(counts)).toBe('');
    expect(staffCountText(counts)).toBe('3 active · 3 total assigned');
  });
});
