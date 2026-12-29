import { describe, expect, it } from 'vitest';
import { taskResultText, type TaskResultRow, unmovedRow } from './linked-task-results';

const row = (over: Partial<TaskResultRow>): TaskResultRow => ({
  taskId: '0199c0f0-5a00-7000-8000-000000000001',
  title: 'Fake task',
  outcome: 'UPDATED',
  previousDueOn: '2027-03-10',
  dueOn: '2027-03-01',
  reason: null,
  ...over,
});

describe('R07: each linked task says what happened to its date', () => {
  it('moved, already due, not selected and failed', () => {
    expect(taskResultText(row({}), '2027-03-01')).toBe(
      'Due date moved from Mar 10, 2027 to Mar 1, 2027.',
    );
    expect(taskResultText(row({ outcome: 'UNCHANGED' }), '2027-03-01')).toBe(
      'Already due on Mar 1, 2027; nothing changed.',
    );
    expect(taskResultText(row({ outcome: 'KEPT', dueOn: '2027-03-10' }), '2027-03-01')).toBe(
      'Not selected: its due date stays Mar 10, 2027.',
    );
    expect(
      taskResultText(
        row({ outcome: 'FAILED', dueOn: '2027-03-10', reason: 'This task is archived.' }),
        '2027-03-01',
      ),
    ).toBe('This task is archived. Its due date stays Mar 10, 2027.');
  });
});

describe('R07: a task whose date was not touched', () => {
  const task = { id: '0199c0f0-5a00-7000-8000-000000000002', title: 'Fake', dueOn: '2027-03-10' };
  it('keeps its own date as before and after', () => {
    expect(unmovedRow(task, 'KEPT')).toEqual({
      taskId: task.id,
      title: 'Fake',
      outcome: 'KEPT',
      previousDueOn: '2027-03-10',
      dueOn: '2027-03-10',
      reason: null,
    });
    expect(unmovedRow(task, 'FAILED', 'Offline').reason).toBe('Offline');
  });
});
