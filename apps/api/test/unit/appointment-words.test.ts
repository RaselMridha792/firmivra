// Templates M03: words kept with an appointment go out with its time as it is then, and only to
// its own client. Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { TxClient } from '@firmivra/db';
import { withAppointmentFields } from '../../src/appointments/appointment-fields.js';
import { noticeWords, portalNoticeWords } from '../../src/appointments/notice-words.js';

const BUSINESS = '0199f0f0-0000-7000-8000-000000000001';
const ID = '0199f0f0-0000-7000-8000-000000000002';
const reminder = (channel: string, note: string | null) => ({ channel, offsetMinutes: 1440, note });

/** One appointment, Tuesday, January 12, 2027 at 10:00 AM in New York unless `over` moves it. */
function txWith(over: Record<string, unknown> = {}) {
  const row = {
    startsAt: new Date('2027-01-12T15:00:00Z'),
    allDay: false,
    timeZone: 'America/New_York',
    locationDetails: 'Room one',
    status: 'SCHEDULED',
    confirmedAt: null,
    bookedByClient: false,
    clientInstructions: 'Bring your forms.',
    instructionsInEmail: true,
    instructionsInSms: true,
    instructionsInPortal: true,
    confirmationMessage: 'Hello Jamie, you are booked.',
    type: { name: 'Tax Consultation', confirmationMessage: 'The standard welcome.' },
    service: null,
    office: null,
    reminders: [] as ReturnType<typeof reminder>[],
    ...over,
  };
  return {
    appointment: {
      findFirst: async (args: { select: { reminders?: { where: { channel: string } } } }) => ({
        ...row,
        reminders: row.reminders.filter((r) => r.channel === args.select.reminders?.where.channel),
      }),
    },
  } as unknown as TxClient;
}

describe("an appointment's own fields in words that go out later", () => {
  const words = 'Your [Appointment Type]: [appointment date] at [Appointment Time], [two copies].';

  it('fills them from the appointment as it is now, and keeps other brackets', async () => {
    expect(await withAppointmentFields(txWith(), BUSINESS, ID, words)).toEqual({
      text: 'Your Tax Consultation: Tuesday, January 12, 2027 at 10:00 AM, [two copies].',
      open: [],
    });
    const moved = txWith({ startsAt: new Date('2027-01-20T19:30:00Z') });
    expect((await withAppointmentFields(moved, BUSINESS, ID, words)).text).toContain(
      'Wednesday, January 20, 2027 at 2:30 PM',
    );
  });

  it('names a field it has no value for', async () => {
    const tx = txWith({ allDay: true, locationDetails: null });
    expect(
      (
        await withAppointmentFields(
          tx,
          BUSINESS,
          ID,
          '[Appointment Time] [Appointment Location/Link] [Appointment Date] [Client First Name]',
        )
      ).open,
    ).toEqual(['Appointment Time', 'Appointment Location/Link']);
  });
});

describe('the firm’s words in a notice', () => {
  const now = new Date('2027-01-11T15:00:00Z');
  const reminders = [
    reminder('EMAIL', 'Hello Jamie, see you on [Appointment Date].'),
    reminder('SMS', 'Hello Jamie, January 12.'),
    reminder('PORTAL', 'At [Appointment Location/Link].'),
  ];
  const message = async (
    tx: TxClient,
    template: string,
    channel: 'EMAIL' | 'SMS' | 'PORTAL',
    attendee = false,
  ) => (await noticeWords(tx, BUSINESS, ID, template, now, channel, attendee)).message;

  it('fills a reminder note as it goes out; a plain one goes as it is', async () => {
    const tx = txWith({ reminders });
    expect(await message(tx, 'appointment.reminder', 'EMAIL')).toBe(
      'Hello Jamie, see you on Tuesday, January 12, 2027.',
    );
    expect(await message(tx, 'appointment.reminder', 'SMS')).toBe('Hello Jamie, January 12.');
    expect(await message(tx, 'appointment.reminder', 'PORTAL')).toBe('At Room one.');
  });

  it('sends the standard reminder when a field of the note has no value any more', async () => {
    const tx = txWith({ reminders, locationDetails: null });
    expect(await message(tx, 'appointment.reminder', 'PORTAL')).toBeNull();
  });

  it('gives another attendee the standard wording, with the instructions', async () => {
    const tx = txWith({ reminders });
    for (const channel of ['EMAIL', 'SMS', 'PORTAL'] as const) {
      expect(await message(tx, 'appointment.reminder', channel, true)).toBeNull();
    }
    expect(await message(tx, 'appointment.booked', 'EMAIL')).toBe('Hello Jamie, you are booked.');
    expect(await noticeWords(tx, BUSINESS, ID, 'appointment.booked', now, 'EMAIL', true)).toEqual({
      message: 'The standard welcome.',
      instructions: 'Bring your forms.',
      confirmAsk: false,
    });
    expect(await portalNoticeWords(tx, BUSINESS, ID, 'appointment.reminder', now, true)).toEqual({
      instructions: 'Bring your forms.',
    });
  });
});
