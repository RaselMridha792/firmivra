import {
  AgendaQuery,
  type Appointment,
  CompleteAppointmentRequest,
  LEAD_APPOINTMENT_OUTCOME_LABELS,
  type AgendaItem,
  type AppointmentDraft,
  type AppointmentNotice,
  AppointmentNoteRequest,
  type AppointmentNoticeSettings,
  type AppointmentRecord,
  AppointmentsSummaryQuery,
  type AppointmentTypeConfig,
  ApiRequestError,
  type AvailabilityBlock,
  type AvailabilityRules,
  ConflictCheckRequest,
  type ConflictResult,
  type ContactInput,
  ContactSearchQuery,
  type AppointmentContact,
  type MeetingMethod,
  type MemberRef,
  type NamedItem,
  parseInput,
  SaveAppointmentDraftRequest,
  ScheduleAppointmentRequest,
  type SchedulingClient,
  SendReminderRequest,
  SendRemindersRequest,
  SetAppointmentNoticeSettingsRequest,
  SetAppointmentTypeConfigRequest,
  SetAvailabilityRulesRequest,
  StaffDayQuery,
  UpdateAppointmentDetailsRequest,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { appointmentIntakes } from './appointment-intakes';
import { liveEquipment, liveRooms, resourceStore } from './appointment-resources';
import {
  addMockLeadAppointment,
  mockLeadAppointmentOutcome,
  mockLeadReach,
  mockLeadToBook,
} from './leads-pipeline';

/**
 * Mock data for `api.scheduling` (R42 contract, the Appointments workspace). Synthetic people
 * only. Appointments are placed around today (this week and next), so Calendar, List, Today and
 * Upcoming are always full. Owner and Admin see every appointment; STAFF (Daniel Okafor) sees
 * their own in full and the rest as Busy, and gets 403 on types and notice settings, as in R12.
 * Conflicts: an overlap with the staff member's other appointments or the 2 PM blocked hour is
 * 409 SCHEDULING_CONFLICT unless overridden. `empty: true` (NEXT_PUBLIC_API_MOCK_EMPTY=scheduling)
 * starts with no appointments or drafts.
 */

type MockRole = 'OWNER' | 'ADMIN' | 'STAFF';
interface Options {
  role?: MockRole;
  empty?: boolean;
}

const TZ = 'America/New_York';
/** Eastern daylight time; good enough for mock dates in October. */
const OFFSET = '-04:00';
const HOUR = 3_600_000;
const uuid = (block: string, n: number) =>
  `0199c0b0-${block}-7000-8000-${String(n).padStart(12, '0')}`;
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const copy = <T>(value: T): T => structuredClone(value);
const localDate = (ms: number) => new Date(ms - 4 * HOUR).toISOString().slice(0, 10);
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00${OFFSET}`).toISOString();
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);
/**
 * BA-10, as the API's expandRecurrence (one zone here): a series' occurrences, the booked one
 * first; at most 52.
 */
function seriesOf(
  first: { startsAt: string; endsAt: string },
  r: { frequency: string; interval?: number; weekdays?: number[]; count?: number; until?: string },
): { startsAt: string; endsAt: string }[] | string {
  if (r.frequency === 'CUSTOM')
    return 'Custom repeats are not available yet. Choose daily, weekly or monthly.';
  if ((r.until === undefined) === (r.count === undefined))
    return 'Choose when the series ends: on a date or after a number of times';
  const start = Date.parse(first.startsAt);
  const length = Date.parse(first.endsAt) - start;
  const day0 = localDate(start);
  const clock = start - Date.parse(`${day0}T00:00:00${OFFSET}`);
  const every = r.interval ?? 1;
  const dates = [day0];
  const done = () => (r.count !== undefined ? dates.length >= r.count : false);
  const within = (d: string) => r.until === undefined || d <= r.until;
  const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  if (r.frequency === 'DAILY') {
    for (let n = 1; !done() && dates.length <= 52; n++) {
      const d = plusDays(day0, n * every);
      if (!within(d)) break;
      dates.push(d);
    }
  } else if (r.frequency === 'WEEKLY') {
    const days = [...new Set(r.weekdays?.length ? r.weekdays : [weekday(day0)])].sort();
    const weekStart = plusDays(day0, -weekday(day0));
    for (let w = 0; !done() && dates.length <= 52; w += every) {
      for (const wd of days) {
        const d = plusDays(weekStart, w * 7 + wd);
        if (d <= day0) continue;
        if (!within(d) || done() || dates.length > 52) break;
        dates.push(d);
      }
      if (r.until !== undefined && plusDays(weekStart, w * 7) > r.until) break;
    }
  } else {
    const [y, m, dd] = day0.split('-').map(Number) as [number, number, number];
    for (let n = 1; !done() && dates.length <= 52; n++) {
      const index = y * 12 + (m - 1) + n * every;
      const last = new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate();
      const d = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
      if (!within(d)) break;
      dates.push(d);
    }
  }
  if (dates.length > 52) return 'A series has at most 52 appointments. Shorten it.';
  return dates.map((d) => {
    const from = Date.parse(`${d}T00:00:00${OFFSET}`) + clock;
    return {
      startsAt: new Date(from).toISOString(),
      endsAt: new Date(from + length).toISOString(),
    };
  });
}
const overlaps = (
  a: { startsAt: string; endsAt: string },
  b: { startsAt: string; endsAt: string },
) => Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);

const staffRef = (n: number, name: string): MemberRef => ({
  userId: `0199c0a0-0b00-7000-8000-${String(n).padStart(12, '0')}`,
  name,
});

interface Store {
  records: AppointmentRecord[];
  drafts: AppointmentDraft[];
  rules: Map<string, AvailabilityRules>;
  typeConfigs: Map<string, AppointmentTypeConfig>;
  notice: AppointmentNoticeSettings;
  idempotent: Map<string, string>;
  next: number;
}

function seed(empty: boolean): Store {
  const owner = staffRef(1, 'Morgan Avery');
  const daniel = staffRef(3, 'Daniel Okafor');
  const theo = staffRef(7, 'Theo Grant');
  const hana = staffRef(6, 'Hana Kim');
  const types = TYPES();
  const services = SERVICES();
  const today = localDate(Date.now());
  const weekStart = plusDays(today, -new Date(`${today}T12:00:00Z`).getUTCDay());
  const contact = (
    n: number,
    name: string,
    kind: AppointmentContact['kind'] = 'CLIENT',
  ): AppointmentContact => ({
    kind,
    id: kind === 'CONTACT' ? null : uuid(kind === 'LEAD' ? '1e00' : '1c00', n),
    name,
    businessName: n % 4 === 0 ? `${name.split(' ')[1] ?? 'Sample'} Holdings LLC` : null,
    email: `${name.split(' ')[0]?.toLowerCase() ?? 'client'}@example.test`,
    phone: `(555) 020-${String(1000 + n)}`,
    clientType: n % 4 === 0 ? 'BUSINESS' : 'INDIVIDUAL',
    // A-X07 (B21): Grace Pruitt replied STOP to a text, so she gets no text reminder.
    ...(name === 'Grace Pruitt' ? { textsStopped: 'OPTED_OUT' as const } : {}),
  });
  // day offset from Sunday, start, end, contact, type index, service index, staff, status, method
  const rows: [
    number,
    string,
    string,
    AppointmentContact | null,
    number,
    number | null,
    MemberRef,
    AgendaItem['status'],
    AgendaItem['method'],
  ][] = [
    [1, '09:00', '10:00', contact(1, 'Avery Lawson'), 0, 0, owner, 'CONFIRMED', 'VIDEO'],
    [1, '11:00', '12:00', contact(2, 'Nina Fairbanks'), 1, 0, daniel, 'CONFIRMED', 'IN_PERSON'],
    [1, '14:00', '15:00', contact(3, 'Bruno Sandoval'), 2, 3, owner, 'PENDING', 'PHONE'],
    [1, '16:00', '17:00', null, 5, null, owner, 'CONFIRMED', 'IN_PERSON'],
    [2, '10:00', '11:00', contact(4, 'Selma Shields'), 3, 1, hana, 'CONFIRMED', 'VIDEO'],
    [2, '13:00', '14:00', contact(5, 'Ravi Greenwood'), 4, 2, hana, 'RESCHEDULED', 'VIDEO'],
    [2, '15:30', '16:30', contact(6, 'Mia Lattimore'), 2, 3, daniel, 'CONFIRMED', 'PHONE'],
    [3, '09:30', '10:30', contact(7, 'Shaw Bayliss'), 3, 1, theo, 'CONFIRMED', 'IN_PERSON'],
    [
      3,
      '12:00',
      '13:00',
      contact(1, 'Jonah Yates', 'LEAD'),
      6,
      null,
      theo,
      'CONFIRMED',
      'IN_PERSON',
    ],
    [4, '11:00', '12:00', contact(8, 'Kendra Gill'), 0, 4, owner, 'PENDING', 'VIDEO'],
    [
      4,
      '14:30',
      '15:30',
      // P4-2: a lead the leads mock holds (Ravi Greenwood, Qualified): completing it reaches the
      // lead's activity and follow-up, and Convert to New client opens the lead's Convert page.
      {
        ...contact(2, 'Ravi Greenwood', 'LEAD'),
        id: '0199c0c0-0a00-7000-8000-000000000005',
        email: 'ravi.greenwood@example.test',
        phone: '(555) 030-1005',
      },
      0,
      null,
      daniel,
      'CONFIRMED',
      'VIDEO',
    ],
    [
      5,
      '10:00',
      '11:00',
      // P4-2: a lead the leads mock assigns to Theo Grant (Owen Hartley, Contacted), with Daniel
      // Okafor as the appointment's staff member: Daniel (Staff) records Keep as Lead and Follow
      // Up through the appointment and is not offered Convert to New client.
      {
        ...contact(10, 'Owen Hartley', 'LEAD'),
        id: '0199c0c0-0a00-7000-8000-000000000010',
        email: 'owen.hartley@example.test',
        phone: '(555) 030-1010',
      },
      1,
      null,
      daniel,
      'CONFIRMED',
      'IN_PERSON',
    ],
    [5, '13:00', '14:00', contact(10, 'Clara Voss'), 3, 1, hana, 'CONFIRMED', 'PHONE'],
    [6, '09:00', '11:00', contact(11, 'Workshop Group'), 7, 3, owner, 'CONFIRMED', 'IN_PERSON'],
    [-6, '10:00', '11:00', contact(12, 'Elena Brooks'), 1, 0, daniel, 'COMPLETED', 'IN_PERSON'],
    [-5, '13:00', '14:00', contact(13, 'Owen Hartley'), 0, 4, owner, 'NO_SHOW', 'VIDEO'],
    [-4, '09:00', '10:00', contact(14, 'Lucia Moreno'), 3, 1, hana, 'CANCELED', 'PHONE'],
    [-3, '15:00', '16:00', contact(15, 'Felix Dunn'), 2, 3, daniel, 'COMPLETED', 'VIDEO'],
    [8, '10:00', '11:00', contact(16, 'Grace Pruitt'), 4, 2, hana, 'CONFIRMED', 'VIDEO'],
    [9, '13:00', '14:00', contact(3, 'Marco Diaz', 'CONTACT'), 0, null, theo, 'PENDING', 'PHONE'],
  ];
  const records = empty
    ? []
    : rows.map(([d, start, end, c, t, sv, staff, status, method], i): AppointmentRecord => {
        const date = plusDays(weekStart, d);
        const type = types[t] ?? null;
        const internal = c === null;
        const startsAt = at(date, start);
        return {
          restricted: false,
          id: uuid('0a10', i + 1),
          startsAt,
          endsAt: at(date, end),
          clientTimezone: i === 0 ? 'America/Los_Angeles' : null,
          allDay: false,
          contact: c ?? {
            kind: 'CONTACT',
            id: null,
            name: 'Team Meeting',
            businessName: null,
            email: null,
            phone: null,
            clientType: null,
          },
          service: sv === null ? null : (services[sv] ?? null),
          type: type && { id: type.id, name: type.name },
          status,
          staff: [staff],
          method,
          otherVideoPlatform: null,
          place: {
            office: method === 'IN_PERSON' ? { id: uuid('0f10', 1), name: 'Main Office' } : null,
            room:
              method === 'IN_PERSON' ? { id: uuid('0f20', 1), name: 'Conference Room 1' } : null,
            details: method === 'PHONE' ? '(555) 010-0100' : null,
          },
          videoUrl: method === 'VIDEO' ? 'https://zoom.example.test/j/1234567890' : null,
          color: type?.color ?? null,
          internal,
          timezone: TZ,
          firmTimezone: TZ,
          intakeWarning: i === 1 ? 'FORM_ALREADY_OPEN' : null,
          internalNotes: i === 0 ? "Bring last year's return and the new 1099s." : null,
          clientInstructions:
            method === 'VIDEO' ? 'Join from a quiet place; the link works in any browser.' : null,
          instructionsIn: { email: true, portal: true, sms: false },
          confirmationMessage: null,
          // Review 2 (A2): the first in-person appointment holds the Projector.
          equipment:
            method === 'IN_PERSON' && i === 0 ? [{ id: uuid('0f30', 1), name: 'Projector' }] : [],
          related: {
            taxReturn: t === 1 ? { id: uuid('1a00', i), name: '2025 Form 1040' } : null,
            bookkeepingEngagement: null,
            invoice: null,
            task: null,
            intakeForm:
              i === 1
                ? { id: uuid('1b00', 1), name: 'Individual Tax Organizer', completed: true }
                : null,
            documentRequest:
              i === 1 ? { id: uuid('1d00', 1), name: 'W-2 and 1099 forms', received: false } : null,
          },
          reminders: internal
            ? []
            : [
                { channel: 'EMAIL', amount: 1, unit: 'DAYS' },
                { channel: 'SMS', amount: 2, unit: 'HOURS' },
              ],
          recurrence: null,
          seriesId: null,
          history: [
            {
              at: new Date(Date.parse(startsAt) - 7 * 24 * HOUR).toISOString(),
              action: 'BOOKED',
              by: { kind: 'STAFF', name: 'Morgan Avery' },
              from: null,
              to: { startsAt, endsAt: at(date, end), staff },
              reason: null,
            },
          ],
          notices: internal
            ? []
            : [
                {
                  at: new Date(Date.parse(startsAt) - 7 * 24 * HOUR).toISOString(),
                  kind: 'CONFIRMATION',
                  channel: 'EMAIL',
                  recipient: `${c?.name[0]?.toLowerCase() ?? 'c'}***@example.test`,
                  status: 'DELIVERED',
                },
              ],
          createdAt: new Date(Date.parse(startsAt) - 7 * 24 * HOUR).toISOString(),
          version: 'v1',
          // Appointments A1: Workshop Group brings two other clients.
          attendees:
            c?.name === 'Workshop Group'
              ? [
                  { id: uuid('1c00', 9), name: 'Jack Banfield' },
                  { id: uuid('1c00', 10), name: 'Clara Voss' },
                ]
              : [],
        };
      });
  return {
    records,
    drafts: empty
      ? []
      : [
          {
            id: uuid('0d30', 1),
            data: { typeId: types[0]?.id, staffUserIds: [owner.userId] },
            contact: null,
            attendees: [],
            createdBy: 'Morgan Avery',
            updatedAt: at(today, '08:30'),
          },
        ],
    rules: new Map(),
    typeConfigs: new Map(),
    notice: {
      masterEmail: empty ? null : 'admin@lvp.test',
      copyMasterOnChanges: true,
      copyMasterOnReminders: false,
      defaultReminders: [{ channel: 'EMAIL', amount: 1, unit: 'DAYS' }],
      // Appointments Review 4 R13: off by default, as the API.
      blockSameDayReschedule: false,
    },
    idempotent: new Map(),
    next: 100,
  };
}

/**
 * What a type offers until its configuration says otherwise. One method, as the types screen
 * (#1029) still expects; the API takes 1 to 3 since A1, and the mock follows when that screen does.
 */
/** Review 2 (P1 row 1): an Other Video Meeting's platform, as the API works it out. */
function platformOf(
  method: string,
  sent: string | null | undefined,
  fallback: string | null | undefined,
): string | null {
  if (method !== 'OTHER') return null;
  const platform = sent || fallback || null;
  if (!platform)
    throw new ApiRequestError(
      400,
      'VALIDATION_FAILED',
      'Name the video platform of the Other Video Meeting, such as Google Meet',
      undefined,
      undefined,
      [
        {
          path: 'otherVideoPlatform',
          message: 'Name the video platform of the Other Video Meeting, such as Google Meet',
        },
      ],
    );
  return platform;
}

const DEFAULT_METHODS: MeetingMethod[] = ['IN_PERSON'];

/** The firm's buffers, notice and window, which Edit My Availability shows and cannot change. */
const FIRM_RULES = {
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 15,
  minNoticeHours: 24,
  maxWindowDays: 60,
};

function TYPES() {
  return [
    ['Consultation', 60, '#2563eb'],
    ['Tax Preparation', 60, '#e11d48'],
    ['Follow-Up', 30, '#16a34a'],
    ['Bookkeeping Review', 60, '#d97706'],
    ['Payroll Setup', 60, '#0891b2'],
    ['Internal / Staff Meeting', 60, '#7c3aed'],
    ['New Client Intake', 60, '#9333ea'],
    ['Client Workshop', 120, '#7c3aed'],
    // Advisory A-04/A-10: the firm's advisory meeting type, on its Business Advisory service.
    ['Business Advisory Meeting', 60, '#0d9488', uuid('0e20', 6)],
    // Tax Planning Review 3 R07 (C02, C12): the planning type exists but, as on dev, is not
    // linked to the Tax Planning service; Schedule a Planning Consultation must still pick it.
    ['Tax Planning Consultation', 60, '#0ea5e9'],
  ].map(([name, durationMinutes, color, serviceId], i) => ({
    id: uuid('0e10', i + 1),
    name: String(name),
    durationMinutes: Number(durationMinutes),
    color: String(color),
    serviceId: serviceId ? String(serviceId) : null,
  }));
}

/**
 * Review 2 (row 9): the firm's published intake forms, each its service's default (synthetic). Send
 * Intake Form Before Appointment picks the Related Service's, else the type's required form.
 */
function INTAKE_FORMS() {
  return (
    [
      ['Individual Tax Organizer', 1],
      ['Bookkeeping Onboarding', 2],
      ['Payroll Setup Questionnaire', 3],
    ] as const
  ).map(([name, service], i) => ({
    id: uuid('0e30', i + 1),
    name,
    serviceId: uuid('0e20', service),
    serviceDefault: true,
  }));
}

function SERVICES() {
  return [
    ...(
      [
        ['Tax Preparation', 'ANNUAL_TAX'],
        ['Bookkeeping', 'BOOKKEEPING'],
        ['Payroll Setup', 'PAYROLL'],
        ['Business Tax', 'ANNUAL_TAX'],
        ['Business Formation', 'OTHER'],
        ['Business Advisory', 'BUSINESS_DEVELOPMENT'],
      ] as const
    ).map(([name, kind], i) => ({ id: uuid('0e20', i + 1), name, kind })),
    // Tax Planning Review 3 R07 (C02): the tax-planning mock's planningServiceId, so Schedule a
    // Planning Consultation finds its Related Service here, as the API's options do.
    {
      id: '0199c0f0-d950-7000-8000-000000000001',
      name: 'Tax Planning',
      kind: 'TAX_PLANNING' as const,
    },
  ];
}

let stores: Map<string, Store> | undefined;
function storeFor(options: Options): Store {
  stores ??= new Map();
  const key = options.empty ? 'empty' : 'full';
  let s = stores.get(key);
  if (!s) {
    s = seed(options.empty ?? false);
    stores.set(key, s);
  }
  return s;
}

/**
 * Mark Completed on an Appointments-workspace record (`api.appointments.complete` in mock mode;
 * the detail page's records live here), as the API: Staff only on their own, only while open (409
 * APPOINTMENT_CLOSED) and once started (409 APPOINTMENT_NOT_STARTED). P4-2: a lead's own
 * appointment needs its outcome and notes (400 at `outcome`) and a client's takes none; the outcome
 * goes on the notes and, through the leads mock, on the lead (a Meeting, and Keep as Lead and
 * Follow Up's next follow-up that day at 10:00). Nothing converts. Null when no store holds `id`.
 */
export function completeMockRecord(
  id: string,
  body: CompleteAppointmentRequest,
  role: MockRole,
): Appointment | null {
  const r = [...(stores?.values() ?? [])].flatMap((s) => s.records).find((x) => x.id === id);
  if (!r) return null;
  const me =
    role === 'STAFF'
      ? staffRef(3, 'Daniel Okafor')
      : role === 'ADMIN'
        ? staffRef(2, 'Priya Ramos')
        : staffRef(1, 'Morgan Avery');
  if (role === 'STAFF' && !r.staff.some((x) => x.userId === me.userId))
    throw fail(404, 'NOT_FOUND', 'Not found');
  if (!['PENDING', 'CONFIRMED', 'RESCHEDULED'].includes(r.status))
    throw fail(409, 'APPOINTMENT_CLOSED', 'This appointment is no longer scheduled');
  if (Date.now() < Date.parse(r.startsAt))
    throw fail(409, 'APPOINTMENT_NOT_STARTED', 'This appointment has not started yet');
  const input = parseInput(CompleteAppointmentRequest, body);
  const leadId = r.contact.kind === 'LEAD' ? r.contact.id : null;
  const invalid = (path: string, message: string) =>
    new ApiRequestError(400, 'VALIDATION_FAILED', message, undefined, undefined, [
      { path, message },
    ]);
  if (leadId && !input.outcome)
    throw invalid('outcome', 'Choose what came of the appointment with this lead');
  if (!leadId && input.outcome)
    throw invalid('outcome', 'Only an appointment with a lead has an outcome');
  if (leadId && input.outcome === 'CONVERT_NEW' && !mockLeadReach(leadId, role))
    throw fail(403, 'FORBIDDEN', "The lead's owner can convert this lead.");
  if (leadId && input.outcome) {
    const label = LEAD_APPOINTMENT_OUTCOME_LABELS[input.outcome];
    const day = input.followUpOn ?? null;
    if (day && day < localDate(Date.now()))
      throw invalid('followUpOn', 'Choose today or a later date');
    mockLeadAppointmentOutcome(leadId, {
      label,
      followUpAt: day ? at(day, '10:00') : null,
      by: me,
    });
    const title = `Outcome: ${label}${day ? ` (follow up on ${day})` : ''}`;
    r.internalNotes = [r.internalNotes, `${me.name}: ${title}. ${input.notes ?? ''}`]
      .filter(Boolean)
      .join('\n');
  }
  r.status = 'COMPLETED';
  r.history.push({
    at: new Date().toISOString(),
    action: 'COMPLETED',
    by: { kind: 'STAFF', name: me.name },
    from: null,
    to: null,
    reason: null,
  });
  r.version = `v${Number(r.version.slice(1)) + 1}`;
  const staff = r.staff[0] ?? me;
  return {
    id: r.id,
    client:
      r.contact.kind === 'CLIENT' && r.contact.id
        ? { id: r.contact.id, displayName: r.contact.name }
        : null,
    lead: leadId ? { id: leadId, name: r.contact.name } : null,
    staff,
    type: r.type,
    engagementId: null,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    status: 'COMPLETED',
    locationKind: r.method === 'IN_PERSON' || r.method === 'PHONE' ? r.method : 'VIDEO',
    locationDetails: r.place.details,
    bookedByClient: false,
    rescheduleCount: 0,
    cancelledAt: null,
    cancelReason: null,
    createdAt: r.createdAt,
  };
}

/**
 * Invoices Review 3 R06 (mock mode), as the API: the invoice an appointment is about is one of
 * its client's own (404 otherwise); none without an id. The invoices mock is loaded when asked
 * for: it imports the appointments mock, which imports this one.
 */
async function linkedInvoice(
  invoiceId: string | null | undefined,
  contact: { kind: string; id?: string | null } | null | undefined,
): Promise<{ id: string; name: string } | null> {
  if (!invoiceId) return null;
  const { mockInvoiceRef } = await import('./invoices');
  const invoice = mockInvoiceRef(invoiceId);
  if (!invoice || contact?.kind !== 'CLIENT' || invoice.clientId !== contact.id) {
    throw new ApiRequestError(404, 'NOT_FOUND', 'Not found');
  }
  return { id: invoice.id, name: invoice.number };
}

/** `api.scheduling` in mock mode. */
export function createSchedulingMock(options: Options = {}): SchedulingClient {
  const role = options.role ?? 'OWNER';
  const s = storeFor(options);
  const me =
    role === 'STAFF'
      ? staffRef(3, 'Daniel Okafor')
      : role === 'ADMIN'
        ? staffRef(2, 'Priya Ramos')
        : staffRef(1, 'Morgan Avery');
  const sees = (r: AppointmentRecord) =>
    role !== 'STAFF' || r.staff.some((x) => x.userId === me.userId);
  const find = (id: string) => {
    const r = s.records.find((x) => x.id === id);
    if (!r || !sees(r)) throw fail(404, 'NOT_FOUND', 'Not found');
    return r;
  };
  const managers = () => {
    if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'This action is not permitted');
  };
  /** The mock member with no meeting link (Advisory B11). */
  const videoOff = () => {
    try {
      return sessionStorage.getItem('firmivra-mock:video') === 'off';
    } catch {
      return false;
    }
  };
  const NO_LINK = 'Theo Grant';
  const staffList = [
    staffRef(1, 'Morgan Avery'),
    staffRef(2, 'Priya Ramos'),
    staffRef(3, 'Daniel Okafor'),
    staffRef(6, 'Hana Kim'),
    staffRef(7, 'Theo Grant'),
  ];
  const staffByIds = (ids: readonly string[]) =>
    ids.map((id) => {
      const m = staffList.find((x) => x.userId === id);
      if (!m) throw fail(404, 'NOT_FOUND', 'Staff member not found');
      return m;
    });
  const blockedAt = (date: string) => ({ startsAt: at(date, '14:00'), endsAt: at(date, '15:00') });

  /**
   * BA-10, as the API: a repeating booking checks every occurrence, and the series comes back with
   * the result; one that does not repeat is checked once.
   */
  function checkSeries(
    input: Parameters<typeof conflicts>[0],
    recurrence: Parameters<typeof seriesOf>[1] | undefined,
  ): ConflictResult {
    if (!recurrence || recurrence.frequency === 'NONE') return conflicts(input);
    const series = seriesOf(input, recurrence);
    if (typeof series === 'string') throw fail(400, 'VALIDATION_FAILED', series);
    const each = series.map((o) => conflicts({ ...input, ...o }));
    const found = each.flatMap((r) => r.conflicts);
    return {
      ok: found.length === 0,
      conflicts: found,
      alternatives: found.length ? (each.find((r) => !r.ok)?.alternatives ?? []) : [],
      canOverride: found.length > 0 && each.every((r) => r.ok || r.canOverride),
      occurrences: series,
    };
  }

  function conflicts(input: {
    staffUserIds: readonly string[];
    startsAt: string;
    endsAt: string;
    excludeAppointmentId?: string;
    equipmentIds?: readonly string[];
    roomId?: string | null | undefined;
    /** The client being booked: one already booked then is a hard conflict (W10), as the API. */
    clientId?: string | undefined;
  }): ConflictResult {
    const found: ConflictResult['conflicts'] = [];
    const date = localDate(Date.parse(input.startsAt));
    if (input.clientId) {
      for (const r of s.records) {
        if (r.id === input.excludeAppointmentId || r.status === 'CANCELED' || r.status === 'DRAFT')
          continue;
        if (r.contact.kind === 'CLIENT' && r.contact.id === input.clientId && overlaps(r, input)) {
          found.push({
            kind: 'CLIENT_DOUBLE_BOOKED',
            staff: null,
            startsAt: r.startsAt,
            endsAt: r.endsAt,
            message: 'This client already has an appointment at this time',
          });
        }
      }
    }
    // Review 2 (A2): an item another live appointment holds then; never overridden.
    for (const r of s.records) {
      if (r.id === input.excludeAppointmentId || r.status === 'CANCELED' || r.status === 'DRAFT')
        continue;
      if (!overlaps(r, input)) continue;
      for (const e of r.equipment.filter((x) => input.equipmentIds?.includes(x.id))) {
        found.push({
          kind: 'EQUIPMENT',
          staff: null,
          startsAt: r.startsAt,
          endsAt: r.endsAt,
          message: `${e.name} is already booked at this time`,
        });
      }
    }
    // R02: a room another live appointment holds then; never overridden.
    if (input.roomId) {
      for (const r of s.records) {
        if (r.id === input.excludeAppointmentId || r.status === 'CANCELED' || r.status === 'DRAFT')
          continue;
        if (!overlaps(r, input)) continue;
        if (r.place.room?.id === input.roomId) {
          found.push({
            kind: 'ROOM',
            staff: null,
            startsAt: r.startsAt,
            endsAt: r.endsAt,
            message: `${r.place.room.name} is already booked at this time`,
          });
        }
      }
    }
    for (const staff of staffByIds(input.staffUserIds)) {
      for (const r of s.records) {
        if (r.id === input.excludeAppointmentId || r.status === 'CANCELED' || r.status === 'DRAFT')
          continue;
        if (r.staff.some((x) => x.userId === staff.userId) && overlaps(r, input)) {
          found.push({
            kind: 'STAFF_BOOKED',
            staff,
            startsAt: r.startsAt,
            endsAt: r.endsAt,
            message: `${staff.name} already has an appointment then`,
          });
        }
      }
      const block = blockedAt(date);
      if (overlaps(block, input)) {
        found.push({
          kind: 'BLOCKED_TIME',
          staff,
          ...block,
          message: `${staff.name} has blocked this time`,
        });
      }
    }
    const length = Date.parse(input.endsAt) - Date.parse(input.startsAt);
    const alternatives: ConflictResult['alternatives'] = [];
    if (found.length) {
      for (let h = 9; h < 17 && alternatives.length < 3; h += 1) {
        const startsAt = at(date, `${String(h).padStart(2, '0')}:00`);
        const slot = { startsAt, endsAt: new Date(Date.parse(startsAt) + length).toISOString() };
        const busy = s.records.some(
          (r) =>
            r.status !== 'CANCELED' &&
            r.staff.some((x) => input.staffUserIds.includes(x.userId)) &&
            overlaps(r, slot),
        );
        if (!busy && !overlaps(blockedAt(date), slot)) alternatives.push(slot);
      }
    }
    return {
      ok: found.length === 0,
      conflicts: found,
      alternatives,
      // As the API: a hard conflict (an item held, the client already booked) is never overridden.
      canOverride:
        role !== 'STAFF' &&
        !found.some((c) => c.kind === 'EQUIPMENT' || c.kind === 'CLIENT_DOUBLE_BOOKED'),
    };
  }
  /** 409 SCHEDULING_CONFLICT with the check's answer in its details, as the API sends it. */
  const conflictError = (check: ConflictResult) =>
    new ApiRequestError(
      409,
      'SCHEDULING_CONFLICT',
      check.conflicts[0]?.message ?? 'This time is taken',
      undefined,
      undefined,
      undefined,
      check,
    );
  /** Review 2 (A2): the items to book, by name; an unknown or archived one is 404. */
  const equipmentOf = (ids: readonly string[], held: AppointmentRecord['equipment'] = []) =>
    ids.map((id) => {
      const kept = held.find((e) => e.id === id);
      if (kept) return kept;
      const item = resourceStore().equipment.find((e) => e.id === id && !e.archivedAt);
      if (!item) throw fail(404, 'NOT_FOUND', 'Not found');
      return { id: item.id, name: item.name };
    });

  const contactOf = (c: ContactInput): AppointmentContact => {
    if (c.kind === 'CONTACT') {
      return {
        kind: 'CONTACT',
        id: null,
        name: c.name,
        businessName: c.businessName ?? null,
        email: c.email,
        phone: c.phone ?? null,
        clientType: c.clientType ?? 'INDIVIDUAL',
      };
    }
    const known = s.records.find((r) => r.contact.id === c.id)?.contact;
    return known
      ? copy(known)
      : {
          kind: c.kind,
          id: c.id,
          name: 'Selected contact',
          businessName: null,
          email: null,
          phone: null,
          clientType: 'INDIVIDUAL',
        };
  };
  /** A1: the other attendees by name, as the API reads them (known clients of the mock). */
  const attendeesOf = (ids: readonly string[] | undefined): NamedItem[] =>
    [...new Set(ids ?? [])].map((id) => ({
      id,
      name: s.records.find((r) => r.contact.id === id)?.contact.name ?? 'Selected client',
    }));
  const notice = (
    kind: AppointmentNotice['kind'],
    channel: AppointmentNotice['channel'] = 'EMAIL',
  ): AppointmentNotice => ({
    at: new Date().toISOString(),
    kind,
    channel,
    recipient: 'c***@example.test',
    status: 'SENT',
  });
  const bump = (r: AppointmentRecord) => {
    r.version = `v${Number(r.version.slice(1)) + 1}`;
  };

  return {
    summary: async (query = {}) => {
      await mockDelay();
      const q = parseInput(AppointmentsSummaryQuery, query);
      const month = q.month ?? localDate(Date.now()).slice(0, 7);
      const inMonth = s.records.filter(
        (r) => sees(r) && localDate(Date.parse(r.startsAt)).startsWith(month),
      );
      const count = (status: AgendaItem['status']) =>
        inMonth.filter((r) => r.status === status).length;
      const nowMs = Date.now();
      return {
        month,
        total: { value: inMonth.length, previous: s.records.length ? 20 : null },
        upcoming: s.records.filter(
          (r) =>
            sees(r) &&
            r.status !== 'CANCELED' &&
            Date.parse(r.startsAt) > nowMs &&
            Date.parse(r.startsAt) < nowMs + 7 * 24 * HOUR,
        ).length,
        completed: { value: count('COMPLETED'), previous: s.records.length ? 7 : null },
        noShows: { value: count('NO_SHOW'), previous: s.records.length ? 4 : null },
        canceled: { value: count('CANCELED'), previous: s.records.length ? 2 : null },
      };
    },
    agenda: async (query) => {
      await mockDelay();
      const q = parseInput(AgendaQuery, query);
      const search = q.search?.toLowerCase() ?? '';
      const items = s.records
        .filter((r) => r.status !== 'DRAFT' && overlaps(r, { startsAt: q.from, endsAt: q.to }))
        .filter((r) => !q.status || r.status === q.status)
        .filter((r) => !q.staffUserId || r.staff.some((x) => x.userId === q.staffUserId))
        .filter((r) => !q.clientId || r.contact.id === q.clientId)
        // Advisory B5: the mock's services carry no kind; an advisory one says so in its name.
        .filter(
          (r) =>
            q.serviceKind !== 'BUSINESS_DEVELOPMENT' ||
            /advisory|business dev/i.test(r.service?.name ?? ''),
        )
        .filter(
          (r) =>
            !search ||
            [
              r.contact.name,
              r.contact.email ?? '',
              r.contact.phone ?? '',
              r.contact.businessName ?? '',
              r.service?.name ?? '',
              r.type?.name ?? '',
              ...r.staff.map((x) => x.name),
            ].some((t) => t.toLowerCase().includes(search)),
        )
        .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
        .slice(0, q.limit)
        .map((r) => {
          if (!sees(r)) {
            return {
              restricted: true as const,
              id: r.id,
              startsAt: r.startsAt,
              endsAt: r.endsAt,
              staff: copy(r.staff),
              status: r.status,
            };
          }
          const {
            timezone: _tz,
            internalNotes: _n,
            clientInstructions: _c,
            related: _r,
            reminders: _m,
            recurrence: _rc,
            seriesId: _s,
            history: _h,
            notices: _no,
            createdAt: _ca,
            version: _v,
            ...item
          } = r;
          return copy(item);
        });
      return { timezone: TZ, items, nextCursor: null };
    },
    options: async () => {
      await mockDelay();
      return {
        timezone: TZ,
        // Each type's meeting methods (A1), from its configuration.
        types: TYPES().map((t) => ({
          ...t,
          methods: s.typeConfigs.get(t.id)?.methods ?? DEFAULT_METHODS,
          requiredIntakeFormId: s.typeConfigs.get(t.id)?.requiredIntakeFormId ?? null,
        })),
        services: SERVICES(),
        intakeForms: INTAKE_FORMS(),
        staff: staffList,
        offices: [
          { id: uuid('0f10', 1), name: 'Main Office' },
          { id: uuid('0f10', 2), name: 'Riverside Office' },
        ],
        // Review 2 (A2): Settings > Appointment Settings' live rooms and items.
        rooms: liveRooms(),
        equipment: liveEquipment(),
        smsEnabled: true,
        portalEnabled: true,
        // A spec switches Zoom off for the tab with sessionStorage 'firmivra-mock:video' = 'off'.
        videoProvider: videoOff() ? null : 'ZOOM',
        // Theo Grant has no meeting link yet (Advisory B11).
        meetingLinkStaff: staffList.filter((m) => m.name !== NO_LINK).map((m) => m.userId),
      };
    },
    contacts: async (query) => {
      await mockDelay();
      const q = parseInput(ContactSearchQuery, query);
      const search = q.search.toLowerCase();
      const seen = new Map<string, AppointmentContact>();
      for (const r of s.records) {
        if (
          r.contact.id &&
          !seen.has(r.contact.id) &&
          [r.contact.name, r.contact.email ?? '', r.contact.phone ?? ''].some((t) =>
            t.toLowerCase().includes(search),
          )
        ) {
          seen.set(r.contact.id, {
            ...copy(r.contact),
            // Review 2 (B9), as the API's search: whether the client has a portal login and
            // agreed to appointment texts. Synthetic: Bruno has no portal; Avery takes texts.
            ...(r.contact.kind === 'CLIENT'
              ? {
                  portal: r.contact.name !== 'Bruno Sandoval',
                  textOptIn: r.contact.name === 'Avery Lawson',
                }
              : {}),
          });
        }
      }
      return [...seen.values()].slice(0, q.limit);
    },

    record: async (id) => {
      await mockDelay();
      const found = copy(find(id));
      // P4-2, as the API: whether this member may convert the lead (Convert to New client).
      const r =
        found.contact.kind === 'LEAD' && found.contact.id
          ? {
              ...found,
              contact: { ...found.contact, leadReach: mockLeadReach(found.contact.id, role) },
            }
          : found;
      // A9: the intake form sent for this appointment, when there is one.
      const intake = appointmentIntakes().get(id);
      return intake ? { ...r, related: { ...r.related, intakeForm: intake } } : r;
    },
    schedule: async (body) => {
      await mockDelay();
      const input = parseInput(ScheduleAppointmentRequest, body);
      const again = s.idempotent.get(input.idempotencyKey);
      if (again) return copy(find(again));
      const equipment = equipmentOf(input.equipmentIds ?? []);
      const check = checkSeries(
        {
          staffUserIds: input.staffUserIds,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          equipmentIds: input.equipmentIds ?? [],
          roomId: input.roomId,
          clientId: input.contact.kind === 'CLIENT' ? input.contact.id : undefined,
        },
        input.recurrence,
      );
      if (!check.ok && !(input.overrideConflicts && check.canOverride)) {
        throw conflictError(check);
      }
      if (input.generateVideoLink && input.method !== 'VIDEO')
        throw fail(400, 'VALIDATION_FAILED', 'Video links are for Zoom / Video');
      // Review 2 (row 9): the form Send Intake Form Before Appointment chose, as the API: one of
      // the firm's published forms (404), for a client (a lead has no portal: 400).
      const chosenForm = input.related?.intakeFormId;
      if (chosenForm && !INTAKE_FORMS().some((f) => f.id === chosenForm))
        throw fail(404, 'NOT_FOUND', 'Not found');
      if (chosenForm && input.contact.kind !== 'CLIENT')
        throw fail(
          400,
          'VALIDATION_FAILED',
          "A lead has no portal: send the lead's form by email from Intake",
        );
      // Review 2 (Save as Draft): the draft goes with the booking.
      if (input.draftId) {
        if (!s.drafts.some((d) => d.id === input.draftId))
          throw fail(404, 'NOT_FOUND', 'Not found');
        s.drafts = s.drafts.filter((d) => d.id !== input.draftId);
      }
      const otherVideoPlatform = platformOf(
        input.method,
        input.otherVideoPlatform,
        s.typeConfigs.get(input.typeId)?.otherVideoPlatform,
      );
      if (
        input.generateVideoLink &&
        staffByIds(input.staffUserIds.slice(0, 1)).some((m) => m.name === NO_LINK)
      )
        throw fail(
          409,
          'VIDEO_LINK_MISSING',
          'The staff member has no meeting link yet. Add it in Settings > Availability, or paste a link.',
        );
      const type = TYPES().find((t) => t.id === input.typeId);
      if (!type) throw fail(404, 'NOT_FOUND', 'Appointment type not found');
      const staff = staffByIds(input.staffUserIds);
      const createdAt = new Date().toISOString();
      // P4-1: a lead books as itself until it converts (then as its client), as the API.
      let contact = contactOf(input.contact);
      let leadOnly: string | null = null;
      if (input.contact.kind === 'LEAD') {
        const lead = mockLeadToBook(input.contact.id, role === 'STAFF' ? me.userId : null);
        contact = !lead
          ? contact
          : lead.client
            ? {
                kind: 'CLIENT',
                id: lead.client.id,
                name: lead.client.name,
                businessName: null,
                email: lead.email,
                phone: lead.phone,
                clientType: 'INDIVIDUAL',
              }
            : {
                kind: 'LEAD',
                id: lead.id,
                name: lead.name,
                businessName: lead.businessName,
                email: lead.email,
                phone: lead.phone,
                clientType: null,
              };
        if (!lead?.client) leadOnly = input.contact.id;
      }
      if (leadOnly) {
        const convertFirst = (what: string) =>
          fail(
            400,
            'VALIDATION_FAILED',
            `A lead's appointment ${what}. Convert the lead to a client first.`,
          );
        if (input.related?.taxReturnId) throw convertFirst('cannot link a tax return');
        if (input.related?.invoiceId) throw convertFirst('cannot link an invoice');
        if (input.taxPlanId) throw convertFirst('cannot link a tax plan');
        if (input.attendeeClientIds?.length) throw convertFirst('has no other attendees');
        if (input.reminders.some((r) => r.channel === 'SMS'))
          throw fail(
            400,
            'SMS_UNAVAILABLE',
            'Text reminders are not sent to leads. Use email, or convert the lead to a client.',
          );
      }
      const r: AppointmentRecord = {
        restricted: false,
        id: uuid('0a10', s.next++),
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        clientTimezone: null,
        allDay: input.allDay,
        contact,
        attendees: attendeesOf(input.attendeeClientIds).filter(
          (a) => input.contact.kind === 'CONTACT' || a.id !== input.contact.id,
        ),
        service: SERVICES().find((x) => x.id === input.serviceId) ?? null,
        type: { id: type.id, name: type.name },
        status: input.status,
        staff,
        method: input.method,
        otherVideoPlatform,
        place: { office: null, room: null, details: input.details ?? null },
        videoUrl: input.generateVideoLink
          ? `https://zoom.example.test/j/${s.next}000`
          : (input.videoUrl ?? null),
        color: input.color ?? type.color,
        internal: false,
        timezone: input.timezone ?? TZ,
        firmTimezone: TZ,
        intakeWarning: null,
        internalNotes: input.internalNotes ?? null,
        clientInstructions: input.clientInstructions ?? null,
        // Review 2 (B9, B7).
        instructionsIn: {
          email: input.instructionsInEmail ?? true,
          portal: input.instructionsInPortal ?? true,
          sms: input.instructionsInSms ?? false,
        },
        confirmationMessage: input.confirmationMessage ?? null,
        equipment,
        related: {
          // Review 2 (TX-F06): Link to Tax Return, as the API keeps it.
          taxReturn: input.related?.taxReturnId
            ? { id: input.related.taxReturnId, name: 'Linked tax return' }
            : null,
          bookkeepingEngagement: null,
          // Invoices Review 3 R06, as the API: one of this client's invoices, by its number.
          invoice: await linkedInvoice(input.related?.invoiceId, input.contact),
          task: null,
          intakeForm: null,
          documentRequest: null,
        },
        reminders: input.reminders,
        recurrence: input.recurrence ?? null,
        seriesId:
          input.recurrence && input.recurrence.frequency !== 'NONE' ? uuid('0a20', s.next) : null,
        history: [
          {
            at: createdAt,
            action: 'BOOKED',
            by: { kind: 'STAFF', name: me.name },
            from: null,
            to: { startsAt: input.startsAt, endsAt: input.endsAt, staff: staff[0] ?? me },
            reason: input.overrideConflicts?.reason ?? null,
          },
        ],
        notices: input.sendConfirmation ? [notice('CONFIRMATION')] : [],
        createdAt,
        version: 'v1',
      };
      // A9 / Review 2 (row 9): the chosen form, none when it chose none, else the type's.
      const formId =
        chosenForm === undefined ? s.typeConfigs.get(type.id)?.requiredIntakeFormId : chosenForm;
      if (formId && contact.kind === 'CLIENT') {
        const sent = {
          id: uuid('0e40', s.next++),
          name: INTAKE_FORMS().find((f) => f.id === formId)?.name ?? 'Intake form',
          completed: false,
        };
        appointmentIntakes().set(r.id, sent);
        r.related.intakeForm = sent;
      }
      s.records.push(r);
      s.idempotent.set(input.idempotencyKey, r.id);
      if (leadOnly) {
        addMockLeadAppointment(leadOnly, {
          id: r.id,
          startsAt: r.startsAt,
          endsAt: r.endsAt,
          type: type.name,
          staff: r.staff[0] ?? me,
          status: r.status,
          client: null,
        });
      }
      return copy(r);
    },
    updateDetails: async (id, body) => {
      await mockDelay();
      const input = parseInput(UpdateAppointmentDetailsRequest, body);
      // Review 2 (R2), as the API: the repeat changes on one appointment only.
      if (input.scope && input.scope !== 'THIS' && input.recurrence !== undefined)
        throw fail(
          400,
          'VALIDATION_FAILED',
          'Change how it repeats on this appointment alone (This appointment).',
        );
      if (input.related?.intakeFormId)
        throw fail(
          400,
          'VALIDATION_FAILED',
          "An intake form goes with a new appointment. Send one from the appointment's page.",
        );
      const r = find(id);
      if (input.version !== r.version)
        throw fail(409, 'SAVE_CONFLICT', 'Someone saved this appointment first');
      const startsAt = input.startsAt ?? r.startsAt;
      const endsAt = input.endsAt ?? r.endsAt;
      const staffIds = input.staffUserIds ?? r.staff.map((x) => x.userId);
      const moved = startsAt !== r.startsAt || endsAt !== r.endsAt;
      const equipment = input.equipmentIds
        ? equipmentOf(input.equipmentIds, r.equipment)
        : r.equipment;
      const added = equipment.some((e) => !r.equipment.some((x) => x.id === e.id));
      if (moved || input.staffUserIds || added) {
        const check = conflicts({
          staffUserIds: staffIds,
          startsAt,
          endsAt,
          excludeAppointmentId: id,
          equipmentIds: equipment.map((e) => e.id),
          roomId: input.roomId !== undefined ? input.roomId : r.place.room?.id,
          clientId: r.contact.kind === 'CLIENT' ? (r.contact.id ?? undefined) : undefined,
        });
        if (!check.ok && !(input.overrideConflicts && check.canOverride)) {
          throw conflictError(check);
        }
      }
      const before = { startsAt: r.startsAt, endsAt: r.endsAt, staff: r.staff[0] ?? me };
      // R06: the linked invoice set, changed or taken off (left out: kept).
      if (input.related?.invoiceId !== undefined) {
        r.related = {
          ...r.related,
          invoice: await linkedInvoice(input.related.invoiceId, {
            kind: r.contact.kind,
            id: r.contact.id,
          }),
        };
      }
      Object.assign(r, {
        startsAt,
        endsAt,
        staff: staffByIds(staffIds),
        ...(input.contact ? { contact: contactOf(input.contact) } : {}),
        ...(input.attendeeClientIds !== undefined
          ? {
              attendees: attendeesOf(input.attendeeClientIds).filter((a) => a.id !== r.contact.id),
            }
          : {}),
        ...(input.allDay !== undefined ? { allDay: input.allDay } : {}),
        ...(input.method ? { method: input.method } : {}),
        ...(input.method || input.otherVideoPlatform !== undefined
          ? {
              otherVideoPlatform: platformOf(
                input.method ?? r.method,
                input.otherVideoPlatform,
                r.otherVideoPlatform ?? s.typeConfigs.get(r.type?.id ?? '')?.otherVideoPlatform,
              ),
            }
          : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.internalNotes !== undefined ? { internalNotes: input.internalNotes } : {}),
        ...(input.clientInstructions !== undefined
          ? { clientInstructions: input.clientInstructions }
          : {}),
        instructionsIn: {
          email: input.instructionsInEmail ?? r.instructionsIn.email,
          portal: input.instructionsInPortal ?? r.instructionsIn.portal,
          sms: input.instructionsInSms ?? r.instructionsIn.sms,
        },
        ...(input.confirmationMessage !== undefined
          ? { confirmationMessage: input.confirmationMessage }
          : {}),
        ...(input.reminders ? { reminders: input.reminders } : {}),
        ...(input.videoUrl !== undefined ? { videoUrl: input.videoUrl } : {}),
        equipment,
      });
      if (moved) {
        r.status = 'RESCHEDULED';
        r.history.push({
          at: new Date().toISOString(),
          action: 'RESCHEDULED',
          by: { kind: 'STAFF', name: me.name },
          from: before,
          to: { startsAt, endsAt, staff: r.staff[0] ?? me },
          reason: null,
        });
        r.notices.push(notice('RESCHEDULE'));
      } else {
        r.notices.push(notice('UPDATE'));
      }
      bump(r);
      return copy(r);
    },
    confirm: async (id) => {
      await mockDelay();
      const r = find(id);
      if (['CANCELED', 'COMPLETED', 'NO_SHOW'].includes(r.status))
        throw fail(409, 'NOT_SCHEDULED', 'This appointment is closed');
      r.status = 'CONFIRMED';
      if (r.contact.email) r.notices.push(notice('CONFIRMATION'));
      bump(r);
      return copy(r);
    },
    sendReminder: async (id, body = {}) => {
      await mockDelay();
      const input = parseInput(SendReminderRequest, body);
      const r = find(id);
      const channels = input.channels ?? ['EMAIL'];
      // P4-1: a lead's own appointment reminds its lead by email only, as the API.
      if (r.contact.kind === 'LEAD' && channels.includes('SMS'))
        throw fail(
          400,
          'SMS_UNAVAILABLE',
          'Text reminders are not sent to leads. Use email, or convert the lead to a client.',
        );
      for (const c of channels) r.notices.push(notice('REMINDER', c));
      return {
        sent: r.contact.email ? channels.length : 0,
        skipped: r.contact.email ? 0 : channels.length,
      };
    },
    sendReminders: async (body) => {
      await mockDelay();
      const input = parseInput(SendRemindersRequest, body);
      const until = Date.now() + (input.withinDays ?? 0) * 24 * HOUR;
      const targets = s.records.filter(
        (r) =>
          sees(r) &&
          (input.appointmentIds
            ? input.appointmentIds.includes(r.id)
            : Date.parse(r.startsAt) > Date.now() &&
              Date.parse(r.startsAt) < until &&
              ['PENDING', 'CONFIRMED', 'RESCHEDULED'].includes(r.status)),
      );
      for (const r of targets) if (r.contact.email) r.notices.push(notice('REMINDER'));
      const sent = targets.filter((r) => r.contact.email).length;
      return { sent, skipped: targets.length - sent };
    },
    addNote: async (id, body) => {
      await mockDelay();
      const { text } = parseInput(AppointmentNoteRequest, body);
      const r = find(id);
      r.internalNotes = [r.internalNotes, `${me.name}: ${text}`].filter(Boolean).join('\n');
      bump(r);
      return copy(r);
    },
    duplicate: async (id) => {
      await mockDelay();
      const r = find(id);
      const d: AppointmentDraft = {
        id: uuid('0d30', s.next++),
        data: {
          typeId: r.type?.id,
          serviceId: r.service?.id,
          staffUserIds: r.staff.map((x) => x.userId),
          method: r.method,
          contact: r.contact.id ? { kind: r.contact.kind, id: r.contact.id } : undefined,
          attendeeClientIds: r.attendees.map((a) => a.id),
        },
        contact: copy(r.contact),
        attendees: copy(r.attendees),
        createdBy: me.name,
        updatedAt: new Date().toISOString(),
      };
      s.drafts.push(d);
      return copy(d);
    },

    drafts: async () => {
      await mockDelay();
      return copy(s.drafts);
    },
    draft: async (id) => {
      await mockDelay();
      const d = s.drafts.find((x) => x.id === id);
      if (!d) throw fail(404, 'NOT_FOUND', 'Not found');
      const named = d.data['contact'] as { kind?: string; id?: string } | undefined;
      const known = s.records.find((r) => named?.id && r.contact.id === named.id)?.contact;
      const ids = d.data['attendeeClientIds'];
      return copy({
        ...d,
        contact: known ?? null,
        attendees: attendeesOf(Array.isArray(ids) ? (ids as string[]) : []),
      });
    },
    createDraft: async (body) => {
      await mockDelay();
      const data = parseInput(SaveAppointmentDraftRequest, body);
      const d: AppointmentDraft = {
        id: uuid('0d30', s.next++),
        data: copy(data) as Record<string, unknown>,
        contact: null,
        attendees: [],
        createdBy: me.name,
        updatedAt: new Date().toISOString(),
      };
      s.drafts.push(d);
      return copy(d);
    },
    saveDraft: async (id, body) => {
      await mockDelay();
      const data = parseInput(SaveAppointmentDraftRequest, body);
      const d = s.drafts.find((x) => x.id === id);
      if (!d) throw fail(404, 'NOT_FOUND', 'Not found');
      d.data = copy(data) as Record<string, unknown>;
      d.updatedAt = new Date().toISOString();
      return copy(d);
    },
    deleteDraft: async (id) => {
      await mockDelay();
      s.drafts = s.drafts.filter((d) => d.id !== id);
      return { ok: true };
    },

    staffDay: async (query) => {
      await mockDelay();
      const q = parseInput(StaffDayQuery, query);
      const [staff] = staffByIds([q.staffUserId]);
      if (!staff) throw fail(404, 'NOT_FOUND', 'Staff member not found');
      const blocks: AvailabilityBlock[] = [];
      for (let h = 8; h < 18; h += 1) {
        const slot = {
          startsAt: at(q.date, `${String(h).padStart(2, '0')}:00`),
          endsAt: at(q.date, `${String(h + 1).padStart(2, '0')}:00`),
        };
        const appt = s.records.find(
          (r) =>
            r.id !== q.excludeAppointmentId &&
            r.status !== 'CANCELED' &&
            r.staff.some((x) => x.userId === staff.userId) &&
            overlaps(r, slot),
        );
        if (appt)
          blocks.push({
            ...slot,
            kind: 'APPOINTMENT',
            label: sees(appt) ? `${appt.type?.name ?? 'Appointment'}` : null,
          });
        else if (h === 14) blocks.push({ ...slot, kind: 'BLOCKED', label: 'Blocked (Admin)' });
        else if (h === 12) blocks.push({ ...slot, kind: 'BUFFER', label: 'Lunch' });
        else blocks.push({ ...slot, kind: 'AVAILABLE', label: null });
      }
      const conflict =
        q.startsAt && q.endsAt
          ? conflicts({
              staffUserIds: [staff.userId],
              startsAt: q.startsAt,
              endsAt: q.endsAt,
              excludeAppointmentId: q.excludeAppointmentId,
            })
          : null;
      return { staff, date: q.date, timezone: TZ, blocks, conflict };
    },
    checkConflicts: async (body) => {
      await mockDelay();
      const input = parseInput(ConflictCheckRequest, body);
      const clientId = input.contact?.kind === 'CLIENT' ? input.contact.id : undefined;
      return checkSeries({ ...input, clientId }, input.recurrence);
    },
    rules: async (userId) => {
      await mockDelay();
      if (role === 'STAFF' && userId !== me.userId)
        throw fail(403, 'FORBIDDEN', 'You can change only your own availability');
      return copy(
        s.rules.get(userId) ?? {
          userId,
          dateOverrides: [],
          timeOff: options.empty
            ? []
            : [
                {
                  id: uuid('0f30', 1),
                  from: plusDays(localDate(Date.now()), 21),
                  to: plusDays(localDate(Date.now()), 25),
                  reason: 'Vacation',
                },
              ],
          ...FIRM_RULES,
          busyCalendarIds: [],
          effectiveFrom: null,
          updatedAt: null,
        },
      );
    },
    setRules: async (userId, body) => {
      await mockDelay();
      if (role === 'STAFF' && userId !== me.userId)
        throw fail(403, 'FORBIDDEN', 'You can change only your own availability');
      const input = parseInput(SetAvailabilityRulesRequest, body);
      const current = s.rules.get(userId) ?? {
        userId,
        dateOverrides: [],
        timeOff: [],
        ...FIRM_RULES,
        busyCalendarIds: [],
        effectiveFrom: null,
        updatedAt: null,
      };
      // As the API: these are the firm's, with no per-person value; a changed one is refused.
      const same =
        (input.bufferBeforeMinutes ?? current.bufferBeforeMinutes) ===
          current.bufferBeforeMinutes &&
        (input.bufferAfterMinutes ?? current.bufferAfterMinutes) === current.bufferAfterMinutes &&
        (input.minNoticeHours ?? current.minNoticeHours) === current.minNoticeHours &&
        (input.maxWindowDays ?? current.maxWindowDays) === current.maxWindowDays &&
        (input.busyCalendarIds ?? []).length === 0 &&
        (input.effectiveFrom ?? null) === null;
      if (!same) {
        throw fail(
          400,
          'VALIDATION_FAILED',
          'Buffers, notice, booking window, busy calendars and the effective date cannot be saved per person yet.',
        );
      }
      const next: AvailabilityRules = {
        ...current,
        ...(input.dateOverrides ? { dateOverrides: input.dateOverrides } : {}),
        ...(input.timeOff
          ? {
              timeOff: input.timeOff.map((t, i) => ({
                id: uuid('0f30', 100 + i),
                from: t.from,
                to: t.to,
                reason: t.reason ?? null,
              })),
            }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      s.rules.set(userId, next);
      return copy(next);
    },

    typeConfig: async (typeId) => {
      await mockDelay();
      // The types list is the appointment types mock's, with its own ids: any id has settings.
      const type = TYPES().find((t) => t.id === typeId);
      return copy(
        s.typeConfigs.get(typeId) ?? {
          typeId,
          description: null,
          serviceId: null,
          eligibleStaffUserIds: [],
          methods: DEFAULT_METHODS,
          otherVideoPlatform: null,
          officeIds: [],
          bufferBeforeMinutes: 0,
          bufferAfterMinutes: 15,
          minNoticeHours: 24,
          maxWindowDays: 60,
          maxWindowHours: null,
          confirmationMessage: null,
          requiredIntakeFormId: null,
          requiredDocuments: [],
          defaultReminders: [{ channel: 'EMAIL', amount: 1, unit: 'DAYS' }],
          color: type?.color ?? null,
        },
      );
    },
    setTypeConfig: async (typeId, body) => {
      await mockDelay();
      managers();
      const input = parseInput(SetAppointmentTypeConfigRequest, body);
      // The types list is the appointment types mock's, with its own ids: any id has settings.
      const type = TYPES().find((t) => t.id === typeId);
      const base = s.typeConfigs.get(typeId) ?? {
        typeId,
        description: null,
        serviceId: null,
        eligibleStaffUserIds: [],
        methods: DEFAULT_METHODS,
        otherVideoPlatform: null,
        officeIds: [],
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minNoticeHours: 0,
        maxWindowDays: 60,
        maxWindowHours: null,
        confirmationMessage: null,
        requiredIntakeFormId: null,
        requiredDocuments: [],
        defaultReminders: [],
        color: type?.color ?? null,
      };
      const next = { ...base };
      for (const [k, v] of Object.entries(input))
        if (v !== undefined) Object.assign(next, { [k]: v });
      // Review 2 (P1 row 1): an Other Video Meeting names its platform, as the API insists.
      if (!next.methods.includes('OTHER')) next.otherVideoPlatform = null;
      else if (!next.otherVideoPlatform)
        throw new ApiRequestError(
          400,
          'VALIDATION_FAILED',
          'Name the video platform of the Other Video Meeting, such as Google Meet',
          undefined,
          undefined,
          [
            {
              path: 'otherVideoPlatform',
              message: 'Name the video platform of the Other Video Meeting, such as Google Meet',
            },
          ],
        );
      s.typeConfigs.set(typeId, next);
      return copy(next);
    },

    noticeSettings: async () => {
      await mockDelay();
      managers();
      return copy(s.notice);
    },
    setNoticeSettings: async (body) => {
      await mockDelay();
      managers();
      const input = parseInput(SetAppointmentNoticeSettingsRequest, body);
      for (const [k, v] of Object.entries(input))
        if (v !== undefined) Object.assign(s.notice, { [k]: v });
      return copy(s.notice);
    },
  };
}
