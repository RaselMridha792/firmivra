import { describe, expect, it } from 'vitest';
import { checkDemoForm, demoSelection, EMPTY_DEMO_FORM, TIME_ZONE_OPTIONS } from './schedule-demo';

const filled = {
  ...EMPTY_DEMO_FORM,
  timeOfDay: 'AFTERNOON' as const,
  timeZone: 'America/Chicago' as const,
  name: ' Alex Example ',
  email: 'Alex@Example.com',
  phone: '',
};

describe('schedule demo form (FIR-70 H07)', () => {
  it('offers the five time zones of the design, UTC first', () => {
    expect(TIME_ZONE_OPTIONS.map((o) => o.value)).toEqual([
      'UTC',
      'America/New_York',
      'America/Chicago',
      'America/Denver',
      'America/Los_Angeles',
    ]);
    expect(EMPTY_DEMO_FORM.timeZone).toBe('UTC');
  });

  it('writes the selection line with the design labels', () => {
    expect(demoSelection(filled)).toBe('Afternoon · Central Time — America/Chicago');
    expect(demoSelection(EMPTY_DEMO_FORM)).toBe('UTC — Coordinated Universal Time');
  });

  it('accepts a filled form; an empty phone is left out', () => {
    const checked = checkDemoForm(filled);
    expect(checked.ok).toBe(true);
    if (checked.ok) {
      expect(checked.body).toMatchObject({ timeOfDay: 'AFTERNOON', timeZone: 'America/Chicago' });
    }
  });

  it('names each missing or wrong field with a plain message', () => {
    const checked = checkDemoForm({ ...EMPTY_DEMO_FORM, email: 'nope', phone: 'call me' });
    expect(checked).toEqual({
      ok: false,
      errors: {
        timeOfDay: 'Choose a preferred time of day.',
        name: 'Enter your name.',
        email: 'Enter a valid email address.',
        phone: 'Enter the phone number with its country code.',
      },
    });
  });

  it('refuses a name over 120 characters with its own message', () => {
    const checked = checkDemoForm({ ...filled, name: 'x'.repeat(121) });
    expect(checked).toEqual({ ok: false, errors: { name: 'Use at most 120 characters.' } });
  });

  it('accepts a US phone without +1, as the API does', () => {
    expect(checkDemoForm({ ...filled, phone: '(555) 010-0199' }).ok).toBe(true);
  });
});
