import { describe, expect, it } from 'vitest';
import { firmToday } from './firm-day';
import { scheduleOf } from './schedule';

const gusto = {
  key: 'gusto',
  label: 'Gusto',
  connected: true,
  syncable: true,
  connectionId: null,
  autoSync: false,
  autoSyncScheduled: false,
};
const client = {
  frequency: 'SEMI_MONTHLY' as const,
  provider: gusto,
  nextPayrollOn: null,
  lastSyncedAt: null,
};

// Payroll Review 3 F06: the next pay date counts from the firm's day. Semi-monthly pays 4 days
// after the 15th and after the month's end: Jan 19, 2027 is a pay date.
describe('F06: the next payroll of a client with no run yet', () => {
  it('is still today on the evening of a pay date, when it is already tomorrow in UTC', () => {
    // Jan 19 at 9:00 PM in New York is Jan 20 in UTC.
    const evening = new Date('2027-01-20T02:00:00Z');
    const ny = firmToday('America/New_York', evening);
    expect(ny).toBe('2027-01-19');
    expect(scheduleOf(client, ny).on).toBe('2027-01-19');
    // The next New York day it is the next one.
    const after = firmToday('America/New_York', new Date('2027-01-20T05:00:00Z'));
    expect(scheduleOf(client, after).on).toBe('2027-02-04');
  });

  it("has no date before the firm's day is known, but keeps the date the client has", () => {
    expect(scheduleOf(client, undefined)).toEqual({
      on: null,
      text: 'Semi-Monthly · first sync pending',
    });
    expect(scheduleOf({ ...client, nextPayrollOn: '2027-03-05' }, undefined).on).toBe('2027-03-05');
  });

  it('says what is missing, and promises no sync without a connector', () => {
    expect(scheduleOf({ ...client, frequency: null, provider: null }, '2027-01-19')).toEqual({
      on: null,
      text: 'To see the schedule, set a pay frequency and choose a payroll provider.',
    });
    expect(
      scheduleOf({ ...client, provider: { ...gusto, syncable: false } }, '2027-01-19').text,
    ).toContain("Firmivra can't sync Gusto yet (no connector)");
  });
});
