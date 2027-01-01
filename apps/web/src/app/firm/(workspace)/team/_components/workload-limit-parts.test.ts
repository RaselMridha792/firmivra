import { describe, expect, it } from 'vitest';
import { LIMIT_NEEDS_MAXIMUM, limitNote, limitProblem } from './workload-limit-parts';

describe('the Workload Limit switch (Staff Review 3 R06)', () => {
  it('needs a maximum only while it is on', () => {
    expect(limitProblem(true, '')).toBe(LIMIT_NEEDS_MAXIMUM);
    expect(limitProblem(true, '   ')).toBe(LIMIT_NEEDS_MAXIMUM);
    expect(limitProblem(true, '40')).toBeNull();
    expect(limitProblem(false, '')).toBeNull();
    expect(limitProblem(false, '40')).toBeNull();
  });

  it('says what each state does: a warning when on, nothing when off, never a block', () => {
    expect(limitNote(true)).toBe(
      'On: going over the maximum warns whoever assigns the client. It never blocks.',
    );
    expect(limitNote(false)).toBe('Off: no warning and no block, whatever the maximum says.');
  });
});
