// Unit tests of Compliance & Deadlines Review 3 (firmivra-team #91): the reminders a deadline has
// (D04) and the record ids of Send Reminder Now.
import { describe, expect, it } from 'vitest';
import { effectiveReminders } from '../../src/compliance/compliance.mappers.js';
import { reminderSendId } from '../../src/compliance/compliance-reminder-now.service.js';
import { officialDueOnOf } from '../../src/compliance/compliance-overview.js';
import { parseDay } from '../../src/compliance/compliance.shared.js';

const own = [{ daysBefore: 3, inApp: true, channels: [] }];
const firm = {
  defaultReminders: [
    { daysBefore: 7, inApp: true, channels: [] },
    { daysBefore: 14, inApp: false, channels: ['EMAIL' as const] },
  ],
};
const deadline = {
  remindersInherited: true,
  status: 'UPCOMING',
  archivedAt: null as Date | null,
  reminders: own,
};

describe('D04: effectiveReminders', () => {
  it('an open deadline that inherits has the firm default, the earliest first', () => {
    for (const status of ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT']) {
      expect(effectiveReminders({ ...deadline, status }, firm).map((r) => r.daysBefore)).toEqual([
        14, 7,
      ]);
    }
  });

  it('one with its own, closed or archived, has those on file', () => {
    expect(effectiveReminders({ ...deadline, remindersInherited: false }, firm)).toEqual(own);
    for (const status of ['COMPLETED', 'NOT_APPLICABLE', 'CANCELLED']) {
      expect(effectiveReminders({ ...deadline, status }, firm)).toEqual(own);
    }
    expect(effectiveReminders({ ...deadline, archivedAt: new Date(0) }, firm)).toEqual(own);
  });
});

describe('D01: officialDueOnOf', () => {
  const dates = {
    statutoryDueOn: parseDay('2031-03-15'),
    dueOn: parseDay('2031-03-10'),
    extensionFiledOn: null,
    extendedDueOn: null,
    paymentDueOn: null,
    source: 'GOVERNMENT' as const,
    recurrence: null,
  };
  it('is the adjusted statutory date, or the extended one, never the firm’s own date', () => {
    expect(officialDueOnOf(dates)).toBe('2031-03-17');
    expect(officialDueOnOf({ ...dates, extendedDueOn: parseDay('2031-09-15') })).toBe('2031-09-15');
  });
});

describe('Send Reminder Now: reminderSendId', () => {
  const [deadlineId, requestId, recipient] = [
    '11111111-1111-4111-8111-11111111111a',
    '22222222-2222-4222-8222-22222222222b',
    '33333333-3333-4333-8333-33333333333c',
  ] as const;
  const first = reminderSendId(deadlineId, requestId, recipient, 'EMAIL', 0);
  it('is the same uuid for the same try, whatever the letter case', () => {
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(
      reminderSendId(
        deadlineId.toUpperCase(),
        requestId.toUpperCase(),
        recipient.toUpperCase(),
        'EMAIL',
        0,
      ),
    ).toBe(first);
  });
  it('differs by channel, try, recipient and request', () => {
    const others = [
      reminderSendId(deadlineId, requestId, recipient, 'IN_APP', 0),
      reminderSendId(deadlineId, requestId, recipient, 'EMAIL', 1),
      reminderSendId(deadlineId, requestId, deadlineId, 'EMAIL', 0),
      reminderSendId(deadlineId, recipient, recipient, 'EMAIL', 0),
    ];
    expect(new Set([first, ...others]).size).toBe(5);
  });
});
