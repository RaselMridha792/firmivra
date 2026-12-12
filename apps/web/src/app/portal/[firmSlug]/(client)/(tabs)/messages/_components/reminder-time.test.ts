// Client Portal Review 3 R11: the note reminder time, asked for in plain words.
import { describe, expect, it } from 'vitest';
import { reminderTime, toLocalInput } from './reminder-time';

const now = new Date(2026, 11, 12, 21, 0);

describe('reminderTime (R11)', () => {
  it('turns a future local time into its ISO time', () => {
    const r = reminderTime('2026-12-15T15:26', now);
    expect(r).toEqual({ ok: true, iso: new Date(2026, 11, 15, 15, 26).toISOString() });
  });

  it('asks for a time when none was picked', () => {
    expect(reminderTime('', now)).toEqual({
      ok: false,
      issue: 'Pick the date and time for your reminder',
    });
  });

  it('says to check the year when the time was typed into it', () => {
    const r = reminderTime('202603-12-15T14:06', now);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.issue).toMatch(/four digits/);
  });

  it('refuses a time that is not in the future', () => {
    expect(reminderTime('2026-12-12T21:00', now)).toEqual({
      ok: false,
      issue: 'Pick a reminder time in the future',
    });
    expect(reminderTime('0026-12-15T15:26', now).ok).toBe(false);
  });

  it('never gives the API a time it cannot read', () => {
    for (const v of ['2026-12-15T15:26', '9999-12-30T23:59']) {
      const r = reminderTime(v, now);
      expect(r.ok && r.iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }
  });

  it('writes a time back as the input shows it', () => {
    expect(toLocalInput(new Date(2026, 11, 15, 15, 26))).toBe('2026-12-15T15:26');
  });
});
