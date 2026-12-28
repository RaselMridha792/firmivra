import type { LinkedTaskDateResult } from '@firmivra/types';
import { dayText } from './day-text';

/**
 * Compliance Review 3, R07: a linked task's row in the results after a due date change. The API
 * answers for the tasks staff chose; a task not chosen is KEPT (its date was not touched).
 */
export type TaskResultRow = Omit<LinkedTaskDateResult, 'outcome'> & {
  outcome: LinkedTaskDateResult['outcome'] | 'KEPT';
};

export const OUTCOME_LABEL: Record<TaskResultRow['outcome'], string> = {
  UPDATED: 'Updated',
  UNCHANGED: 'Already on this date',
  FAILED: 'Not updated',
  KEPT: 'Not selected',
};

export const OUTCOME_TONE = {
  UPDATED: 'success',
  UNCHANGED: 'info',
  FAILED: 'danger',
  KEPT: 'neutral',
} as const satisfies Record<TaskResultRow['outcome'], string>;

const due = (d: string | null) => (d ? dayText(d) : 'no due date');

/** What happened to the task, in the firm's words. */
export function taskResultText(r: TaskResultRow, newDue: string): string {
  switch (r.outcome) {
    case 'UPDATED':
      return `Due date moved from ${due(r.previousDueOn)} to ${dayText(newDue)}.`;
    case 'UNCHANGED':
      return `Already due on ${dayText(newDue)}; nothing changed.`;
    case 'KEPT':
      return `Not selected: its due date stays ${due(r.dueOn)}.`;
    case 'FAILED':
      return `${r.reason ?? 'It could not be saved.'} Its due date stays ${due(r.dueOn)}.`;
  }
}

/** A task whose date was not touched: not chosen (KEPT), or the whole request failed. */
export function unmovedRow(
  task: { id: string; title: string; dueOn: string | null },
  outcome: 'KEPT' | 'FAILED',
  reason: string | null = null,
): TaskResultRow {
  return {
    taskId: task.id,
    title: task.title,
    outcome,
    previousDueOn: task.dueOn,
    dueOn: task.dueOn,
    reason,
  };
}
