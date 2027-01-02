import type { TxClient } from '@firmivra/db';
import type { AppointmentNoticeReason } from '@firmivra/types';
import type { NotifyMessage, SendResult } from '../notify/notify.types.js';
import { firmTimeZone } from './calendar-data.js';

const MINUTE = 60_000;
/** A7: the reminder job sends a configured reminder up to this early (one run). */
export const REMINDER_EARLY_MINUTES = 1;
/** The audit action of a configured reminder that reached nobody on its channel, with the reason. */
export const REMINDER_NOT_SENT = 'appointment.reminder_not_sent';

/** How a reminder ended on one channel: handed over, or why not. */
export type ReminderOutcome = 'SENT' | AppointmentNoticeReason;

/** What NotifyService's answer says: a message it skipped was not sent. */
export const outcomeOf = (sent: SendResult | void): ReminderOutcome =>
  sent?.skipped === 'PREFERENCE_OFF' ? 'TURNED_OFF' : sent?.skipped ? 'NOT_ACTIVE' : 'SENT';

/** One outcome for all the people a reminder is for: SENT when any got it, else the first reason. */
export const outcomeFor = (all: readonly ReminderOutcome[]): ReminderOutcome | undefined =>
  all.includes('SENT') ? 'SENT' : all[0];

/** The Notifier's key of a configured reminder: one per appointment, offset and start. */
export const reminderKey = (appointmentId: string, offsetMinutes: number, startsAt: string) =>
  `appointment.reminder:${appointmentId}:${offsetMinutes}:${startsAt}`;

/**
 * Review 2 (B7, B9): the firm's own words in an appointment's client notice. A scheduled/booked
 * notice carries the appointment's confirmation message, else its type's. A reminder carries the
 * note of the reminder of its channel now due (the one closest to the start whose time has come,
 * within REMINDER_EARLY_MINUTES: the job sends a reminder up to a minute early), else none, so the
 * generic reminder goes out. The client instructions go only when the appointment shows them in
 * that channel (email, a text for A7's text reminder, or the portal's bell item). Internal notes
 * are never read here.
 */
export async function noticeWords(
  tx: TxClient,
  businessId: string,
  appointmentId: string,
  template: string,
  now: Date = new Date(),
  /** A7: the channel the notice goes out on (its reminder's note and its instructions). */
  channel: 'EMAIL' | 'SMS' | 'PORTAL' = 'EMAIL',
): Promise<{ message: string | null; instructions: string | null; confirmAsk: boolean }> {
  const a = await tx.appointment.findFirst({
    where: { businessId, id: appointmentId },
    select: {
      startsAt: true,
      status: true,
      confirmedAt: true,
      bookedByClient: true,
      clientInstructions: true,
      instructionsInEmail: true,
      instructionsInSms: true,
      instructionsInPortal: true,
      confirmationMessage: true,
      type: { select: { confirmationMessage: true } },
      reminders: { where: { channel }, select: { offsetMinutes: true, note: true } },
    },
  });
  if (!a) return { message: null, instructions: null, confirmAsk: false };
  const shown =
    channel === 'SMS'
      ? a.instructionsInSms
      : channel === 'PORTAL'
        ? a.instructionsInPortal
        : a.instructionsInEmail;
  const instructions = shown ? a.clientInstructions : null;
  // Review 2 (row 8): the firm booked it and the client has not confirmed it yet.
  const confirmAsk =
    a.status === 'SCHEDULED' &&
    a.confirmedAt === null &&
    !a.bookedByClient &&
    a.startsAt.getTime() > now.getTime();
  if (template === 'appointment.booked') {
    return {
      message: a.confirmationMessage ?? a.type?.confirmationMessage ?? null,
      instructions,
      confirmAsk,
    };
  }
  if (template === 'appointment.reminder') {
    const left = (a.startsAt.getTime() - now.getTime()) / MINUTE - REMINDER_EARLY_MINUTES;
    const due = a.reminders
      .filter((r) => r.offsetMinutes >= left)
      .sort((x, y) => x.offsetMinutes - y.offsetMinutes)[0];
    return { message: due?.note ?? null, instructions, confirmAsk };
  }
  return { message: null, instructions, confirmAsk };
}

// eslint-disable-next-line no-control-regex -- control and format characters never reach a bell
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Review 2 (B7, B9): the firm's words on the client's portal bell item of an appointment notice:
 * a booking's confirmation message, or the note of the Portal reminder now due (else the Email
 * reminder's, whose bell item it shares), and the instructions when the appointment shows them in
 * the portal. Each one line of at most 500 characters; none is left out.
 */
export async function portalNoticeWords(
  tx: TxClient,
  businessId: string,
  appointmentId: string,
  template: string,
  now: Date = new Date(),
): Promise<{ note?: string; instructions?: string }> {
  const portal = await noticeWords(tx, businessId, appointmentId, template, now, 'PORTAL');
  const note =
    portal.message ??
    (template === 'appointment.reminder'
      ? (await noticeWords(tx, businessId, appointmentId, template, now, 'EMAIL')).message
      : null);
  const line = (value: string | null) => {
    const one = value?.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
    return one ? Array.from(one).slice(0, 500).join('') : undefined;
  };
  const words: { note?: string; instructions?: string } = {};
  const n = line(note);
  const i = line(portal.instructions);
  if (n) words.note = n;
  if (i) words.instructions = i;
  return words;
}

/** P4-1: the lead's own notices: the booking's confirmation and its reminder, by email only. */
export type LeadNoticeTemplate = 'appointment.lead-booked' | 'appointment.lead-reminder';

/**
 * P4-1: the email to the lead of a lead's own appointment (no client yet), as the client's notice
 * without the portal: to the lead's own email, with the firm's words and the instructions shown
 * in email. Null when nothing goes: no such appointment, one with a client (its client is told),
 * one over or no longer scheduled, a notice other than the confirmation or the reminder (a lead
 * hears of nothing else), or a lead with no email. Never a text.
 */
export async function leadNotice(
  tx: TxClient,
  businessId: string,
  appointmentId: string,
  template: string,
  now: Date = new Date(),
): Promise<NotifyMessage<LeadNoticeTemplate> | null> {
  const kind: LeadNoticeTemplate | null =
    template === 'appointment.booked'
      ? 'appointment.lead-booked'
      : template === 'appointment.reminder'
        ? 'appointment.lead-reminder'
        : null;
  if (!kind) return null;
  const a = await tx.appointment.findFirst({
    where: { businessId, id: appointmentId },
    select: {
      clientId: true,
      startsAt: true,
      status: true,
      type: { select: { name: true } },
      lead: { select: { firstName: true, lastName: true, email: true } },
    },
  });
  if (!a || a.clientId || !a.lead || a.status !== 'SCHEDULED') return null;
  if (a.startsAt.getTime() <= now.getTime()) return null;
  const to = a.lead.email.trim();
  if (!to) return null;
  const words = await noticeWords(tx, businessId, appointmentId, template, now);
  return {
    template: kind,
    to,
    businessId,
    data: {
      name: `${a.lead.firstName} ${a.lead.lastName}`.trim(),
      title: a.type?.name ?? 'Appointment',
      startsAt: a.startsAt,
      timeZone: await firmTimeZone(tx, businessId),
      message: words.message,
      instructions: words.instructions,
    },
  };
}

/**
 * The reminder email to the people of an appointment the Notifier cannot reach: its client and
 * each client who attends with no ACTIVE primary login, at their record's address, as the
 * booking's confirmation goes. Null for one with no address. None for an appointment that is over
 * or no longer scheduled.
 */
export async function loginlessReminders(
  tx: TxClient,
  businessId: string,
  appointmentId: string,
  link: string,
  now: Date = new Date(),
): Promise<(NotifyMessage<'appointment.reminder'> | null)[]> {
  const person = { select: { displayName: true, email: true } } as const;
  const a = await tx.appointment.findFirst({
    where: { businessId, id: appointmentId, status: 'SCHEDULED', startsAt: { gt: now } },
    select: {
      clientId: true,
      startsAt: true,
      timeZone: true,
      client: person,
      type: { select: { name: true } },
      attendees: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { clientId: true, client: person },
      },
    },
  });
  if (!a) return [];
  const people = [
    ...(a.clientId && a.client ? [{ clientId: a.clientId, client: a.client, primary: true }] : []),
    ...a.attendees.map((x) => ({ ...x, primary: false })),
  ];
  const logins = await tx.clientAccount.findMany({
    where: {
      businessId,
      clientId: { in: people.map((p) => p.clientId) },
      portalRole: 'PRIMARY',
      status: 'ACTIVE',
    },
    select: { clientId: true },
  });
  const reached = new Set(logins.map((l) => l.clientId));
  const others = people.filter((p) => !reached.has(p.clientId));
  if (others.length === 0) return [];
  const timeZone = a.timeZone ?? (await firmTimeZone(tx, businessId));
  const words = await noticeWords(tx, businessId, appointmentId, 'appointment.reminder', now);
  return others.map((p) =>
    p.client.email
      ? {
          template: 'appointment.reminder',
          to: p.client.email,
          businessId,
          data: {
            name: p.client.displayName,
            title: a.type?.name ?? 'Appointment',
            startsAt: a.startsAt,
            timeZone,
            link,
            ...words,
            ...(p.primary ? {} : { confirmAsk: false }),
          },
        }
      : null,
  );
}
