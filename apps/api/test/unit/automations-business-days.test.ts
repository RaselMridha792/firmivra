import { describe, expect, it } from 'vitest';
import {
  type BusinessCalendar,
  STANDARD_HOURS,
  businessDateShifted,
  businessDaysLater,
  businessDaysShifted,
  hoursOf,
  isBusinessDay,
  upcomingClosedDays,
} from '../../src/automations/business-days.js';
import { delayWords } from '../../src/automations/logic.js';
import { timingHolds } from '../../src/automations/matching.js';

// Automations Review 3 R20: business days in the firm's zone, hours and closed days. Dec 14, 2026
// is a Monday; New York is UTC-5 in December and UTC-4 before Nov 1, 2026.
const NY = 'America/New_York';
const cal = (over: Partial<BusinessCalendar> = {}): BusinessCalendar => ({
  timezone: NY,
  hours: STANDARD_HOURS,
  closed: [],
  ...over,
});
const at = (iso: string) => new Date(iso);
const later = (from: string, days: number, c = cal()) =>
  businessDaysLater(at(from), days, c).toISOString();

describe('business days (Automations Review 3 R20)', () => {
  it('inside opening hours the same day counts, and the time of day is kept', () => {
    // Monday 10:00 New York, one business day: Tuesday 10:00.
    expect(later('2026-12-14T15:00:00Z', 1)).toBe('2026-12-15T15:00:00.000Z');
    // Friday 10:00, one business day: Monday 10:00 (the weekend is skipped).
    expect(later('2026-12-18T15:00:00Z', 1)).toBe('2026-12-21T15:00:00.000Z');
  });

  it('after closing, before opening or on a weekend it starts at the next opening', () => {
    // Monday 18:00: starts Tuesday 9:00, so one business day is Wednesday 9:00.
    expect(later('2026-12-14T23:00:00Z', 1)).toBe('2026-12-16T14:00:00.000Z');
    // Monday 7:00: starts Monday 9:00; one business day is Tuesday 9:00.
    expect(later('2026-12-14T12:00:00Z', 1)).toBe('2026-12-15T14:00:00.000Z');
    // Saturday noon, no days: the next opening, Monday 9:00.
    expect(later('2026-12-19T17:00:00Z', 0)).toBe('2026-12-21T14:00:00.000Z');
    // Saturday noon, one business day: Tuesday 9:00.
    expect(later('2026-12-19T17:00:00Z', 1)).toBe('2026-12-22T14:00:00.000Z');
  });

  it('skips a day the firm calendar closes the whole firm', () => {
    const holiday = cal({
      closed: [{ startsAt: at('2026-12-15T05:00:00Z'), endsAt: at('2026-12-16T05:00:00Z') }],
    });
    expect(isBusinessDay(holiday, '2026-12-15')).toBe(false);
    // Monday 10:00, one business day, Tuesday closed: Wednesday 10:00.
    expect(later('2026-12-14T15:00:00Z', 1, holiday)).toBe('2026-12-16T15:00:00.000Z');
    // A block over part of a day leaves the day open.
    const part = cal({
      closed: [{ startsAt: at('2026-12-15T14:00:00Z'), endsAt: at('2026-12-15T16:00:00Z') }],
    });
    expect(isBusinessDay(part, '2026-12-15')).toBe(true);
  });

  it('counts a closure in the past when shifting from a past event', () => {
    const anchor = '2026-12-10T15:00:00Z'; // Thursday, 10:00 in New York
    const holiday = cal({
      closed: [{ startsAt: at('2026-12-11T05:00:00Z'), endsAt: at('2026-12-12T05:00:00Z') }],
    });
    expect(later(anchor, 2)).toBe('2026-12-14T15:00:00.000Z');
    expect(later(anchor, 2, holiday)).toBe('2026-12-15T15:00:00.000Z');
  });

  it('uses the firm’s own hours, and never lands after a shorter day’s closing', () => {
    const t = (h: number, m = 0) => new Date(Date.UTC(1970, 0, 1, h, m));
    const hours = hoursOf([
      { weekday: 4, opensAt: t(8), closesAt: t(12) },
      { weekday: 4, opensAt: t(13), closesAt: t(18) },
      { weekday: 5, opensAt: t(8), closesAt: t(13) },
    ]);
    expect(hours.get(4)).toEqual({ open: 480, close: 1080 });
    expect(hours.has(1)).toBe(false);
    // Thursday 15:00, one business day: Friday, but Friday closes at 13:00.
    expect(later('2026-12-17T20:00:00Z', 1, cal({ hours }))).toBe('2026-12-18T18:00:00.000Z');
    // No hours stored: Monday to Friday, 9:00 to 17:00.
    expect(hoursOf([])).toBe(STANDARD_HOURS);
  });

  it('counts Monday to Friday only, even for an office that opens on a weekend', () => {
    const t = (h: number, m = 0) => new Date(Date.UTC(1970, 0, 1, h, m));
    const hours = hoursOf([
      ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, opensAt: t(9), closesAt: t(17) })),
      { weekday: 6, opensAt: t(10), closesAt: t(14) },
      { weekday: 0, opensAt: t(10), closesAt: t(14) },
    ]);
    expect([...hours.keys()].sort()).toEqual([1, 2, 3, 4, 5]);
    const weekdays = cal({ hours });
    // Saturday Dec 12 and Sunday Dec 13, 2026 are never business days.
    expect(isBusinessDay(weekdays, '2026-12-12')).toBe(false);
    expect(isBusinessDay(weekdays, '2026-12-13')).toBe(false);
    // Friday 10:00, one business day: Monday 10:00, not Saturday.
    expect(later('2026-12-11T15:00:00Z', 1, weekdays)).toBe('2026-12-14T15:00:00.000Z');
    // Saturday noon, during the office's weekend opening: it starts Monday at opening.
    expect(later('2026-12-12T17:00:00Z', 0, weekdays)).toBe('2026-12-14T14:00:00.000Z');
    // An office with weekend hours only has no business hours of its own: the standard ones.
    expect(hoursOf([{ weekday: 6, opensAt: t(10), closesAt: t(14) }])).toBe(STANDARD_HOURS);
  });

  it('lists the coming days the firm calendar closes, and no weekend or part-day block', () => {
    const closed = [
      // Friday Dec 25, 2026, the whole firm day.
      { startsAt: at('2026-12-25T05:00:00Z'), endsAt: at('2026-12-26T05:00:00Z') },
      // Saturday Dec 26: closed anyway, so not a closed business day.
      { startsAt: at('2026-12-26T05:00:00Z'), endsAt: at('2026-12-27T05:00:00Z') },
      // Monday Dec 28, two hours only: the firm is open that day.
      { startsAt: at('2026-12-28T15:00:00Z'), endsAt: at('2026-12-28T17:00:00Z') },
      // Friday Jan 1, 2027.
      { startsAt: at('2027-01-01T05:00:00Z'), endsAt: at('2027-01-02T05:00:00Z') },
      // Already past on Dec 14: never listed.
      { startsAt: at('2026-12-01T05:00:00Z'), endsAt: at('2026-12-02T05:00:00Z') },
    ];
    expect(upcomingClosedDays(cal({ closed }), '2026-12-14')).toEqual(['2026-12-25', '2027-01-01']);
    expect(upcomingClosedDays(cal({ closed }), '2026-12-14', 366, 1)).toEqual(['2026-12-25']);
    expect(upcomingClosedDays(cal(), '2026-12-14')).toEqual([]);
  });

  it('keeps the local time across a daylight saving change', () => {
    // Friday Oct 30, 2026 10:00 EDT, one business day: Monday Nov 2 10:00 EST.
    expect(later('2026-10-30T14:00:00Z', 1)).toBe('2026-11-02T15:00:00.000Z');
  });

  it('shifts before and after by business days, including date-only anchors', () => {
    expect(businessDaysShifted(at('2026-12-16T15:00:00Z'), -1, cal()).toISOString()).toBe(
      '2026-12-15T15:00:00.000Z',
    );
    // At opening, the current business day counts: one day before Monday 9:00 is Friday 9:00.
    expect(businessDaysShifted(at('2026-12-14T14:00:00Z'), -1, cal()).toISOString()).toBe(
      '2026-12-11T14:00:00.000Z',
    );
    // Before opening the anchor is the previous close, and reaching it costs no business day:
    // one day before Monday 8:59 is Thursday 17:00, right next to Friday 9:00 from Monday 9:00.
    expect(businessDaysShifted(at('2026-12-14T13:59:00Z'), -1, cal()).toISOString()).toBe(
      '2026-12-10T22:00:00.000Z',
    );
    // A weekend anchors the same way: one day before Saturday noon is Thursday 17:00.
    expect(businessDaysShifted(at('2026-12-12T17:00:00Z'), -1, cal()).toISOString()).toBe(
      '2026-12-10T22:00:00.000Z',
    );
    expect(businessDateShifted(at('2027-01-06T00:00:00Z'), -2, cal()).toISOString()).toBe(
      '2027-01-04T14:00:00.000Z',
    );
    const holiday = cal({
      closed: [{ startsAt: at('2027-01-04T05:00:00Z'), endsAt: at('2027-01-05T05:00:00Z') }],
    });
    expect(businessDateShifted(at('2027-01-06T00:00:00Z'), -2, holiday).toISOString()).toBe(
      '2027-01-01T14:00:00.000Z',
    );
  });

  it('does not treat a business-day offset as due without its calendar', () => {
    expect(
      timingHolds(
        { timing: 'AFTER', offsetValue: 1, offsetUnit: 'BUSINESS_DAY' },
        at('2026-12-14T15:00:00Z'),
        at('2026-12-15T15:00:00Z'),
        NY,
      ),
    ).toBe(false);
  });

  it('reads wall-clock minutes correctly when daylight saving changes during the firm day', () => {
    const sundayHours = new Map(STANDARD_HOURS).set(0, { open: 60, close: 300 });
    const sunday = cal({ hours: sundayHours });
    // 3:30 AM after spring-forward is 210 wall minutes after midnight (but only 150 real minutes).
    expect(later('2026-03-08T07:30:00Z', 0, sunday)).toBe('2026-03-08T07:30:00.000Z');
    // 2:30 AM after fall-back is 150 wall minutes after midnight (but 210 real minutes).
    expect(later('2026-11-01T07:30:00Z', 0, sunday)).toBe('2026-11-01T07:30:00.000Z');
  });
});

describe('a delay in words (Automations Review 3 R21)', () => {
  it('says the amount, the unit and what it counts from', () => {
    expect(delayWords({ delayMinutes: 0 })).toBe('right away');
    expect(delayWords({ delayMinutes: 0, delayFrom: 'PREVIOUS_ACTION' })).toBe(
      'when the previous action finishes',
    );
    expect(delayWords({ delayMinutes: 90 })).toBe('90 minutes after the trigger');
    expect(delayWords({ delayMinutes: 120 })).toBe('2 hours after the trigger');
    expect(delayWords({ delayMinutes: 1_440 })).toBe('1 day after the trigger');
    expect(
      delayWords({ delayMinutes: 2_880, delayUnit: 'BUSINESS_DAYS', delayFrom: 'PREVIOUS_ACTION' }),
    ).toBe('2 business days after the previous action');
  });
});
