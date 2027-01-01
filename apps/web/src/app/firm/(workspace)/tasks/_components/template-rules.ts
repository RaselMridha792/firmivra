import type { TaskTemplate } from '@firmivra/types';

type Rules = Pick<TaskTemplate, 'assignmentRule' | 'assignedTo' | 'dueOffsetDays'>;

/** Templates Review 3 M15: who a task template gives its task to, in words. */
export const assigneeRule = (t: Rules): string =>
  t.assignmentRule === 'CLIENT_TEAM'
    ? 'Client’s team'
    : t.assignmentRule === 'SPECIFIC_USER'
      ? (t.assignedTo?.name ?? 'A team member')
      : 'Chosen on each task';

/** When its task is due, counted from the day the task is made; null with no due rule. */
export const dueRule = (t: Rules): string | null =>
  t.dueOffsetDays === null
    ? null
    : t.dueOffsetDays === 0
      ? 'Due the same day'
      : `Due ${t.dueOffsetDays} day${t.dueOffsetDays === 1 ? '' : 's'} after`;

/** The due date the template gives a task made on `today` (YYYY-MM-DD, the firm's own day). */
export function dueFrom(today: string, offsetDays: number | null | undefined): string {
  if (offsetDays == null) return '';
  const at = new Date(`${today}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + offsetDays);
  return at.toISOString().slice(0, 10);
}
