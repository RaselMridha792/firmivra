import type { Prisma, TxClient } from '@firmivra/db';
import type {
  AgendaItem,
  AppointmentContact,
  AppointmentRecord,
  BusyAgendaItem,
  MemberRef,
} from '@firmivra/types';
import { appointmentSelect, type FirmActor, inFullWhere, seesInFull } from './calendar-data.js';
import { errors } from './errors.js';
import {
  colorHex,
  displayStatus,
  methodOf,
  reminderFromOffset,
  versionOf,
} from './scheduling-map.js';
import { clientOrLeadName } from './appointment-party.js';

// The rows and shapes of the scheduling screens (contract in
// packages/types/src/appointments/scheduling.ts). They read the same appointment records as R12's
// calendar: appointmentSelect plus what the screens add.

export const schedulingSelect = {
  ...appointmentSelect,
  // A9: the latest intake form sent for this appointment, and whether it is done.
  intakes: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: { id: true, status: true, form: { select: { title: true } } },
  },
  serviceId: true,
  // F06 (R56, Nov 20): the exact tax return the appointment is for.
  taxReturn: { select: { id: true, taxYear: true, formType: true } },
  // Invoices Review 3 R06: the invoice the appointment is about (Schedule Follow-Up), by number.
  invoice: { select: { id: true, number: true } },
  // Review 2 (TX-F06): before F06, Link to Tax Return was kept as the return's engagement (its
  // newest return): still read for an appointment saved that way.
  engagement: {
    select: {
      taxReturns: {
        where: { archivedAt: null },
        orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
        take: 1,
        select: { id: true, taxYear: true, formType: true },
      },
    },
  },
  // Review 2 (P1 row 1): an Other Video Meeting's platform.
  otherVideoPlatform: true,
  timeZone: true,
  allDay: true,
  color: true,
  internalNotes: true,
  clientInstructions: true,
  // Review 2 (B9, B7).
  instructionsInEmail: true,
  instructionsInPortal: true,
  instructionsInSms: true,
  confirmationMessage: true,
  confirmedAt: true,
  rescheduledAt: true,
  officeId: true,
  roomId: true,
  seriesId: true,
  updatedAt: true,
  bufferBeforeMinutes: true,
  bufferAfterMinutes: true,
  client: {
    select: {
      displayName: true,
      assignedUserId: true,
      email: true,
      phone: true,
      accountType: true,
    },
  },
  // P4-1: a lead's own appointment is with its lead (the contact the screens show).
  lead: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      assignedUserId: true,
      businessName: true,
      email: true,
      phone: true,
    },
  },
  type: { select: { id: true, name: true, rescheduleCutoffHours: true, color: true } },
  // A1: the other clients who attend (a group appointment), for staff only.
  attendees: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    select: { clientId: true, client: { select: { displayName: true } } },
  },
  service: { select: { id: true, name: true } },
  office: { select: { id: true, name: true } },
  room: { select: { id: true, name: true } },
  // Review 2 (A2): the equipment it books, by name.
  equipment: {
    select: { equipment: { select: { id: true, name: true, archivedAt: true } } },
    orderBy: { equipment: { name: 'asc' } },
  },
  reminders: {
    // Review 2 (B8): sentAt, when the automatic reminder went out (its notice history); (B7)
    // each reminder's own note.
    select: { channel: true, offsetMinutes: true, sentAt: true, note: true },
    orderBy: [{ offsetMinutes: 'desc' }, { channel: 'asc' }],
  },
  series: {
    select: {
      frequency: true,
      intervalCount: true,
      byWeekdays: true,
      untilDate: true,
      occurrenceCount: true,
    },
  },
} satisfies Prisma.AppointmentSelect;

export type SchedulingRow = Prisma.AppointmentGetPayload<{ select: typeof schedulingSelect }>;

const memberRef = (m: { userId: string; user: { name: string } }): MemberRef => ({
  userId: m.userId,
  name: m.user.name,
});

export function contactOf(row: SchedulingRow): AppointmentContact {
  if (!row.clientId || !row.client) {
    // P4-1: a lead's own appointment is with its lead (the database keeps one of the two).
    const lead = row.lead;
    if (!lead) throw new Error(`appointment ${row.id} has neither a client nor a lead`);
    return {
      kind: 'LEAD',
      id: lead.id,
      name: clientOrLeadName({ client: null, lead }),
      businessName: lead.businessName,
      email: lead.email || null,
      phone: lead.phone,
      clientType: null,
    };
  }
  const business = row.client.accountType === 'BUSINESS';
  return {
    kind: 'CLIENT',
    id: row.clientId,
    name: row.client.displayName,
    businessName: business ? row.client.displayName : null,
    email: row.client.email,
    phone: row.client.phone,
    clientType: row.client.accountType,
  };
}

/** The appointment's colour, else its type's; null falls back to the status colour. */
const colorOf = (row: SchedulingRow): string | null =>
  colorHex(row.color) ?? colorHex(row.type?.color);

/** A video link is shown only for a video meeting (Zoom / Video or Other) with a web address. */
function videoUrlOf(row: SchedulingRow): string | null {
  const video = row.locationKind === 'VIDEO' || row.locationKind === 'OTHER_VIDEO';
  if (!video || !row.locationDetails) return null;
  return /^https:\/\//i.test(row.locationDetails) ? row.locationDetails : null;
}

export function toAgendaItem(row: SchedulingRow): AgendaItem {
  return {
    restricted: false,
    id: row.id,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    clientTimezone: row.timeZone,
    allDay: row.allDay,
    contact: contactOf(row),
    service: row.service ? { id: row.service.id, name: row.service.name } : null,
    type: row.type ? { id: row.type.id, name: row.type.name } : null,
    status: displayStatus(row),
    staff: [memberRef(row.staff)],
    method: methodOf(row.locationKind),
    otherVideoPlatform: row.otherVideoPlatform,
    place: {
      office: row.office ? { id: row.office.id, name: row.office.name } : null,
      room: row.room ? { id: row.room.id, name: row.room.name } : null,
      // The address or phone number; a video address is `videoUrl`'s.
      details: videoUrlOf(row) ? null : row.locationDetails,
    },
    videoUrl: videoUrlOf(row),
    color: colorOf(row),
    // An appointment has a client or a lead (internal meetings need a schema change).
    internal: false,
  };
}

export function toBusyItem(row: SchedulingRow): BusyAgendaItem {
  return {
    restricted: true,
    id: row.id,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    staff: [memberRef(row.staff)],
    status: displayStatus(row),
  };
}

/** In full for Owner, Admin and the staff member or the assigned member; Busy otherwise. */
export const toEntry = (actor: FirmActor, row: SchedulingRow): AgendaItem | BusyAgendaItem =>
  seesInFull(actor, row) ? toAgendaItem(row) : toBusyItem(row);

/**
 * A sent notice before its recipient is known (Review 2, B8). `offsetMinutes` names the configured
 * reminder that did not go at that time, whose row must not show as sent.
 */
export type SentNotice = Omit<AppointmentRecord['notices'][number], 'recipient'> & {
  offsetMinutes?: number;
};

/** Who a notice on this channel went to, masked: "j•••@example.com", "(•••) •••-0187", the portal. */
function recipientFor(
  channel: AppointmentRecord['notices'][number]['channel'],
  contact: { email: string | null; phone: string | null },
): string {
  if (channel === 'PORTAL') return 'Client portal';
  if (channel === 'SMS') {
    const digits = (contact.phone ?? '').replace(/\D/g, '');
    return digits.length >= 4 ? `(•••) •••-${digits.slice(-4)}` : "Client's phone";
  }
  const email = contact.email ?? '';
  const at = email.lastIndexOf('@');
  return at > 0 ? `${email[0]}•••${email.slice(at)}` : "Client's email";
}

/**
 * The detail record. What the database does not keep yet is empty, not invented: related items
 * (no link columns) and a recurrence that cannot be read back from a series with a rule the
 * screens do not know. Review 2 (B8): the notices are the automatic reminders that went out, the
 * reminders sent by hand and the booking's confirmation (`sent`), newest first.
 */
export function toRecord(
  row: SchedulingRow,
  timezone: string,
  history: AppointmentRecord['history'],
  sent: readonly SentNotice[] = [],
  intakeWarning: AppointmentRecord['intakeWarning'] = null,
): AppointmentRecord {
  const series = row.series;
  const item = toAgendaItem(row);
  const notices = [
    ...row.reminders
      .filter(
        (r) =>
          r.sentAt &&
          !sent.some(
            (n) =>
              n.offsetMinutes === r.offsetMinutes &&
              n.channel === r.channel &&
              n.at === r.sentAt!.toISOString(),
          ),
      )
      .map((r): SentNotice => ({
        at: r.sentAt!.toISOString(),
        kind: 'REMINDER',
        channel: r.channel,
        status: 'SENT',
      })),
    ...sent,
  ]
    .map(({ at, kind, channel, status, reason }) => ({
      at,
      kind,
      channel,
      recipient: recipientFor(channel, item.contact),
      status,
      ...(reason ? { reason } : {}),
    }))
    .sort((a, b) => b.at.localeCompare(a.at));
  return {
    ...toAgendaItem(row),
    timezone: row.timeZone ?? timezone,
    firmTimezone: timezone,
    intakeWarning,
    internalNotes: row.internalNotes,
    clientInstructions: row.clientInstructions,
    attendees: row.attendees.map((a) => ({ id: a.clientId, name: a.client.displayName })),
    equipment: row.equipment.map((e) => ({ id: e.equipment.id, name: e.equipment.name })),
    related: {
      taxReturn: row.taxReturn
        ? {
            id: row.taxReturn.id,
            name: `${row.taxReturn.taxYear} ${row.taxReturn.formType ?? 'Tax'} Return`,
          }
        : row.engagement?.taxReturns[0]
          ? {
              id: row.engagement.taxReturns[0].id,
              name: `${row.engagement.taxReturns[0].taxYear} ${row.engagement.taxReturns[0].formType ?? 'Tax'} Return`,
            }
          : null,
      bookkeepingEngagement: null,
      invoice: row.invoice ? { id: row.invoice.id, name: row.invoice.number } : null,
      task: null,
      intakeForm: row.intakes[0]
        ? {
            id: row.intakes[0].id,
            name: row.intakes[0].form.title,
            completed: row.intakes[0].status === 'COMPLETED',
          }
        : null,
      documentRequest: null,
    },
    reminders: row.reminders.map((r) => ({
      ...reminderFromOffset(r.channel, r.offsetMinutes),
      ...(r.note ? { note: r.note } : {}),
    })),
    instructionsIn: {
      email: row.instructionsInEmail,
      portal: row.instructionsInPortal,
      sms: row.instructionsInSms,
    },
    confirmationMessage: row.confirmationMessage,
    recurrence: series
      ? {
          frequency: series.frequency,
          interval: series.intervalCount,
          ...(series.byWeekdays.length > 0 ? { weekdays: series.byWeekdays } : {}),
          ...(series.untilDate ? { until: series.untilDate.toISOString().slice(0, 10) } : {}),
          ...(series.occurrenceCount ? { count: series.occurrenceCount } : {}),
        }
      : null,
    seriesId: row.seriesId,
    history,
    notices,
    createdAt: row.createdAt.toISOString(),
    version: versionOf(row.updatedAt),
  };
}

/** One appointment the member sees in full (else 404), for the record and the actions. */
export async function findSchedulingRow(
  tx: TxClient,
  businessId: string,
  actor: FirmActor,
  id: string,
): Promise<SchedulingRow | null> {
  return tx.appointment.findFirst({
    // P4-1: R12's rule, a lead's own appointment by its lead (calendar-data inFullWhere).
    where: { AND: [{ businessId, id }, inFullWhere(actor)] },
    select: schedulingSelect,
  });
}

/**
 * A1: the other clients the form names to attend, without repeats and without the appointment's
 * own client. Each is a client of this firm the member may see (as the client: Staff only their
 * assigned ones), else 404; an archived one is refused as the client would be. The rows are
 * locked FOR SHARE, so an archive or a reassignment waits for the booking (as `clientFor`).
 */
export async function attendeeClients(
  tx: TxClient,
  businessId: string,
  actor: FirmActor,
  clientId: string | null,
  ids: readonly string[] | undefined,
): Promise<string[]> {
  const own = clientId?.toLowerCase();
  const wanted = [...new Set((ids ?? []).map((id) => id.toLowerCase()))].filter((id) => id !== own);
  if (wanted.length === 0) return [];
  const rows = await tx.$queryRaw<
    { id: string; archived_at: Date | null; assigned_user_id: string | null }[]
  >`
    SELECT id::text AS id, archived_at, assigned_user_id::text AS assigned_user_id
    FROM clients WHERE business_id = ${businessId}::uuid AND id = ANY(${wanted}::uuid[])
    ORDER BY id
    FOR SHARE`;
  if (rows.length !== wanted.length) throw errors.notFound();
  if (
    actor.role === 'STAFF' &&
    rows.some((r) => r.assigned_user_id !== actor.userId.toLowerCase())
  ) {
    throw errors.notFound();
  }
  if (rows.some((r) => r.archived_at)) throw errors.clientArchived();
  return wanted;
}
