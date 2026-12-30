import { describe, expect, it } from 'vitest';
import { deadlineChecklist, deadlineEscalation, dueText, withDueDate } from './deadline-checklists';

const d = { name: 'Form 941', dueOn: '2031-05-20', daysUntilDue: 3, assignedTo: null };

describe('M16 deadline checklists', () => {
  it('says how close the deadline is', () => {
    expect(dueText(d)).toBe('is due May 20, 2031 (in 3 days)');
    expect(dueText({ ...d, daysUntilDue: 0 })).toBe('is due May 20, 2031 (today)');
    expect(dueText({ ...d, daysUntilDue: -1 })).toBe('was due May 20, 2031 (1 day ago)');
  });

  it('offers the due date only while it has not passed', () => {
    expect(deadlineChecklist(d).dueOn).toBe('2031-05-20');
    expect(deadlineChecklist({ ...d, daysUntilDue: -1 }).dueOn).toBeUndefined();
  });

  it('escalates to a manager and says who has the deadline', () => {
    const managers = [{ userId: 'u1', name: 'Olive Owner' }];
    const e = deadlineEscalation(d, managers);
    expect(e.assignees).toEqual(managers);
    expect(e.title).toBe('Escalation: Form 941');
    expect(e.details).toContain('Nobody is assigned to it.');
  });

  it('fills only the due date', () => {
    expect(withDueDate('[Due Date], [Invoice Number]', d.dueOn)).toBe(
      'May 20, 2031, [Invoice Number]',
    );
  });
});
