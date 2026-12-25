// Staff Review 3 R06: the Workload Limit switch's rule on a save, and the limit the assignment
// warning compares with.
import { describe, expect, it } from 'vitest';
import { workloadSwitch } from '../../src/staff/staff-write.service.js';
import { activeLimit } from '../../src/team/team.service.js';

const saved = (maxWorkload: number | null, workloadLimitEnabled: boolean) => ({
  maxWorkload,
  workloadLimitEnabled,
});

describe('workloadSwitch', () => {
  it('saves the switch the screen sent', () => {
    expect(workloadSwitch({ workloadLimitEnabled: true, maxWorkload: 40 }, null)).toBe(true);
    expect(workloadSwitch({ workloadLimitEnabled: true }, saved(40, false))).toBe(true);
    expect(workloadSwitch({ workloadLimitEnabled: false }, saved(40, true))).toBe(false);
    expect(workloadSwitch({ workloadLimitEnabled: false, maxWorkload: 12 }, null)).toBe(false);
  });

  it('refuses on without a maximum, sent or saved', () => {
    expect(() => workloadSwitch({ workloadLimitEnabled: true }, null)).toThrow(/maximum/);
    expect(() => workloadSwitch({ workloadLimitEnabled: true }, saved(null, false))).toThrow();
    expect(() =>
      workloadSwitch({ workloadLimitEnabled: true, maxWorkload: null }, saved(40, true)),
    ).toThrow();
  });

  it('leaves the switch alone when it was not sent: a number alone turns nothing on', () => {
    expect(workloadSwitch({ maxWorkload: 40 }, null)).toBeUndefined();
    expect(workloadSwitch({ maxWorkload: 25 }, saved(40, true))).toBeUndefined();
    expect(workloadSwitch({}, saved(40, true))).toBeUndefined();
    expect(workloadSwitch(undefined, saved(40, true))).toBeUndefined();
  });

  it('turns off with a cleared maximum, as the database requires', () => {
    expect(workloadSwitch({ maxWorkload: null }, saved(40, true))).toBe(false);
    expect(workloadSwitch({ maxWorkload: null }, saved(40, false))).toBeUndefined();
  });
});

describe('activeLimit', () => {
  it('is the maximum only while the switch is on', () => {
    expect(activeLimit(saved(40, true))).toBe(40);
    expect(activeLimit(saved(40, false))).toBeNull();
    expect(activeLimit(saved(null, false))).toBeNull();
    expect(activeLimit(undefined)).toBeNull();
  });
});
