import {
  Appointment,
  appointmentWith,
  type AppointmentAction,
  type AppointmentDetail,
  type AppointmentEvent,
  type AppointmentsClient,
  AppointmentsQuery,
  AppointmentType,
  type AppointmentTypesClient,
  AppointmentTypesQuery,
  ApiRequestError,
  type AvailabilityClient,
  type BlockedTime,
  BlockedTimesQuery,
  BlockConflictsQuery,
  type BlockConflict,
  busyRanges,
  freeRanges,
  type LocationKind,
  BookAppointmentRequest,
  BookMyAppointmentRequest,
  type CalendarAppointment,
  CancelAppointmentRequest,
  CancelMyAppointmentRequest,
  CompleteAppointmentRequest,
  CreateAppointmentTypeRequest,
  CreateBlockedTimeRequest,
  type MemberRef,
  type MyAppointment,
  type MyAppointmentsClient,
  MyAppointmentsQuery,
  MySlotsQuery,
  parseInput,
  RescheduleAppointmentRequest,
  RescheduleMyAppointmentRequest,
  RESCHEDULE_CLOSED_MESSAGE,
  SAME_DAY_RESCHEDULE_MESSAGE,
  SetMeetingLinkRequest,
  SetWorkingHoursRequest,
  type Slot,
  SlotsQuery,
  UpdateAppointmentRequest,
  UpdateAppointmentTypeRequest,
  type WorkingHoursRange,
  type PublicBookingClient,
  publicButtonCode,
  publicIframeCode,
  publicItemUrl,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { completeMockRecord } from './appointments-scheduling';
import { clientFixtures, firstClientId, type MockFirmRole, mockStaff } from './clients';
import { mockAreaOn } from './portal-tabs';

/**
 * Mock data for `api.appointmentTypes`, `api.availability`, `api.appointments` and
 * `api.myAppointments(slug)` (R12). Synthetic data only. Same input checks, rules and error codes
 * as the API: roles, 15-minute slots within working hours, SLOT_TAKEN on any overlap, the client's
 * cutoff (CHANGE_WINDOW_CLOSED), final statuses (APPOINTMENT_CLOSED) and the history of changes.
 * `role: 'STAFF'` is Sam Staff, as in mocks/clients.ts: Sam sees in full his own appointments and
 * those of clients 1 and 2 (assigned to him); Riley Example's appointment with Mock User is Busy.
 * The firm's timezone is America/New_York; the mock treats it as a fixed UTC-4 (EDT).
 * Meeting links (R14) are clearly fake: Mock User's is a Zoom-style link, Sam's a Meet-style one.
 * They are copied at booking and swapped on a change of staff member as the API does.
 */
const TIMEZONE = 'America/New_York';
const OFFSET_MS = -4 * 60 * 60_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The signed-in member in mock mode (mocks/me.ts) and Sam Staff (mocks/clients.ts). */
export const mockMe: MemberRef = {
  userId: '00000000-0000-4000-8000-000000000101',
  name: 'Mock User',
};
/** Who is signed in: Sam Staff in the STAFF role (as in mocks/clients.ts), else Mock User. */
const signedIn = (role?: MockFirmRole): MemberRef => (role === 'STAFF' ? mockStaff : mockMe);
const client = { id: firstClientId, displayName: 'Jamie Sample' };
/** Client 3 in mocks/clients.ts: not assigned to Sam Staff. */
const riley = { id: '0199b6a1-0000-7000-8000-000000000003', displayName: 'Riley Example' };
const id = (prefix: string, n: number) =>
  `0199b6c${prefix}-0000-7000-8000-${String(n).padStart(12, '0')}`;

/** Firm-local wall time to an ISO instant (fixed UTC-4). */
const localToIso = (dayStartUtc: number, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Date(dayStartUtc + (h * 60 + m) * MINUTE - OFFSET_MS).toISOString();
};
/** Midnight UTC of the firm-local calendar day that contains `ms`. */
const localDay = (ms: number) => Math.floor((ms + OFFSET_MS) / DAY) * DAY;
const weekdayOf = (dayStartUtc: number) => new Date(dayStartUtc).getUTCDay();
const overlaps = (
  a: { startsAt: string; endsAt: string },
  b: { startsAt: string; endsAt: string },
) => Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
const plus = (iso: string, minutes: number) =>
  new Date(Date.parse(iso) + minutes * MINUTE).toISOString();
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const errors = {
  forbidden: () => fail(403, 'FORBIDDEN', 'This action is not permitted'),
  notFound: () => fail(404, 'NOT_FOUND', 'Not found'),
  slotTaken: () => fail(409, 'SLOT_TAKEN', 'Someone else just took this time. Pick another.'),
  slotUnavailable: () => fail(409, 'SLOT_UNAVAILABLE', 'This time is not available'),
  windowClosed: () =>
    fail(
      409,
      'CHANGE_WINDOW_CLOSED',
      'It is too late to change this online. Please contact the firm.',
    ),
  rescheduleClosed: () => fail(409, 'CHANGE_WINDOW_CLOSED', RESCHEDULE_CLOSED_MESSAGE),
  closed: () => fail(409, 'APPOINTMENT_CLOSED', 'This appointment can no longer change'),
  typeArchived: () => fail(409, 'TYPE_ARCHIVED', 'This appointment type is archived'),
  notStarted: () => fail(409, 'APPOINTMENT_NOT_STARTED', 'This appointment has not started yet'),
  blockInPast: () => fail(400, 'VALIDATION_FAILED', 'A block must end in the future'),
  clientArchived: () => fail(409, 'CLIENT_ARCHIVED', 'Restore the client first'),
  blockLimit: () =>
    fail(409, 'BLOCK_LIMIT', 'This calendar has too many blocks. Delete some first.'),
  blocks: () => fail(409, 'BLOCKS_APPOINTMENT', 'An appointment is scheduled in this time'),
  nothingFree: () =>
    fail(409, 'NOTHING_FREE', 'Every part of this time is booked, so nothing was blocked.'),
  reasonRequired: () => {
    const message = 'Give a reason for blocking your time';
    return new ApiRequestError(400, 'VALIDATION_FAILED', message, undefined, undefined, [
      { path: 'reason', message },
    ]);
  },
  duplicate: () => fail(409, 'DUPLICATE_NAME', 'An appointment type with this name exists'),
  /** As the API (A1): 400 naming the field, for a method the type does not offer. */
  methodNotOffered: (path: string) => {
    const message = 'This appointment type is not offered that way. Choose another method.';
    return new ApiRequestError(400, 'VALIDATION_FAILED', message, undefined, undefined, [
      { path, message },
    ]);
  },
};

/** As the API (A1): a type's own meeting methods, else a method the booking chose is refused. */
function requireOffered(t: AppointmentType | undefined, kind: LocationKind, path: string): void {
  if (t && !t.methods.includes(kind)) throw errors.methodNotOffered(path);
}

type Store = {
  types: AppointmentType[];
  hours: Map<string, WorkingHoursRange[]>;
  /** Each member's default video meeting link (synthetic). */
  links: Map<string, string | null>;
  blocks: BlockedTime[];
  appointments: Appointment[];
  history: Map<string, AppointmentEvent[]>;
  next: number;
};

const weekdays = (ranges: [string, string][]) =>
  [1, 2, 3, 4, 5].flatMap((weekday) =>
    ranges.map(([startsAt, endsAt]) => ({ weekday, startsAt, endsAt })),
  );

/** Types, hours, one block and a few appointments around next week. Built on first use. */
function seed(): Store {
  const at = new Date().toISOString();
  const type = (n: number, fields: Partial<AppointmentType> & { name: string }): AppointmentType =>
    // Parsed, so a fixture that breaks the contract fails on first use.
    AppointmentType.parse({
      id: id('2', n),
      durationMinutes: 30,
      locationKind: 'VIDEO',
      clientBookable: true,
      serviceInactive: false,
      staff: [],
      rescheduleCutoffHours: 0,
      rescheduleNoticeHours: 0,
      sortOrder: n - 1,
      archivedAt: null,
      ...fields,
      // The first method is the location kind, as the database keeps them.
      methods: fields.methods ?? [fields.locationKind ?? 'VIDEO'],
    });
  const types = [
    type(1, { name: 'Tax consultation', methods: ['VIDEO', 'PHONE'] }),
    type(2, {
      name: 'Bookkeeping review',
      durationMinutes: 60,
      locationKind: 'IN_PERSON',
    }),
    type(3, { name: 'Internal planning', clientBookable: false }),
    type(4, { name: 'Old intake call', archivedAt: at }),
    // R16: open to client booking, but its service is not active, so clients never see it.
    type(5, { name: 'Payroll setup call', serviceInactive: true }),
  ];
  const hours = new Map<string, WorkingHoursRange[]>([
    [
      mockMe.userId,
      weekdays([
        ['09:00', '12:00'],
        ['13:00', '17:00'],
      ]),
    ],
    [mockStaff.userId, weekdays([['10:00', '16:00']])],
  ]);
  const links = new Map<string, string | null>([
    [mockMe.userId, 'https://zoom.us/j/0000000000'],
    [mockStaff.userId, 'https://meet.google.com/aaa-bbbb-ccc'],
  ]);
  // Next Monday, firm-local.
  const today = localDay(Date.now());
  const monday = today + ((8 - weekdayOf(today)) % 7 || 7) * DAY;
  const appointment = (
    n: number,
    day: number,
    time: string,
    fields: Partial<Appointment> = {},
  ): Appointment => {
    const startsAt = localToIso(monday + day * DAY, time);
    const staff = fields.staff ?? mockStaff;
    return Appointment.parse({
      id: id('3', n),
      client,
      lead: null,
      staff: mockStaff,
      type: { id: types[0]!.id, name: types[0]!.name },
      engagementId: null,
      startsAt,
      endsAt: plus(startsAt, 30),
      status: 'SCHEDULED',
      locationKind: 'VIDEO',
      // Copied from the staff member at booking, as the API does.
      locationDetails: links.get(staff.userId) ?? null,
      bookedByClient: false,
      rescheduleCount: 0,
      cancelledAt: null,
      cancelReason: null,
      createdAt: at,
      ...fields,
    });
  };
  const appointments = [
    appointment(1, 0, '10:00', { bookedByClient: true }),
    appointment(2, 1, '14:00', { staff: mockMe }),
    appointment(3, 2, '11:00', {
      status: 'CANCELLED',
      cancelledAt: at,
      cancelReason: 'Client asked',
    }),
    // Riley is not Sam's client: Busy for Sam with Mock User, in full where Sam is the staff member.
    appointment(4, 0, '14:00', { client: riley, staff: mockMe }),
    // A custom link staff typed for this one appointment: a change of member keeps it.
    appointment(5, 4, '11:00', {
      client: riley,
      locationDetails: 'https://meet.example.test/riley-review',
    }),
  ];
  const booked = (a: Appointment): AppointmentEvent => ({
    at,
    action: 'BOOKED',
    by: a.bookedByClient
      ? { kind: 'CLIENT', name: client.displayName }
      : { kind: 'STAFF', name: mockMe.name },
    from: null,
    to: { startsAt: a.startsAt, endsAt: a.endsAt, staff: a.staff },
    reason: null,
  });
  const history = new Map(appointments.map((a) => [a.id, [booked(a)]]));
  const third = appointments[2]!;
  history.get(third.id)?.push({
    at,
    action: 'CANCELLED',
    by: { kind: 'STAFF', name: mockMe.name },
    from: { startsAt: third.startsAt, endsAt: third.endsAt, staff: third.staff },
    to: null,
    reason: 'Client asked',
  });
  const blocks: BlockedTime[] = [
    {
      id: id('4', 1),
      member: mockStaff,
      startsAt: localToIso(monday + 3 * DAY, '10:00'),
      endsAt: localToIso(monday + 3 * DAY, '16:00'),
      reason: 'Training',
      createdBy: mockMe,
    },
  ];
  return { types, hours, links, blocks, appointments, history, next: 100 };
}

const copy = <T>(value: T): T => structuredClone(value);

/** One shared store per page load, so the firm and portal mocks see the same calendar. */
let store: Store | undefined;
const db = () => (store ??= seed());

/** S12: an appointment type of the mock firm, for a package's Booking type (services-pricing mock). */
export const mockAppointmentType = (typeId: string): AppointmentType | undefined =>
  copy(db().types.find((t) => t.id === typeId));

/**
 * Business Advisory A-X11 (mock only): an upcoming advisory meeting of the advisory mock made an
 * appointment of this store, so Cancel Meeting on an advisory client's Meetings tab cancels it
 * here, as the API's advisory meetings are appointments. A copy of a seeded client appointment at
 * the meeting's time and client name; an id already here is left as it is.
 */
export function mockAdoptAdvisoryMeeting(m: {
  id: string;
  clientName: string;
  startsAt: string;
  endsAt: string;
}): void {
  const s = db();
  if (s.appointments.some((a) => a.id === m.id)) return;
  const template = s.appointments.find((a) => a.client && a.status === 'SCHEDULED');
  if (!template?.client) return;
  const isMe = m.clientName === client.displayName;
  s.appointments.push({
    ...copy(template),
    id: m.id,
    client: {
      ...template.client,
      id: isMe ? template.client.id : id('1', s.next++),
      displayName: m.clientName,
    },
    startsAt: m.startsAt,
    endsAt: m.endsAt,
    status: 'SCHEDULED',
    rescheduleCount: 0,
    cancelledAt: null,
    cancelReason: null,
  });
}

/** Business Advisory A-X11 (mock only): an appointment's status in this store, if it is here. */
export const mockAppointmentStatus = (id: string): Appointment['status'] | undefined =>
  db().appointments.find((a) => a.id === id)?.status;

/** Free starts on a 15-minute grid for one member, within hours, outside blocks and appointments. */
function freeStarts(
  s: Store,
  member: MemberRef,
  minutes: number,
  fromDay: number,
  toDay: number,
  excludeAppointmentId?: string,
  clientId?: string,
) {
  const slots: Slot[] = [];
  const now = Date.now();
  for (let day = fromDay; day <= toDay; day += DAY) {
    for (const range of (s.hours.get(member.userId) ?? []).filter(
      (h) => h.weekday === weekdayOf(day),
    )) {
      const end = Date.parse(localToIso(day, range.endsAt));
      for (
        let t = Date.parse(localToIso(day, range.startsAt));
        t + minutes * MINUTE <= end;
        t += 15 * MINUTE
      ) {
        const slot = {
          startsAt: new Date(t).toISOString(),
          endsAt: new Date(t + minutes * MINUTE).toISOString(),
        };
        if (t <= now) continue;
        const busy =
          s.appointments.some(
            (a) =>
              a.id !== excludeAppointmentId &&
              a.status === 'SCHEDULED' &&
              (a.staff.userId === member.userId ||
                (clientId !== null && a.client?.id === clientId)) &&
              overlaps(a, slot),
          ) ||
          s.blocks.some(
            (b) => (b.member === null || b.member.userId === member.userId) && overlaps(b, slot),
          );
        if (!busy) slots.push({ ...slot, staff: member });
      }
    }
  }
  return slots;
}

const members = () => [mockMe, mockStaff];
/** Client Portal Review 3 R16, as the API: a type's own staff, or everyone when none is chosen. */
const bookableMembers = (typeId: string | undefined) => {
  const chosen = db().types.find((t) => t.id === typeId)?.staff ?? [];
  return members().filter((m) => !chosen.length || chosen.some((c) => c.userId === m.userId));
};
const typeStaff = (userIds: string[]) =>
  userIds.map((userId) => {
    const m = member(userId);
    if (!m) throw fail(400, 'VALIDATION_FAILED', 'Choose active members of your team');
    return { ...m, active: true };
  });
const member = (userId: string) => members().find((m) => m.userId === userId);
const linkOf = (s: Store, userId: string) => s.links.get(userId) ?? null;
const memberAvailability = (s: Store, m: MemberRef) => ({
  member: m,
  hours: s.hours.get(m.userId) ?? [],
  meetingUrl: linkOf(s, m.userId),
});

/**
 * As the API on a change of staff member: a VIDEO appointment's link follows the new member when
 * it is empty or the previous member's current link; a custom link stays.
 */
function swappedLink(s: Store, a: Appointment, to: MemberRef): string | null {
  if (a.locationKind !== 'VIDEO' || to.userId === a.staff.userId) return a.locationDetails;
  const copied = a.locationDetails === null || a.locationDetails === linkOf(s, a.staff.userId);
  return copied ? linkOf(s, to.userId) : a.locationDetails;
}
const dayRange = (from: string, to: string) =>
  [Date.parse(`${from}T00:00:00Z`), Date.parse(`${to}T00:00:00Z`)] as const;

/** Refuses a time that overlaps the staff member's or the client's other appointments, or a block. */
function assertFree(
  s: Store,
  range: { startsAt: string; endsAt: string },
  staffId: string,
  /** Null for a lead's own appointment (P4-1). */
  clientId: string | null,
  except?: string,
) {
  const clash =
    s.appointments.some(
      (a) =>
        a.id !== except &&
        a.status === 'SCHEDULED' &&
        (a.staff.userId === staffId || (clientId !== null && a.client?.id === clientId)) &&
        overlaps(a, range),
    ) ||
    s.blocks.some((b) => (b.member === null || b.member.userId === staffId) && overlaps(b, range));
  if (clash) throw errors.slotTaken();
}

function record(
  s: Store,
  a: Appointment,
  action: AppointmentAction,
  by: AppointmentEvent['by'],
  before: Appointment | null,
  reason: string | null,
) {
  const events = s.history.get(a.id) ?? [];
  events.push({
    at: new Date().toISOString(),
    action,
    by,
    from: before ? { startsAt: before.startsAt, endsAt: before.endsAt, staff: before.staff } : null,
    to:
      a.status === 'SCHEDULED' ? { startsAt: a.startsAt, endsAt: a.endsAt, staff: a.staff } : null,
    reason,
  });
  s.history.set(a.id, events);
}

/** An in-memory `api.appointmentTypes`; `role: 'STAFF'` gets 403 on changes. */
export function createAppointmentTypesMock(
  options: { role?: MockFirmRole } = {},
): AppointmentTypesClient {
  const manager = () => {
    if (options.role === 'STAFF') throw errors.forbidden();
  };
  const find = (typeId: string) => {
    const t = db().types.find((x) => x.id === typeId);
    if (!t) throw errors.notFound();
    return t;
  };
  return {
    list: async (query = {}) => {
      await mockDelay();
      const { status } = parseInput(AppointmentTypesQuery, query);
      return copy(
        db()
          .types.filter(
            (t) => status === 'all' || (status === 'archived') === (t.archivedAt !== null),
          )
          .sort((a, b) => a.sortOrder - b.sortOrder),
      );
    },
    create: async (body) => {
      await mockDelay();
      const input = parseInput(CreateAppointmentTypeRequest, body);
      manager();
      const s = db();
      if (s.types.some((t) => t.name.toLowerCase() === input.name.toLowerCase()))
        throw errors.duplicate();
      const { staffUserIds, ...fields } = input;
      const created: AppointmentType = {
        id: id('2', s.next++),
        ...fields,
        staff: typeStaff(staffUserIds),
        serviceInactive: false,
        sortOrder: input.sortOrder ?? s.types.length,
        archivedAt: null,
      };
      s.types.push(created);
      return copy(created);
    },
    update: async (typeId, body) => {
      await mockDelay();
      const input = parseInput(UpdateAppointmentTypeRequest, body);
      manager();
      const t = find(typeId);
      if (
        input.name &&
        db().types.some((x) => x.id !== t.id && x.name.toLowerCase() === input.name?.toLowerCase())
      ) {
        throw errors.duplicate();
      }
      const { methods, staffUserIds, ...rest } = input;
      Object.assign(t, rest, staffUserIds ? { staff: typeStaff(staffUserIds) } : {});
      // As the database: new methods replace the old and their first is the location kind; the
      // location kind alone becomes the first method and keeps the others.
      if (methods?.[0]) Object.assign(t, { methods, locationKind: methods[0] });
      else if (input.locationKind) {
        const first = input.locationKind;
        t.methods = [first, ...t.methods.filter((m) => m !== first)];
      }
      return copy(t);
    },
    archive: async (typeId) => {
      await mockDelay();
      manager();
      const t = find(typeId);
      t.archivedAt ??= new Date().toISOString();
      return copy(t);
    },
    restore: async (typeId) => {
      await mockDelay();
      manager();
      const t = find(typeId);
      t.archivedAt = null;
      return copy(t);
    },
    // Review 2 (row 3): everyone reads a type's booking link and button code, as the API.
    publicLink: async (typeId) => {
      await mockDelay();
      const t = find(typeId);
      const url = publicItemUrl(MOCK_PORTAL, 'lvp', 'APPOINTMENT_TYPE', t.id);
      return {
        kind: 'APPOINTMENT_TYPE',
        itemId: t.id,
        url,
        embedCode: publicIframeCode(url, `Book ${t.name}`),
        buttonCode: publicButtonCode(url, `Book ${t.name}`),
        state: publicState(t),
      };
    },
  };
}

/** The portal's address in mock mode (as the other mocks' public links). */
const MOCK_PORTAL = process.env.NEXT_PUBLIC_PORTAL_BASE_URL ?? 'http://portal.localhost:3000';
/** Whether a type's booking link takes bookings, as the API decides it. */
const publicState = (t: AppointmentType) =>
  t.archivedAt ? 'ARCHIVED' : openToClients(t) ? 'LIVE' : 'HIDDEN';
/** R16, as the API: open to client booking, and its service (if any) is active. */
const openToClients = (t: AppointmentType) =>
  t.clientBookable && !t.archivedAt && !t.serviceInactive;

/**
 * `api.publicBooking(slug)` in mock mode: the types of the mock firm (every slug reads the same
 * calendar, as `myAppointmentsMock`), and 404 for an id that is none of them.
 */
export function publicBookingMock(_firmSlug: string): PublicBookingClient {
  return {
    type: async (typeId) => {
      await mockDelay();
      const t = db().types.find((x) => x.id === typeId);
      if (!t) throw errors.notFound();
      return {
        id: t.id,
        name: t.name,
        durationMinutes: t.durationMinutes,
        methods: t.methods,
        state: publicState(t),
      };
    },
  };
}

/** An in-memory `api.availability`; Staff change only their own hours and blocks. */
export function createAvailabilityMock(options: { role?: MockFirmRole } = {}): AvailabilityClient {
  const me = signedIn(options.role);
  const mayChange = (userId: string | null) => {
    if (options.role === 'STAFF' && userId !== me.userId) throw errors.forbidden();
  };
  // As the API: Staff blocking their own time say why.
  const needsReason = (input: { reason?: string | null }) => {
    if (options.role === 'STAFF' && !input.reason) throw errors.reasonRequired();
  };
  const conflictsIn = (
    s: ReturnType<typeof db>,
    userId: string | null,
    range: { startsAt: string; endsAt: string },
  ): BlockConflict[] =>
    s.appointments
      .filter(
        (a) =>
          a.status === 'SCHEDULED' &&
          (userId === null || a.staff.userId === userId) &&
          overlaps(a, range),
      )
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
      .map((a) => ({
        id: a.id,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        member: a.staff,
        clientName: appointmentWith(a),
      }));
  return {
    get: async () => {
      await mockDelay();
      const s = db();
      // As the API: Staff see that a colleague's link is set, not the link.
      const shown = (m: ReturnType<typeof memberAvailability>) =>
        options.role === 'STAFF' && m.meetingUrl && m.member.userId !== me.userId
          ? { ...m, meetingUrl: null, meetingUrlHidden: true }
          : m;
      return copy({
        timezone: TIMEZONE,
        members: members().map((m) => shown(memberAvailability(s, m))),
      });
    },
    setWorkingHours: async (userId, body) => {
      await mockDelay();
      const input = parseInput(SetWorkingHoursRequest, body);
      const m = member(userId);
      if (!m) throw errors.notFound();
      mayChange(userId);
      // As the API: Staff hours are read-only (Rasel, Oct 24).
      if (options.role === 'STAFF')
        throw fail(
          403,
          'FORBIDDEN',
          'Working hours are set by an Owner or Admin. Ask them for a change.',
        );
      db().hours.set(userId, input.hours);
      return copy(memberAvailability(db(), m));
    },
    setMeetingLink: async (userId, body) => {
      await mockDelay();
      const input = parseInput(SetMeetingLinkRequest, body);
      const m = member(userId);
      if (!m) throw errors.notFound();
      mayChange(userId);
      // Existing appointments keep their link, as the API.
      db().links.set(userId, input.meetingUrl);
      return copy(memberAvailability(db(), m));
    },
    blockedTimes: async (query) => {
      await mockDelay();
      const q = parseInput(BlockedTimesQuery, query);
      return copy(
        db()
          .blocks.filter(
            (b) =>
              overlaps(b, { startsAt: q.from, endsAt: q.to }) &&
              (!q.userId || b.member?.userId === q.userId || b.member === null),
          )
          // As the API: in time order.
          .sort((x, y) => Date.parse(x.startsAt) - Date.parse(y.startsAt))
          // As the API: Staff see a colleague's block without its reason.
          .map((b) =>
            options.role === 'STAFF' && b.member && b.member.userId !== me.userId
              ? { ...b, reason: null }
              : b,
          ),
      );
    },
    block: async (body) => {
      await mockDelay();
      const input = parseInput(CreateBlockedTimeRequest, body);
      if (Date.parse(input.endsAt) <= Date.now()) throw errors.blockInPast();
      mayChange(input.userId);
      needsReason(input);
      const s = db();
      const m = input.userId === null ? null : member(input.userId);
      if (m === undefined) throw errors.notFound();
      if (
        s.appointments.some(
          (a) =>
            a.status === 'SCHEDULED' &&
            (m === null || a.staff.userId === m.userId) &&
            overlaps(a, input),
        )
      ) {
        throw errors.blocks();
      }
      // As the API: at most 200 blocks that have not ended, per calendar.
      const open = s.blocks.filter(
        (b) =>
          (b.member?.userId ?? null) === (m?.userId ?? null) && Date.parse(b.endsAt) > Date.now(),
      );
      if (open.length >= 200) throw errors.blockLimit();
      const created: BlockedTime = {
        id: id('4', s.next++),
        member: m,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        reason: input.reason ?? null,
        createdBy: me,
      };
      s.blocks.push(created);
      return copy(created);
    },
    blockConflicts: async (query) => {
      await mockDelay();
      const q = parseInput(BlockConflictsQuery, query);
      mayChange(q.userId ?? null);
      if (q.userId && !member(q.userId)) throw errors.notFound();
      return copy(conflictsIn(db(), q.userId ?? null, q));
    },
    blockFreeSlots: async (body) => {
      await mockDelay();
      const input = parseInput(CreateBlockedTimeRequest, body);
      if (Date.parse(input.endsAt) <= Date.now()) throw errors.blockInPast();
      mayChange(input.userId);
      needsReason(input);
      const s = db();
      const m = input.userId === null ? null : member(input.userId);
      if (m === undefined) throw errors.notFound();
      // As the API: the free time only; a whole-firm block is the firm's where nobody is booked
      // and each member's own around their bookings.
      const kept = conflictsIn(s, input.userId, input);
      const pieces = freeRanges(input, kept).map((r) => ({ ...r, member: m }));
      if (m === null) {
        for (const window of busyRanges(input, kept)) {
          for (const x of members()) {
            const theirs = kept.filter((k) => k.member.userId === x.userId);
            for (const r of freeRanges(window, theirs)) pieces.push({ ...r, member: x });
          }
        }
      }
      if (pieces.length === 0) throw errors.nothingFree();
      const items = pieces.map((p) => {
        const created: BlockedTime = {
          id: id('4', s.next++),
          member: p.member,
          startsAt: p.startsAt,
          endsAt: p.endsAt,
          reason: input.reason ?? null,
          createdBy: me,
        };
        s.blocks.push(created);
        return created;
      });
      return copy({ items, kept });
    },
    unblock: async (blockId) => {
      await mockDelay();
      const s = db();
      const b = s.blocks.find((x) => x.id === blockId);
      if (!b) throw errors.notFound();
      mayChange(b.member?.userId ?? null);
      s.blocks = s.blocks.filter((x) => x !== b);
      return { ok: true };
    },
  };
}

/**
 * An in-memory `api.appointments` (the firm's calendar). Firm users change appointments at any
 * time; `role: 'STAFF'` sees and changes in full only Sam's own and his clients' (Busy otherwise).
 */
export function createAppointmentsMock(options: { role?: MockFirmRole } = {}): AppointmentsClient {
  const staffOnly = options.role === 'STAFF';
  const me = signedIn(options.role);
  const staffBy = { kind: 'STAFF' as const, name: me.name };
  const assigned = (clientId: string) =>
    clientFixtures().some((c) => c.id === clientId && c.assignedTo?.userId === me.userId);
  const inFull = (a: Appointment) =>
    !staffOnly || a.staff.userId === me.userId || (a.client !== null && assigned(a.client.id));
  const entry = (a: Appointment): CalendarAppointment =>
    inFull(a)
      ? { ...a, restricted: false }
      : {
          restricted: true,
          id: a.id,
          staff: a.staff,
          startsAt: a.startsAt,
          endsAt: a.endsAt,
          status: a.status,
        };
  /** Staff: a Busy appointment is 404, like a client record that is not theirs. */
  const find = (appointmentId: string) => {
    const a = db().appointments.find((x) => x.id === appointmentId && inFull(x));
    if (!a) throw errors.notFound();
    return a;
  };
  const open = (a: Appointment) => {
    if (a.status !== 'SCHEDULED') throw errors.closed();
  };
  const finish = async (
    appointmentId: string,
    status: 'COMPLETED' | 'NO_SHOW',
    body: CompleteAppointmentRequest = {},
  ) => {
    await mockDelay();
    // P4-2: the Appointments workspace's records (its detail page) are the scheduling mock's.
    if (status === 'COMPLETED') {
      const record = completeMockRecord(appointmentId, body, options.role ?? 'OWNER');
      if (record) return record;
    }
    const a = find(appointmentId);
    open(a);
    if (Date.now() < Date.parse(a.startsAt)) throw errors.notStarted();
    // P4-2, as the API: a lead's own appointment needs its outcome; a client's takes none.
    const input = parseInput(CompleteAppointmentRequest, body);
    const leadOwn = a.client === null && a.lead !== null;
    if (status === 'COMPLETED' && leadOwn !== !!input.outcome)
      throw new ApiRequestError(
        400,
        'VALIDATION_FAILED',
        'Check the outcome',
        undefined,
        undefined,
        [
          {
            path: 'outcome',
            message: leadOwn
              ? 'Choose what came of the appointment with this lead'
              : 'Only an appointment with a lead has an outcome',
          },
        ],
      );
    const before = copy(a);
    a.status = status;
    record(db(), a, status, staffBy, before, null);
    return copy(a);
  };
  return {
    list: async (query) => {
      await mockDelay();
      const q = parseInput(AppointmentsQuery, query);
      if (staffOnly && q.clientId && !assigned(q.clientId)) throw errors.notFound();
      return copy(
        db()
          .appointments.filter(
            (a) =>
              overlaps(a, { startsAt: q.from, endsAt: q.to }) &&
              (!q.staffUserId || a.staff.userId === q.staffUserId) &&
              (!q.clientId || a.client?.id === q.clientId) &&
              (!q.status || a.status === q.status),
          )
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
          .map(entry),
      );
    },
    get: async (appointmentId) => {
      await mockDelay();
      const a = find(appointmentId);
      const detail: AppointmentDetail = { ...a, history: db().history.get(a.id) ?? [] };
      return copy(detail);
    },
    slots: async (query) => {
      await mockDelay();
      const q = parseInput(SlotsQuery, query);
      const s = db();
      const t = s.types.find((x) => x.id === q.typeId);
      if (!t) throw errors.notFound();
      if (t.archivedAt) throw errors.typeArchived();
      // As the API: a move keeps its own length and its client's other appointments are taken;
      // a clientId does the same for a booking (Staff: their own clients, else 404).
      const moving = q.excludeAppointmentId ? find(q.excludeAppointmentId) : undefined;
      if (q.clientId && staffOnly && !assigned(q.clientId)) throw errors.notFound();
      const minutes = moving
        ? (Date.parse(moving.endsAt) - Date.parse(moving.startsAt)) / MINUTE
        : t.durationMinutes;
      const clientId = moving?.client?.id ?? q.clientId;
      const [from, to] = dayRange(q.from, q.to);
      const who = q.staffUserId
        ? [member(q.staffUserId)].filter((m) => m !== undefined)
        : members();
      const slots = who.flatMap((m) =>
        freeStarts(s, m, minutes, from, to, q.excludeAppointmentId, clientId),
      );
      return copy({
        timezone: TIMEZONE,
        slots: slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
      });
    },
    book: async (body) => {
      await mockDelay();
      const input = parseInput(BookAppointmentRequest, body);
      const s = db();
      const booked = clientFixtures().find((c) => c.id === input.clientId);
      if (!booked || (staffOnly && !assigned(booked.id))) throw errors.notFound();
      if (booked.archivedAt) throw errors.clientArchived();
      const staff = member(input.staffUserId);
      const t = input.typeId ? s.types.find((x) => x.id === input.typeId) : undefined;
      if (!staff || (input.typeId && !t)) throw errors.notFound();
      if (t?.archivedAt) throw errors.typeArchived();
      const endsAt = plus(input.startsAt, input.durationMinutes ?? t?.durationMinutes ?? 30);
      assertFree(s, { startsAt: input.startsAt, endsAt }, staff.userId, input.clientId);
      const kind = input.locationKind ?? t?.methods[0] ?? 'VIDEO';
      requireOffered(t, kind, 'locationKind');
      const created: Appointment = {
        id: id('3', s.next++),
        client: { id: booked.id, displayName: booked.displayName },
        lead: null,
        staff,
        type: t ? { id: t.id, name: t.name } : null,
        engagementId: input.engagementId ?? null,
        startsAt: new Date(input.startsAt).toISOString(),
        endsAt,
        status: 'SCHEDULED',
        locationKind: kind,
        // Without details, a VIDEO appointment gets the staff member's link.
        locationDetails:
          input.locationDetails ?? (kind === 'VIDEO' ? linkOf(s, staff.userId) : null),
        bookedByClient: false,
        rescheduleCount: 0,
        cancelledAt: null,
        cancelReason: null,
        createdAt: new Date().toISOString(),
      };
      s.appointments.push(created);
      record(s, created, 'BOOKED', staffBy, null, null);
      return copy(created);
    },
    reschedule: async (appointmentId, body) => {
      await mockDelay();
      const input = parseInput(RescheduleAppointmentRequest, body);
      const s = db();
      const a = find(appointmentId);
      open(a);
      const staff = input.staffUserId ? member(input.staffUserId) : a.staff;
      if (!staff) throw errors.notFound();
      const minutes = (Date.parse(a.endsAt) - Date.parse(a.startsAt)) / MINUTE;
      const startsAt = new Date(input.startsAt).toISOString();
      const range = { startsAt, endsAt: plus(startsAt, minutes) };
      const moved = startsAt !== new Date(a.startsAt).toISOString();
      // The same time and member: nothing changes, nothing is recorded (as the API).
      if (!moved && staff.userId === a.staff.userId) return copy(a);
      assertFree(s, range, staff.userId, a.client?.id ?? null, a.id);
      const before = copy(a);
      // As the database: the count follows time changes, not a change of member only.
      Object.assign(a, range, {
        staff,
        locationDetails: swappedLink(s, a, staff),
        rescheduleCount: a.rescheduleCount + (moved ? 1 : 0),
      });
      record(s, a, 'RESCHEDULED', staffBy, before, null);
      return copy(a);
    },
    update: async (appointmentId, body) => {
      await mockDelay();
      const input = parseInput(UpdateAppointmentRequest, body);
      const a = find(appointmentId);
      open(a);
      const kind = input.locationKind ?? a.locationKind;
      if (kind !== a.locationKind) {
        requireOffered(
          db().types.find((t) => t.id === a.type?.id),
          kind,
          'locationKind',
        );
      }
      // Left out: VIDEO gets the staff member's link; another kind keeps its details unless the
      // kind changes. Sent: null or '' clears.
      const details =
        input.locationDetails !== undefined
          ? input.locationDetails
          : kind === 'VIDEO'
            ? linkOf(db(), a.staff.userId)
            : kind === a.locationKind
              ? a.locationDetails
              : null;
      // No history entry: the API keeps only an audit row, without the link.
      Object.assign(a, { locationKind: kind, locationDetails: details });
      return copy(a);
    },
    cancel: async (appointmentId, body = {}) => {
      await mockDelay();
      const { reason } = parseInput(CancelAppointmentRequest, body);
      const a = find(appointmentId);
      open(a);
      const before = copy(a);
      Object.assign(a, {
        status: 'CANCELLED',
        cancelledAt: new Date().toISOString(),
        cancelReason: reason ?? null,
      });
      record(db(), a, 'CANCELLED', staffBy, before, reason ?? null);
      return copy(a);
    },
    complete: (appointmentId, body) => finish(appointmentId, 'COMPLETED', body),
    noShow: (appointmentId) => finish(appointmentId, 'NO_SHOW'),
  };
}

/**
 * An in-memory `api.myAppointments(slug)` for the signed-in client (Jamie Sample). Bookable types
 * only; the staff member is the client's (Sam Staff) when free, else the free member with the
 * fewest appointments that day. A reschedule after a type's cutoff: 409 CHANGE_WINDOW_CLOSED.
 */
export function createMyAppointmentsMock(): MyAppointmentsClient {
  const clientBy = { kind: 'CLIENT' as const, name: client.displayName };
  /**
   * Appointments Review 4 R13, as the API: the firm blocks moving an appointment to another time
   * on the same day (mock switch: sessionStorage `firmivra-mock:same-day-block` = 'on').
   */
  const sameDayBlocked = () =>
    typeof window !== 'undefined' &&
    sessionStorage.getItem('firmivra-mock:same-day-block') === 'on';
  /** A client with no appointments (mock switch: `firmivra-mock:my-appointments` = 'none'). */
  const hasNone = () =>
    typeof window !== 'undefined' &&
    sessionStorage.getItem('firmivra-mock:my-appointments') === 'none';
  /** The firm's calendar date of an instant ('YYYY-MM-DD'). */
  const dateOf = (iso: string) => new Date(localDay(Date.parse(iso))).toISOString().slice(0, 10);
  const bookable = (typeId: string) => {
    const t = db().types.find((x) => x.id === typeId && openToClients(x));
    if (!t) throw errors.notFound();
    return t;
  };
  // Client Portal Review 3 R17, as the API: the client cancels until the start, and reschedules
  // until the type's cutoff to a time at least its notice away. The mock switch
  // `firmivra-mock:reschedule-rule` ("cutoff,notice" in hours) sets both for every type.
  const rule = (a: Appointment) => {
    const set =
      typeof window === 'undefined'
        ? null
        : sessionStorage.getItem('firmivra-mock:reschedule-rule');
    const [cutoff = 0, notice = 0] = (set ?? '').split(',').map(Number);
    const t = db().types.find((x) => x.id === a.type?.id);
    return set
      ? { cutoff, notice }
      : { cutoff: t?.rescheduleCutoffHours ?? 0, notice: t?.rescheduleNoticeHours ?? 0 };
  };
  const until = (a: Appointment, hours = 0) => {
    if (a.status !== 'SCHEDULED') return null;
    const last = Date.parse(a.startsAt) - hours * 60 * MINUTE;
    return last > Date.now() ? new Date(last).toISOString() : null;
  };
  const inNotice = (a: Appointment, startsAt: string) =>
    Date.parse(startsAt) <= Date.now() + rule(a).notice * 60 * MINUTE;
  /** The appointments this client confirmed (row 8), for this page. */
  const confirmed = new Set<string>();
  const view = (a: Appointment): MyAppointment => ({
    id: a.id,
    type: a.type,
    staffName: a.staff.name,
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    status: a.status,
    locationKind: a.locationKind,
    locationDetails: a.locationDetails,
    cancellableUntil: until(a),
    reschedulableUntil: until(a, rule(a).cutoff),
    instructions: null,
    // Appointments A1: the mock client attends no other client's appointment.
    attending: false,
    // Review 2 (row 8): the firm booked it and the client has not confirmed it yet.
    needsConfirmation:
      a.status === 'SCHEDULED' &&
      !a.bookedByClient &&
      !confirmed.has(a.id) &&
      Date.parse(a.startsAt) > Date.now(),
  });
  const mine = (appointmentId: string) => {
    const a = db().appointments.find((x) => x.id === appointmentId && x.client?.id === client.id);
    if (!a) throw errors.notFound();
    return a;
  };
  /** The client's staff member if free, else the free member with the fewest appointments that day. */
  const pick = (minutes: number, startsAt: string, typeId: string | undefined) => {
    const s = db();
    const day = localDay(Date.parse(startsAt));
    const free = bookableMembers(typeId).filter((m) =>
      freeStarts(s, m, minutes, day, day).some(
        (slot) => slot.startsAt === new Date(startsAt).toISOString(),
      ),
    );
    if (free.length === 0) throw errors.slotUnavailable();
    const preferred = free.find((m) => m.userId === mockStaff.userId);
    if (preferred) return preferred;
    const load = (m: MemberRef) =>
      s.appointments.filter(
        (a) =>
          a.staff.userId === m.userId &&
          a.status === 'SCHEDULED' &&
          localDay(Date.parse(a.startsAt)) === day,
      ).length;
    return free.sort((a, b) => load(a) - load(b))[0]!;
  };
  const changeable = (a: Appointment) => {
    if (a.status !== 'SCHEDULED') throw errors.closed();
    if (until(a) === null) throw errors.windowClosed();
    if (until(a, rule(a).cutoff) === null) throw errors.rescheduleClosed();
  };
  return {
    list: async (query = {}) => {
      await mockDelay();
      const { when } = parseInput(MyAppointmentsQuery, query);
      const now = Date.now();
      const all = hasNone() ? [] : db().appointments.filter((a) => a.client?.id === client.id);
      const upcoming = (a: Appointment) => a.status === 'SCHEDULED' && Date.parse(a.endsAt) > now;
      const items =
        when === 'upcoming'
          ? all.filter(upcoming).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
          : all.filter((a) => !upcoming(a)).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
      return copy(items.map(view));
    },
    types: async () => {
      await mockDelay();
      return copy(
        db()
          .types.filter(openToClients)
          .map(
            ({
              id: typeId,
              name,
              durationMinutes,
              locationKind,
              methods,
              rescheduleCutoffHours,
            }) => ({
              id: typeId,
              name,
              // R16: the mock's Tax consultation is for a service the firm shows to clients.
              serviceName: name === 'Tax consultation' ? 'Tax Preparation' : null,
              durationMinutes,
              locationKind,
              methods,
              rescheduleCutoffHours,
            }),
          ),
      );
    },
    slots: async (query) => {
      await mockDelay();
      const q = parseInput(MySlotsQuery, query);
      const t = bookable(q.typeId);
      const [from, to] = dayRange(q.from, q.to);
      // R13: no other time on the moving appointment's own day.
      const moving = q.excludeAppointmentId ? mine(q.excludeAppointmentId) : undefined;
      const blockedDay = moving && sameDayBlocked() ? dateOf(moving.startsAt) : undefined;
      const starts = new Map<string, string>();
      for (const m of bookableMembers(t.id)) {
        for (const slot of freeStarts(db(), m, t.durationMinutes, from, to, q.excludeAppointmentId))
          starts.set(slot.startsAt, slot.endsAt);
      }
      const slots = [...starts]
        .filter(([startsAt]) => !blockedDay || dateOf(startsAt) !== blockedDay)
        .filter(([startsAt]) => !moving || !inNotice(moving, startsAt))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([startsAt, endsAt]) => ({ startsAt, endsAt }));
      return copy({ timezone: TIMEZONE, slots, ...(blockedDay ? { blockedDay } : {}) });
    },
    book: async (body) => {
      await mockDelay();
      const input = parseInput(BookMyAppointmentRequest, body);
      const s = db();
      const t = bookable(input.typeId);
      const kind = input.locationKind ?? t.methods[0] ?? t.locationKind;
      requireOffered(t, kind, 'locationKind');
      const staff = pick(t.durationMinutes, input.startsAt, t.id);
      const startsAt = new Date(input.startsAt).toISOString();
      const range = { startsAt, endsAt: plus(startsAt, t.durationMinutes) };
      assertFree(s, range, staff.userId, client.id);
      const created: Appointment = {
        id: id('3', s.next++),
        client,
        lead: null,
        staff,
        type: { id: t.id, name: t.name },
        engagementId: null,
        ...range,
        status: 'SCHEDULED',
        locationKind: kind,
        // The chosen staff member's link for a VIDEO meeting, as the API.
        locationDetails: kind === 'VIDEO' ? linkOf(s, staff.userId) : null,
        bookedByClient: true,
        rescheduleCount: 0,
        cancelledAt: null,
        cancelReason: null,
        createdAt: new Date().toISOString(),
      };
      s.appointments.push(created);
      record(s, created, 'BOOKED', clientBy, null, null);
      return copy(view(created));
    },
    reschedule: async (appointmentId, body) => {
      await mockDelay();
      const input = parseInput(RescheduleMyAppointmentRequest, body);
      const s = db();
      const a = mine(appointmentId);
      changeable(a);
      const minutes = (Date.parse(a.endsAt) - Date.parse(a.startsAt)) / MINUTE;
      const startsAt = new Date(input.startsAt).toISOString();
      if (
        sameDayBlocked() &&
        startsAt !== new Date(a.startsAt).toISOString() &&
        dateOf(startsAt) === dateOf(a.startsAt)
      ) {
        throw fail(409, 'SAME_DAY_RESCHEDULE_BLOCKED', SAME_DAY_RESCHEDULE_MESSAGE);
      }
      if (startsAt !== new Date(a.startsAt).toISOString() && inNotice(a, startsAt)) {
        throw errors.slotUnavailable();
      }
      const range = { startsAt, endsAt: plus(startsAt, minutes) };
      // Keep the same staff member when free; otherwise pick again.
      const typeId = a.type?.id;
      const suits = bookableMembers(typeId).some((m) => m.userId === a.staff.userId);
      const sameFree = freeStarts(
        s,
        a.staff,
        minutes,
        localDay(Date.parse(startsAt)),
        localDay(Date.parse(startsAt)),
      ).some((slot) => slot.startsAt === startsAt);
      const staff = suits && sameFree ? a.staff : pick(minutes, startsAt, typeId);
      assertFree(s, range, staff.userId, client.id, a.id);
      const before = copy(a);
      const moved = startsAt !== new Date(a.startsAt).toISOString();
      Object.assign(a, range, {
        staff,
        locationDetails: swappedLink(s, a, staff),
        rescheduleCount: a.rescheduleCount + (moved ? 1 : 0),
      });
      record(s, a, 'RESCHEDULED', clientBy, before, null);
      return copy(view(a));
    },
    confirm: async (appointmentId) => {
      await mockDelay();
      const a = mine(appointmentId);
      if (a.status !== 'SCHEDULED') throw errors.closed();
      if (Date.parse(a.startsAt) <= Date.now()) throw errors.windowClosed();
      confirmed.add(a.id);
      return copy(view(a));
    },
    cancel: async (appointmentId, body = {}) => {
      await mockDelay();
      const { reason } = parseInput(CancelMyAppointmentRequest, body);
      const a = mine(appointmentId);
      if (a.status !== 'SCHEDULED') throw errors.closed();
      if (Date.parse(a.startsAt) <= Date.now()) throw errors.windowClosed();
      const before = copy(a);
      Object.assign(a, {
        status: 'CANCELLED',
        cancelledAt: new Date().toISOString(),
        cancelReason: reason ?? null,
      });
      record(db(), a, 'CANCELLED', clientBy, before, reason ?? null);
      return copy(view(a));
    },
  };
}

let myAppointmentsMocks: Map<string, MyAppointmentsClient> | undefined;

/** `api.myAppointments(slug)` in mock mode: one mock per firm (by lower-cased slug), kept for the page. */
export function myAppointmentsMock(firmSlug: string): MyAppointmentsClient {
  myAppointmentsMocks ??= new Map();
  const key = firmSlug.toLowerCase();
  const found = myAppointmentsMocks.get(key);
  if (found) return found;
  const created = hiddenAreaGuard(createMyAppointmentsMock());
  myAppointmentsMocks.set(key, created);
  return created;
}

/**
 * As the API: with Appointments hidden for this client (the Client Portal module's Portal
 * Content; the portal-tabs mock's `more`), every portal appointments call is 403 MODULE_OFF.
 */
function hiddenAreaGuard(client: MyAppointmentsClient): MyAppointmentsClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        if (!mockAreaOn('APPOINTMENTS')) {
          await mockDelay();
          throw fail(403, 'MODULE_OFF', 'Appointments are not available in your portal');
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
