import type { Prisma, TxClient } from '@firmivra/db';
import type { Appointment, AppointmentLeadRef, BusyAppointment, MemberRef } from '@firmivra/types';
import {
  addDays,
  type Interval,
  MINUTE,
  timeOfDayFromDb,
  usableTimeZone,
  type WorkingRange,
  zonedInstant,
} from './calendar.js';
import { errors } from './errors.js';
import { legacyKind } from './scheduling-map.js';
import { clientOrLeadName } from './appointment-party.js';

// Database reads shared by the appointment services (locks are in calendar-locks.ts). Every
// function takes the transaction of the firm's business scope (row-level security: this firm
// only) and still names businessId in its filters, as R10 does.

/** Who acts on a firm route: the member and their role (from TenantGuard). */
export interface FirmActor {
  userId: string;
  role: 'OWNER' | 'ADMIN' | 'STAFF';
}

/** The firm's time zone (business_settings.timezone; the column's default without a row). */
export async function firmTimeZone(tx: TxClient, businessId: string): Promise<string> {
  const settings = await tx.businessSettings.findUnique({
    where: { businessId },
    select: { timezone: true },
  });
  return usableTimeZone(settings?.timezone);
}

const memberSelect = {
  userId: true,
  user: { select: { name: true } },
} satisfies Prisma.MembershipSelect;

const memberRef = (m: { userId: string; user: { name: string } }): MemberRef => ({
  userId: m.userId,
  name: m.user.name,
});

/** The firm's active members, by name. */
/**
 * Client Portal Review 3 R16: the types clients can book online. Open to client booking, not
 * archived, and for no service or for one that is active now.
 */
export const CLIENT_BOOKABLE = {
  clientBookable: true,
  archivedAt: null,
  OR: [{ serviceId: null }, { service: { is: { status: 'ACTIVE', archivedAt: null } } }],
} satisfies Prisma.AppointmentTypeWhereInput;

/** What `serviceInactive` and `openToClients` read of a type's service. */
export const TYPE_SERVICE_SELECT = {
  select: { status: true, archivedAt: true },
} satisfies Prisma.ServiceDefaultArgs;

/** R16: the type is for a service that is not active now. */
export const serviceInactive = (
  service: { status: string; archivedAt: Date | null } | null,
): boolean => service !== null && (service.status !== 'ACTIVE' || service.archivedAt !== null);

/** `CLIENT_BOOKABLE` for a type already read. */
export const openToClients = (t: {
  clientBookable: boolean;
  archivedAt: Date | null;
  service: { status: string; archivedAt: Date | null } | null;
}): boolean => t.clientBookable && t.archivedAt === null && !serviceInactive(t.service);

export async function activeMembers(tx: TxClient, businessId: string): Promise<MemberRef[]> {
  const rows = await tx.membership.findMany({
    where: { businessId, status: 'ACTIVE' },
    select: memberSelect,
  });
  return rows
    .map(memberRef)
    .sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
}

/**
 * Client Portal Review 3 R16: who a client can book for a type: its chosen staff who are still
 * active, or every active member when none was ever chosen. Chosen staff who all left the firm
 * leave no one. An appointment without a type may go to any active member.
 */
export async function bookableMembers(
  tx: TxClient,
  businessId: string,
  typeId: string | null,
): Promise<MemberRef[]> {
  const members = await activeMembers(tx, businessId);
  if (!typeId) return members;
  const chosen = await tx.appointmentTypeStaff.findMany({
    where: { businessId, appointmentTypeId: typeId },
    select: { userId: true },
  });
  if (chosen.length === 0) return members;
  const ids = new Set(chosen.map((c) => c.userId));
  return members.filter((m) => ids.has(m.userId));
}

/** An active member of this firm, else 404 (another firm's, a former member, or no one). */
export async function activeMember(
  tx: TxClient,
  businessId: string,
  userId: string,
): Promise<MemberRef> {
  const row = await tx.membership.findFirst({
    where: { businessId, userId, status: 'ACTIVE' },
    select: memberSelect,
  });
  if (!row) throw errors.notFound();
  return memberRef(row);
}

/** Names of this firm's members (any status: a former member keeps their name). */
export async function memberNames(
  tx: TxClient,
  businessId: string,
  userIds: readonly string[],
): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await tx.membership.findMany({
    where: { businessId, userId: { in: [...new Set(userIds)] } },
    select: memberSelect,
  });
  return new Map(rows.map((m) => [m.userId, m.user.name]));
}

export const appointmentSelect = {
  id: true,
  clientId: true,
  staffUserId: true,
  typeId: true,
  engagementId: true,
  startsAt: true,
  endsAt: true,
  status: true,
  locationKind: true,
  locationDetails: true,
  bookedByClient: true,
  rescheduleCount: true,
  // Review 2 (row 8): whether the client still needs to confirm it.
  confirmedAt: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  // Review 2 (B9): the client's portal shows the instructions only when the firm lets it.
  clientInstructions: true,
  instructionsInPortal: true,
  client: { select: { displayName: true, assignedUserId: true } },
  // P4-1: the lead it was booked for (a lead's own appointment, or a converted lead's).
  leadId: true,
  lead: { select: { id: true, firstName: true, lastName: true, assignedUserId: true } },
  staff: { select: memberSelect },
  // R17: `rescheduleCutoffHours` is the client's last moment to move it.
  type: { select: { id: true, name: true, rescheduleCutoffHours: true } },
  // A1: the other clients who attend (ids only: a new time must suit them too).
  attendees: { select: { clientId: true } },
} satisfies Prisma.AppointmentSelect;

export type AppointmentRow = Prisma.AppointmentGetPayload<{ select: typeof appointmentSelect }>;

/** P4-1: the lead an appointment was booked for, by name; null for a client's own. */
export function leadRefOf(row: {
  lead: { id: string; firstName: string; lastName: string } | null;
}): AppointmentLeadRef | null {
  return row.lead
    ? { id: row.lead.id, name: clientOrLeadName({ client: null, lead: row.lead }) }
    : null;
}

export function toAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    // P4-1: a lead's own appointment has no client yet; its lead names who it is with.
    client:
      row.clientId && row.client ? { id: row.clientId, displayName: row.client.displayName } : null,
    lead: leadRefOf(row),
    staff: memberRef(row.staff),
    type: row.type ? { id: row.type.id, name: row.type.name } : null,
    engagementId: row.engagementId,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    status: row.status,
    locationKind: legacyKind(row.locationKind),
    locationDetails: row.locationDetails,
    bookedByClient: row.bookedByClient,
    rescheduleCount: row.rescheduleCount,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** What Staff see of an appointment that is not theirs or their client's. */
export function toBusy(row: AppointmentRow): BusyAppointment {
  return {
    restricted: true,
    id: row.id,
    staff: memberRef(row.staff),
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    status: row.status,
  };
}

/**
 * The calendar rule (#63, R12 Decisions): Owner and Admin see every appointment in full; Staff
 * the ones they are the staff member of, or whose client is assigned to them. P4-1: a lead's own
 * appointment (no client yet) by the lead pages' rule: Staff see it in full when the lead is
 * assigned to them (leads.assigned_user_id), and as Busy otherwise.
 */
export function seesInFull(actor: FirmActor, row: AppointmentRow): boolean {
  return (
    actor.role !== 'STAFF' ||
    row.staffUserId === actor.userId ||
    (row.client !== null && row.client.assignedUserId === actor.userId) ||
    (row.clientId === null && row.lead !== null && row.lead.assignedUserId === actor.userId)
  );
}

/** The same rule as a filter, for the routes that read or change one appointment. */
export function inFullWhere(actor: FirmActor): Prisma.AppointmentWhereInput {
  return actor.role === 'STAFF'
    ? {
        OR: [
          { staffUserId: actor.userId },
          { client: { assignedUserId: actor.userId } },
          { clientId: null, lead: { assignedUserId: actor.userId } },
        ],
      }
    : {};
}

/** Every member's regular week, by user id; ranges by weekday and start. */
export async function workingHours(
  tx: TxClient,
  businessId: string,
  userIds: readonly string[],
): Promise<Map<string, WorkingRange[]>> {
  const rows = await tx.workingHours.findMany({
    where: { businessId, userId: { in: [...userIds] } },
    orderBy: [{ weekday: 'asc' }, { startsAt: 'asc' }],
    select: { userId: true, weekday: true, startsAt: true, endsAt: true },
  });
  const hours = new Map<string, WorkingRange[]>(userIds.map((id) => [id, []]));
  for (const r of rows) {
    hours.get(r.userId)?.push({
      weekday: r.weekday,
      startsAt: timeOfDayFromDb(r.startsAt),
      endsAt: timeOfDayFromDb(r.endsAt),
    });
  }
  return hours;
}

/** What makes the firm's members busy in a span of time. */
export interface BusyTimes {
  /**
   * Live appointments: every status but CANCELLED, as the exclusion constraints count them.
   * `clientIds`: its client and (A1) the other clients who attend it.
   */
  appointments: {
    id: string;
    staffUserId: string;
    /** Null for a lead's own appointment (P4-1). */
    clientId: string | null;
    clientIds: string[];
    start: number;
    end: number;
    /** Minutes the staff member keeps free before and after it (B11). */
    bufferBefore: number;
    bufferAfter: number;
  }[];
  /** Blocked time; userId null blocks the whole firm. */
  blocks: { userId: string | null; start: number; end: number }[];
}

export async function busyTimes(
  tx: TxClient,
  businessId: string,
  span: Interval,
): Promise<BusyTimes> {
  const touching = { startsAt: { lt: new Date(span.end) }, endsAt: { gt: new Date(span.start) } };
  // One after the other: a transaction runs its queries on one connection.
  const appointments = await tx.appointment.findMany({
    where: { businessId, status: { not: 'CANCELLED' }, ...touching },
    select: {
      id: true,
      staffUserId: true,
      clientId: true,
      startsAt: true,
      endsAt: true,
      bufferBeforeMinutes: true,
      bufferAfterMinutes: true,
      attendees: { select: { clientId: true } },
    },
  });
  const blocks = await tx.blockedTime.findMany({
    where: { businessId, ...touching },
    select: { userId: true, startsAt: true, endsAt: true },
  });
  return {
    appointments: appointments.map((a) => ({
      id: a.id,
      staffUserId: a.staffUserId,
      clientId: a.clientId,
      clientIds: [a.clientId, ...a.attendees.map((x) => x.clientId)]
        .filter((id): id is string => id !== null)
        .map((id) => id.toLowerCase()),
      start: a.startsAt.getTime(),
      end: a.endsAt.getTime(),
      bufferBefore: a.bufferBeforeMinutes,
      bufferAfter: a.bufferAfterMinutes,
    })),
    blocks: blocks.map((b) => ({
      userId: b.userId,
      start: b.startsAt.getTime(),
      end: b.endsAt.getTime(),
    })),
  };
}

/** One member's busy times: their live appointments (but `exceptId`) and their or the firm's blocks. */
export function memberBusy(busy: BusyTimes, userId: string, exceptId?: string): Interval[] {
  const [user, except] = [userId.toLowerCase(), exceptId?.toLowerCase()];
  return [
    ...busy.appointments.filter((a) => a.staffUserId === user && a.id !== except),
    ...busy.blocks.filter((b) => b.userId === null || b.userId === user),
  ];
}

/**
 * Review 2 (R4, as B11 for staff): one member's busy times for a new appointment that keeps
 * `own` minutes free before and after it. Each of their appointments is widened by its own
 * buffers and the new one's, so a start that overlaps the widened time would leave either one
 * without its buffer; touching ends are fine. Blocked time is not widened (as B11).
 */
export function memberBusyBuffered(
  busy: BusyTimes,
  userId: string,
  own: { before: number; after: number },
  exceptId?: string,
): Interval[] {
  const [user, except] = [userId.toLowerCase(), exceptId?.toLowerCase()];
  return [
    ...busy.appointments
      .filter((a) => a.staffUserId === user && a.id !== except)
      .map((a) => ({
        start: a.start - (a.bufferBefore + own.after) * MINUTE,
        end: a.end + (a.bufferAfter + own.before) * MINUTE,
      })),
    ...busy.blocks.filter((b) => b.userId === null || b.userId === user),
  ];
}

/**
 * One client's live appointments (but `exceptId`), their own and (A1) those they attend: a client
 * is in one meeting at a time.
 */
export function clientBusy(busy: BusyTimes, clientId: string, exceptId?: string): Interval[] {
  const [client, except] = [clientId.toLowerCase(), exceptId?.toLowerCase()];
  return busy.appointments.filter((a) => a.clientIds.includes(client) && a.id !== except);
}

/**
 * A1: whether one of `clientIds` has or attends another live appointment (but `exceptId`) over
 * `span`. The database refuses a client's own double booking but cannot see attending, so the
 * paths without the full conflict check (Reschedule, the R12 booking) ask this and answer 409.
 */
export async function clientsBusy(
  tx: TxClient,
  businessId: string,
  /** A lead's own appointment (P4-1) passes a null client: it is left out. */
  clientIds: readonly (string | null)[],
  span: Interval,
  exceptId?: string,
): Promise<boolean> {
  const ids = clientIds.filter((id): id is string => id !== null);
  if (ids.length === 0) return false;
  const hit = await tx.appointment.findFirst({
    where: {
      businessId,
      status: { not: 'CANCELLED' },
      startsAt: { lt: new Date(span.end) },
      endsAt: { gt: new Date(span.start) },
      ...(exceptId ? { id: { not: exceptId } } : {}),
      OR: [
        { clientId: { in: ids } },
        { attendees: { some: { businessId, clientId: { in: ids } } } },
      ],
    },
    select: { id: true },
  });
  return hit !== null;
}

/** From the firm-local start of `from` to the end of `to` (both YYYY-MM-DD, included). */
export function dateSpan(timeZone: string, from: string, to: string): Interval {
  return { start: zonedInstant(timeZone, from, 0), end: zonedInstant(timeZone, addDays(to, 1), 0) };
}
