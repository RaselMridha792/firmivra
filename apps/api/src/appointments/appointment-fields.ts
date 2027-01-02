import type { TxClient } from '@firmivra/db';
import { fieldsIn, fill } from '../templates/merge-fields.js';
import { firmTimeZone } from './calendar-data.js';

/** The merge fields an appointment fills itself, as the Templates renderer does. */
const FIELDS = [
  'Appointment Date',
  'Appointment Time',
  'Appointment Type',
  'Appointment Location/Link',
  'Service Name',
];
const isOwn = (field: string) => FIELDS.some((f) => f.toLowerCase() === field.toLowerCase());

/**
 * Templates M03: words that keep an appointment's own fields (`[Appointment Date]`), filled from
 * that appointment as they go out, so a new time or another visit of a series never carries an old
 * date. Any other text in brackets stays as written. `open`: the fields it has no value for.
 */
export async function withAppointmentFields(
  tx: TxClient,
  businessId: string,
  appointmentId: string,
  words: string,
): Promise<{ text: string; open: string[] }> {
  if (!fieldsIn(words).some(isOwn)) return { text: words, open: [] };
  const a = await tx.appointment.findFirst({
    where: { businessId, id: appointmentId },
    select: {
      startsAt: true,
      allDay: true,
      timeZone: true,
      locationDetails: true,
      type: { select: { name: true } },
      service: { select: { name: true } },
      office: { select: { name: true } },
    },
  });
  const values = new Map<string, string>();
  if (a) {
    const timeZone = a.timeZone ?? (await firmTimeZone(tx, businessId));
    const at = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-US', { timeZone, ...options }).format(a.startsAt);
    const own = [
      at({ weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
      a.allDay ? '' : at({ hour: 'numeric', minute: '2-digit' }),
      a.type?.name ?? 'Appointment',
      a.locationDetails?.trim() || a.office?.name || '',
      a.service?.name ?? '',
    ];
    FIELDS.forEach((field, i) => values.set(field.toLowerCase(), own[i]!));
  }
  const { text, unresolved } = fill(words, values, 'text');
  return { text, open: unresolved.filter(isOwn) };
}
