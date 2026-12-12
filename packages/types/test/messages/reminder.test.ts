// Client Portal Review 3 R11: a note reminder time the check can't read is answered in plain words.
import { describe, expect, it } from 'vitest';
import { SaveMyNoteRequest, SetNoteReminderRequest } from '../../src/messages/schemas.js';

const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
const issue = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? null : r.error!.issues[0]!.message;

describe('note reminder time (R11)', () => {
  it('takes a time in the future', () => {
    expect(SetNoteReminderRequest.safeParse({ remindAt: future }).success).toBe(true);
    expect(SaveMyNoteRequest.safeParse({ body: 'x', remindAt: future }).success).toBe(true);
  });

  it('asks for the date and time, never "Invalid ISO datetime"', () => {
    for (const remindAt of ['', '2026-12-15T', '+202603-12-15T14:06:00.000Z', 'soon']) {
      const set = issue(SetNoteReminderRequest.safeParse({ remindAt }));
      const save = issue(SaveMyNoteRequest.safeParse({ body: 'x', remindAt }));
      expect([set, save]).toEqual([
        'Pick the date and time for your reminder',
        'Pick the date and time for your reminder',
      ]);
    }
  });

  it('asks for a time in the future', () => {
    expect(issue(SetNoteReminderRequest.safeParse({ remindAt: '2020-01-01T00:00:00Z' }))).toBe(
      'Pick a time in the future',
    );
  });
});
