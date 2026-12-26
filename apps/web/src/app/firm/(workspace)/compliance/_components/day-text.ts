/** "Oct 5, 2026" from a calendar date. Plain TypeScript, so unit-tested helpers can use it. */
export const dayText = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
