import { describe, expect, it } from 'vitest';
import {
  notActiveText,
  staffBreakdownText,
  staffCountText,
  totalAssignedText,
} from './staff-counts';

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

// Owner decision (Dec 23): the Total Staff card counts inactive accounts and names each part.
describe('Total Staff breakdown', () => {
  it('names the total, the active count and every other status that has someone', () => {
    expect(staffBreakdownText({ active: 9, invited: 2, locked: 0, inactive: 1, total: 12 })).toBe(
      '12 total · 9 active · 2 invited · 1 inactive',
    );
    expect(staffBreakdownText({ active: 3, invited: 1, locked: 1, inactive: 1, total: 6 })).toBe(
      '6 total · 3 active · 1 invited · 1 locked · 1 inactive',
    );
  });

  it('still names both numbers when everyone is active, so they never read as one', () => {
    expect(staffBreakdownText({ active: 4, invited: 0, locked: 0, inactive: 0, total: 4 })).toBe(
      '4 total · 4 active',
    );
  });

  it('shows a firm with only an inactive account as one in total and none active', () => {
    expect(staffBreakdownText({ active: 0, invited: 0, locked: 0, inactive: 1, total: 1 })).toBe(
      '1 total · 0 active · 1 inactive',
    );
  });
});
