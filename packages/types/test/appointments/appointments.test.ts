import { describe, expect, it } from 'vitest';
import {
  ApiRequestError,
  AppointmentErrorCode,
  AppointmentList,
  AppointmentType,
  BookableType,
  busyRanges,
  BookAppointmentRequest,
  BookMyAppointmentRequest,
  CancelAppointmentRequest,
  CreateAppointmentTypeRequest,
  CreateBlockedTimeRequest,
  createAppointmentsClient,
  createAppointmentTypesClient,
  createAvailabilityClient,
  freeRanges,
  createMyAppointmentsClient,
  createRequest,
  MAX_MEETING_METHODS,
  meetingMethodProblems,
  MySlotList,
  SAME_DAY_RESCHEDULE_MESSAGE,
  SetAppointmentNoticeSettingsRequest,
  SetWorkingHoursRequest,
  SlotsQuery,
  TypeMeetingMethods,
  UpdateAppointmentTypeRequest,
} from '../../src/index.js';

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      body: init.body === undefined ? undefined : JSON.parse(init.body as string),
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const id = '0199b6a0-0000-7000-8000-000000000001';
const at = '2026-10-13T14:00:00.000Z';
const member = { userId: '0199b6a0-0000-7000-8000-0000000000f1', name: 'Sam Staff' };
const appointment = {
  id,
  client: { id: '0199b6a1-0000-7000-8000-000000000001', displayName: 'Jamie Sample' },
  // P4-1: a client's appointment names no lead.
  lead: null,
  staff: member,
  type: { id: '0199b6a2-0000-7000-8000-000000000001', name: 'Tax consultation' },
  engagementId: null,
  startsAt: at,
  endsAt: '2026-10-13T14:30:00.000Z',
  status: 'SCHEDULED',
  locationKind: 'VIDEO',
  locationDetails: null,
  bookedByClient: false,
  rescheduleCount: 0,
  cancelledAt: null,
  cancelReason: null,
  createdAt: at,
};

describe('appointment schemas', () => {
  it('keeps durations and times of day on a 15-minute grid', () => {
    const type = { name: 'Consult', durationMinutes: 30 };
    expect(CreateAppointmentTypeRequest.parse(type)).toMatchObject({
      locationKind: 'VIDEO',
      clientBookable: false,
      rescheduleCutoffHours: 0,
      rescheduleNoticeHours: 0,
    });
    // R16: no one chosen unless sent; an id counts once, in any letter case.
    expect(CreateAppointmentTypeRequest.parse(type).staffUserIds).toEqual([]);
    const staffId = '0199b6a0-0000-7000-8000-0000000000f1';
    expect(
      UpdateAppointmentTypeRequest.parse({ staffUserIds: [staffId, staffId.toUpperCase()] }),
    ).toEqual({ staffUserIds: [staffId] });
    expect(UpdateAppointmentTypeRequest.safeParse({ staffUserIds: ['Sam'] }).success).toBe(false);
    expect(CreateAppointmentTypeRequest.safeParse({ ...type, durationMinutes: 20 }).success).toBe(
      false,
    );
    const hours = (startsAt: string, endsAt: string) => ({
      hours: [{ weekday: 1, startsAt, endsAt }],
    });
    expect(SetWorkingHoursRequest.safeParse(hours('09:00', '17:00')).success).toBe(true);
    expect(SetWorkingHoursRequest.safeParse(hours('09:10', '17:00')).success).toBe(false);
    expect(SetWorkingHoursRequest.safeParse(hours('17:00', '09:00')).success).toBe(false);
  });

  it('refuses overlapping ranges on one day, but not on different days', () => {
    const range = (weekday: number, startsAt: string, endsAt: string) => ({
      weekday,
      startsAt,
      endsAt,
    });
    const lunch = [range(1, '09:00', '12:00'), range(1, '13:00', '17:00')];
    expect(SetWorkingHoursRequest.safeParse({ hours: lunch }).success).toBe(true);
    const overlap = [range(1, '09:00', '12:00'), range(1, '11:00', '17:00')];
    expect(SetWorkingHoursRequest.safeParse({ hours: overlap }).success).toBe(false);
    const twoDays = [range(1, '09:00', '12:00'), range(2, '11:00', '17:00')];
    expect(SetWorkingHoursRequest.safeParse({ hours: twoDays }).success).toBe(true);
  });

  it('needs a type or a duration to book, and limits slot ranges to 31 days', () => {
    const base = { clientId: id, staffUserId: member.userId, startsAt: at };
    expect(BookAppointmentRequest.safeParse(base).success).toBe(false);
    expect(BookAppointmentRequest.safeParse({ ...base, durationMinutes: 45 }).success).toBe(true);
    const slots = { typeId: id, from: '2026-10-13', to: '2026-11-13' };
    expect(SlotsQuery.safeParse(slots).success).toBe(true);
    expect(SlotsQuery.safeParse({ ...slots, to: '2026-11-14' }).success).toBe(false);
  });
});

describe('appointment schemas (#68 review)', () => {
  it("reads '' as no reason, and lets a reschedule exclude the moved appointment", () => {
    expect(CancelAppointmentRequest.parse({ reason: '' })).toEqual({ reason: null });
    const query = { typeId: id, from: '2026-10-13', to: '2026-10-20', excludeAppointmentId: id };
    expect(SlotsQuery.parse(query)).toMatchObject({ excludeAppointmentId: id });
  });
});

describe('calendar entries (Staff access, Rasel Oct 7)', () => {
  const busy = {
    restricted: true,
    id,
    staff: member,
    startsAt: at,
    endsAt: appointment.endsAt,
    status: 'SCHEDULED',
  };

  it('reads a whole appointment and a Busy one; a Busy one never keeps client fields', () => {
    const list = AppointmentList.parse({
      items: [
        { ...appointment, restricted: false },
        // Sent by mistake with the client's details: the Busy shape drops them.
        { ...appointment, restricted: true },
      ],
    });
    expect(list.items[0]).toMatchObject({ restricted: false, client: appointment.client });
    expect(list.items[1]).toEqual(busy);
    // Every entry says which it is.
    expect(AppointmentList.safeParse({ items: [appointment] }).success).toBe(false);
    // A whole appointment needs all its fields.
    expect(AppointmentList.safeParse({ items: [{ ...busy, restricted: false }] }).success).toBe(
      false,
    );
  });

  it('the calendar list returns both kinds', async () => {
    const listed = fakeFetch(200, { items: [{ ...appointment, restricted: false }, busy] });
    const items = await createAppointmentsClient(
      createRequest({ baseUrl: '', fetch: listed.fn }),
    ).list({ from: at, to: '2026-10-20T14:00:00.000Z', clientId: appointment.client.id });
    expect(listed.calls[0]?.url).toBe(
      `/business/appointments?from=${encodeURIComponent(at)}&to=${encodeURIComponent('2026-10-20T14:00:00.000Z')}&clientId=${appointment.client.id}`,
    );
    expect(items.map((a) => (a.restricted ? 'busy' : a.client?.displayName))).toEqual([
      'Jamie Sample',
      'busy',
    ]);
  });
});

describe('appointment clients', () => {
  it('calls the firm routes with the checked bodies', async () => {
    const types = fakeFetch(200, { items: [] });
    await createAppointmentTypesClient(createRequest({ baseUrl: '', fetch: types.fn })).list();
    expect(types.calls[0]?.url).toBe('/business/appointment-types?status=active');

    const availability = fakeFetch(200, { member, hours: [], meetingUrl: null });
    await createAvailabilityClient(
      createRequest({ baseUrl: '', fetch: availability.fn }),
    ).setWorkingHours(member.userId, { hours: [] });
    expect(availability.calls[0]).toEqual({
      url: `/business/availability/${member.userId}/working-hours`,
      method: 'PUT',
      body: { hours: [] },
    });

    const booked = fakeFetch(200, appointment);
    const appointments = createAppointmentsClient(createRequest({ baseUrl: '', fetch: booked.fn }));
    await appointments.reschedule(id, { startsAt: at });
    expect(booked.calls[0]).toEqual({
      url: `/business/appointments/${id}/reschedule`,
      method: 'POST',
      body: { startsAt: at },
    });
    await appointments.noShow(id);
    expect(booked.calls[1]).toMatchObject({ url: `/business/appointments/${id}/no-show` });
  });

  it("calls the client's own routes, and rejects bad input before sending", async () => {
    const slots = fakeFetch(200, { timezone: 'America/New_York', slots: [] });
    const mine = createMyAppointmentsClient(createRequest({ baseUrl: '', fetch: slots.fn }), 'lvp');
    await mine.slots({ typeId: id, from: '2026-10-13', to: '2026-10-20' });
    expect(slots.calls[0]?.url).toBe(
      `/portal/lvp/me/appointments/slots?typeId=${id}&from=2026-10-13&to=2026-10-20`,
    );
    const err = await mine.reschedule('not-an-id', { startsAt: at }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(slots.calls).toHaveLength(1);
  });
});

describe('appointment schemas (R12 contract follow-ups)', () => {
  it("takes times and dates from 2000 to 2100 only, the API's calendar years", () => {
    const book = (startsAt: string) =>
      BookAppointmentRequest.safeParse({
        clientId: '0190a000-0000-7000-8000-000000000001',
        staffUserId: '0190a000-0000-7000-8000-000000000002',
        durationMinutes: 30,
        startsAt,
      }).success;
    expect(book('2026-10-12T10:00:00Z')).toBe(true);
    expect(book('2000-01-01T00:00:00Z')).toBe(true);
    expect(book('2100-12-31T23:45:00Z')).toBe(true);
    expect(book('1999-12-31T23:45:00Z')).toBe(false);
    expect(book('2101-01-01T00:00:00Z')).toBe(false);
    const slots = (from: string, to: string) =>
      SlotsQuery.safeParse({ typeId: '0190a000-0000-7000-8000-000000000003', from, to }).success;
    expect(slots('2026-10-12', '2026-10-13')).toBe(true);
    expect(slots('0000-01-01', '0000-01-02')).toBe(false);
    expect(slots('9999-12-01', '9999-12-02')).toBe(false);
  });

  it('names CLIENT_ARCHIVED and BLOCK_LIMIT', () => {
    expect(AppointmentErrorCode.options).toEqual(
      expect.arrayContaining(['CLIENT_ARCHIVED', 'BLOCK_LIMIT']),
    );
  });

  it('R13: Block same-day rescheduling is a firm setting; the free starts name the blocked day', () => {
    expect(AppointmentErrorCode.options).toContain('SAME_DAY_RESCHEDULE_BLOCKED');
    expect(SAME_DAY_RESCHEDULE_MESSAGE).toBe(
      "Your firm doesn't allow moving an appointment to another time on the same day. Choose another day.",
    );
    const setting = (body: unknown) => SetAppointmentNoticeSettingsRequest.safeParse(body).success;
    expect(setting({ blockSameDayReschedule: true })).toBe(true);
    expect(setting({ blockSameDayReschedule: 'on' })).toBe(false);
    const list = { timezone: 'America/New_York', slots: [] };
    expect(MySlotList.parse(list)).toEqual(list);
    expect(MySlotList.parse({ ...list, blockedDay: '2026-07-14' }).blockedDay).toBe('2026-07-14');
    expect(MySlotList.safeParse({ ...list, blockedDay: '07/14/2026' }).success).toBe(false);
  });

  it('takes a block of at most 366 days', () => {
    const block = (days: number) =>
      CreateBlockedTimeRequest.safeParse({
        userId: null,
        startsAt: '2026-10-12T00:00:00Z',
        endsAt: new Date(Date.parse('2026-10-12T00:00:00Z') + days * 86_400_000).toISOString(),
      }).success;
    expect(block(366)).toBe(true);
    expect(block(367)).toBe(false);
  });
});

describe('meeting methods of an appointment type (A1)', () => {
  /** Each issue's path, as the API's 400 details name them. */
  const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
    (r.error?.issues ?? []).map((i) => i.path.join('.'));
  const type = { name: 'Consult', durationMinutes: 30 };

  it('names each problem at its place: past the fourth, not a method, or chosen twice', () => {
    // Review 2 (P1 row 1): four, with the Other Video Meeting.
    expect(MAX_MEETING_METHODS).toBe(4);
    expect(meetingMethodProblems(['VIDEO', 'PHONE', 'IN_PERSON', 'OTHER'])).toEqual([]);
    expect(meetingMethodProblems(['VIDEO', 'VIDEO'])).toEqual([
      { index: 1, message: 'This meeting method is already chosen' },
    ]);
    expect(meetingMethodProblems(['ZOOM', 'PHONE'])).toEqual([
      { index: 0, message: 'Choose in person, phone, Zoom / video or another video meeting' },
    ]);
    expect(
      meetingMethodProblems(['VIDEO', 'PHONE', 'IN_PERSON', 'OTHER', 'VIDEO', 'PHONE']),
    ).toEqual([
      { index: 4, message: 'Choose at most 4 meeting methods' },
      { index: 5, message: 'Choose at most 4 meeting methods' },
    ]);
  });

  it('keeps the order chosen and refuses none, repeats, unknown ones and a fourth at methods.N', () => {
    expect(TypeMeetingMethods.parse(['PHONE', 'IN_PERSON'])).toEqual(['PHONE', 'IN_PERSON']);
    expect(issues(TypeMeetingMethods.safeParse([]))).toEqual(['']);
    const body = (methods: unknown) =>
      issues(CreateAppointmentTypeRequest.safeParse({ ...type, methods }));
    expect(body(['VIDEO', 'PHONE', 'VIDEO'])).toEqual(['methods.2']);
    expect(body(['VIDEO', 'OTHER'])).toEqual(['methods.1']);
    expect(body(['VIDEO', 'ZOOM'])).toEqual(['methods.1']);
    expect(body(['VIDEO', 'PHONE', 'IN_PERSON', 'PHONE'])).toEqual(['methods.3']);
    expect(issues(UpdateAppointmentTypeRequest.safeParse({ methods: ['PHONE', 'PHONE'] }))).toEqual(
      ['methods.1'],
    );
  });

  it('creates with the first method as the location kind; both must agree when both are sent', () => {
    expect(CreateAppointmentTypeRequest.parse(type)).toMatchObject({
      locationKind: 'VIDEO',
      methods: ['VIDEO'],
    });
    expect(CreateAppointmentTypeRequest.parse({ ...type, locationKind: 'PHONE' })).toMatchObject({
      locationKind: 'PHONE',
      methods: ['PHONE'],
    });
    expect(
      CreateAppointmentTypeRequest.parse({ ...type, methods: ['IN_PERSON', 'VIDEO'] }),
    ).toMatchObject({ locationKind: 'IN_PERSON', methods: ['IN_PERSON', 'VIDEO'] });
    expect(
      CreateAppointmentTypeRequest.parse({
        ...type,
        locationKind: 'IN_PERSON',
        methods: ['IN_PERSON', 'VIDEO'],
      }),
    ).toMatchObject({ locationKind: 'IN_PERSON' });
    expect(
      issues(
        CreateAppointmentTypeRequest.safeParse({
          ...type,
          locationKind: 'VIDEO',
          methods: ['IN_PERSON', 'VIDEO'],
        }),
      ),
    ).toEqual(['locationKind']);
    expect(
      issues(UpdateAppointmentTypeRequest.safeParse({ locationKind: 'PHONE', methods: ['VIDEO'] })),
    ).toEqual(['locationKind']);
  });

  it('reads the methods on types and bookable types, and lets a client choose one', () => {
    const typeId = '0199b6a2-0000-7000-8000-000000000001';
    const read = {
      id: typeId,
      name: 'Tax consultation',
      durationMinutes: 30,
      locationKind: 'PHONE',
      methods: ['PHONE', 'VIDEO'],
      rescheduleCutoffHours: 24,
    };
    expect(BookableType.parse({ ...read, serviceName: null }).methods).toEqual(['PHONE', 'VIDEO']);
    expect(
      AppointmentType.parse({
        ...read,
        clientBookable: true,
        serviceInactive: false,
        staff: [],
        rescheduleNoticeHours: 0,
        sortOrder: 0,
        archivedAt: null,
      }).methods,
    ).toEqual(['PHONE', 'VIDEO']);
    const book = { typeId, startsAt: at };
    expect(BookMyAppointmentRequest.parse(book)).toEqual(book);
    expect(BookMyAppointmentRequest.parse({ ...book, locationKind: 'VIDEO' })).toMatchObject({
      locationKind: 'VIDEO',
    });
    expect(BookMyAppointmentRequest.safeParse({ ...book, locationKind: 'OTHER' }).success).toBe(
      false,
    );
  });
});

// Octavia's Availability guide, items 8 and 10: block only the free time around bookings.
describe('freeRanges and busyRanges', () => {
  const r = (s: string, e: string) => ({
    startsAt: `2026-11-02T${s}:00.000Z`,
    endsAt: `2026-11-02T${e}:00.000Z`,
  });
  const day = r('09:00', '17:00');

  it('leaves out each booking, merging overlaps, and keeps the rest in order', () => {
    expect(
      freeRanges(day, [r('13:00', '14:00'), r('10:00', '11:00'), r('10:30', '11:30')]),
    ).toEqual([r('09:00', '10:00'), r('11:30', '13:00'), r('14:00', '17:00')]);
    expect(
      busyRanges(day, [r('13:00', '14:00'), r('10:00', '11:00'), r('10:30', '11:30')]),
    ).toEqual([r('10:00', '11:30'), r('13:00', '14:00')]);
  });

  it('clips bookings at the edges, and gives nothing when all of it is booked', () => {
    expect(freeRanges(day, [r('08:00', '09:30'), r('16:30', '18:00')])).toEqual([
      r('09:30', '16:30'),
    ]);
    expect(freeRanges(day, [r('08:00', '18:00')])).toEqual([]);
    expect(busyRanges(day, [r('08:00', '18:00')])).toEqual([day]);
    expect(freeRanges(day, [])).toEqual([day]);
    expect(busyRanges(day, [r('18:00', '19:00')])).toEqual([]);
  });
});
