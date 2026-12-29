import { describe, expect, it } from 'vitest';
import { monthOptions, quarterOptions, stepsFrom, stepsProblem } from './workflow-steps';

describe('the steps and periods of a Bookkeeping workflow (M11)', () => {
  it('reads one step from each line and says what is wrong with them', () => {
    expect(stepsFrom(' One \n\n Two\n')).toEqual(['One', 'Two']);
    expect(stepsProblem(['One'])).toBeNull();
    expect(stepsProblem([])).toBe('Add at least one step.');
    expect(stepsProblem(Array.from({ length: 51 }, () => 'x'))).toBe('Use up to 50 steps.');
    expect(stepsProblem(['ok', 'x'.repeat(201)])).toBe('Step 2 is longer than 200 characters.');
  });

  it('offers first days, newest first, across a year’s end', () => {
    const now = new Date(2027, 0, 15);
    expect(monthOptions(now).slice(0, 2)).toEqual([
      { value: '2027-01-01', label: 'January 2027' },
      { value: '2026-12-01', label: 'December 2026' },
    ]);
    expect(quarterOptions(now).slice(0, 2)).toEqual([
      { value: '2027-01-01', label: 'Q1 2027' },
      { value: '2026-10-01', label: 'Q4 2026' },
    ]);
  });
});
