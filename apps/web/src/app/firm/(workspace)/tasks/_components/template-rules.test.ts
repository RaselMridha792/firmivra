import { describe, expect, it } from 'vitest';
import { assigneeRule, dueFrom, dueRule } from './template-rules';

const base = { assignmentRule: 'UNASSIGNED', assignedTo: null, dueOffsetDays: null } as const;

describe('a task template’s rules in words (M15)', () => {
  it('names who gets the task', () => {
    expect(assigneeRule(base)).toBe('Chosen on each task');
    expect(assigneeRule({ ...base, assignmentRule: 'CLIENT_TEAM' })).toBe('Client’s team');
    expect(assigneeRule({ ...base, assignmentRule: 'SPECIFIC_USER' })).toBe('A team member');
  });

  it('says when the task is due, or nothing with no rule', () => {
    expect(dueRule(base)).toBeNull();
    expect(dueRule({ ...base, dueOffsetDays: 0 })).toBe('Due the same day');
    expect(dueRule({ ...base, dueOffsetDays: 1 })).toBe('Due 1 day after');
    expect(dueRule({ ...base, dueOffsetDays: 14 })).toBe('Due 14 days after');
  });

  it('counts the due date from the firm’s own day, across a month and a year end', () => {
    expect(dueFrom('2026-12-31', 7)).toBe('2027-01-07');
    expect(dueFrom('2028-02-28', 1)).toBe('2028-02-29');
    expect(dueFrom('2026-12-31', 0)).toBe('2026-12-31');
    expect(dueFrom('2026-12-31', null)).toBe('');
  });
});
