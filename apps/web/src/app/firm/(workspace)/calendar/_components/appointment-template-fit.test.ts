import { STARTER_TEMPLATES } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  isCancelWords,
  isChangeWords,
  isNoShowWords,
  isReminderWords,
} from './appointment-template-fit';

const starters = STARTER_TEMPLATES.filter((t) => t.kind === 'APPOINTMENT').map((t) => t.name);

describe('Appointment templates suggested for each action (M03)', () => {
  it('suggests the starters about that action, and only those', () => {
    expect(starters.filter(isNoShowWords)).toEqual(['Missed Appointment / No-Show Follow-Up']);
    expect(starters.filter(isChangeWords)).toEqual(['Appointment Rescheduled']);
    expect(starters.filter(isReminderWords)).toEqual([
      'Appointment Reminder — 24 Hours',
      'Appointment Reminder — 1 Hour',
    ]);
    // No starter is about a cancel; a firm's own one is.
    expect(starters.filter(isCancelWords)).toEqual([]);
    expect(isCancelWords('Appointment Cancelled (our side)')).toBe(true);
  });

  it('does not suggest a confirmation or a follow-up for the other actions', () => {
    for (const fit of [isCancelWords, isNoShowWords, isChangeWords, isReminderWords]) {
      expect(fit('Appointment Confirmation')).toBe(false);
      expect(fit('Post-Appointment Follow-Up')).toBe(false);
    }
  });
});
