import { type ApiRequest, parseInput, toQuery } from '../client.js';
import { portalMe } from '../clients/client.js';
import { PublicLink } from '../public-links/schemas.js';
import { FirmSlug, OkResponse } from '../schemas.js';
import {
  Appointment,
  AppointmentDetail,
  AppointmentId,
  AppointmentList,
  AppointmentsQuery,
  AppointmentType,
  AppointmentTypeId,
  AppointmentTypeList,
  AppointmentTypesQuery,
  Availability,
  BlockConflictList,
  BlockConflictsQuery,
  BlockedTime,
  BlockedTimeId,
  BlockedTimeList,
  BlockedTimesQuery,
  BookableTypeList,
  BookAppointmentRequest,
  BookMyAppointmentRequest,
  CancelAppointmentRequest,
  CancelMyAppointmentRequest,
  CompleteAppointmentRequest,
  NoShowAppointmentRequest,
  CreateAppointmentTypeRequest,
  CreateBlockedTimeRequest,
  FreeSlotsBlockResult,
  MemberAvailability,
  MemberId,
  MyAppointment,
  MyAppointmentList,
  MyAppointmentsQuery,
  MySlotList,
  PublicBookingType,
  MySlotsQuery,
  RescheduleAppointmentRequest,
  RescheduleMyAppointmentRequest,
  SetMeetingLinkRequest,
  SetWorkingHoursRequest,
  SlotList,
  SlotsQuery,
  UpdateAppointmentRequest,
  UpdateAppointmentTypeRequest,
} from './schemas.js';

const TYPES = '/business/appointment-types';
const APPOINTMENTS = '/business/appointments';
const type = (id: string) => `${TYPES}/${parseInput(AppointmentTypeId, id)}`;
const appointment = (id: string) => `${APPOINTMENTS}/${parseInput(AppointmentId, id)}`;
const post = (body?: unknown) => ({ method: 'POST', ...(body === undefined ? {} : { body }) });

/**
 * `api.appointmentTypes`: the kinds of appointment the firm offers. Everyone at the firm reads;
 * Owner and Admin change them (403 FORBIDDEN for Staff). Bad input rejects with
 * ApiRequestError(400, 'VALIDATION_FAILED') before anything is sent.
 */
export function createAppointmentTypesClient(request: ApiRequest) {
  return {
    list: async (query: AppointmentTypesQuery = {}): Promise<AppointmentTypeList['items']> => {
      const q = parseInput(AppointmentTypesQuery, query);
      return (await request(AppointmentTypeList, `${TYPES}${toQuery(q)}`)).items;
    },
    create: async (body: CreateAppointmentTypeRequest): Promise<AppointmentType> =>
      request(AppointmentType, TYPES, post(parseInput(CreateAppointmentTypeRequest, body))),
    update: async (id: string, body: UpdateAppointmentTypeRequest): Promise<AppointmentType> =>
      request(AppointmentType, type(id), {
        method: 'PATCH',
        body: parseInput(UpdateAppointmentTypeRequest, body),
      }),
    archive: async (id: string): Promise<AppointmentType> =>
      request(AppointmentType, `${type(id)}/archive`, post()),
    restore: async (id: string): Promise<AppointmentType> =>
      request(AppointmentType, `${type(id)}/restore`, post()),
    /**
     * Review 2 (Appointments row 3): the type's public booking link and the button code for the
     * firm's website (`PublicLink`); everyone at the firm reads it. `state` says whether the
     * link takes bookings now (LIVE), or is refused while the type is archived or not bookable
     * by clients (ARCHIVED, HIDDEN).
     */
    publicLink: async (id: string): Promise<PublicLink> =>
      request(PublicLink, `${type(id)}/public-link`),
  };
}
export type AppointmentTypesClient = ReturnType<typeof createAppointmentTypesClient>;

/**
 * `api.publicBooking(slug)`: the portal's booking link page, read without signing in. `type(id)`
 * answers what a visitor may see of one type of that firm (`PublicBookingType`), or 404.
 */
export function createPublicBookingClient(request: ApiRequest, firmSlug: string) {
  const base = `/portal/${parseInput(FirmSlug, firmSlug)}/booking-types`;
  return {
    type: async (id: string): Promise<PublicBookingType> =>
      request(PublicBookingType, `${base}/${parseInput(AppointmentTypeId, id)}`),
  };
}
export type PublicBookingClient = ReturnType<typeof createPublicBookingClient>;

/**
 * `api.availability`: working hours, blocked time and default meeting links. Owner and Admin
 * manage anyone's and whole-firm blocks; Staff manage their own (403 FORBIDDEN otherwise).
 */
export function createAvailabilityClient(request: ApiRequest) {
  return {
    /** Every active member's regular week, in the firm's timezone. */
    get: async (): Promise<Availability> => request(Availability, '/business/availability'),
    /** Replaces one member's week. */
    setWorkingHours: async (
      userId: string,
      body: SetWorkingHoursRequest,
    ): Promise<MemberAvailability> =>
      request(
        MemberAvailability,
        `/business/availability/${parseInput(MemberId, userId)}/working-hours`,
        { method: 'PUT', body: parseInput(SetWorkingHoursRequest, body) },
      ),
    /** Sets or clears (null or '') one member's default video meeting link. */
    setMeetingLink: async (
      userId: string,
      body: SetMeetingLinkRequest,
    ): Promise<MemberAvailability> =>
      request(
        MemberAvailability,
        `/business/availability/${parseInput(MemberId, userId)}/meeting-link`,
        { method: 'PUT', body: parseInput(SetMeetingLinkRequest, body) },
      ),
    blockedTimes: async (query: BlockedTimesQuery): Promise<BlockedTimeList['items']> => {
      const q = parseInput(BlockedTimesQuery, query);
      return (await request(BlockedTimeList, `/business/blocked-times${toQuery(q)}`)).items;
    },
    block: async (body: CreateBlockedTimeRequest): Promise<BlockedTime> =>
      request(
        BlockedTime,
        '/business/blocked-times',
        post(parseInput(CreateBlockedTimeRequest, body)),
      ),
    blockConflicts: async (query: BlockConflictsQuery): Promise<BlockConflictList['items']> => {
      const q = parseInput(BlockConflictsQuery, query);
      return (await request(BlockConflictList, `/business/blocked-times/conflicts${toQuery(q)}`))
        .items;
    },
    blockFreeSlots: async (body: CreateBlockedTimeRequest): Promise<FreeSlotsBlockResult> =>
      request(
        FreeSlotsBlockResult,
        '/business/blocked-times/free-slots',
        post(parseInput(CreateBlockedTimeRequest, body)),
      ),
    unblock: async (id: string): Promise<OkResponse> =>
      request(OkResponse, `/business/blocked-times/${parseInput(BlockedTimeId, id)}`, {
        method: 'DELETE',
      }),
  };
}
export type AvailabilityClient = ReturnType<typeof createAvailabilityClient>;

/**
 * `api.appointments`: the firm's calendar. Owner and Admin see and change everything. Staff see in
 * full only their own appointments and their assigned clients'; the rest of the list is Busy
 * entries (`restricted: true`: time, staff member and status), and anything else they ask for
 * about those is 404. A time someone just took is 409 SLOT_TAKEN (show "someone else just took
 * this time" and reload the slots).
 */
export function createAppointmentsClient(request: ApiRequest) {
  return {
    list: async (query: AppointmentsQuery): Promise<AppointmentList['items']> => {
      const q = parseInput(AppointmentsQuery, query);
      return (await request(AppointmentList, `${APPOINTMENTS}${toQuery(q)}`)).items;
    },
    /** One appointment with its history (book, reschedules, cancel...). Staff: 404 for a Busy one. */
    get: async (id: string): Promise<AppointmentDetail> =>
      request(AppointmentDetail, appointment(id)),
    slots: async (query: SlotsQuery): Promise<SlotList> => {
      const q = parseInput(SlotsQuery, query);
      return request(SlotList, `${APPOINTMENTS}/slots${toQuery(q)}`);
    },
    book: async (body: BookAppointmentRequest): Promise<Appointment> =>
      request(Appointment, APPOINTMENTS, post(parseInput(BookAppointmentRequest, body))),
    reschedule: async (id: string, body: RescheduleAppointmentRequest): Promise<Appointment> =>
      request(
        Appointment,
        `${appointment(id)}/reschedule`,
        post(parseInput(RescheduleAppointmentRequest, body)),
      ),
    /** Changes the location only (kind and details); the times stay. */
    update: async (id: string, body: UpdateAppointmentRequest): Promise<Appointment> =>
      request(Appointment, appointment(id), {
        method: 'PATCH',
        body: parseInput(UpdateAppointmentRequest, body),
      }),
    cancel: async (id: string, body: CancelAppointmentRequest = {}): Promise<Appointment> =>
      request(
        Appointment,
        `${appointment(id)}/cancel`,
        post(parseInput(CancelAppointmentRequest, body)),
      ),
    /** P4-2: a lead's own appointment takes its outcome and notes (CompleteAppointmentRequest). */
    complete: async (id: string, body: CompleteAppointmentRequest = {}): Promise<Appointment> =>
      request(
        Appointment,
        `${appointment(id)}/complete`,
        post(parseInput(CompleteAppointmentRequest, body)),
      ),
    /** Templates M03: optionally the firm's words for the client's notice, and their template. */
    noShow: async (id: string, body: NoShowAppointmentRequest = {}): Promise<Appointment> =>
      request(
        Appointment,
        `${appointment(id)}/no-show`,
        post(parseInput(NoShowAppointmentRequest, body)),
      ),
  };
}
export type AppointmentsClient = ReturnType<typeof createAppointmentsClient>;

/**
 * `api.myAppointments(slug)`: the signed-in client's appointments at this firm (portal). A
 * reschedule after the type's cutoff, and any change after the start, is 409
 * CHANGE_WINDOW_CLOSED (`reschedulableUntil`, `cancellableUntil`).
 */
export function createMyAppointmentsClient(request: ApiRequest, firmSlug: string) {
  const base = () => `${portalMe(firmSlug)}/appointments`;
  const mine = (id: string) => `${base()}/${parseInput(AppointmentId, id)}`;
  return {
    list: async (query: MyAppointmentsQuery = {}): Promise<MyAppointmentList['items']> => {
      const q = parseInput(MyAppointmentsQuery, query);
      return (await request(MyAppointmentList, `${base()}${toQuery(q)}`)).items;
    },
    /** The types this client can book. */
    types: async (): Promise<BookableTypeList['items']> =>
      (await request(BookableTypeList, `${base()}/types`)).items,
    slots: async (query: MySlotsQuery): Promise<MySlotList> => {
      const q = parseInput(MySlotsQuery, query);
      return request(MySlotList, `${base()}/slots${toQuery(q)}`);
    },
    book: async (body: BookMyAppointmentRequest): Promise<MyAppointment> =>
      request(MyAppointment, base(), post(parseInput(BookMyAppointmentRequest, body))),
    /**
     * A new start from `slots()`. While the firm blocks same-day reschedules (R13), another time
     * on the appointment's own day is 409 SAME_DAY_RESCHEDULE_BLOCKED; another day is fine.
     */
    reschedule: async (id: string, body: RescheduleMyAppointmentRequest): Promise<MyAppointment> =>
      request(
        MyAppointment,
        `${mine(id)}/reschedule`,
        post(parseInput(RescheduleMyAppointmentRequest, body)),
      ),
    /**
     * Review 2 (row 8): the client confirms an appointment the firm booked (`needsConfirmation`).
     * Once confirmed, it is confirmed for the firm too, and later reminders stop asking. Again
     * changes nothing; a cancelled or finished one is 409 APPOINTMENT_CLOSED, a past one 409
     * CHANGE_WINDOW_CLOSED.
     */
    confirm: async (id: string): Promise<MyAppointment> =>
      request(MyAppointment, `${mine(id)}/confirm`, post()),
    cancel: async (id: string, body: CancelMyAppointmentRequest = {}): Promise<MyAppointment> =>
      request(
        MyAppointment,
        `${mine(id)}/cancel`,
        post(parseInput(CancelMyAppointmentRequest, body)),
      ),
  };
}
export type MyAppointmentsClient = ReturnType<typeof createMyAppointmentsClient>;
