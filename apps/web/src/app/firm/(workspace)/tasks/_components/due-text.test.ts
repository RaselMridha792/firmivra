import { expect, it } from 'vitest';
import { dueText } from './due-text';

// 7 PM on Dec 28 in Chicago, already Dec 29 by the UTC day.
const evening = new Date('2026-12-29T01:00:00Z');
const due = (dueOn: string | null) => ({ dueOn, dueTime: null, allDay: true });

it("reads Today and Tomorrow by the firm's day, not the UTC day", () => {
  expect(dueText(due('2026-12-28'), 'America/Chicago', evening)).toBe('Today');
  expect(dueText(due('2026-12-29'), 'America/Chicago', evening)).toBe('Tomorrow');
  expect(dueText(due('2026-12-30'), 'America/Chicago', evening)).toBe('Dec 30, 2026');
  expect(dueText(due(null), 'America/Chicago', evening)).toBe('No due date');
});
