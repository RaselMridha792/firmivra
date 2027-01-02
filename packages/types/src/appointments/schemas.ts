import { z } from 'zod';
import { ClientId, MemberRef } from '../clients/schemas.js';
import { clearable, text } from '../clients/text.js';
import { HttpsUrl } from '../content/schemas.js';
import { PublicLinkState } from '../public-links/schemas.js';

// Appointments (R12): the firm's calendar, availability and appointment types, and the client's
// own appointments in the portal (System Wiring section 2).
// Firm routes: /api/v1/business/... (x-business-id). Owner and Admin see and change every
// appointment, manage appointment types, anyone's working hours and blocked time. Staff manage
// their own working hours and blocked time, and see the calendar by the clients API's rule (#63):
// - in full only the appointments they are the staff member of, or whose client is assigned to
//   them (clients.assigned_user_id);
// - every other one only as Busy (time, staff member, status); its detail is 404;
// - they book only for clients assigned to them, and change only appointments they see in full
//   (404 otherwise); a clientId filter on a client not assigned to them is 404;
// - they still get every member's free slots (times and staff names only).
// Firm users change an appointment at any time (no client cutoff).
// Portal routes: /api/v1/portal/{firmSlug}/me/appointments/... (the signed-in client's own).
// - Clients see only types with clientBookable, and only free slots: the client's assigned staff
//   member when free, otherwise the free member with the fewest appointments that day.
// - Clients cancel until the start, and reschedule until the type's rescheduleCutoffHours before
//   it (0, and an appointment without a type: until the start); after that 409
//   CHANGE_WINDOW_CLOSED. The new time is at least rescheduleNoticeHours from now. Both apply
//   whether or not the type is client-bookable. Staff can change any appointment at any time.
// - The database stops double booking: an overlap with the staff member's or the client's other
//   appointments, or with blocked time, is 409 SLOT_TAKEN.
// - Every book, reschedule, cancel, complete and no-show is kept as the appointment's history.
// - A busy calendar (another change holds it for more than 2 s) answers 429 RATE_LIMITED: try
//   again in a moment.
// Times: ISO 8601 instants with an offset, and dates, from 2000 to 2100 (the API's calendar
// years; anything else is 400 VALIDATION_FAILED). Times of day (working hours) are in the firm's
// timezone, which availability and slot answers name (IANA, for example America/New_York).
// Meeting links (R14): each member may keep a default video meeting link (MeetingUrl).
// - It is copied at booking: a VIDEO appointment booked by staff without details, or booked by a
//   client, gets the staff member's link in locationDetails (null when they have none).
// - A change of staff member (firm or portal reschedule) swaps the link only when it is empty or
//   equals the previous member's current link; a custom link stays (fix it with Edit location).
// - Changing a member's link later never touches existing appointments.
// - PATCH /business/appointments/{id} edits one appointment's location (UpdateAppointmentRequest).
// - Links often carry a passcode (Zoom's ?pwd=): they are shown in the firm workspace and the
//   portal only, never in logs, audit metadata (field names and set or cleared only), email or SMS.
// Responses are plain objects (fields the API adds later are dropped); requests are strict.

/** The calendar's years: [2000-01-01, 2101-01-01) UTC, as the API checks them. */
const FIRST_INSTANT = Date.UTC(2000, 0, 1);
const AFTER_LAST_INSTANT = Date.UTC(2101, 0, 1);
const inCalendarYears = (value: string) => {
  const instant = Date.parse(value);
  return instant >= FIRST_INSTANT && instant < AFTER_LAST_INSTANT;
};
const DateTime = z.iso
  .datetime({ offset: true })
  .refine(inCalendarYears, 'Use a date from 2000 to 2100');
const CalendarDate = z.iso.date().refine(inCalendarYears, 'Use a date from 2000 to 2100');
const DAY_MS = 24 * 60 * 60_000;

export const AppointmentId = z.uuid();
export const AppointmentTypeId = z.uuid();
export const BlockedTimeId = z.uuid();
export const MemberId = z.uuid();

/** 0 = Sunday ... 6 = Saturday. */
export const Weekday = z.number().int().min(0).max(6);
/** A time of day in the firm's timezone, on a 15-minute grid: "09:00", "17:30". */
export const TimeOfDay = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Use HH:MM in 15-minute steps');
export const LocationKind = z.enum(['IN_PERSON', 'PHONE', 'VIDEO']);
export type LocationKind = z.infer<typeof LocationKind>;

/** An appointment type offers at most this many meeting methods (A1; four with Other Video). */
export const MAX_MEETING_METHODS = 4;
/**
 * Appointments Review 2 (P1 row 1): the meeting methods a type can offer. OTHER is an Other Video
 * Meeting, on a platform the firm names (`otherVideoPlatform`).
 */
const TYPE_METHODS: readonly string[] = [...LocationKind.options, 'OTHER'];

/** One thing wrong with a list of meeting methods, at its place in the list. */
export interface MeetingMethodProblem {
  index: number;
  message: string;
}

/**
 * What is wrong with an appointment type's meeting methods (A1), each at its place in the list so
 * a form can mark that choice and keep the others: one past the fourth, a method a type cannot
 * offer, or one chosen twice. Empty when they are fine.
 */
export function meetingMethodProblems(methods: readonly string[]): MeetingMethodProblem[] {
  const problems: MeetingMethodProblem[] = [];
  methods.forEach((method, index) => {
    const message =
      index >= MAX_MEETING_METHODS
        ? `Choose at most ${MAX_MEETING_METHODS} meeting methods`
        : !TYPE_METHODS.includes(method)
          ? 'Choose in person, phone, Zoom / video or another video meeting'
          : methods.indexOf(method) < index
            ? 'This meeting method is already chosen'
            : null;
    if (message) problems.push({ index, message });
  });
  return problems;
}

/** meetingMethodProblems as issues at each item, so a 400 names `methods.1`. */
export function checkMeetingMethods(methods: readonly string[], ctx: z.RefinementCtx): void {
  for (const problem of meetingMethodProblems(methods)) {
    ctx.addIssue({ code: 'custom', path: [problem.index], message: problem.message });
  }
}

/**
 * An appointment type's meeting methods (A1): 1 to 3, no repeats, in the order chosen; the first
 * is the type's `locationKind`. Each problem is named at its item (`methods.1`).
 */
export const TypeMeetingMethods = z
  .array(z.enum(LocationKind.options, 'Choose in person, phone or video'))
  .min(1, 'Choose at least one meeting method')
  .superRefine(checkMeetingMethods);

/** SCHEDULED until it happens. CANCELLED, COMPLETED and NO_SHOW are final. */
export const AppointmentStatus = z.enum(['SCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW']);
export type AppointmentStatus = z.infer<typeof AppointmentStatus>;

/** Minutes, in 15-minute steps, up to 8 hours. */
const Duration = z
  .number()
  .int()
  .min(15)
  .max(480)
  .refine((m) => m % 15 === 0, 'Use 15-minute steps');
/** Hours before the start until which a client may reschedule or cancel; 0 = until the start. */
const CutoffHours = z.number().int().min(0).max(720);
const SortOrder = z.number().int().min(0).max(1000);
/** Optional text: leave it out, or send '' or null, for none. */
const Reason = clearable(text(500, 'many'));
const nonEmpty = (o: object) => Object.keys(o).length > 0;

/** The time an appointment or block takes. */
export const TimeRange = z.object({ startsAt: DateTime, endsAt: DateTime });
export type TimeRange = z.infer<typeof TimeRange>;
/** A date range in a query: from and to, at most `days` apart. */
const within = (days: number) => (q: { from: string; to: string }) => {
  const span = Date.parse(q.to) - Date.parse(q.from);
  return span >= 0 && span <= days * DAY_MS;
};

// ---------- Appointment types (firm) ----------
/**
 * A kind of appointment the firm offers: "Tax consultation", 30 minutes, video or phone.
 * Meeting methods (A1): a type offers 1 to 3 (in person, phone, video), in the firm's order; the
 * first is its `locationKind`, the default when an appointment is booked. Every booking and every
 * change of an appointment's method or type takes one of them (400 VALIDATION_FAILED naming the
 * field otherwise). Changing a type's methods never changes its existing appointments: each keeps
 * its own method until it is changed.
 */
export const AppointmentType = z.object({
  id: z.uuid(),
  name: z.string(),
  durationMinutes: z.number().int(),
  /** The first of `methods`. */
  locationKind: LocationKind,
  /** The meeting methods it offers, in order (1 to 3). */
  methods: z.array(LocationKind),
  /** Clients see and book only these, and not while `serviceInactive`. */
  clientBookable: z.boolean(),
  /**
   * Client Portal Review 3 R16: the type is for a service that is not active now (a draft,
   * inactive or archived), so clients can't book it online until the service is active again.
   */
  serviceInactive: z.boolean(),
  /**
   * Client Portal Review 3 R17: clients reschedule until this many hours before the start
   * (0 = until the start). Canceling has no cutoff: any time before the start.
   */
  rescheduleCutoffHours: z.number().int(),
  /**
   * R17: a rescheduled appointment's new time starts at least this many hours from now, or the
   * type's Minimum Notice when that is longer (0 = nothing more).
   */
  rescheduleNoticeHours: z.number().int(),
  /**
   * Client Portal Review 3 R16: the staff members clients can book for this type, by name. Empty:
   * every active member. `active` false: they left the firm, so clients can't book them; a type
   * whose staff all left offers no times.
   */
  staff: z.array(MemberRef.extend({ active: z.boolean() })),
  sortOrder: z.number().int(),
  /** Archived types stay on past appointments; nobody books them. */
  archivedAt: DateTime.nullable(),
});
export type AppointmentType = z.infer<typeof AppointmentType>;

export const AppointmentTypeList = z.object({ items: z.array(AppointmentType) });
export type AppointmentTypeList = z.infer<typeof AppointmentTypeList>;

/** GET /business/appointment-types: in sort order; active ones unless `status` says more. */
export const AppointmentTypesQuery = z.strictObject({
  status: z.enum(['active', 'archived', 'all']).optional().default('active'),
});
export type AppointmentTypesQuery = z.input<typeof AppointmentTypesQuery>;

/** With both `locationKind` and `methods`, the location kind is the first method. */
const locationIsFirstMethod = (
  b: { locationKind?: LocationKind | undefined; methods?: readonly LocationKind[] | undefined },
  ctx: z.RefinementCtx,
): void => {
  if (b.locationKind !== undefined && b.methods !== undefined && b.methods[0] !== b.locationKind) {
    ctx.addIssue({
      code: 'custom',
      path: ['locationKind'],
      message: 'The location kind is the first meeting method',
    });
  }
};

/** R16: who clients can book for a type; [] = every active member. Repeats count once. */
const TypeStaff = z
  .array(z.uuid())
  .max(200)
  .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]);

/**
 * Owner and Admin. A duplicate name is 409 DUPLICATE_NAME. `methods` (A1) are the meeting methods
 * it offers; `locationKind` alone offers that one. Both may be sent when `locationKind` is the
 * first method. Parsed, both are set: VIDEO when neither is sent.
 */
export const CreateAppointmentTypeRequest = z
  .strictObject({
    name: text(80),
    durationMinutes: Duration,
    locationKind: LocationKind.optional(),
    methods: TypeMeetingMethods.optional(),
    clientBookable: z.boolean().default(false),
    rescheduleCutoffHours: CutoffHours.default(0),
    rescheduleNoticeHours: CutoffHours.default(0),
    /** Active members of the firm; anyone else is 400 VALIDATION_FAILED naming this field. */
    staffUserIds: TypeStaff.default([]),
    sortOrder: SortOrder.optional(),
  })
  .superRefine(locationIsFirstMethod)
  .transform(({ locationKind, methods, ...rest }) => {
    const first = locationKind ?? methods?.[0] ?? 'VIDEO';
    return { ...rest, locationKind: first, methods: methods ?? [first] };
  });
export type CreateAppointmentTypeRequest = z.input<typeof CreateAppointmentTypeRequest>;

/**
 * Owner and Admin; send only what changes. Existing appointments keep their times and methods.
 * `methods` (A1) replaces the meeting methods, and the first becomes `locationKind`; sending only
 * `locationKind` makes it the first method and keeps the others.
 */
export const UpdateAppointmentTypeRequest = z
  .strictObject({
    name: text(80).optional(),
    durationMinutes: Duration.optional(),
    locationKind: LocationKind.optional(),
    methods: TypeMeetingMethods.optional(),
    clientBookable: z.boolean().optional(),
    rescheduleCutoffHours: CutoffHours.optional(),
    rescheduleNoticeHours: CutoffHours.optional(),
    /** Replaces the staff. Someone already on the type may stay after leaving the firm. */
    staffUserIds: TypeStaff.optional(),
    sortOrder: SortOrder.optional(),
  })
  .refine(nonEmpty, 'Change at least one field')
  .superRefine(locationIsFirstMethod);
export type UpdateAppointmentTypeRequest = z.input<typeof UpdateAppointmentTypeRequest>;

// ---------- Availability (firm) ----------
/** One range of a staff member's regular week; several a day are fine (a lunch break). */
export const WorkingHoursRange = z.object({
  weekday: Weekday,
  startsAt: TimeOfDay,
  endsAt: TimeOfDay,
});
export type WorkingHoursRange = z.infer<typeof WorkingHoursRange>;

/**
 * A video meeting link (Zoom, Teams, Meet...): an https link to a domain name (never an IP address
 * or localhost) on the default port, with no user name or password, normalized as HttpsUrl does,
 * at most 500 characters so it fits an appointment's locationDetails. '' reads as null (none).
 * Never log it or put it in audit metadata: it can carry the meeting's passcode.
 */
export const MeetingUrl = z
  .string()
  .trim()
  // Before parsing: the URL parser silently drops tabs and line breaks inside a link.
  .regex(/^[^\p{Cc}\p{Cs}]*$/u, 'Remove the special characters')
  .transform((s) => (s === '' ? null : s))
  .pipe(
    HttpsUrl.max(500, 'Use a shorter join link (at most 500 characters)')
      .refine((u) => new URL(u).port === '', 'Remove the port from the link')
      .nullable(),
  );
export type MeetingUrl = z.input<typeof MeetingUrl>;

export const MemberAvailability = z.object({
  member: MemberRef,
  hours: z.array(WorkingHoursRange),
  /** The member's default video meeting link, copied into new VIDEO appointments. */
  meetingUrl: z.string().nullable(),
});
export type MemberAvailability = z.infer<typeof MemberAvailability>;

/** GET /business/availability: every active member's regular week, in the firm's timezone. */
export const Availability = z.object({
  timezone: z.string(),
  members: z.array(MemberAvailability),
});
export type Availability = z.infer<typeof Availability>;

const overlapsNone = (hours: { weekday: number; startsAt: string; endsAt: string }[]) =>
  hours.every((a, i) =>
    hours.every(
      (b, j) =>
        i === j || a.weekday !== b.weekday || a.endsAt <= b.startsAt || b.endsAt <= a.startsAt,
    ),
  );

/**
 * PUT /business/availability/{userId}/working-hours: replaces that member's whole week. Owner
 * and Admin for anyone, Staff for themselves (403 otherwise). An empty list means no hours.
 */
export const SetWorkingHoursRequest = z.strictObject({
  hours: z
    .array(
      z
        .strictObject({ weekday: Weekday, startsAt: TimeOfDay, endsAt: TimeOfDay })
        .refine((r) => r.startsAt < r.endsAt, 'The end must be after the start'),
    )
    .max(42)
    .refine(overlapsNone, 'Ranges on the same day cannot overlap'),
});
export type SetWorkingHoursRequest = z.input<typeof SetWorkingHoursRequest>;

/**
 * PUT /business/availability/{userId}/meeting-link: sets or clears (null or '') that member's
 * default link. Owner and Admin for anyone, Staff for themselves (403 otherwise); an unknown,
 * inactive or other firm's member is 404. Existing appointments keep their link.
 */
export const SetMeetingLinkRequest = z.strictObject({ meetingUrl: MeetingUrl.nullable() });
export type SetMeetingLinkRequest = z.input<typeof SetMeetingLinkRequest>;

/** Time a member is away (holiday, training), or the whole firm when `member` is null. */
export const BlockedTime = z.object({
  id: z.uuid(),
  member: MemberRef.nullable(),
  startsAt: DateTime,
  endsAt: DateTime,
  /** Internal; never shown to clients. */
  reason: z.string().nullable(),
  createdBy: MemberRef.nullable(),
});
export type BlockedTime = z.infer<typeof BlockedTime>;

export const BlockedTimeList = z.object({ items: z.array(BlockedTime) });
export type BlockedTimeList = z.infer<typeof BlockedTimeList>;

/** GET /business/blocked-times: blocks touching [from, to), at most 93 days; one member's or all. */
export const BlockedTimesQuery = z
  .strictObject({ from: DateTime, to: DateTime, userId: MemberId.optional() })
  .refine(within(93), 'Use a range of at most 93 days');
export type BlockedTimesQuery = z.input<typeof BlockedTimesQuery>;

/**
 * POST /business/blocked-times. `userId` null blocks the whole firm (Owner and Admin). Staff
 * block only themselves, and give a reason (400 on `reason` otherwise). A block over a scheduled
 * appointment is 409 BLOCKS_APPOINTMENT: list them (`conflicts`), block only the free time
 * (`free-slots`), or move the appointment first.
 */
export const CreateBlockedTimeRequest = z
  .strictObject({
    userId: MemberId.nullable(),
    startsAt: DateTime,
    endsAt: DateTime,
    reason: Reason,
  })
  .refine((b) => Date.parse(b.startsAt) < Date.parse(b.endsAt), 'The end must be after the start')
  .refine(
    (b) => Date.parse(b.endsAt) - Date.parse(b.startsAt) <= 366 * DAY_MS,
    'A block lasts at most 366 days',
  );
export type CreateBlockedTimeRequest = z.input<typeof CreateBlockedTimeRequest>;

/**
 * One scheduled appointment a proposed block covers: listed before saving, and kept as it is when
 * the block takes only the free time (Octavia's Availability guide, items 8 and 10).
 */
export const BlockConflict = z.object({
  id: z.uuid(),
  startsAt: DateTime,
  endsAt: DateTime,
  member: MemberRef,
  clientName: z.string(),
});
export type BlockConflict = z.infer<typeof BlockConflict>;

export const BlockConflictList = z.object({ items: z.array(BlockConflict) });
export type BlockConflictList = z.infer<typeof BlockConflictList>;

/**
 * GET /business/blocked-times/conflicts: the scheduled appointments in [startsAt, endsAt) for one
 * member, or for anyone when `userId` is left out (a whole-firm block). Who may ask is who may
 * block: Staff only about themselves (403 otherwise).
 */
export const BlockConflictsQuery = z
  .strictObject({ userId: MemberId.optional(), startsAt: DateTime, endsAt: DateTime })
  .refine((q) => Date.parse(q.startsAt) < Date.parse(q.endsAt), 'The end must be after the start')
  .refine(
    (q) => Date.parse(q.endsAt) - Date.parse(q.startsAt) <= 366 * DAY_MS,
    'A block lasts at most 366 days',
  );
export type BlockConflictsQuery = z.input<typeof BlockConflictsQuery>;

/**
 * POST /business/blocked-times/free-slots: the body of a block, saved only around the scheduled
 * appointments it would cover; those stay as they are, never cancelled. For one member, blocks in
 * that member's free time; for the whole firm, whole-firm blocks where nobody is booked and each
 * member's own blocks around their bookings. 409 NOTHING_FREE when every minute is booked.
 */
export const FreeSlotsBlockResult = z.object({
  items: z.array(BlockedTime),
  kept: z.array(BlockConflict),
});
export type FreeSlotsBlockResult = z.infer<typeof FreeSlotsBlockResult>;

/** The parts of `range` outside the `busy` ranges, in order: the free time a block may take. */
export function freeRanges(range: TimeRange, busy: readonly TimeRange[]): TimeRange[] {
  const end = Date.parse(range.endsAt);
  let at = Date.parse(range.startsAt);
  const out: TimeRange[] = [];
  const iso = (ms: number) => new Date(ms).toISOString();
  for (const b of [...busy].sort((x, y) => Date.parse(x.startsAt) - Date.parse(y.startsAt))) {
    const s = Date.parse(b.startsAt);
    const e = Date.parse(b.endsAt);
    if (e <= at || s >= end) continue;
    if (s > at) out.push({ startsAt: iso(at), endsAt: iso(s) });
    at = Math.max(at, e);
    if (at >= end) return out;
  }
  if (at < end) out.push({ startsAt: iso(at), endsAt: iso(end) });
  return out;
}

/** The busy parts of `range`: the `busy` ranges inside it, overlapping ones merged. */
export function busyRanges(range: TimeRange, busy: readonly TimeRange[]): TimeRange[] {
  const free = freeRanges(range, busy);
  const out: TimeRange[] = [];
  let at = range.startsAt;
  for (const f of free) {
    if (Date.parse(f.startsAt) > Date.parse(at)) out.push({ startsAt: at, endsAt: f.startsAt });
    at = f.endsAt;
  }
  if (Date.parse(at) < Date.parse(range.endsAt)) out.push({ startsAt: at, endsAt: range.endsAt });
  return out.map((r) => ({
    startsAt: new Date(r.startsAt).toISOString(),
    endsAt: new Date(r.endsAt).toISOString(),
  }));
}

// ---------- Appointments (firm) ----------
export const ClientRef = z.object({ id: z.uuid(), displayName: z.string() });
export type ClientRef = z.infer<typeof ClientRef>;
export const AppointmentTypeRef = z.object({ id: z.uuid(), name: z.string() });
export type AppointmentTypeRef = z.infer<typeof AppointmentTypeRef>;

/**
 * P4-1 (Leads Review Two 26 and 17): the lead an appointment was booked for, by name. A lead's own
 * appointment has a lead and no client yet; at the lead's conversion it takes the new client and
 * keeps its lead (where it came from). Every other appointment has a client and no lead.
 */
export const AppointmentLeadRef = z.object({
  id: z.uuid(),
  name: z.string(),
  /**
   * P4-2 (N8-18), on the appointments list: whether the member reaches the lead by the lead pages'
   * rule (Owner and Admin every lead; Staff the leads assigned to them). Only they are offered
   * Convert to New client when completing it; absent on other answers.
   */
  reach: z.boolean().optional(),
});
export type AppointmentLeadRef = z.infer<typeof AppointmentLeadRef>;

/** Who an appointment is with, as the screens name it: its client, else its lead (P4-1). */
export function appointmentWith(a: {
  client: { displayName: string } | null;
  lead: { name: string } | null;
}): string {
  return a.client?.displayName ?? a.lead?.name ?? 'Lead';
}

export const Appointment = z.object({
  id: z.uuid(),
  /** Null for a lead's own appointment (P4-1): `lead` names who it is with. */
  client: ClientRef.nullable(),
  /** The lead it was booked for (P4-1): a lead's own appointment, or a converted lead's. */
  lead: AppointmentLeadRef.nullable(),
  staff: MemberRef,
  type: AppointmentTypeRef.nullable(),
  engagementId: z.uuid().nullable(),
  startsAt: DateTime,
  endsAt: DateTime,
  status: AppointmentStatus,
  locationKind: LocationKind,
  /** The address, phone number or video link. */
  locationDetails: z.string().nullable(),
  bookedByClient: z.boolean(),
  rescheduleCount: z.number().int(),
  cancelledAt: DateTime.nullable(),
  cancelReason: z.string().nullable(),
  createdAt: DateTime,
});
export type Appointment = z.infer<typeof Appointment>;

export const AppointmentAction = z.enum([
  'BOOKED',
  'RESCHEDULED',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
  /** Client Portal Review 3 R17: the appointment was accepted (by the client, or for them). */
  'CONFIRMED',
]);
export type AppointmentAction = z.infer<typeof AppointmentAction>;

/** One change, oldest first: who did it, and the times (and staff member) before and after. */
export const AppointmentEvent = z.object({
  at: DateTime,
  action: AppointmentAction,
  by: z.object({ kind: z.enum(['STAFF', 'CLIENT']), name: z.string() }),
  /** Before the change: null when booked. */
  from: TimeRange.extend({ staff: MemberRef }).nullable(),
  /** After the change: null when cancelled, completed or a no-show. */
  to: TimeRange.extend({ staff: MemberRef }).nullable(),
  reason: z.string().nullable(),
});
export type AppointmentEvent = z.infer<typeof AppointmentEvent>;

/** GET /business/appointments/{id}: the appointment and its history. Staff: 404 unless in full. */
export const AppointmentDetail = Appointment.extend({ history: z.array(AppointmentEvent) });
export type AppointmentDetail = z.infer<typeof AppointmentDetail>;

/**
 * What Staff see of an appointment that is not theirs and not their assigned client's: only that
 * the staff member is busy then. No client, type, location, engagement, reason or history.
 */
export const BusyAppointment = z.object({
  restricted: z.literal(true),
  id: z.uuid(),
  staff: MemberRef,
  startsAt: DateTime,
  endsAt: DateTime,
  status: AppointmentStatus,
});
export type BusyAppointment = z.infer<typeof BusyAppointment>;

/** One calendar entry: the whole appointment, or (Staff) Busy. Check `restricted` first. */
export const CalendarAppointment = z.discriminatedUnion('restricted', [
  Appointment.extend({ restricted: z.literal(false) }),
  BusyAppointment,
]);
export type CalendarAppointment = z.infer<typeof CalendarAppointment>;

export const AppointmentList = z.object({ items: z.array(CalendarAppointment) });
export type AppointmentList = z.infer<typeof AppointmentList>;

/**
 * GET /business/appointments: the calendar for [from, to), at most 62 days, oldest first. Staff
 * get Busy entries for appointments they don't see in full, and 404 for a `clientId` of a client
 * not assigned to them (so a Busy entry cannot be traced to a client).
 */
export const AppointmentsQuery = z
  .strictObject({
    from: DateTime,
    to: DateTime,
    staffUserId: MemberId.optional(),
    clientId: ClientId.optional(),
    status: AppointmentStatus.optional(),
  })
  .refine(within(62), 'Use a range of at most 62 days');
export type AppointmentsQuery = z.input<typeof AppointmentsQuery>;

/** A free time for a type: within working hours, outside blocks and other appointments. */
export const Slot = z.object({ startsAt: DateTime, endsAt: DateTime, staff: MemberRef });
export type Slot = z.infer<typeof Slot>;

export const SlotList = z.object({ timezone: z.string(), slots: z.array(Slot) });
export type SlotList = z.infer<typeof SlotList>;

/**
 * GET /business/appointments/slots: free starts on a 15-minute grid for one type, from one
 * calendar date to another (firm timezone, at most 31 days); one member's or everyone's (Staff
 * too). When rescheduling, pass `excludeAppointmentId`: the moved appointment's own time counts
 * as free, its own length is used, and its client's other appointments are taken. When booking,
 * pass `clientId` to leave out times the client already has an appointment (Staff: their own
 * clients, else 404).
 */
export const SlotsQuery = z
  .strictObject({
    typeId: AppointmentTypeId,
    staffUserId: MemberId.optional(),
    clientId: z.uuid().optional(),
    from: CalendarDate,
    to: CalendarDate,
    excludeAppointmentId: AppointmentId.optional(),
  })
  .refine(within(31), 'Use a range of at most 31 days');
export type SlotsQuery = z.input<typeof SlotsQuery>;

/**
 * POST /business/appointments: firm users book for a client, at any time that is free (working
 * hours are a guide for them, not a rule). Staff book only for clients assigned to them (404
 * otherwise), with any staff member. With a type, its duration and first meeting method are the
 * default, and `locationKind` must be one of its methods (400 VALIDATION_FAILED at
 * `locationKind`); without one, give the duration.
 */
export const BookAppointmentRequest = z
  .strictObject({
    clientId: z.uuid(),
    staffUserId: MemberId,
    typeId: AppointmentTypeId.optional(),
    startsAt: DateTime,
    durationMinutes: Duration.optional(),
    locationKind: LocationKind.optional(),
    locationDetails: clearable(text(500, 'many')),
    engagementId: z.uuid().optional(),
  })
  .refine((b) => b.typeId !== undefined || b.durationMinutes !== undefined, {
    message: 'Choose a type or give the duration',
    path: ['durationMinutes'],
  });
export type BookAppointmentRequest = z.input<typeof BookAppointmentRequest>;

/** A new start (same duration), and optionally another staff member. Staff: only in full ones. */
export const RescheduleAppointmentRequest = z.strictObject({
  startsAt: DateTime,
  staffUserId: MemberId.optional(),
});
export type RescheduleAppointmentRequest = z.input<typeof RescheduleAppointmentRequest>;

/**
 * Appointments Review 2 (R2): which occurrences of a repeating appointment a change or cancel
 * reaches: this one (THIS, the default), this and the later ones (FOLLOWING), or every one of the
 * series still scheduled and not yet started, with this one (SERIES). Outside a series, THIS.
 */
export const SeriesScope = z.enum(['THIS', 'FOLLOWING', 'SERIES']);
export type SeriesScope = z.infer<typeof SeriesScope>;
export const SERIES_SCOPE_LABELS: Readonly<Record<SeriesScope, string>> = {
  THIS: 'This appointment',
  FOLLOWING: 'This and later appointments',
  SERIES: 'All appointments in the series',
};

export const CancelAppointmentRequest = z.strictObject({
  reason: Reason,
  /** Review 2 (R2): a repeating appointment's occurrences to cancel with it. */
  scope: SeriesScope.optional(),
  /**
   * Templates M03: the Appointment template the reason's words came from (active, one the member
   * may use, else 404); its use is recorded on the appointment.
   */
  templateId: z.uuid().optional(),
});
export type CancelAppointmentRequest = z.input<typeof CancelAppointmentRequest>;

/**
 * P4-2 (Clients Review 2 N8-18): what came of a completed appointment with a lead. A meeting alone
 * never converts or activates anyone: KEEP_LEAD (undecided, no service chosen) and
 * KEEP_LEAD_FOLLOW_UP (with the date of the lead's next follow-up) leave the lead as it is;
 * CONVERT_NEW (a service was chosen) sends staff on to the lead's Convert flow, which makes a New
 * client.
 */
export const LeadAppointmentOutcome = z.enum(['KEEP_LEAD', 'KEEP_LEAD_FOLLOW_UP', 'CONVERT_NEW']);
export type LeadAppointmentOutcome = z.infer<typeof LeadAppointmentOutcome>;
export const LEAD_APPOINTMENT_OUTCOME_LABELS: Record<LeadAppointmentOutcome, string> = {
  KEEP_LEAD: 'Keep as Lead',
  KEEP_LEAD_FOLLOW_UP: 'Keep as Lead and Follow Up',
  CONVERT_NEW: 'Convert to New client',
};

/**
 * POST /business/appointments/{id}/complete. A lead's own appointment (a lead, no client yet)
 * needs its `outcome` and `notes` (400 VALIDATION_FAILED at `outcome`); KEEP_LEAD_FOLLOW_UP needs
 * `followUpOn`, today or later in the firm's time zone, and sets the lead's next follow-up that day
 * at 10:00. A client's appointment takes none of them (400 at `outcome`): no body, or `{}`.
 * CONVERT_NEW is the lead's owner's (a member who reaches the lead by the lead pages' rule): the
 * appointment's own staff member without that reach records the other two, and CONVERT_NEW is 403
 * FORBIDDEN "The lead's owner can convert this lead."
 */
/**
 * Templates M03: a no-show, with the firm's own words for the client's missed-appointment notice
 * (up to 500 characters) and the Appointment template they came from (as a cancel's).
 */
export const NoShowAppointmentRequest = z.strictObject({
  message: Reason,
  templateId: z.uuid().optional(),
});
export type NoShowAppointmentRequest = z.input<typeof NoShowAppointmentRequest>;

export const CompleteAppointmentRequest = z
  .strictObject({
    outcome: LeadAppointmentOutcome.optional(),
    notes: text(2000, 'many', 'Add notes about the appointment').optional(),
    followUpOn: CalendarDate.optional(),
  })
  .superRefine((b, ctx) => {
    if (b.outcome && b.notes === undefined) {
      ctx.addIssue({ code: 'custom', path: ['notes'], message: 'Add notes about the appointment' });
    }
    if (!b.outcome && b.notes !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['outcome'], message: 'Choose the outcome' });
    }
    if (b.outcome === 'KEEP_LEAD_FOLLOW_UP' && b.followUpOn === undefined) {
      ctx.addIssue({ code: 'custom', path: ['followUpOn'], message: 'Choose the follow-up date' });
    }
    if (b.outcome !== 'KEEP_LEAD_FOLLOW_UP' && b.followUpOn !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['followUpOn'],
        message: 'Only Keep as Lead and Follow Up takes a follow-up date',
      });
    }
  });
export type CompleteAppointmentRequest = z.input<typeof CompleteAppointmentRequest>;

/**
 * PATCH /business/appointments/{id}: changes where it happens; send at least one field. Staff:
 * only appointments they see in full (404 otherwise); a final one is 409 APPOINTMENT_CLOSED. When
 * the result is VIDEO and `locationDetails` is left out, the staff member's link is filled in;
 * null or '' clears it. A new `locationKind` must be one of the type's meeting methods (400
 * VALIDATION_FAILED at `locationKind`); one the type stopped offering stays until it changes.
 * Nothing changed writes nothing; otherwise the client gets the changed notice (with no link in
 * it).
 */
export const UpdateAppointmentRequest = z
  .strictObject({
    locationKind: LocationKind.optional(),
    locationDetails: clearable(text(500, 'many')),
  })
  .refine(nonEmpty, 'Change at least one field');
export type UpdateAppointmentRequest = z.input<typeof UpdateAppointmentRequest>;

// ---------- The client's own appointments (portal) ----------
/** What a client sees of an appointment: never internal reasons or other clients. */
export const MyAppointment = z.object({
  id: z.uuid(),
  type: AppointmentTypeRef.nullable(),
  staffName: z.string(),
  startsAt: DateTime,
  endsAt: DateTime,
  status: AppointmentStatus,
  locationKind: LocationKind,
  locationDetails: z.string().nullable(),
  /** The last moment the client may cancel (the start), or null once it is past or final. */
  cancellableUntil: DateTime.nullable(),
  /**
   * R17: the last moment the client may reschedule (the type's rescheduleCutoffHours before the
   * start), or null once it is past or final. Cancel can still be open then.
   */
  reschedulableUntil: DateTime.nullable(),
  /** Review 2 (B9): the firm's instructions for it, when the firm shows them in the portal. */
  instructions: z.string().nullable().default(null),
  /**
   * Appointments A1: the client attends another client's group appointment. It shows read only
   * (only its own client changes it), and never who else attends.
   */
  attending: z.boolean().default(false),
  /**
   * Review 2 (row 8): the firm booked it and asks the client to confirm (scheduled, upcoming,
   * not yet confirmed). `confirm()` confirms it; one the client booked themselves never asks.
   */
  needsConfirmation: z.boolean().default(false),
});
export type MyAppointment = z.infer<typeof MyAppointment>;

export const MyAppointmentList = z.object({ items: z.array(MyAppointment) });
export type MyAppointmentList = z.infer<typeof MyAppointmentList>;

/** Upcoming: scheduled, soonest first. Past: everything else, newest first. */
export const MyAppointmentsQuery = z.strictObject({
  when: z.enum(['upcoming', 'past']).default('upcoming'),
});
export type MyAppointmentsQuery = z.input<typeof MyAppointmentsQuery>;

/** A type the client can book: open to client booking, and its service (if any) is active. */
export const BookableType = z.object({
  id: z.uuid(),
  name: z.string(),
  /** R16: the service it is for, when the firm shows that service to clients; else null. */
  serviceName: z.string().nullable(),
  durationMinutes: z.number().int(),
  /** The first of `methods`. */
  locationKind: LocationKind,
  /** The meeting methods the client chooses from, in the firm's order (A1). */
  methods: z.array(LocationKind),
  /** R17: the client can move the appointment online until this many hours before its start. */
  rescheduleCutoffHours: z.number().int(),
});
export type BookableType = z.infer<typeof BookableType>;

export const BookableTypeList = z.object({ items: z.array(BookableType) });
export type BookableTypeList = z.infer<typeof BookableTypeList>;

/**
 * Review 2 (Appointments row 3): one type behind its public booking link
 * (`{PORTAL_BASE_URL}/{firmSlug}/book/{typeId}`, `publicItemUrl`), read without signing in by
 * `GET /portal/{firmSlug}/booking-types/{id}`. Only what a visitor may see: never the firm's
 * staff-only description. `state` LIVE takes bookings once the client signs in; ARCHIVED (the
 * type is archived) and HIDDEN (clients can't book it online) are refused on the page. A type of
 * another firm, or none, is 404.
 */
export const PublicBookingType = z.object({
  id: z.uuid(),
  name: z.string(),
  durationMinutes: z.number().int(),
  /** The meeting methods the client chooses from, in the firm's order. */
  methods: z.array(LocationKind),
  state: PublicLinkState.extract(['LIVE', 'ARCHIVED', 'HIDDEN']),
});
export type PublicBookingType = z.infer<typeof PublicBookingType>;

/** A free start for the client; the firm picks the staff member when it is booked. */
export const MySlot = z.object({ startsAt: DateTime, endsAt: DateTime });
export type MySlot = z.infer<typeof MySlot>;

export const MySlotList = z.object({
  timezone: z.string(),
  slots: z.array(MySlot),
  /**
   * Appointments Review 4 R13: when moving an appointment while the firm blocks same-day
   * reschedules, its own day (firm time zone, as `from`/`to`). No times of that day are listed;
   * say SAME_DAY_RESCHEDULE_MESSAGE instead. Left out otherwise.
   */
  blockedDay: CalendarDate.optional(),
});
export type MySlotList = z.infer<typeof MySlotList>;

/**
 * Free starts for a bookable type, from one date to another (at most 31 days, from today). When
 * rescheduling, pass `excludeAppointmentId` (the client's own): its time counts as free.
 */
export const MySlotsQuery = z
  .strictObject({
    typeId: AppointmentTypeId,
    from: CalendarDate,
    to: CalendarDate,
    excludeAppointmentId: AppointmentId.optional(),
  })
  .refine(within(31), 'Use a range of at most 31 days');
export type MySlotsQuery = z.input<typeof MySlotsQuery>;

/**
 * Book one of `slots()`; a slot someone took meanwhile is 409 SLOT_TAKEN (pick another).
 * `locationKind` is one of the type's meeting methods (400 VALIDATION_FAILED at `locationKind`
 * otherwise); left out, its first.
 */
export const BookMyAppointmentRequest = z.strictObject({
  typeId: AppointmentTypeId,
  startsAt: DateTime,
  locationKind: LocationKind.optional(),
  /**
   * S12: booked from a package's page (its Booking type is `typeId`): the firm sees the package
   * named on the booking, in its staff notes. Another firm's or an unknown package is 404; one of
   * the firm's that is not live now, or not of this type, books as usual without naming it.
   */
  packageId: z.uuid().optional(),
});
export type BookMyAppointmentRequest = z.input<typeof BookMyAppointmentRequest>;

/** A new start from `slots()` for the same type, before the cutoff. */
export const RescheduleMyAppointmentRequest = z.strictObject({ startsAt: DateTime });
export type RescheduleMyAppointmentRequest = z.input<typeof RescheduleMyAppointmentRequest>;

export const CancelMyAppointmentRequest = z.strictObject({ reason: Reason });
export type CancelMyAppointmentRequest = z.input<typeof CancelMyAppointmentRequest>;

// ---------- Errors ----------
/** R17: what a client reads past the reschedule cutoff, before the start. */
export const RESCHEDULE_CLOSED_MESSAGE =
  'This appointment can no longer be moved online. You can still cancel, or contact the firm.';

/** Stable `error.code` values of these routes, besides the generic ones. */
export const AppointmentErrorCode = z.enum([
  /** 409: the time overlaps the staff member's or the client's other appointment, or blocked time. */
  'SLOT_TAKEN',
  /** 409: a client asked for a time that is not one of the type's free slots. */
  'SLOT_UNAVAILABLE',
  /**
   * 409: too late for the client to make this change online: a reschedule past the type's
   * rescheduleCutoffHours (they can still cancel until the start), or anything after the start.
   */
  'CHANGE_WINDOW_CLOSED',
  /** 409: the appointment is cancelled, completed or a no-show; that is final. */
  'APPOINTMENT_CLOSED',
  /** 409: complete and no-show only once the appointment has started. */
  'APPOINTMENT_NOT_STARTED',
  /** 409: the type is archived and cannot be booked. */
  'TYPE_ARCHIVED',
  /** 409: the blocked time would cover a scheduled appointment. */
  'BLOCKS_APPOINTMENT',
  /**
   * 409: the calendar already has 200 blocks that have not ended (a member's, or the whole
   * firm's): delete some first.
   */
  'BLOCK_LIMIT',
  /** 409: a free-slots block found every minute of its range booked, so it blocked nothing. */
  'NOTHING_FREE',
  /** 409: the firm already has an appointment type with this name. */
  'DUPLICATE_NAME',
  /**
   * 409: the client is archived (R10's code): nothing new is booked for them. The firm restores
   * the client first; on the portal, the client contacts the firm.
   */
  'CLIENT_ARCHIVED',
  /**
   * 503, for now: members' meeting links cannot be saved until R0 adds memberships.meeting_url
   * (every member reads as having none until then). Then this code goes away.
   */
  'MEETING_LINKS_UNAVAILABLE',
  /**
   * 409 (P4-1): a lead's own appointment (no client yet) on a path that needs a client (the
   * portal, the waitlist, a client's reminders): convert the lead first.
   */
  'LEAD_APPOINTMENT',
  /**
   * 409 (Appointments Review 4 R13): the firm blocks moving an appointment to another time on the
   * same day; the client chooses another day (or cancels). Staff are not limited.
   */
  'SAME_DAY_RESCHEDULE_BLOCKED',
]);
export type AppointmentErrorCode = z.infer<typeof AppointmentErrorCode>;

/** The words of SAME_DAY_RESCHEDULE_BLOCKED, also shown in the portal's reschedule picker. */
export const SAME_DAY_RESCHEDULE_MESSAGE =
  "Your firm doesn't allow moving an appointment to another time on the same day. Choose another day.";
