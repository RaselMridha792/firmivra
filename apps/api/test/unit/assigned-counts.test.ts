// Staff Review 3 R09: one rule for department and team staff counts.
import { describe, expect, it } from 'vitest';
import {
  assignedCounts,
  firmStaffCounts,
  NONE_ASSIGNED,
} from '../../src/departments/assigned-counts.js';

describe('assignedCounts', () => {
  it('keeps every status apart and adds them up as the total', () => {
    const counts = assignedCounts([
      { group: 'tax', status: 'ACTIVE' },
      { group: 'tax', status: 'ACTIVE' },
      { group: 'tax', status: 'INVITED' },
      { group: 'tax', status: 'LOCKED' },
      { group: 'tax', status: 'DEACTIVATED' },
      { group: 'books', status: 'DEACTIVATED' },
    ]);
    expect(counts.get('tax')).toEqual({ active: 2, invited: 1, locked: 1, inactive: 1, total: 5 });
    // An inactive account alone: nobody active, one assigned.
    expect(counts.get('books')).toEqual({
      active: 0,
      invited: 0,
      locked: 0,
      inactive: 1,
      total: 1,
    });
  });

  it('has no entry for a group nobody holds, and never changes the empty counts', () => {
    const counts = assignedCounts([{ group: 'tax', status: 'ACTIVE' }]);
    expect(counts.get('payroll')).toBeUndefined();
    expect(NONE_ASSIGNED).toEqual({ active: 0, invited: 0, locked: 0, inactive: 0, total: 0 });
  });
});

// Owner decision (Dec 23): the Total Staff card counts inactive accounts, as Total assigned does.
describe('firmStaffCounts', () => {
  it('counts every account in the total, the inactive ones included, and names each status', () => {
    expect(
      firmStaffCounts([
        { status: 'ACTIVE', count: 9 },
        { status: 'INVITED', count: 2 },
        { status: 'DEACTIVATED', count: 1 },
      ]),
    ).toEqual({ active: 9, invited: 2, locked: 0, inactive: 1, total: 12 });
  });

  it('keeps a locked account in the total and out of Active', () => {
    expect(
      firmStaffCounts([
        { status: 'ACTIVE', count: 1 },
        { status: 'LOCKED', count: 1 },
      ]),
    ).toEqual({ active: 1, invited: 0, locked: 1, inactive: 0, total: 2 });
  });

  it('is all zeros for a firm with no staff rows, and never changes the empty counts', () => {
    expect(firmStaffCounts([])).toEqual({
      active: 0,
      invited: 0,
      locked: 0,
      inactive: 0,
      total: 0,
    });
    expect(NONE_ASSIGNED.total).toBe(0);
  });
});
