import {
  conversionReceipt,
  type LeadConversionReceipt,
  AddLeadNoteRequest,
  ApiRequestError,
  CompleteFollowUpRequest,
  ConfirmEmailImageUploadRequest,
  CreateEmailImageUploadRequest,
  BulkConvertLeadsRequest,
  ConvertLeadToClientRequest,
  CompleteLeadFollowUpRequest,
  AddLeadFollowUpRequest,
  UpdateLeadFollowUpRequest,
  CreateLeadRequest,
  ConfirmUploadRequest,
  CreateLeadFileRequest,
  CreateLeadTaskRequest,
  DismissLeadDuplicateRequest,
  MergeLeadsRequest,
  type LeadDuplicatePair,
  EMAIL_SIGNATURE_MAX,
  type LeadActivity,
  LeadActivityQuery,
  type LeadAppointment,
  LeadBulkRequest,
  LeadMessageRequest,
  type LeadNote,
  type LeadPipelineClient,
  LeadPipelineQuery,
  type LeadProfile,
  type LeadRow,
  LEAD_STATUS_LABELS,
  type LeadPipelineStatus,
  type LeadTask,
  LogLeadActivityRequest,
  type MemberRef,
  type MessageSignature,
  type NextActionType,
  parseInput,
  SaveMessageSignatureRequest,
  SetFollowUpRequest,
  UpdateLeadRequest,
  UpdateLeadTaskRequest,
  type LeadDocument,
  type LeadSequenceRun,
  idleDaysSince,
  leadScoreActivitySince,
  scoreLead,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { beginOnlineFixture } from './leads';
import { mockFunnelReport, mockFunnelReportLeads } from './lead-funnel';
import { mockSendPortalInvitation } from './portal-invitation-state';
import { mockFirmTags, mockResolveTags } from './tags';
import { mockUploadTicket } from './upload-ticket';

/**
 * Mock data for `api.leadPipeline` (R43 contract, the Leads page and Lead Profile). Synthetic
 * people only (invented names, example.test emails). Leads sit around today so Overdue and Last
 * Contact read naturally. It checks input with the contract's schemas and answers the API's
 * codes: `taken@example.test` is POSSIBLE_DUPLICATE on create and DUPLICATE_EMAIL on convert;
 * converting twice is ALREADY_CONVERTED. Staff see only the leads assigned to them.
 * `empty: true` (NEXT_PUBLIC_API_MOCK_EMPTY=leadPipeline) starts with no leads.
 */

type MockRole = 'OWNER' | 'ADMIN' | 'STAFF';
interface Options {
  role?: MockRole;
  empty?: boolean;
}

const HOUR = 3_600_000;
const uuid = (block: string, n: number) =>
  `0199c0c0-${block}-7000-8000-${String(n).padStart(12, '0')}`;
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const copy = <T>(value: T): T => structuredClone(value);
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const TAKEN = 'taken@example.test';

const staff = (n: number, name: string): MemberRef => ({
  userId: `0199c0a0-0b00-7000-8000-${String(n).padStart(12, '0')}`,
  name,
});

/** A stored lead; its score is computed when it is read (`view`), as the API does. */
type StoredProfile = Omit<LeadProfile, 'score'>;

interface Lead {
  profile: StoredProfile;
  /** R2 4: files the firm added to the lead. */
  files?: LeadDocument[];
  notes: LeadNote[];
  activity: LeadActivity[];
  tasks: LeadTask[];
  appointments: LeadAppointment[];
}

interface Store {
  leads: Lead[];
  converted: Map<string, string>;
  next: number;
}

function services() {
  return [
    'Personal Tax',
    'Business Tax',
    'Bookkeeping',
    'Payroll',
    'Tax Planning',
    'Advisory',
    'Business Formation',
  ].map((name, i) => ({ id: uuid('0e00', i + 1), name }));
}
let sequenceRuns: Map<string, LeadSequenceRun[]> | undefined;
/** R2 19: the sequences applied to each lead (mocks/lead-sequences.ts writes them). */
export const mockLeadSequenceRuns = () => (sequenceRuns ??= new Map<string, LeadSequenceRun[]>());
let sequenceNames: Map<string, string> | undefined;
/** R2 19: each live template's name by id (mocks/lead-sequences.ts keeps it), for Add New Lead. */
export const mockLeadSequenceNames = () => (sequenceNames ??= new Map<string, string>());

export function team() {
  return [
    staff(1, 'Morgan Avery'),
    staff(3, 'Daniel Okafor'),
    staff(6, 'Hana Kim'),
    staff(7, 'Theo Grant'),
  ];
}

function seed(empty: boolean): Store {
  const s: Store = { leads: [], converted: new Map(), next: 100 };
  if (empty) return s;
  const sv = services();
  const people = team();
  // first, last, source, detail, services, priority, stage, lastContact hours ago, next action, next in hours, staff
  const rows: [
    string,
    string,
    LeadRow['source'],
    string,
    number[],
    LeadRow['priority'],
    LeadPipelineStatus,
    number | null,
    NextActionType,
    number | null,
    number,
  ][] = [
    [
      'Avery',
      'Lawson',
      'FACEBOOK_AD',
      'Back Taxes Campaign',
      [0, 2],
      'HOT',
      'SUBMITTED',
      null,
      'CALL',
      30,
      0,
    ],
    [
      'Nina',
      'Fairbanks',
      'WEBSITE_FORM',
      'Bookkeeping Landing Page',
      [1, 3],
      'WARM',
      'CONTACTED',
      70,
      'EMAIL',
      5,
      1,
    ],
    [
      'Bruno',
      'Sandoval',
      'INSTAGRAM',
      'Tax Planning Reel',
      [0, 4],
      'HOT',
      'IN_FOLLOW_UP',
      90,
      'CALL',
      2,
      2,
    ],
    [
      'Selma',
      'Shields',
      'REFERRAL',
      'Business Tax',
      [1, 2],
      'WARM',
      'APPOINTMENT_SCHEDULED',
      110,
      'APPOINTMENT',
      160,
      3,
    ],
    [
      'Ravi',
      'Greenwood',
      'GOOGLE_AD',
      'Payroll Campaign',
      [3, 6],
      'COLD',
      'QUALIFIED',
      130,
      'SEND_DOCUMENTS',
      90,
      1,
    ],
    [
      'Kendra',
      'Gill',
      'FACEBOOK_AD',
      'Small Business Campaign',
      [1, 2],
      'WARM',
      'LOST',
      200,
      'CALL',
      -40,
      2,
    ],
    [
      'Lena',
      'Brooks',
      'WEBSITE_FORM',
      'Tax Planning Landing Page',
      [4, 5],
      'HOT',
      'CONVERTED',
      70,
      'FOLLOW_UP',
      170,
      0,
    ],
    [
      'Jonah',
      'Yates',
      'INSTAGRAM',
      'General Inquiry',
      [0, 3],
      'COLD',
      'DECLINED',
      150,
      'CLOSE_LEAD',
      null,
      1,
    ],
    ['Marco', 'Diaz', 'BEGIN_ONLINE', 'Annual Tax', [0], 'WARM', 'SUBMITTED', null, 'CALL', -5, 3],
    [
      'Clara',
      'Voss',
      'REFERRAL',
      'Client referral',
      [2],
      'HOT',
      'IN_FOLLOW_UP',
      20,
      'EMAIL',
      26,
      2,
    ],
    [
      'Owen',
      'Hartley',
      'PHONE_CALL',
      'Called the office',
      [1],
      'WARM',
      'CONTACTED',
      48,
      'FOLLOW_UP',
      72,
      3,
    ],
    [
      'Grace',
      'Pruitt',
      'EVENT',
      'Small Business Expo',
      [6, 2],
      'COLD',
      'SUBMITTED',
      null,
      'EMAIL',
      -30,
      0,
    ],
  ];
  rows.forEach(
    ([first, last, source, detail, svc, priority, stage, contacted, action, nextIn, who], i) => {
      const n = i + 1;
      const assigned = people[who] ?? null;
      const createdAt = ago(24 * (3 + i));
      const profile: StoredProfile = {
        id: uuid('0a00', n),
        number: `LD-${10020 + n}`,
        firstName: first,
        lastName: last,
        businessName: n % 4 === 0 ? `${last} Holdings LLC` : null,
        email: `${first.toLowerCase()}.${last.toLowerCase()}@example.test`,
        phone: `(555) 030-${String(1000 + n)}`,
        avatarUrl: null,
        duplicates: { leads: [], clients: [] },
        followUps: [],
        source,
        sourceDetail: detail,
        campaign: source.endsWith('_AD') ? { id: uuid('0c00', n % 3), name: detail } : null,
        services: svc
          .map((k) => sv[k])
          .filter((x): x is { id: string; name: string } => x !== undefined),
        priority,
        stage,
        lastContact:
          contacted === null ? null : { at: ago(contacted), channel: n % 2 ? 'CALL' : 'EMAIL' },
        // As the API: closing a lead (Converted, Not Qualified, Lost) clears its follow-up.
        nextAction:
          stage === 'CONVERTED' || stage === 'DECLINED' || stage === 'LOST'
            ? stage === 'DECLINED'
              ? {
                  type: 'CLOSE_LEAD',
                  dueAt: ago(contacted ?? 0),
                  notes: 'No further action',
                  overdue: false,
                }
              : null
            : {
                type: action,
                dueAt: ago(-(nextIn ?? 0)),
                notes: null,
                overdue: nextIn !== null && nextIn < 0,
              },
        assignedTo: assigned,
        preferredContact: n % 3 === 0 ? ['EMAIL'] : ['PHONE', 'EMAIL', 'SMS'],
        tags: n === 1 ? ['Back Taxes'] : [],
        createdAt,
        address: null,
        dateOfBirth: null,
        otherContacts: n === 1 ? [{ kind: 'PHONE', value: '(404) 555-0199', label: 'Work' }] : [],
        bestTimeToContact: n === 1 ? 'Evenings (after 5 PM)' : null,
        recentActivity: [],
        upcomingAppointments: [],
        openTasks: [],
        client: stage === 'CONVERTED' ? { id: uuid('1c00', n), name: `${first} ${last}` } : null,
        beginOnline: source === 'BEGIN_ONLINE',
        archivedAt: null,
        version: 'v1',
      };
      const activity: LeadActivity[] = [
        {
          id: uuid('0f00', n * 10 + 1),
          at: createdAt,
          kind: 'CREATED',
          label: `Lead created from ${detail}`,
          by: null,
        },
        {
          id: uuid('0f00', n * 10 + 2),
          at: createdAt,
          kind: 'STATUS_CHANGED',
          label: 'Status changed to New Lead',
          by: null,
        },
        ...(contacted === null
          ? []
          : [
              {
                id: uuid('0f00', n * 10 + 3),
                at: ago(contacted),
                kind: 'EMAIL_SENT' as const,
                label: 'Email sent: Welcome to LVP',
                by: assigned,
              },
            ]),
        ...(source === 'WEBSITE_FORM' || source === 'BEGIN_ONLINE'
          ? [
              {
                id: uuid('0f00', n * 10 + 4),
                at: createdAt,
                kind: 'FORM_SUBMITTED' as const,
                label: 'Website form submitted',
                by: null,
              },
            ]
          : []),
      ];
      const tasks: LeadTask[] =
        n === 1
          ? [
              {
                id: uuid('0d00', 1),
                title: 'Call lead',
                dueOn: ago(-30).slice(0, 10),
                priority: 'HIGH',
                done: false,
              },
              {
                id: uuid('0d00', 2),
                title: 'Send tax preparation info',
                dueOn: ago(-50).slice(0, 10),
                priority: 'MEDIUM',
                done: false,
              },
              {
                id: uuid('0d00', 3),
                title: 'Email pricing guide',
                dueOn: ago(-74).slice(0, 10),
                priority: 'MEDIUM',
                done: false,
              },
              {
                id: uuid('0d00', 4),
                title: 'Schedule consultation',
                dueOn: ago(-120).slice(0, 10),
                priority: 'LOW',
                done: false,
              },
            ]
          : [];
      const appointments: LeadAppointment[] =
        stage === 'APPOINTMENT_SCHEDULED' && assigned
          ? [
              {
                id: uuid('0b10', n),
                startsAt: ago(-160),
                endsAt: ago(-159),
                type: 'Consultation',
                staff: assigned,
                status: 'CONFIRMED',
                client: null,
              },
            ]
          : [];
      s.leads.push({
        profile,
        notes:
          n === 1
            ? [
                {
                  id: uuid('0e10', 1),
                  text: 'Interested in starting a small business in 2027.',
                  by: assigned,
                  at: createdAt,
                },
              ]
            : [],
        activity: activity.reverse(),
        tasks,
        appointments,
      });
    },
  );
  return s;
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
 * P4-1: the lead a booking names, as the API's leadToBook reads it (the scheduling mock asks):
 * 404 for an archived lead, and for Staff a lead not assigned to them; a converted lead books as
 * its client. Null for a lead this mock does not hold (the scheduling mock's own sample leads).
 */
export function mockLeadToBook(
  id: string,
  staffUserId: string | null,
): {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  businessName: string | null;
  client: { id: string; name: string } | null;
} | null {
  const s = stores?.get('full') ?? storeFor({});
  const l = s.leads.find((x) => x.profile.id === id);
  if (!l) return null;
  if (l.profile.archivedAt) throw fail(404, 'NOT_FOUND', 'Not found');
  const client = l.profile.client;
  if (!client && staffUserId && l.profile.assignedTo?.userId !== staffUserId)
    throw fail(404, 'NOT_FOUND', 'Not found');
  const p = l.profile;
  return {
    id: p.id,
    name: `${p.firstName} ${p.lastName}`.trim(),
    email: p.email || null,
    phone: p.phone,
    businessName: p.businessName,
    client,
  };
}

/** M04: a converted lead's client, whom the portal invitations mock can invite. */
export function mockLeadClient(clientId: string): { name: string; email: string | null } | null {
  const s = stores?.get('full') ?? storeFor({});
  const p = s.leads.find((x) => x.profile.client?.id === clientId)?.profile;
  return p?.client ? { name: p.client.name, email: p.email || null } : null;
}

/** M04, as the API's template preview: the lead, their services and the appointment it is about. */
export function mockLeadForTemplate(id: string, appointmentId?: string) {
  const s = stores?.get('full') ?? storeFor({});
  const l = s.leads.find((x) => x.profile.id === id);
  if (!l || l.profile.archivedAt) throw fail(404, 'NOT_FOUND', 'Not found');
  const next = l.appointments
    .filter((a) => Date.parse(a.startsAt) >= Date.now() && !/cancel|no.?show/i.test(a.status))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const appointment = appointmentId ? l.appointments.find((a) => a.id === appointmentId) : next;
  if (appointmentId && !appointment) throw fail(404, 'NOT_FOUND', 'Not found');
  const p = l.profile;
  return {
    firstName: p.firstName,
    lastName: p.lastName,
    email: p.email,
    phone: p.phone,
    services: p.services.map((x) => x.name),
    appointment: appointment ?? null,
  };
}

/** P4-1: a lead's own appointment the scheduling mock booked, on the lead's Appointments tab. */
export function addMockLeadAppointment(id: string, appointment: LeadAppointment): void {
  const s = stores?.get('full') ?? storeFor({});
  s.leads.find((x) => x.profile.id === id)?.appointments.push(appointment);
}

const CLOSED: string[] = ['CONVERTED', 'DECLINED', 'LOST'];

/** L8: the lead's steps; a seeded next action becomes its first step (as the API adopts it). */
function stepsOf(s: Store, l: Lead) {
  const p = l.profile;
  if (!p.followUps.some((f) => !f.doneAt) && p.nextAction && !CLOSED.includes(p.stage))
    p.followUps.unshift({
      id: uuid('0f0e', s.next++),
      type: p.nextAction.type,
      dueAt: p.nextAction.dueAt,
      notes: p.nextAction.notes,
      doneAt: null,
      outcome: null,
    });
  return p.followUps;
}

/** As the API: the Next Action is the next unfinished step; a closed lead has none. */
function syncNext(l: Lead) {
  const open = l.profile.followUps
    .filter((f) => !f.doneAt)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const next = CLOSED.includes(l.profile.stage) ? undefined : open[0];
  l.profile.nextAction = next
    ? {
        type: next.type,
        dueAt: next.dueAt,
        notes: next.notes,
        overdue: next.type !== 'CLOSE_LEAD' && Date.parse(next.dueAt) < Date.now(),
      }
    : null;
  l.profile.followUps = [
    ...open,
    ...l.profile.followUps
      .filter((f) => f.doneAt)
      .sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '')),
  ];
}

/**
 * P4-2 (Clients Review 2 N8-18): what came of a lead's own appointment, as the API records it: a
 * Meeting on the lead's activity titled with the outcome, and for Keep as Lead and Follow Up the
 * lead's next follow-up (`followUpAt`; 404 for an archived lead, 409 for a closed or converted
 * one). The lead's stage never changes. Nothing for a lead this mock does not hold (the scheduling
 * mock's own sample leads).
 */
/**
 * P4-2, as the API's `reachesLead`: whether the mock member reaches the lead by the lead pages'
 * rule (Owner and Admin every lead; Staff, Daniel Okafor, the leads assigned to him).
 */
export function mockLeadReach(id: string, role: MockRole): boolean {
  if (role !== 'STAFF') return true;
  const s = stores?.get('full') ?? storeFor({});
  const l = s.leads.find((x) => x.profile.id === id);
  return l?.profile.assignedTo?.userId === staff(3, 'Daniel Okafor').userId;
}

export function mockLeadAppointmentOutcome(
  id: string,
  outcome: { label: string; followUpAt: string | null; by: MemberRef },
): void {
  const s = stores?.get('full') ?? storeFor({});
  const l = s.leads.find((x) => x.profile.id === id);
  if (!l) return;
  if (outcome.followUpAt !== null) {
    if (l.profile.archivedAt) throw fail(404, 'NOT_FOUND', 'Not found');
    if (l.profile.stage === 'CONVERTED')
      throw fail(409, 'ALREADY_CONVERTED', 'This lead is already a client');
    if (CLOSED.includes(l.profile.stage))
      throw fail(409, 'LEAD_CLOSED', 'A closed lead has no follow-up');
    stepsOf(s, l).push({
      id: uuid('0f0f', s.next++),
      type: 'FOLLOW_UP',
      dueAt: outcome.followUpAt,
      notes: null,
      doneAt: null,
      outcome: null,
    });
    syncNext(l);
  }
  l.activity.unshift({
    id: uuid('0f00', s.next++),
    at: new Date().toISOString(),
    kind: 'MEETING',
    label: `Meeting: Appointment completed: ${outcome.label}`,
    by: outcome.by,
  });
  l.profile.version = `v${Number(l.profile.version.slice(1)) + 1}`;
}

const toRow = (l: Lead): LeadRow => {
  const p = l.profile;
  return {
    id: p.id,
    number: p.number,
    firstName: p.firstName,
    lastName: p.lastName,
    businessName: p.businessName,
    email: p.email,
    phone: p.phone,
    avatarUrl: null,
    source: p.source,
    sourceDetail: p.sourceDetail,
    campaign: p.campaign,
    services: p.services,
    priority: p.priority,
    stage: p.stage,
    lastContact: p.lastContact,
    nextAction: p.nextAction,
    assignedTo: p.assignedTo,
    preferredContact: p.preferredContact,
    tags: p.tags,
    createdAt: p.createdAt,
  };
};

/** Placeholder pictures for the email composer's mock (the firm's logo, an uploaded image). */
const svg = (w: number, h: number, fill: string, label: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${fill}"/><text x="50%" y="55%" font-family="Arial" font-size="${Math.round(h / 3)}" fill="#fff" text-anchor="middle">${label}</text></svg>`,
  )}`;
const mockLogo = () => svg(160, 48, '#1f3a5f', 'LVP');
const mockPicture = () => svg(320, 180, '#6b7f99', 'Image');

/** `api.leadPipeline` in mock mode. */
export function createLeadPipelineMock(options: Options = {}): LeadPipelineClient {
  const role = options.role ?? 'OWNER';
  const s = storeFor(options);
  const me = role === 'STAFF' ? staff(3, 'Daniel Okafor') : staff(1, 'Morgan Avery');
  /** Red-N2: each converted lead's receipt, as the API keeps it with the CONVERTED activity. */
  const receipts = new Map<string, LeadConversionReceipt>();
  const reachable = (l: Lead) => role !== 'STAFF' || l.profile.assignedTo?.userId === me.userId;
  const visible = (l: Lead) => !l.profile.archivedAt && reachable(l);
  /** Archived Leads (L10): only the archived ones the member reaches. */
  const archived = (l: Lead) => !!l.profile.archivedAt && reachable(l);
  /**
   * The Begin Online mock's leads, as the pipeline reads them when one is opened (the API keeps
   * both in one table). Kept apart from the list so the Leads page's counts stay as seeded.
   */
  const beginOnline = new Map<string, Lead>();
  let signature: MessageSignature = { html: null, updatedAt: null, logoUrl: mockLogo() };
  const uploads = new Map<string, CreateEmailImageUploadRequest>();
  let images = 0;
  const fromBeginOnline = (id: string): Lead | undefined => {
    const known = beginOnline.get(id);
    if (known) return known;
    const b = beginOnlineFixture(id);
    if (!b) return undefined;
    const l: Lead = {
      profile: {
        id: b.id,
        number: `LD-1${id.slice(-4)}`,
        firstName: b.firstName,
        lastName: b.lastName,
        businessName: null,
        email: b.email,
        phone: b.phone,
        avatarUrl: null,
        duplicates: { leads: [], clients: [] },
        followUps: [],
        source: 'BEGIN_ONLINE',
        sourceDetail: 'Begin Online',
        campaign: null,
        services: [{ id: b.service.id, name: b.service.name }],
        priority: 'WARM',
        stage: b.status,
        lastContact: null,
        nextAction: null,
        assignedTo: null,
        preferredContact: ['EMAIL'],
        tags: [],
        createdAt: b.createdAt,
        address: null,
        dateOfBirth: null,
        otherContacts: [],
        bestTimeToContact: null,
        recentActivity: [],
        upcomingAppointments: [],
        openTasks: [],
        client: null,
        beginOnline: true,
        archivedAt: null,
        version: 'v1',
      },
      notes: [],
      activity: [
        {
          id: uuid('0f00', 9000 + Number(id.slice(-4))),
          at: b.submittedAt,
          kind: 'FORM_SUBMITTED',
          label: `Begin Online form submitted: ${b.service.name}`,
          by: null,
        },
      ],
      tasks: [],
      appointments: [],
    };
    beginOnline.set(id, l);
    return l;
  };
  const find = (id: string) => {
    const l = s.leads.find((x) => x.profile.id === id) ?? fromBeginOnline(id);
    // A merged lead stays archived but opens, read only (R2 15), as the API.
    if (!l || !(visible(l) || (l.profile.mergedInto && reachable(l))))
      throw fail(404, 'NOT_FOUND', 'Not found');
    return l;
  };
  /** R2 15: pairs marked "Not a duplicate" (either order). */
  const dismissed = new Set<string>();
  const pairKey = (a: string, b: string) => [a, b].sort().join(':');
  const digits = (v: string | null) => {
    const d = (v ?? '').replace(/\D/g, '');
    return d.length >= 7 ? d.slice(-10) : null;
  };
  const ref = (l: Lead) => ({
    id: l.profile.id,
    name: `${l.profile.firstName} ${l.profile.lastName}`.trim(),
    number: l.profile.number,
  });
  /**
   * Lead scoring v1, as the API (packages/types score.ts): calls, meetings or appointments and
   * submitted forms on the lead's timeline in the last 30 days (a lead's reply is not recorded),
   * and the days since its newest timeline row.
   */
  const scoreOf = (l: Lead) => {
    const now = new Date();
    const since = leadScoreActivitySince(now).getTime();
    const recent = l.activity.filter((a) => new Date(a.at).getTime() >= since);
    const count = (...kinds: LeadActivity['kind'][]) =>
      recent.filter((a) => kinds.includes(a.kind)).length;
    const newest = Math.max(0, ...l.activity.map((a) => new Date(a.at).getTime()));
    const p = l.profile;
    return scoreLead({
      hasEmail: !!p.email,
      hasPhone: !!p.phone,
      services: p.services.length,
      source: p.source,
      status: p.stage,
      recent: {
        replies: 0,
        calls: count('CALL'),
        meetings: count('MEETING', 'APPOINTMENT_SCHEDULED'),
        forms: count('FORM_SUBMITTED'),
      },
      idleDays: idleDaysSince(newest ? new Date(newest) : p.createdAt, now),
    });
  };
  const view = (l: Lead): LeadProfile => ({
    ...copy({ ...l.profile, followUps: steps(l) }),
    score: scoreOf(l),
    sequences: copy(mockLeadSequenceRuns().get(l.profile.id) ?? []),
    // As the API: other open leads with this email or phone (warned and linked, never merged).
    duplicates: {
      leads: s.leads
        .filter(
          (x) =>
            x !== l &&
            visible(x) &&
            (x.profile.email.toLowerCase() === l.profile.email.toLowerCase() ||
              (!!l.profile.phone && x.profile.phone === l.profile.phone)),
        )
        .slice(0, 5)
        .map((x) => ({
          id: x.profile.id,
          name: `${x.profile.firstName} ${x.profile.lastName}`.trim(),
        })),
      clients: [],
    },
    recentActivity: copy(l.activity.slice(0, 5)),
    upcomingAppointments: copy(l.appointments),
    openTasks: copy(l.tasks.filter((t) => !t.done)),
  });
  const log = (l: Lead, kind: LeadActivity['kind'], label: string) => {
    l.activity.unshift({
      id: uuid('0f00', s.next++),
      at: new Date().toISOString(),
      kind,
      label,
      by: me,
    });
  };
  const bump = (l: Lead) => {
    l.profile.version = `v${Number(l.profile.version.slice(1)) + 1}`;
  };
  const steps = (l: Lead) => stepsOf(s, l);
  const sync = syncNext;
  const openStep = (l: Lead, followUpId: string) => {
    if (CLOSED.includes(l.profile.stage))
      throw fail(409, 'LEAD_CLOSED', 'A closed lead has no follow-up');
    const step = steps(l).find((f) => f.id === followUpId);
    if (!step) throw fail(404, 'NOT_FOUND', 'Not found');
    if (step.doneAt) throw fail(409, 'FOLLOW_UP_DONE', 'This follow-up is already done');
    return step;
  };
  const services_ = services();
  const recount = (from: number, to: number, pick: (l: Lead) => boolean) =>
    s.leads.filter(
      (l) =>
        visible(l) &&
        pick(l) &&
        Date.parse(l.profile.createdAt) >= from &&
        Date.parse(l.profile.createdAt) < to,
    ).length;

  return {
    list: async (query = {}) => {
      await mockDelay();
      const q = parseInput(LeadPipelineQuery, query);
      // As the API: every word of the search must match one of the fields.
      const words = (q.search?.toLowerCase() ?? '').split(/\s+/).filter(Boolean);
      const rows = s.leads
        .filter(q.archived ? archived : visible)
        .filter((l) => {
          const p = l.profile;
          const fields = [
            p.firstName,
            p.lastName,
            p.email,
            p.phone ?? '',
            p.source,
            p.sourceDetail ?? '',
            p.campaign?.name ?? '',
            ...l.notes.map((n) => n.text),
          ].map((t) => t.toLowerCase());
          if (!words.every((w) => fields.some((t) => t.includes(w)))) return false;
          if (q.source && p.source !== q.source) return false;
          if (q.serviceId && !p.services.some((x) => x.id === q.serviceId)) return false;
          if (q.stage && p.stage !== q.stage) return false;
          if (q.overdue && !p.nextAction?.overdue) return false;
          if (q.assignedUserId && p.assignedTo?.userId !== q.assignedUserId) return false;
          if (q.priority && p.priority !== q.priority) return false;
          if (q.campaignId && p.campaign?.id !== q.campaignId) return false;
          if (q.tag && !p.tags.includes(q.tag)) return false;
          if (q.from && p.createdAt.slice(0, 10) < q.from) return false;
          if (q.to && p.createdAt.slice(0, 10) > q.to) return false;
          return true;
        })
        .sort((a, b) => Date.parse(b.profile.createdAt) - Date.parse(a.profile.createdAt))
        .map(toRow);
      const start = (q.page - 1) * q.pageSize;
      return {
        items: copy(rows.slice(start, start + q.pageSize)),
        total: rows.length,
        page: q.page,
        pageSize: q.pageSize,
      };
    },
    summary: async () => {
      await mockDelay();
      const now = Date.now();
      const month = 30 * 24 * HOUR;
      const live = s.leads.filter(visible);
      const count = (pick: (l: Lead) => boolean) => ({
        value: live.filter(pick).length,
        previous: s.leads.length ? recount(now - 2 * month, now - month, pick) || null : null,
      });
      return {
        total: count(() => true),
        new: count((l) => l.profile.stage === 'SUBMITTED'),
        inFollowUp: count((l) => l.profile.stage === 'IN_FOLLOW_UP'),
        converted: count((l) => l.profile.stage === 'CONVERTED'),
        notQualified: count((l) => l.profile.stage === 'DECLINED'),
        overdueFollowUps: count((l) => l.profile.nextAction?.overdue === true),
      };
    },
    // Leads R2 18: the funnel and aging report, on the leads the member reaches.
    funnelReport: async (query) => {
      await mockDelay();
      return mockFunnelReport(
        s.leads.filter(reachable).map((l) => l.profile),
        query,
      );
    },
    funnelReportLeads: async (query) => {
      await mockDelay();
      return mockFunnelReportLeads(
        s.leads.filter(reachable).map((l) => l.profile),
        query,
      );
    },
    options: async () => {
      await mockDelay();
      // The firm's one tag list (mocks/tags.ts), with any a lead carries.
      const tags = mockResolveTags(
        [...mockFirmTags().map((t) => t.name), ...s.leads.flatMap((l) => l.profile.tags)],
        'OWNER',
      ).sort((a, b) => a.localeCompare(b));
      return {
        services: services_,
        staff: team(),
        campaigns: [
          { id: uuid('0c00', 0), name: 'Back Taxes Campaign' },
          { id: uuid('0c00', 1), name: 'Payroll Campaign' },
          { id: uuid('0c00', 2), name: 'Small Business Campaign' },
        ],
        tags: tags.length ? tags : ['Back Taxes'],
      };
    },

    create: async (body) => {
      await mockDelay();
      const input = parseInput(CreateLeadRequest, body);
      const dup =
        input.email === TAKEN ||
        s.leads.some(
          (l) =>
            l.profile.email === input.email || (input.phone && l.profile.phone === input.phone),
        );
      if (dup && !input.allowDuplicate)
        throw fail(
          409,
          'POSSIBLE_DUPLICATE',
          'A lead or client with this email or phone already exists',
        );
      const n = s.next++;
      const at = new Date().toISOString();
      const l: Lead = {
        profile: {
          id: uuid('0a00', n),
          number: `LD-${10020 + n}`,
          firstName: input.firstName,
          lastName: input.lastName,
          businessName: input.businessName ?? null,
          email: input.email,
          phone: input.phone ?? null,
          avatarUrl: null,
          duplicates: { leads: [], clients: [] },
          followUps: [
            ...(input.nextAction ? [input.nextAction] : []),
            ...(input.followUps ?? []),
          ].map((f, i) => ({
            id: uuid('0f0f', s.next * 20 + i),
            type: f.type,
            dueAt: f.dueAt,
            notes: f.notes ?? null,
            doneAt: null,
            outcome: null,
          })),
          source: input.source,
          sourceDetail: input.sourceDetail ?? null,
          campaign: null,
          services: services_.filter((x) => input.serviceIds.includes(x.id)),
          priority: input.priority,
          stage: input.stage,
          lastContact: null,
          nextAction: input.nextAction
            ? {
                type: input.nextAction.type,
                dueAt: input.nextAction.dueAt,
                notes: input.nextAction.notes ?? null,
                overdue: false,
              }
            : null,
          assignedTo:
            team().find((m) => m.userId === input.assignedUserId) ?? (role === 'STAFF' ? me : null),
          preferredContact: input.preferredContact,
          tags: [],
          createdAt: at,
          address: null,
          dateOfBirth: null,
          otherContacts: input.otherContacts.map((c) => ({ ...c, label: c.label ?? null })),
          bestTimeToContact: null,
          recentActivity: [],
          upcomingAppointments: [],
          openTasks: [],
          client: null,
          beginOnline: false,
          archivedAt: null,
          version: 'v1',
        },
        notes: [],
        activity: [],
        tasks: [],
        appointments: [],
      };
      // R2 19: the sequence previewed in Add New Lead, saved with the lead (a step with no owner
      // goes to the lead's owner), as the API does in one transaction.
      if (input.sequence) {
        const name = mockLeadSequenceNames().get(input.sequence.templateId);
        if (!name) throw fail(404, 'NOT_FOUND', 'Not found');
        const runId = uuid('0d10', n);
        input.sequence.steps.forEach((step, i) =>
          l.profile.followUps.push({
            id: uuid('0f10', n * 20 + i),
            type: step.actionType,
            dueAt: step.dueAt,
            notes: step.note ?? null,
            doneAt: null,
            outcome: null,
            sequence: name,
            mode: step.mode,
            assignedTo:
              [...team(), me].find(
                (m) => m.userId === (step.assignedUserId ?? l.profile.assignedTo?.userId),
              ) ?? null,
          }),
        );
        mockLeadSequenceRuns().set(l.profile.id, [
          {
            id: runId,
            templateId: input.sequence.templateId,
            name,
            appliedAt: at,
            stoppedAt: null,
            stopReason: null,
          },
        ]);
      }
      sync(l);
      log(l, 'CREATED', 'Lead created');
      s.leads.unshift(l);
      return view(l);
    },
    profile: async (id) => {
      await mockDelay();
      return view(find(id));
    },
    update: async (id, body) => {
      await mockDelay();
      const input = parseInput(UpdateLeadRequest, body);
      const l = find(id);
      if (input.version && input.version !== l.profile.version)
        throw fail(409, 'SAVE_CONFLICT', 'Someone saved this lead first');
      const p = l.profile;
      const {
        version: _v,
        serviceIds,
        assignedUserId,
        campaignId,
        stage,
        otherContacts,
        ...rest
      } = input;
      if (otherContacts)
        p.otherContacts = otherContacts.map((c) => ({ ...c, label: c.label ?? null }));
      // Tags as the API keeps them: the firm's name in any case, once, new ones Owner/Admin only.
      if (rest.tags) rest.tags = mockResolveTags(rest.tags, role);
      for (const [k, v] of Object.entries(rest)) if (v !== undefined) Object.assign(p, { [k]: v });
      if (serviceIds) p.services = services_.filter((x) => serviceIds.includes(x.id));
      if (assignedUserId !== undefined) {
        p.assignedTo = team().find((m) => m.userId === assignedUserId) ?? null;
        log(l, 'ASSIGNED', `Assigned to ${p.assignedTo?.name ?? 'nobody'}`);
      }
      if (campaignId !== undefined)
        p.campaign = campaignId ? { id: campaignId, name: 'Campaign' } : null;
      if (stage && stage !== p.stage) {
        if (p.stage === 'CONVERTED')
          throw fail(409, 'ALREADY_CONVERTED', 'This lead is already a client');
        p.stage = stage;
        log(l, 'STATUS_CHANGED', `Status changed to ${LEAD_STATUS_LABELS[stage]}`);
      }
      bump(l);
      return view(l);
    },
    // R2 15: possible duplicates among the open leads the member reaches, as the API.
    duplicates: async () => {
      await mockDelay();
      const open = s.leads.filter((l) => visible(l) && l.profile.stage !== 'CONVERTED');
      const items: LeadDuplicatePair[] = [];
      for (let i = 0; i < open.length; i++) {
        for (let j = i + 1; j < open.length; j++) {
          const [x, y] = [open[i]!.profile, open[j]!.profile];
          const reasons: LeadDuplicatePair['reasons'] = [];
          if (x.email.toLowerCase() === y.email.toLowerCase()) reasons.push('EMAIL');
          if (digits(x.phone) && digits(x.phone) === digits(y.phone)) reasons.push('PHONE');
          if (
            `${x.firstName} ${x.lastName}`.toLowerCase() ===
            `${y.firstName} ${y.lastName}`.toLowerCase()
          )
            reasons.push('NAME');
          if (reasons.length && !dismissed.has(pairKey(x.id, y.id)))
            items.push({ leads: [toRow(open[i]!), toRow(open[j]!)], reasons });
        }
      }
      return { items: items.slice(0, 100) };
    },
    dismissDuplicate: async (body) => {
      await mockDelay();
      const { leadId, otherLeadId } = parseInput(DismissLeadDuplicateRequest, body);
      if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'Only an Owner or Admin can do this');
      find(leadId);
      find(otherLeadId);
      dismissed.add(pairKey(leadId, otherLeadId));
      return { ok: true as const };
    },
    merge: async (id, body) => {
      await mockDelay();
      const input = parseInput(MergeLeadsRequest, body);
      if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'Only an Owner or Admin can merge leads');
      const kept = find(id);
      const merged = find(input.mergeLeadId);
      for (const l of [kept, merged])
        if (l.profile.archivedAt || l.profile.stage === 'CONVERTED')
          throw fail(409, 'MERGE_NOT_ALLOWED', 'This lead cannot be merged');
      const k = kept.profile;
      const m = merged.profile;
      const take = input.take as Partial<Record<string, string>>;
      const from = (f: string) => take[f] === 'MERGED';
      if (from('name')) Object.assign(k, { firstName: m.firstName, lastName: m.lastName });
      if (from('businessName')) k.businessName = m.businessName;
      if (from('email')) k.email = m.email;
      if (from('phone')) k.phone = m.phone;
      if (from('address')) k.address = m.address;
      if (from('dateOfBirth')) k.dateOfBirth = m.dateOfBirth;
      if (from('source')) Object.assign(k, { source: m.source, sourceDetail: m.sourceDetail });
      if (from('priority')) k.priority = m.priority;
      if (from('owner')) k.assignedTo = m.assignedTo;
      k.tags = [...new Set([...k.tags, ...m.tags])];
      k.services = [
        ...k.services,
        ...m.services.filter((x) => !k.services.some((y) => y.id === x.id)),
      ];
      const now = new Date().toISOString();
      m.archivedAt = now;
      m.mergedInto = ref(kept);
      k.mergedFrom = [...(k.mergedFrom ?? []), ref(merged)];
      log(kept, 'STATUS_CHANGED', `Merged from ${m.number}`);
      log(merged, 'STATUS_CHANGED', `Merged into ${k.number}`);
      bump(kept);
      return view(kept);
    },
    bulk: async (body) => {
      await mockDelay();
      const input = parseInput(LeadBulkRequest, body);
      // Delete (the archive) and Restore: Firm Admin only, as the API (L11).
      if ((input.action === 'ARCHIVE' || input.action === 'RESTORE') && role === 'STAFF')
        throw fail(403, 'FORBIDDEN', 'Only an Owner or Admin can delete or restore leads');
      let changed = 0;
      for (const id of input.ids) {
        const l = s.leads.find((x) => x.profile.id === id);
        // Restore takes archived leads; every other action open ones.
        const inView = input.action === 'RESTORE' ? archived : visible;
        if (!l || !inView(l) || (input.action !== 'TAGS' && l.profile.stage === 'CONVERTED'))
          continue;
        if (input.action === 'ASSIGN')
          l.profile.assignedTo = team().find((m) => m.userId === input.assignedUserId) ?? null;
        if (input.action === 'STAGE') l.profile.stage = input.stage;
        if (input.action === 'CAMPAIGN')
          l.profile.campaign = { id: input.campaignId, name: 'Campaign' };
        if (input.action === 'TAGS')
          l.profile.tags = mockResolveTags([...l.profile.tags, ...input.add], role);
        if (input.action === 'ARCHIVE') l.profile.archivedAt = new Date().toISOString();
        if (input.action === 'RESTORE') l.profile.archivedAt = null;
        bump(l);
        changed += 1;
      }
      return { changed, skipped: input.ids.length - changed };
    },
    message: async (body) => {
      await mockDelay();
      const input = parseInput(LeadMessageRequest, body);
      let changed = 0;
      for (const id of input.ids) {
        const l = s.leads.find((x) => x.profile.id === id);
        if (!l || !visible(l) || (input.channel === 'SMS' && !l.profile.phone)) continue;
        log(
          l,
          input.channel === 'EMAIL' ? 'EMAIL_SENT' : 'SMS_SENT',
          input.channel === 'EMAIL' ? `Email sent: ${input.subject ?? 'Message'}` : 'SMS sent',
        );
        l.profile.lastContact = { at: new Date().toISOString(), channel: input.channel };
        changed += 1;
      }
      return { changed, skipped: input.ids.length - changed };
    },

    signature: async () => {
      await mockDelay();
      return { ...signature };
    },
    saveSignature: async (body) => {
      await mockDelay();
      // As the API's cleaner: only the firm's own images stay (its logo, or an email image uploaded
      // from any area: Leads, Communications or Templates; in mock mode their placeholder
      // pictures), any other image is dropped, and a signature with nothing left to show is refused.
      const html = parseInput(SaveMessageSignatureRequest, body).html.replace(
        /<img\b[^>]*>/gi,
        (tag) => {
          const src = /\ssrc="([^"]*)"/i.exec(tag)?.[1]?.replace(/&amp;/g, '&') ?? '';
          return src.startsWith('data:image/svg+xml,') ? tag : '';
        },
      );
      const text = html.replace(/<[^>]*>|&nbsp;|\s/gi, '');
      if (!text && !/<img\b/i.test(html))
        throw fail(400, 'SIGNATURE_EMPTY', 'Write a signature first');
      if (html.length > EMAIL_SIGNATURE_MAX)
        throw fail(400, 'SIGNATURE_TOO_LONG', 'Shorten the signature to save it');
      signature = { ...signature, html, updatedAt: new Date().toISOString() };
      return { ...signature };
    },
    createEmailImageUpload: async (body) => {
      await mockDelay();
      const input = parseInput(CreateEmailImageUploadRequest, body);
      images += 1;
      uploads.set(`mock-email-image-${images}`, input);
      return {
        uploadToken: `mock-email-image-${images}`,
        url: `mock:upload/email-image-${images}`,
        method: 'PUT',
        headers: { 'content-type': input.contentType },
        expiresAt: new Date(Date.now() + 4 * 60_000).toISOString(),
      };
    },
    confirmEmailImageUpload: async (body) => {
      await mockDelay();
      const { uploadToken } = parseInput(ConfirmEmailImageUploadRequest, body);
      const pending = uploads.get(uploadToken);
      if (!pending) throw fail(410, 'UPLOAD_EXPIRED', 'Upload the image again');
      uploads.delete(uploadToken);
      return {
        id: `00000000-0000-4000-8000-${String(images).padStart(12, '0')}`,
        url: mockPicture(),
        contentType: pending.contentType,
        sizeBytes: pending.sizeBytes,
      };
    },

    setFollowUp: async (id, body) => {
      await mockDelay();
      const input = parseInput(SetFollowUpRequest, body);
      const l = find(id);
      const next = steps(l)
        .filter((f) => !f.doneAt)
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
      if (next)
        Object.assign(next, { type: input.type, dueAt: input.dueAt, notes: input.notes ?? null });
      else
        l.profile.followUps.push({
          id: uuid('0f0f', s.next++),
          type: input.type,
          dueAt: input.dueAt,
          notes: input.notes ?? null,
          doneAt: null,
          outcome: null,
        });
      sync(l);
      log(l, 'FOLLOW_UP', 'Follow-up scheduled');
      bump(l);
      return view(l);
    },
    completeFollowUp: async (id, body = {}) => {
      await mockDelay();
      const input = parseInput(CompleteFollowUpRequest, body);
      const l = find(id);
      log(l, 'FOLLOW_UP', `Follow-up completed${input.outcome ? `: ${input.outcome}` : ''}`);
      l.profile.lastContact = { at: new Date().toISOString(), channel: 'OTHER' };
      const next = steps(l)
        .filter((f) => !f.doneAt)
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
      if (!next) throw fail(409, 'NO_FOLLOW_UP', 'This lead has no follow-up to complete');
      Object.assign(next, { doneAt: new Date().toISOString(), outcome: input.outcome ?? null });
      if (input.next)
        l.profile.followUps.push({
          id: uuid('0f0f', s.next++),
          type: input.next.type,
          dueAt: input.next.dueAt,
          notes: input.next.notes ?? null,
          doneAt: null,
          outcome: null,
        });
      sync(l);
      bump(l);
      return view(l);
    },
    addFollowUp: async (id, body) => {
      await mockDelay();
      const input = parseInput(AddLeadFollowUpRequest, body);
      const l = find(id);
      if (CLOSED.includes(l.profile.stage))
        throw fail(409, 'LEAD_CLOSED', 'A closed lead has no follow-up');
      steps(l).push({
        id: uuid('0f0f', s.next++),
        type: input.type,
        dueAt: input.dueAt,
        notes: input.notes ?? null,
        doneAt: null,
        outcome: null,
      });
      sync(l);
      log(l, 'FOLLOW_UP', 'Follow-up scheduled');
      bump(l);
      return view(l);
    },
    updateFollowUp: async (id, followUpId, body) => {
      await mockDelay();
      const input = parseInput(UpdateLeadFollowUpRequest, body);
      const l = find(id);
      const step = openStep(l, followUpId);
      if (input.type !== undefined) step.type = input.type;
      if (input.dueAt !== undefined) step.dueAt = input.dueAt;
      if (input.notes !== undefined) step.notes = input.notes ?? null;
      sync(l);
      bump(l);
      return view(l);
    },
    removeFollowUp: async (id, followUpId) => {
      await mockDelay();
      const l = find(id);
      openStep(l, followUpId);
      l.profile.followUps = l.profile.followUps.filter((f) => f.id !== followUpId);
      sync(l);
      bump(l);
      return view(l);
    },
    completeFollowUpStep: async (id, followUpId, body = {}) => {
      await mockDelay();
      const input = parseInput(CompleteLeadFollowUpRequest, body);
      const l = find(id);
      const step = openStep(l, followUpId);
      step.doneAt = new Date().toISOString();
      step.outcome = input.outcome ?? null;
      log(l, 'FOLLOW_UP', `Follow-up completed${input.outcome ? `: ${input.outcome}` : ''}`);
      sync(l);
      bump(l);
      return view(l);
    },
    activity: async (id, query = {}) => {
      await mockDelay();
      const q = parseInput(LeadActivityQuery, query);
      const items = find(id).activity.filter(
        (a) => q.kind === 'all' || ['CALL', 'EMAIL_SENT', 'SMS_SENT'].includes(a.kind),
      );
      return { items: copy(items.slice(0, q.limit)), nextCursor: null };
    },
    logActivity: async (id, body) => {
      await mockDelay();
      const input = parseInput(LogLeadActivityRequest, body);
      const l = find(id);
      log(l, input.kind, input.summary);
      const channel = { CALL: 'CALL', EMAIL_SENT: 'EMAIL', SMS_SENT: 'SMS' } as const;
      if (input.kind === 'CALL' || input.kind === 'EMAIL_SENT' || input.kind === 'SMS_SENT') {
        l.profile.lastContact = {
          at: input.at ?? new Date().toISOString(),
          channel: channel[input.kind],
        };
      }
      return copy(l.activity[0] as LeadActivity);
    },
    notes: async (id) => {
      await mockDelay();
      return copy(find(id).notes);
    },
    addNote: async (id, body) => {
      await mockDelay();
      const { text } = parseInput(AddLeadNoteRequest, body);
      const l = find(id);
      const note: LeadNote = {
        id: uuid('0e10', s.next++),
        text,
        by: me,
        at: new Date().toISOString(),
      };
      l.notes.unshift(note);
      log(l, 'NOTE', 'Note added');
      return copy(note);
    },
    tasks: async (id) => {
      await mockDelay();
      return copy(find(id).tasks);
    },
    // R2 2: the lead's own tasks, as the API (open first by due date; Staff assign themselves).
    createTask: async (id, body) => {
      await mockDelay();
      const input = parseInput(CreateLeadTaskRequest, body);
      const l = find(id);
      const assignee =
        input.assignedUserId === undefined
          ? me
          : (team().find((m) => m.userId === input.assignedUserId) ?? null);
      const task = {
        id: uuid('0e0e', s.next++),
        title: input.title,
        dueOn: input.dueOn,
        priority: input.priority,
        done: false,
        assignedTo: assignee,
      };
      l.tasks.push(task);
      l.tasks.sort(
        (a, b) => Number(a.done) - Number(b.done) || (a.dueOn ?? '').localeCompare(b.dueOn ?? ''),
      );
      return copy(task);
    },
    updateTask: async (id, taskId, body) => {
      await mockDelay();
      const { done } = parseInput(UpdateLeadTaskRequest, body);
      const task = find(id).tasks.find((t) => t.id === taskId);
      if (!task) throw fail(404, 'NOT_FOUND', 'Not found');
      task.done = done;
      return copy(task);
    },
    appointments: async (id) => {
      await mockDelay();
      return copy(find(id).appointments);
    },
    // R2 4: a file staff add to an open lead (the mock sends nothing; confirm adds it CLEAN).
    createFile: async (id, body) => {
      await mockDelay();
      const facts = parseInput(CreateLeadFileRequest, body);
      const l = find(id);
      if (l.profile.stage === 'CONVERTED')
        throw fail(409, 'LEAD_CLOSED', 'Files can be added to an open lead only');
      const token = `mock-lead-file:${id}:${s.next++}:${facts.fileName}`;
      return mockUploadTicket({
        uploadToken: token,
        url: `mock:lead-file/${s.next}`,
        sizeBytes: facts.sizeBytes,
        headers: { 'Content-Type': facts.contentType },
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      });
    },
    confirmFile: async (id, body) => {
      await mockDelay();
      const { uploadToken } = parseInput(ConfirmUploadRequest, body);
      const l = find(id);
      const [, lead, , fileName] = uploadToken.split(':');
      if (lead !== id || !fileName) throw fail(410, 'UPLOAD_EXPIRED', 'This upload has expired');
      const file: LeadDocument = {
        id: uuid('0b40', s.next++),
        fileName,
        uploadedAt: new Date().toISOString(),
        scanStatus: 'CLEAN',
        addedBy: me,
      };
      (l.files ??= []).push(file);
      log(l, 'NOTE', `Document added: ${fileName}`);
      return copy(file);
    },
    removeFile: async (id, fileId) => {
      await mockDelay();
      const l = find(id);
      const before = l.files?.length ?? 0;
      l.files = (l.files ?? []).filter((f) => f.id !== fileId);
      if (l.files.length === before) throw fail(404, 'NOT_FOUND', 'Not found');
      return { ok: true as const };
    },
    documentsAndForms: async (id) => {
      await mockDelay();
      const l = find(id);
      const added = copy(l.files ?? []);
      return l.profile.beginOnline
        ? {
            documents: [
              {
                id: uuid('0b20', 1),
                fileName: 'W-2_2025.pdf',
                uploadedAt: l.profile.createdAt,
                scanStatus: 'CLEAN',
                addedBy: null,
              },
              ...added,
            ],
            forms: [
              {
                id: uuid('0b30', 1),
                name: 'Personal Tax Intake Form',
                status: 'SUBMITTED',
                sentAt: l.profile.createdAt,
              },
            ],
          }
        : { documents: added, forms: [] };
    },

    convertToClient: async (id, body) => {
      await mockDelay();
      const input = parseInput(ConvertLeadToClientRequest, body);
      const again = s.converted.get(input.idempotencyKey);
      const l = find(id);
      if (again) {
        return {
          clientId: again,
          engagementIds: input.serviceIds.map((_, i) => uuid('1e00', i)),
          inviteSent: input.sendPortalInvite,
          carried: {
            campaigns: 0,
            notes: 0,
            communications: 0,
            appointments: 0,
            tasks: 0,
            documents: 0,
            intakeForms: 0,
          },
        };
      }
      if (l.profile.stage === 'CONVERTED')
        throw fail(409, 'ALREADY_CONVERTED', 'This lead is already a client');
      if (input.email === TAKEN && !input.clientId)
        throw fail(409, 'DUPLICATE_EMAIL', 'A client with this email already exists');
      const clientId = input.clientId ?? uuid('1c00', s.next++);
      l.profile.stage = 'CONVERTED';
      l.profile.client = { id: clientId, name: input.fullName };
      l.profile.nextAction = null;
      log(l, 'CONVERTED', 'Converted to client');
      bump(l);
      s.converted.set(input.idempotencyKey, clientId);
      if (input.sendPortalInvite && !input.clientId) mockSendPortalInvitation(clientId);
      const c = input.carryOver;
      const carried = {
        campaigns: c.communications && l.profile.campaign ? 1 : 0,
        notes: c.notes ? l.notes.length : 0,
        communications: c.communications
          ? l.activity.filter((a) => ['CALL', 'EMAIL_SENT', 'SMS_SENT'].includes(a.kind)).length
          : 0,
        appointments: c.appointments ? l.appointments.length : 0,
        tasks: c.tasks ? l.tasks.length : 0,
        documents: c.documents && l.profile.beginOnline ? 1 : 0,
        intakeForms: c.intakeForms && l.profile.beginOnline ? 1 : 0,
      };
      // Red-N2: as the API, the follow-ups stay on the lead (a client has none).
      const receipt = conversionReceipt({
        carry: c,
        newClient: !input.clientId,
        counts: {
          ...carried,
          tags: c.tags ? l.profile.tags.length : 0,
          followUps: l.profile.followUps.filter((f) => !f.doneAt).length,
        },
      });
      receipts.set(id, {
        leadId: id,
        leadName: `${l.profile.firstName} ${l.profile.lastName}`.trim(),
        leadNumber: l.profile.number,
        clientId,
        clientName: input.fullName,
        clientNumber: `CL-${1000 + s.next}`,
        convertedAt: new Date().toISOString(),
        items: receipt,
      });
      return {
        clientId,
        engagementIds: input.serviceIds.map((_, i) => uuid('1e00', s.next + i)),
        inviteSent: input.sendPortalInvite,
        carried,
        receipt,
      };
    },
    conversion: async (id) => {
      await mockDelay();
      const l = find(id);
      const r = receipts.get(id);
      if (!reachable(l) || l.profile.stage !== 'CONVERTED' || !l.profile.client)
        throw fail(404, 'NOT_FOUND', 'Not found');
      // A lead seeded as converted: its receipt rebuilt from nothing counted, as the API does.
      return structuredClone(
        r ?? {
          leadId: id,
          leadName: `${l.profile.firstName} ${l.profile.lastName}`.trim(),
          leadNumber: l.profile.number,
          clientId: l.profile.client.id,
          clientName: l.profile.client.name,
          clientNumber: 'CL-1001',
          convertedAt: l.profile.createdAt,
          items: conversionReceipt({
            carry: null,
            newClient: null,
            counts: {
              campaigns: 0,
              notes: 0,
              communications: 0,
              appointments: 0,
              tasks: 0,
              documents: 0,
              intakeForms: 0,
              tags: null,
              followUps: null,
            },
          }),
        },
      );
    },
    // As the API: each lead from its own record, or skipped with the reason.
    async bulkConvert(body) {
      await mockDelay();
      const input = parseInput(BulkConvertLeadsRequest, body);
      const converted: { leadId: string; name: string; clientId: string }[] = [];
      const skipped: { leadId: string; name: string; reason: string }[] = [];
      for (const leadId of [...new Set(input.ids)]) {
        const l = s.leads.find((x) => x.profile.id === leadId);
        if (!l || !visible(l)) {
          skipped.push({ leadId, name: '', reason: 'Not found, archived, or not one of yours' });
          continue;
        }
        const p = l.profile;
        const name = `${p.firstName} ${p.lastName}`.trim();
        const reason = !p.phone
          ? 'No phone number: convert it on its own'
          : !p.services.length
            ? 'No service of interest: convert it on its own'
            : p.stage === 'CONVERTED'
              ? 'Already a client'
              : p.email === TAKEN
                ? 'A client already has this email: convert it on its own to choose that client'
                : null;
        if (reason) {
          skipped.push({ leadId, name, reason });
          continue;
        }
        const done = await this.convertToClient(leadId, {
          // One key per lead, the same on a retry of the same bulk.
          idempotencyKey: `${input.idempotencyKey.slice(0, 24)}${leadId.slice(24)}`,
          accountType: p.businessName ? 'BUSINESS' : 'INDIVIDUAL',
          fullName: name,
          businessName: p.businessName,
          email: p.email,
          phone: p.phone!,
          serviceIds: p.services.map((x) => x.id),
          primaryStaffUserId: input.primaryStaffUserId ?? p.assignedTo?.userId ?? me.userId,
          sendPortalInvite: input.sendPortalInvite,
        });
        converted.push({ leadId, name, clientId: done.clientId });
      }
      return { converted, skipped };
    },
  };
}
