import type { TaskRow } from '@firmivra/types';
import { zonedDayKey } from '../../../../../lib/firm-zone';

/** "Oct 5, 2026" from a calendar date. */
export const dayText = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/** "5:00 PM" from HH:MM. */
export const timeText = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/**
 * The due date as a table reads it: "Today", "Tomorrow" or the date; overdue is flagged by the
 * caller. The days are the firm's (`zone`), as the API's are: by the UTC day, a task due tomorrow
 * read "Today" every evening in the US.
 */
export function dueText(
  task: Pick<TaskRow, 'dueOn' | 'dueTime' | 'allDay'>,
  zone: string | undefined,
  now = new Date(),
): string {
  if (!task.dueOn) return 'No due date';
  const today = zonedDayKey(now.toISOString(), zone);
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  const base =
    task.dueOn === today ? 'Today' : task.dueOn === tomorrow ? 'Tomorrow' : dayText(task.dueOn);
  return task.dueTime && !task.allDay ? `${base}, ${timeText(task.dueTime)}` : base;
}
