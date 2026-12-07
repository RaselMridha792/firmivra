/** A day as `YYYY-MM-DD` in a time zone (the firm's), for comparing with a CalendarDate. */
export function dayIn(timeZone: string | undefined, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/**
 * Bookkeeping Review 3 (report due status): an unfinished report's next due date is "Due Today"
 * (amber) on the day itself and "Overdue" (red) once that day has ended in the firm's time zone;
 * otherwise no label.
 */
export function reportDueLabel(
  dueOn: string | null | undefined,
  today: string,
): { text: 'Due Today' | 'Overdue'; tone: 'warning' | 'danger' } | null {
  if (!dueOn) return null;
  if (dueOn === today) return { text: 'Due Today', tone: 'warning' };
  if (dueOn < today) return { text: 'Overdue', tone: 'danger' };
  return null;
}
