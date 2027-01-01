import {
  AdminGrowthQuery,
  type AdminRef,
  AdminSearchQuery,
  ApiRequestError,
  CreateApplicationResponseUploadRequest,
  OpenApplicationResponseRequest,
  SendApplicationResponseCodeRequest,
  SubmitApplicationResponseRequest,
  VerifyApplicationResponseCodeRequest,
  ApproveFirmApplicationRequest,
  AssignFirmReviewerRequest,
  type BusinessSummary,
  DeclineFirmApplicationRequest,
  type FirmAccountEvent,
  FirmAccountActionRequest,
  type FirmApplicationCheck,
  type FirmApplicationEvent,
  FirmApplicationId,
  FirmApplicationRecord,
  type FirmApplicationsClient,
  FirmId,
  type FirmListItem,
  type FirmRecord,
  FirmUsersUsage,
  FirmUsersUsageQuery,
  ListFirmApplicationsQuery,
  ListFirmsQuery,
  parseInput,
  RequestFirmInfoRequest,
  RequestFirmInformationRequest,
  RESERVED_FIRM_SLUGS,
  SaveFirmNotesRequest,
  SubmitFirmApplicationRequest,
  websiteHost,
} from '@firmivra/types';
import { bucketOf, easternToday, growthBuckets } from '../lib/growth-ranges';
import { mockDelay, mockedEmpty } from '../lib/mock';
import { adminSubscriptions } from './admin-subscriptions';
import { adminSupport } from './admin-support';
import { mockBusiness } from './me';

/**
 * Mock data for `api.firmApplications` (R4): the apply form, the Super Admin's applications, firms
 * and dashboard. Synthetic data only. Inputs are checked with the same schemas, in the same order
 * (400, then 404, then 409), and the API's error codes are returned, so a screen built on it works
 * unchanged against the real API. Nothing is built until the first call.
 */
// The mock Super Admin, the same person that mocks/admin-auth.ts signs in: keep these the same.
const ADMIN: AdminRef = { userId: '0199b6a2-0000-7000-8000-0000000000a1', name: 'Morgan Admin' };
const uuid = (prefix: string, n: number) =>
  `${prefix}-0000-7000-8000-${String(n).padStart(12, '0')}`;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const DAY = 24;
const WEEK_MS = 7 * 86_400_000;

type Row = FirmApplicationRecord;
type Fixture = Partial<Omit<Row, 'business'>> & {
  n: number;
  name: string;
  contact: string;
  email: string;
  hours: number;
  business?: Partial<NonNullable<Row['business']>>;
};

/** One application; `history` lists what happened after it was submitted, newest first. */
const fixture = ({ n, name, contact, email, hours, business, history = [], ...data }: Fixture) =>
  // Parsed, so a fixture that breaks the contract fails on first use.
  FirmApplicationRecord.parse({
    id: uuid('0199b6a2', n),
    status: 'PENDING_REVIEW',
    submittedAt: hoursAgo(hours),
    legalName: name,
    dbaName: business?.dbaName ?? null,
    contactName: contact,
    contactEmail: email,
    contactPhone: `+1404555010${n}`,
    formReadable: true,
    business: {
      practiceType: 'TAX_ACCOUNTING',
      legalName: name,
      dbaName: null,
      entityType: 'LLC',
      einLast4: `00${String(n).padStart(2, '0')}`,
      email: null,
      phone: null,
      website: null,
      address: {
        line1: `${n} Example Way`,
        line2: null,
        city: 'Atlanta',
        state: 'GA',
        postalCode: '30301',
      },
      services: ['TAX_PREPARATION', 'BOOKKEEPING'],
      ...business,
    },
    primaryAdmin: {
      fullName: contact,
      email,
      phone: `+1404555010${n}`,
      title: 'Owner',
      preferredContact: 'EMAIL',
      alternatePhone: null,
    },
    account: {
      requestedPlan: 'PROFESSIONAL',
      teamSize: 3,
      clientVolume: 'FROM_250',
      heardFrom: 'Referral',
      requestedStartDate: null,
      additionalInfo: null,
    },
    credentials: [{ type: 'PTIN', number: `P0000000${n}`, issuedBy: 'IRS' }],
    documents: [],
    checks: [],
    internalNotes: null,
    decision: null,
    suggestedSlug: null,
    firm: null,
    ownerInvite: null,
    // Filled in by the mock's view(), as the API derives them.
    assignedReviewer: null,
    lastActivity: { at: hoursAgo(hours), event: 'SUBMITTED' },
    requestState: { state: 'NONE', at: null },
    requests: [],
    can: {
      requestInfo: false,
      approve: false,
      decline: false,
      assign: false,
      resendOwnerInvite: false,
    },
    ...data,
    history: [...history, { type: 'SUBMITTED', at: hoursAgo(hours), by: null, message: null }],
  });

/**
 * An application whose stored form the API could not read (an older or hand-edited one): only the
 * table's own columns come back.
 */
const unreadable = (row: Row) =>
  FirmApplicationRecord.parse({
    ...row,
    formReadable: false,
    business: null,
    primaryAdmin: null,
    account: null,
    credentials: [],
  });

const done = (
  type: FirmApplicationEvent['type'],
  hours: number,
  message: string | null = null,
) => ({
  type,
  at: hoursAgo(hours),
  // As the API: the system invites the owner and the owner activates, so neither has a `by`.
  by: type === 'FIRM_ACTIVATED' || type === 'OWNER_INVITED' ? null : ADMIN,
  message,
});
const firm = (n: number, name: string, slug: string, status: BusinessSummary['status']) => ({
  id: uuid('0199b6a3', n),
  slug,
  name,
  status,
});

let fixtures: readonly Row[] | undefined;

/**
 * Four pending applications (one waiting for information, one repeating a declined one, one whose
 * form the API could not read), three approved (a firm in setup, an active firm, and a firm in
 * setup whose application's form could not be read) and one declined.
 */
export function firmApplicationFixtures(): readonly Row[] {
  const reason = 'Not an accounting or tax practice.';
  fixtures ??= [
    fixture({
      n: 1,
      name: 'Sample Tax Partners LLC',
      contact: 'Jordan Sample',
      email: 'jordan@sample-tax.example.test',
      hours: 2 * DAY,
      business: { website: 'https://sample-tax.example.test' },
    }),
    fixture({
      n: 2,
      name: 'Example Books & Payroll',
      contact: 'Casey Example',
      email: 'casey.example@mail.example.test',
      hours: 3 * DAY,
      business: {
        practiceType: 'BOOKKEEPING',
        entityType: 'SOLE_PROPRIETOR',
        einLast4: null,
        website: 'https://example-books.example.test',
        services: ['BOOKKEEPING', 'PAYROLL'],
      },
      internalNotes: 'Asked for the PTIN by email; waiting for the reply.',
      status: 'INFO_REQUESTED',
      requests: [
        {
          id: uuid('0199b6a4', 2),
          reason: 'Please send your PTIN.',
          requestedBy: ADMIN,
          requestedAt: hoursAgo(DAY),
          expiresAt: hoursAgo(DAY - 14 * DAY),
          status: 'OPEN',
          closedAt: null,
          responses: [],
        },
      ],
      history: [done('INFO_REQUESTED', DAY, 'Please send your PTIN.')],
    }),
    // In Review, assigned, with an answered request: a text and two files (one still being checked).
    fixture({
      n: 9,
      name: 'Sample Summit CPA Group',
      contact: 'Morgan Sample',
      email: 'morgan@sample-summit.example.test',
      hours: 6 * DAY,
      status: 'IN_REVIEW',
      assignedReviewer: ADMIN,
      requests: [
        {
          id: uuid('0199b6a4', 9),
          reason: 'Please send a copy of your firm license.',
          requestedBy: ADMIN,
          requestedAt: hoursAgo(4 * DAY),
          expiresAt: hoursAgo(4 * DAY - 14 * DAY),
          status: 'RESPONDED',
          closedAt: hoursAgo(2 * DAY),
          responses: [
            {
              id: uuid('0199b6a5', 9),
              text: 'Attached is our license and the signed letter.',
              submittedAt: hoursAgo(2 * DAY),
              files: [
                {
                  id: uuid('0199b6a6', 1),
                  fileName: 'firm-license.pdf',
                  contentType: 'application/pdf',
                  sizeBytes: 182_000,
                  scanStatus: 'CLEAN',
                },
                {
                  id: uuid('0199b6a6', 2),
                  fileName: 'signed-letter.png',
                  contentType: 'image/png',
                  sizeBytes: 640_000,
                  scanStatus: 'PENDING',
                },
              ],
            },
          ],
        },
      ],
      history: [
        { ...done('RESPONSE_RECEIVED', 2 * DAY), by: null },
        done('INFO_REQUESTED', 4 * DAY, 'Please send a copy of your firm license.'),
        done('REVIEWER_ASSIGNED', 5 * DAY, ADMIN.name),
        done('REVIEW_STARTED', 5 * DAY),
      ],
    }),
    fixture({
      n: 3,
      name: 'Sample Ledger Advisors',
      contact: 'Riley Test',
      email: 'riley@sample-ledger.example.test',
      hours: 5,
      business: { einLast4: '0006' },
    }),
    fixture({
      n: 4,
      name: 'Sample Riverside Tax Co',
      contact: 'Avery Demo',
      email: 'avery@sample-riverside.example.test',
      hours: 4 * DAY,
      status: 'APPROVED',
      decision: { by: ADMIN, at: hoursAgo(3), reason: null },
      firm: firm(4, 'Sample Riverside Tax Co', 'sample-riverside-tax', 'PENDING_SETUP'),
      ownerInvite: { status: 'SENT', expiresAt: hoursAgo(3 - 7 * DAY) },
      history: [done('OWNER_INVITED', 3), done('APPROVED', 3)],
    }),
    fixture({
      n: 5,
      name: 'Example Northside Accounting LLC',
      contact: 'Taylor Placeholder',
      email: 'taylor@example-northside.example.test',
      hours: 9 * DAY,
      status: 'APPROVED',
      decision: { by: ADMIN, at: hoursAgo(8 * DAY), reason: null },
      firm: firm(5, 'Example Northside Accounting LLC', 'example-northside', 'ACTIVE'),
      ownerInvite: { status: 'ACCEPTED', expiresAt: hoursAgo(DAY) },
      history: [
        done('FIRM_ACTIVATED', 7 * DAY),
        done('OWNER_INVITED', 8 * DAY),
        done('APPROVED', 8 * DAY),
      ],
    }),
    fixture({
      n: 6,
      name: 'Sample Ledger Advisors',
      contact: 'Riley Test',
      email: 'riley@sample-ledger.example.test',
      hours: 6 * DAY,
      status: 'DECLINED',
      decision: { by: ADMIN, at: hoursAgo(4), reason },
      history: [done('DECLINED', 4, reason)],
    }),
    // Like an older application: no phone of its own either.
    unreadable(
      fixture({
        n: 7,
        name: 'Sample Harbor Tax Services',
        contact: 'Drew Sample',
        email: 'drew@sample-harbor.example.test',
        hours: DAY,
        contactPhone: null,
      }),
    ),
    // Like LVP's seeded application: approved, and its form can't be read. Its firm is still in
    // setup, so the firms list has neither its owner nor its plan, and the activation link expired.
    unreadable(
      fixture({
        n: 8,
        id: '00000000-0000-4005-8000-000000000008',
        name: 'Sample Older Tax Group',
        contact: 'Quinn Sample',
        email: 'quinn@sample-older.example.test',
        hours: 20 * DAY,
        contactPhone: null,
        status: 'APPROVED',
        decision: { by: ADMIN, at: hoursAgo(10 * DAY), reason: null },
        firm: firm(8, 'Sample Older Tax Group', 'sample-older-tax', 'PENDING_SETUP'),
        ownerInvite: { status: 'SENT', expiresAt: hoursAgo(3 * DAY) },
        history: [done('OWNER_INVITED', 10 * DAY), done('APPROVED', 10 * DAY)],
      }),
    ),
  ];
  return fixtures;
}

/** A firm in the mock: from an approved application, or created without one (like the beta firm). */
interface MockFirm {
  firm: BusinessSummary;
  createdAt: string;
  applicationId: string | null;
  owner: FirmListItem['owner'];
  /** SA-FRM-F03, F04, Y10: when setup finished and when it closed; its account actions, newest first. */
  activatedAt?: string | null;
  closedAt?: string | null;
  actions?: FirmAccountEvent[];
}

const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const easternMonth = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date(iso));
const page = <T>(items: T[], q: { page: number; pageSize: number }) => ({
  items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
  total: items.length,
  page: q.page,
  pageSize: q.pageSize,
});
const matches = (search: string | undefined, ...values: (string | null | undefined)[]) =>
  !search || values.some((v) => v?.toLowerCase().includes(search.toLowerCase()));
const check = (
  key: FirmApplicationCheck['key'],
  other: Row | undefined,
  what: string,
  pass: string,
) =>
  other
    ? {
        key,
        result: 'WARN' as const,
        note: `Same ${what} as ${other.legalName} (${other.status.toLowerCase().replace('_', ' ')})`,
      }
    : { key, result: 'PASS' as const, note: pass };

/** Free email services: the API's list (FREE_MAIL_DOMAINS in apps/api/src/firm-applications). */
const FREE_MAIL_DOMAINS = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'yandex.com',
  'zoho.com',
];

/** The API's EMAIL_DOMAIN check: free mail is a WARN, then the email's domain against the website. */
const emailDomainCheck = (email: string, website: string | null): FirmApplicationCheck => {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (FREE_MAIL_DOMAINS.includes(domain)) {
    return { key: 'EMAIL_DOMAIN', result: 'WARN', note: 'A free email address' };
  }
  const site = website?.trim();
  if (!site) return { key: 'EMAIL_DOMAIN', result: 'SKIPPED', note: 'No website to compare with' };
  const host = websiteHost(site)?.replace(/^www\./, '');
  if (!host) {
    return { key: 'EMAIL_DOMAIN', result: 'SKIPPED', note: "The website isn't a valid address" };
  }
  return domain && (host === domain || host.endsWith(`.${domain}`))
    ? { key: 'EMAIL_DOMAIN', result: 'PASS', note: 'The email domain matches the website' }
    : { key: 'EMAIL_DOMAIN', result: 'WARN', note: "The email domain doesn't match the website" };
};

/** An in-memory `api.firmApplications`. The Super Admin acting is Morgan Admin. */
/**
 * The applicant's link in mock mode (SA-APP-F04): `/apply/respond#token=` this token opens the
 * mock's one open request; every other token is 410 LINK_EXPIRED, as in the API. The code is
 * always 000000 (as locally).
 */
export const MOCK_RESPONSE_TOKEN = 'mockResponseToken0000000000000000000000000A';
const MOCK_CODE = '000000';

export function createFirmApplicationsMock(): FirmApplicationsClient {
  // The applicant's answer: one open request until it is answered.
  const answer = { open: true, codeSent: false, tries: 0, sessions: new Set<string>() };
  const linkExpired = () =>
    fail(
      410,
      'LINK_EXPIRED',
      'This link no longer works. It may have expired, been answered, or been replaced by a newer request.',
    );
  const openLink = (token: string) => {
    if (token !== MOCK_RESPONSE_TOKEN || !answer.open) throw linkExpired();
  };
  const session = (value: string) => {
    if (!answer.sessions.has(value))
      throw fail(410, 'SESSION_EXPIRED', 'Your session ended. Open the link from the email again.');
    if (!answer.open) throw linkExpired();
  };
  // NEXT_PUBLIC_API_MOCK_EMPTY=firmApplications: no applications and no firms (the empty states).
  const empty = mockedEmpty('firmApplications');
  let rows: Row[] = empty ? [] : structuredClone([...firmApplicationFixtures()]);
  const firms: MockFirm[] = empty
    ? []
    : [
        {
          firm: mockBusiness,
          createdAt: hoursAgo(30 * DAY),
          applicationId: null,
          owner: { name: 'Mock User', email: 'owner@lvp.test', phone: null },
        },
        ...rows.flatMap((r) =>
          r.firm
            ? [
                {
                  firm: r.firm,
                  createdAt: r.decision?.at ?? r.submittedAt,
                  applicationId: r.id,
                  owner: null,
                },
              ]
            : [],
        ),
        {
          firm: firm(7, 'Old Example Firm', 'old-example', 'SUSPENDED'),
          createdAt: hoursAgo(60 * DAY),
          applicationId: null,
          owner: { name: 'Sam Former', email: 'sam@old-example.example.test', phone: null },
          activatedAt: hoursAgo(59 * DAY),
          actions: [
            {
              type: 'SUSPENDED',
              at: hoursAgo(5 * DAY),
              by: ADMIN,
              reason: 'Fake: three invoices unpaid',
            },
          ],
        },
        // SA-FRM-Y06, Y07: closed before closures were recorded: only its closure time.
        {
          firm: firm(9, 'Lakeside Closed Example', 'lakeside-closed', 'CLOSED'),
          createdAt: hoursAgo(120 * DAY),
          applicationId: null,
          owner: { name: 'Lee Lakeside', email: 'lee@lakeside.example.test', phone: null },
          activatedAt: hoursAgo(118 * DAY),
          closedAt: hoursAgo(20 * DAY),
        },
      ];
  /** Stands in for the API's keyed EIN hash: fixtures by their last 4, new applications by the EIN. */
  const einKeys = new Map(
    rows.map((r) => [r.id, r.business?.einLast4 ? `fixture-${r.business.einLast4}` : null]),
  );
  let nextId = 100;
  // SA-FRM-F06: Request Information's tickets (request id to ticket id), numbered from #1100.
  const requests = new Map<string, string>();
  let nextTicket = 1;
  const now = () => new Date().toISOString();

  const taken = (slug: string) =>
    RESERVED_FIRM_SLUGS.includes(slug) || firms.some((f) => f.firm.slug === slug);
  /** The legal name as an address; cut before trimming hyphens, so it never ends in one. */
  const suggest = (name: string) => {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 56)
        .replace(/^-+|-+$/g, '') || 'firm';
    let slug = base;
    for (let i = 2; taken(slug); i++) slug = `${base}-${i}`;
    return slug;
  };
  /** The checks the API runs when an application is opened (from the columns where it can). */
  const checks = (row: Row): FirmApplicationCheck[] => {
    const others = rows.filter((r) => r.id !== row.id);
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const einKey = einKeys.get(row.id);
    return [
      einKey
        ? check(
            'DUPLICATE_EIN',
            others.find((r) => einKeys.get(r.id) === einKey),
            'EIN',
            'No other application has this EIN',
          )
        : { key: 'DUPLICATE_EIN', result: 'SKIPPED', note: 'No EIN given' },
      check(
        'DUPLICATE_NAME',
        others.find((r) => same(r.legalName, row.legalName)),
        'name',
        'No other application or firm has this name',
      ),
      check(
        'DUPLICATE_EMAIL',
        others.find((r) => same(r.contactEmail, row.contactEmail)),
        'email',
        'No other application uses this email',
      ),
      emailDomainCheck(row.contactEmail, row.business?.website ?? null),
    ];
  };
  /**
   * SA-APP-F10, as the API: approved, its firm Pending Setup or Active (not suspended or closed),
   * and the owner has not joined.
   */
  const canResend = (row: Row) => {
    const status = firms.find((f) => f.firm.id === row.firm?.id)?.firm.status;
    return (
      row.status === 'APPROVED' &&
      (status === 'PENDING_SETUP' || status === 'ACTIVE') &&
      row.ownerInvite?.status !== 'ACCEPTED'
    );
  };
  /** What the API returns: a copy, with the derived fields filled in. */
  const view = (row: Row): Row => {
    const invite = row.ownerInvite;
    const open = ['PENDING_REVIEW', 'IN_REVIEW', 'INFO_REQUESTED'].includes(row.status);
    const latest = row.requests[0];
    const answer = latest?.responses[0];
    const newest = row.history[0];
    const ACTIVITY: Partial<Record<FirmApplicationEvent['type'], Row['lastActivity']['event']>> = {
      SUBMITTED: 'SUBMITTED',
      REVIEW_STARTED: 'REVIEW_STARTED',
      INFO_REQUESTED: 'INFO_REQUESTED',
      RESPONSE_RECEIVED: 'RESPONSE_RECEIVED',
      NOTE_SAVED: 'NOTE_SAVED',
      REVIEWER_ASSIGNED: 'REVIEWER_ASSIGNED',
      APPROVED: 'DECIDED',
      DECLINED: 'DECIDED',
      OWNER_INVITED: 'OWNER_INVITED',
    };
    return structuredClone({
      ...row,
      lastActivity: {
        at: newest?.at ?? row.submittedAt,
        event: (newest && ACTIVITY[newest.type]) ?? 'SUBMITTED',
      },
      requestState: !latest
        ? { state: 'NONE' as const, at: null }
        : latest.status === 'OPEN'
          ? { state: 'WAITING' as const, at: latest.requestedAt }
          : answer
            ? { state: 'RESPONDED' as const, at: answer.submittedAt }
            : { state: 'NONE' as const, at: null },
      can: {
        requestInfo: open,
        approve: open,
        decline: open,
        assign: open,
        resendOwnerInvite: canResend(row),
      },
      checks: checks(row),
      suggestedSlug: open ? suggest(row.legalName) : null,
      firm: firms.find((f) => f.firm.id === row.firm?.id)?.firm ?? null,
      ownerInvite:
        invite?.status === 'SENT' && invite.expiresAt < now()
          ? { ...invite, status: 'EXPIRED' as const }
          : invite,
    });
  };
  const find = (id: string) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw fail(404, 'NOT_FOUND', 'Not found');
    return row;
  };
  const pending = (row: Row) => {
    if (!['PENDING_REVIEW', 'IN_REVIEW', 'INFO_REQUESTED'].includes(row.status))
      throw fail(409, 'APPLICATION_DECIDED', 'This application is already decided');
    return row;
  };
  /** The message of the last information request (the database keeps it as decision_reason). */
  const lastRequest = (row: Row) => row.history.find((h) => h.type === 'INFO_REQUESTED')?.message;
  const save = (row: Row) => {
    rows = rows.map((r) => (r.id === row.id ? row : r));
    return view(row);
  };
  const event = (type: FirmApplicationEvent['type'], message: string | null = null) => ({
    type,
    at: now(),
    by: type === 'OWNER_INVITED' ? null : ADMIN,
    message,
  });
  const invite = () => ({
    status: 'SENT' as const,
    expiresAt: new Date(Date.now() + WEEK_MS).toISOString(),
  });
  /** SA-FRM-F02 to F04, Y07, Y10: the firm page's account fields, as the API builds them. */
  const accountOf = (
    f: MockFirm,
  ): Pick<FirmRecord, 'activatedAt' | 'closedAt' | 'accountHistory' | 'can'> => {
    const app = rows.find((r) => r.id === f.applicationId);
    const activatedAt =
      f.activatedAt ??
      app?.history.find((e) => e.type === 'FIRM_ACTIVATED')?.at ??
      (f.firm.status === 'ACTIVE' ? f.createdAt : null);
    const events: FirmAccountEvent[] = [...(f.actions ?? [])];
    if (f.closedAt && !events.some((e) => e.type === 'CLOSED'))
      events.push({ type: 'CLOSED', at: f.closedAt, by: null, reason: null });
    if (activatedAt) events.push({ type: 'ACTIVATED', at: activatedAt, by: null, reason: null });
    const s = f.firm.status;
    return {
      activatedAt,
      closedAt: f.closedAt ?? null,
      accountHistory: events.sort((a, b) => b.at.localeCompare(a.at)),
      can: {
        suspend: s === 'ACTIVE' || s === 'PENDING_SETUP',
        reactivate: s === 'SUSPENDED',
        close: s !== 'CLOSED',
        // SA-FRM-F06: every mock firm has an owner to answer once it is Active.
        requestInfo: s === 'ACTIVE',
      },
    };
  };
  const firmItem = (f: MockFirm): FirmListItem => {
    const app = rows.find((r) => r.id === f.applicationId);
    const admin = app?.primaryAdmin;
    return structuredClone({
      ...f.firm,
      owner: admin ? { name: admin.fullName, email: admin.email, phone: admin.phone } : f.owner,
      plan: app?.account?.requestedPlan ?? null,
      approvedAt: app?.decision?.at ?? null,
      createdAt: f.createdAt,
    });
  };

  return {
    respond: {
      open: async (body) => {
        await mockDelay();
        openLink(parseInput(OpenApplicationResponseRequest, body).token);
        return {
          legalName: 'Sample Tax Partners LLC (fake)',
          reason: 'Please send your PTIN and a copy of your current license.',
          requestedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          expiresAt: new Date(Date.now() + 12 * 86_400_000).toISOString(),
          codeSentTo: 'ca***@example.test',
        };
      },
      sendCode: async (body) => {
        await mockDelay();
        openLink(parseInput(SendApplicationResponseCodeRequest, body).token);
        answer.codeSent = true;
        answer.tries = 0;
        return { sent: true };
      },
      verifyCode: async (body) => {
        await mockDelay();
        const { token, code } = parseInput(VerifyApplicationResponseCodeRequest, body);
        openLink(token);
        if (!answer.codeSent)
          throw fail(400, 'CODE_INVALID', 'That code is not right or has expired.');
        if (answer.tries >= 5)
          throw fail(429, 'CODE_LOCKED', 'Too many tries. Ask for a new code.');
        answer.tries += 1;
        if (code !== MOCK_CODE)
          throw fail(400, 'CODE_INVALID', 'That code is not right or has expired.');
        answer.codeSent = false;
        const value = `mock-session-${answer.sessions.size + 1}`;
        answer.sessions.add(value);
        return { session: value, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() };
      },
      createUpload: async (body) => {
        await mockDelay();
        const b = parseInput(CreateApplicationResponseUploadRequest, body);
        session(b.session);
        return {
          uploadToken: `mock-upload:${b.session}:${b.fileName}`,
          method: 'PUT',
          url: `mock:upload/${encodeURIComponent(b.fileName)}`,
          headers: { 'content-type': b.contentType },
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        };
      },
      submit: async (body) => {
        await mockDelay();
        const b = parseInput(SubmitApplicationResponseRequest, body);
        session(b.session);
        if (b.uploadTokens.some((t) => !t.startsWith(`mock-upload:${b.session}:`)))
          throw fail(410, 'UPLOAD_EXPIRED', 'The upload took too long. Attach the file again.');
        answer.open = false;
        return { submittedAt: new Date().toISOString() };
      },
    },
    submit: async (body) => {
      await mockDelay();
      const {
        business,
        primaryAdmin: admin,
        account,
        credentials,
        honeypot,
      } = parseInput(SubmitFirmApplicationRequest, body);
      // A filled bot trap gets the same answer, and nothing is kept, as in the API.
      if (honeypot) return { received: true };
      // Never the full EIN. Its last 4 digits come back as `business.einLast4`: the API keeps them
      // in a column of their own, not in the stored form (null there until R0's #80 is on main).
      const { ein, ...biz } = business;
      const at = now();
      const row = FirmApplicationRecord.parse({
        id: uuid('0199b6a2', nextId++),
        status: 'PENDING_REVIEW',
        submittedAt: at,
        legalName: biz.legalName,
        dbaName: biz.dbaName ?? null,
        contactName: admin.fullName,
        contactEmail: admin.email,
        contactPhone: admin.phone,
        formReadable: true,
        business: {
          ...biz,
          dbaName: biz.dbaName ?? null,
          einLast4: ein ? ein.slice(-4) : null,
          email: biz.email ?? null,
          phone: biz.phone ?? null,
          website: biz.website ?? null,
          address: { ...biz.address, line2: biz.address.line2 ?? null },
        },
        primaryAdmin: {
          ...admin,
          title: admin.title ?? null,
          alternatePhone: admin.alternatePhone ?? null,
        },
        account: {
          ...account,
          heardFrom: account.heardFrom ?? null,
          requestedStartDate: account.requestedStartDate ?? null,
          additionalInfo: account.additionalInfo ?? null,
        },
        credentials: credentials.map((c) => ({ ...c, issuedBy: c.issuedBy ?? null })),
        documents: [],
        checks: [],
        internalNotes: null,
        decision: null,
        suggestedSlug: null,
        firm: null,
        ownerInvite: null,
        // The record's review fields (SA-APP-F05 to F09), as a new application has them; the
        // mock's view() fills in what it derives. Without them the parse threw on every submit.
        assignedReviewer: null,
        lastActivity: { at, event: 'SUBMITTED' },
        requestState: { state: 'NONE', at: null },
        requests: [],
        can: {
          requestInfo: false,
          approve: false,
          decline: false,
          assign: false,
          resendOwnerInvite: false,
        },
        history: [{ type: 'SUBMITTED', at, by: null, message: null }],
      });
      einKeys.set(row.id, ein ?? null);
      rows = [...rows, row];
      return { received: true };
    },

    list: async (query = {}) => {
      await mockDelay();
      const q = parseInput(ListFirmApplicationsQuery, query);
      const found = rows
        .filter((r) => !q.status || r.status === q.status)
        .filter((r) => matches(q.search, r.legalName, r.dbaName, r.contactName, r.contactEmail))
        .filter((r) => (!q.from || r.submittedAt >= q.from) && (!q.to || r.submittedAt < q.to))
        .sort(
          (a, b) => (q.order === 'oldest' ? 1 : -1) * a.submittedAt.localeCompare(b.submittedAt),
        )
        // As in the API: the columns, and what only the form has when it could be read.
        .map((r) => ({
          id: r.id,
          status: r.status,
          legalName: r.legalName,
          dbaName: r.dbaName,
          formReadable: r.formReadable,
          practiceType: r.business?.practiceType ?? null,
          entityType: r.business?.entityType ?? null,
          services: [...(r.business?.services ?? [])],
          requestedPlan: r.account?.requestedPlan ?? null,
          contactName: r.contactName,
          contactEmail: r.contactEmail,
          contactPhone: r.contactPhone ?? r.primaryAdmin?.phone ?? null,
          submittedAt: r.submittedAt,
          decidedAt: r.decision?.at ?? null,
          assignedReviewer: r.assignedReviewer,
          lastActivity: view(r).lastActivity,
          requestState: view(r).requestState,
          accountStatus: firms.find((f) => f.firm.id === r.firm?.id)?.firm.status ?? null,
        }));
      if (q.order === 'activity')
        found.sort((a, b) => b.lastActivity.at.localeCompare(a.lastActivity.at));
      return page(found, q);
    },

    counts: async () => {
      await mockDelay();
      const month = easternMonth(now());
      const count = (status: Row['status'], thisMonth = false) =>
        rows.filter(
          (r) =>
            r.status === status &&
            (!thisMonth || (r.decision && easternMonth(r.decision.at) === month)),
        ).length;
      return {
        all: rows.length,
        pendingReview: count('PENDING_REVIEW'),
        inReview: count('IN_REVIEW'),
        awaitingInformation: count('INFO_REQUESTED'),
        approved: count('APPROVED'),
        declined: count('DECLINED'),
        approvedThisMonth: count('APPROVED', true),
        declinedThisMonth: count('DECLINED', true),
      };
    },

    get: async (id) => {
      await mockDelay();
      return view(find(parseInput(FirmApplicationId, id)));
    },

    approve: async (id, body = {}) => {
      await mockDelay();
      const key = parseInput(FirmApplicationId, id);
      const { slug } = parseInput(ApproveFirmApplicationRequest, body);
      const row = pending(find(key));
      // Like the API: the owner invite takes at most 120 characters (rows from before Oct 8).
      if ([...row.contactName].length > 120) {
        throw fail(
          409,
          'OWNER_NAME_TOO_LONG',
          "The primary administrator's name can't be used for the owner invite",
        );
      }
      const chosen = slug ?? suggest(row.legalName);
      if (taken(chosen)) throw fail(409, 'SLUG_TAKEN', 'This portal address is not available');
      const created = firm(nextId++, row.legalName, chosen, 'PENDING_SETUP');
      firms.push({ firm: created, createdAt: now(), applicationId: row.id, owner: null });
      return save({
        ...row,
        status: 'APPROVED',
        decision: { by: ADMIN, at: now(), reason: null },
        firm: created,
        ownerInvite: invite(),
        history: [event('OWNER_INVITED'), event('APPROVED'), ...row.history],
      });
    },

    requestInfo: async (id, body) => {
      await mockDelay();
      const key = parseInput(FirmApplicationId, id);
      const { message } = parseInput(RequestFirmInfoRequest, body);
      const row = pending(find(key));
      // Like the API: the same message as the open request is a double click: no change.
      if (row.status === 'INFO_REQUESTED' && lastRequest(row) === message) return view(row);
      const at = now();
      return save({
        ...row,
        status: 'INFO_REQUESTED',
        requests: [
          {
            id: uuid('0199b6a4', nextId++),
            reason: message,
            requestedBy: ADMIN,
            requestedAt: at,
            expiresAt: new Date(Date.now() + 2 * WEEK_MS).toISOString(),
            status: 'OPEN',
            closedAt: null,
            responses: [],
          },
          // "Request again": the open one closes (its link stops working).
          ...row.requests.map((r) =>
            r.status === 'OPEN' ? { ...r, status: 'SUPERSEDED' as const, closedAt: at } : r,
          ),
        ],
        history: [event('INFO_REQUESTED', message), ...row.history],
      });
    },

    decline: async (id, body) => {
      await mockDelay();
      const key = parseInput(FirmApplicationId, id);
      const { reason } = parseInput(DeclineFirmApplicationRequest, body);
      const row = pending(find(key));
      if (lastRequest(row) === reason) {
        throw fail(400, 'VALIDATION_FAILED', 'Write a reason that differs from the last request');
      }
      return save({
        ...row,
        status: 'DECLINED',
        decision: { by: ADMIN, at: now(), reason },
        history: [event('DECLINED', reason), ...row.history],
      });
    },

    saveNotes: async (id, body) => {
      await mockDelay();
      const key = parseInput(FirmApplicationId, id);
      const { notes } = parseInput(SaveFirmNotesRequest, body);
      return save({ ...find(key), internalNotes: notes });
    },

    open: async (id) => {
      await mockDelay();
      const row = find(parseInput(FirmApplicationId, id));
      if (row.status !== 'PENDING_REVIEW') return view(row);
      return save({
        ...row,
        status: 'IN_REVIEW',
        history: [event('REVIEW_STARTED'), ...row.history],
      });
    },

    reviewers: async () => {
      await mockDelay();
      return { items: [ADMIN, { userId: uuid('0199b6a2', 0xa2), name: 'Sam Reviewer' }] };
    },

    assignReviewer: async (id, body) => {
      await mockDelay();
      const key = parseInput(FirmApplicationId, id);
      const { userId } = parseInput(AssignFirmReviewerRequest, body);
      const row = pending(find(key));
      const reviewer =
        userId === null
          ? null
          : ([ADMIN, { userId: uuid('0199b6a2', 0xa2), name: 'Sam Reviewer' }].find(
              (a) => a.userId === userId,
            ) ?? null);
      if (userId !== null && !reviewer) throw fail(404, 'NOT_FOUND', 'Not found');
      return save({
        ...row,
        assignedReviewer: reviewer,
        history: [event('REVIEWER_ASSIGNED', reviewer?.name ?? 'Unassigned'), ...row.history],
      });
    },

    fileLink: async (id, fileId) => {
      await mockDelay();
      const row = find(parseInput(FirmApplicationId, id));
      const file = row.requests
        .flatMap((r) => r.responses.flatMap((x) => x.files))
        .find((f) => f.id === fileId);
      if (!file) throw fail(404, 'NOT_FOUND', 'Not found');
      if (file.scanStatus !== 'CLEAN')
        throw fail(409, 'FILE_NOT_READY', 'This file is still being checked');
      return { url: 'about:blank', fileName: file.fileName };
    },

    resendOwnerInvite: async (id) => {
      await mockDelay();
      const row = find(parseInput(FirmApplicationId, id));
      if (!canResend(row)) {
        throw fail(409, 'INVITE_NOT_NEEDED', 'There is no activation link to send');
      }
      return save({
        ...row,
        ownerInvite: invite(),
        history: [event('OWNER_INVITED'), ...row.history],
      });
    },

    listFirms: async (query = {}) => {
      await mockDelay();
      const q = parseInput(ListFirmsQuery, query);
      const inStatus = (s: BusinessSummary['status']) =>
        !q.status ||
        (q.status === 'INACTIVE' ? s === 'SUSPENDED' || s === 'CLOSED' : s === q.status);
      const found = firms
        .map(firmItem)
        .filter(
          (f) => inStatus(f.status) && matches(q.search, f.name, f.owner?.name, f.owner?.email),
        )
        .filter((f) => !q.plan || f.plan === q.plan)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      // SA-FRM-Y08, as the API: by name (ignoring case) or approval day; never approved last.
      if (q.sort) {
        const sign = q.order === 'desc' ? -1 : 1;
        found.sort((a, b) => {
          if (q.sort === 'approved' && (a.approvedAt === null) !== (b.approvedAt === null))
            return a.approvedAt === null ? 1 : -1;
          const by =
            q.sort === 'name'
              ? a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
              : (a.approvedAt ?? '').localeCompare(b.approvedAt ?? '');
          return by !== 0 ? sign * by : b.createdAt.localeCompare(a.createdAt);
        });
      }
      return page(found, q);
    },

    firmCounts: async () => {
      await mockDelay();
      const by = (...statuses: string[]) =>
        firms.filter((f) => statuses.includes(f.firm.status)).length;
      return {
        active: by('ACTIVE'),
        pendingSetup: by('PENDING_SETUP'),
        inactive: by('SUSPENDED', 'CLOSED'),
        total: firms.length,
      };
    },

    getFirm: async (id) => {
      await mockDelay();
      const key = parseInput(FirmId, id);
      const f = firms.find((x) => x.firm.id === key);
      if (!f) throw fail(404, 'NOT_FOUND', 'Not found');
      const app = rows.find((r) => r.id === f.applicationId);
      return { ...firmItem(f), application: app ? view(app) : null, ...accountOf(f) };
    },

    usersUsage: async (id, query = {}) => {
      await mockDelay();
      const key = parseInput(FirmId, id);
      if (!firms.some((x) => x.firm.id === key)) throw fail(404, 'NOT_FOUND', 'Not found');
      const input = parseInput(FirmUsersUsageQuery, query);
      const staff = [
        {
          membershipId: uuid('0199b6a7', 1),
          name: 'Jordan Sample',
          email: 'jordan.sample@example.test',
          role: 'OWNER' as const,
          status: 'ACTIVE' as const,
          lastSignInAt: hoursAgo(1),
        },
        {
          membershipId: uuid('0199b6a7', 2),
          name: 'Taylor Sample',
          email: 'taylor.sample@example.test',
          role: 'ADMIN' as const,
          status: 'ACTIVE' as const,
          lastSignInAt: hoursAgo(8),
        },
        {
          membershipId: uuid('0199b6a7', 3),
          name: 'Casey Sample',
          email: 'casey.sample@example.test',
          role: 'STAFF' as const,
          status: 'INVITED' as const,
          lastSignInAt: null,
        },
      ];
      const sessions = [
        {
          id: uuid('0199b6a8', 1),
          membershipId: staff[0]!.membershipId,
          memberName: staff[0]!.name,
          memberEmail: staff[0]!.email,
          role: staff[0]!.role,
          startedAt: hoursAgo(1),
          lastSeenAt: hoursAgo(0.03),
          device: 'Chrome on macOS',
          place: 'Sample City',
          ip: '192.0.2.10',
          activeNow: true,
        },
        {
          id: uuid('0199b6a8', 2),
          membershipId: staff[1]!.membershipId,
          memberName: staff[1]!.name,
          memberEmail: staff[1]!.email,
          role: staff[1]!.role,
          startedAt: hoursAgo(2),
          lastSeenAt: hoursAgo(0.13),
          device: 'Firefox on Windows',
          place: null,
          ip: null,
          activeNow: false,
        },
      ];
      const pageOf = <T>(items: T[], page: number) =>
        items.slice((page - 1) * input.pageSize, page * input.pageSize);
      return FirmUsersUsage.parse({
        asOf: new Date().toISOString(),
        staff: {
          total: staff.length,
          active: 2,
          invited: 1,
          locked: 0,
          deactivated: 0,
          page: input.staffPage,
          pageSize: input.pageSize,
          items: pageOf(staff, input.staffPage),
        },
        clients: { total: 3, active: 2, invited: 0, pendingApproval: 1, declined: 0, disabled: 0 },
        sessions: {
          asOf: new Date().toISOString(),
          total: sessions.length,
          activeNow: 1,
          page: input.sessionsPage,
          pageSize: input.pageSize,
          items: pageOf(sessions, input.sessionsPage),
        },
      });
    },

    requestFirmInformation: async (id, body) => {
      await mockDelay();
      // As the API: the body (400), the firm (404), whether it can answer (409), the day (400).
      const input = parseInput(RequestFirmInformationRequest, body);
      const key = parseInput(FirmId, id);
      const f = firms.find((x) => x.firm.id === key);
      if (!f) throw fail(404, 'NOT_FOUND', 'Not found');
      if (!accountOf(f).can?.requestInfo) {
        throw fail(
          409,
          'FIRM_CANNOT_ANSWER',
          'Only an active firm with an active owner can be asked for information',
        );
      }
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
        new Date(),
      );
      if (input.replyBy && input.replyBy < today) {
        throw new ApiRequestError(
          400,
          'VALIDATION_FAILED',
          'The request is not valid',
          undefined,
          undefined,
          [{ path: 'replyBy', message: 'Choose today or a later day' }],
        );
      }
      // The same request id again: the same ticket, no second entry.
      if (
        !(f.actions ?? []).some((e) => e.ticket && requests.get(input.requestId) === e.ticket.id)
      ) {
        const ticket = { id: uuid('0199b6a9', nextTicket), number: 1100 + nextTicket };
        nextTicket += 1;
        requests.set(input.requestId, ticket.id);
        f.actions = [
          { type: 'INFO_REQUESTED', at: now(), by: ADMIN, reason: input.subject, ticket },
          ...(f.actions ?? []),
        ];
      }
      const app = rows.find((r) => r.id === f.applicationId);
      return { ...firmItem(f), application: app ? view(app) : null, ...accountOf(f) };
    },

    firmAction: async (id, action, body) => {
      await mockDelay();
      // As the API: the reason (400), then the firm (404), then its status (409).
      const { reason } = parseInput(FirmAccountActionRequest, body);
      const key = parseInput(FirmId, id);
      const f = firms.find((x) => x.firm.id === key);
      if (!f) throw fail(404, 'NOT_FOUND', 'Not found');
      if (!accountOf(f).can?.[action]) {
        throw fail(
          409,
          'FIRM_STATUS_CHANGED',
          "This firm's status has changed. Reload the page to see it.",
        );
      }
      const activatedAt = accountOf(f).activatedAt ?? null;
      const status: BusinessSummary['status'] =
        action === 'suspend'
          ? 'SUSPENDED'
          : action === 'close'
            ? 'CLOSED'
            : activatedAt
              ? 'ACTIVE'
              : 'PENDING_SETUP';
      const at = now();
      f.firm = { ...f.firm, status };
      f.activatedAt = activatedAt;
      if (status === 'CLOSED') f.closedAt = at;
      const type = ({ suspend: 'SUSPENDED', reactivate: 'REACTIVATED', close: 'CLOSED' } as const)[
        action
      ];
      f.actions = [{ type, at, by: ADMIN, reason }, ...(f.actions ?? [])];
      const app = rows.find((r) => r.id === f.applicationId);
      return { ...firmItem(f), application: app ? view(app) : null, ...accountOf(f) };
    },

    dashboard: async () => {
      await mockDelay();
      return {
        // As the API counts it (SA-APP-Y04): Pending and In Review; Awaiting Information waits on
        // the applicant.
        pendingApplications: rows.filter((r) => ['PENDING_REVIEW', 'IN_REVIEW'].includes(r.status))
          .length,
        activeFirms: firms.filter((f) => f.firm.status === 'ACTIVE').length,
        // The mock has no logins to count: a dash, as an older API build.
        totalUsers: null,
        newUsersThisWeek: null,
        // SA-DSH-F09, F11: what the Support and Subscriptions mocks list for the same filters.
        // A support role that shows no tickets: null, as the API.
        openTickets: await adminSupport.tickets({ statuses: ['OPEN'], pageSize: 1 }).then(
          (page) => page.total,
          () => null,
        ),
        renewalsThisWeek: (await adminSubscriptions.subscriptions({ status: 'RENEWING_THIS_WEEK' }))
          .total,
        monthlyRevenueCents: null,
      };
    },

    /**
     * SA-DSH-F01, as the API: firms and applications (never people) by name, owner or applicant,
     * email, an exact id or a status word; newest first, `limit` of each with the totals.
     */
    search: async (query) => {
      await mockDelay();
      const q = parseInput(AdminSearchQuery, query);
      const lower = q.q.trim().toLowerCase();
      const word = lower.replace(/\s+/g, ' ');
      const firmWords: Record<string, string[]> = {
        active: ['ACTIVE'],
        pending: ['PENDING_SETUP'],
        'pending setup': ['PENDING_SETUP'],
        suspended: ['SUSPENDED'],
        closed: ['CLOSED'],
        inactive: ['SUSPENDED', 'CLOSED'],
      };
      const appWords: Record<string, string[]> = {
        pending: ['PENDING_REVIEW'],
        'pending review': ['PENDING_REVIEW'],
        'in review': ['IN_REVIEW'],
        'awaiting information': ['INFO_REQUESTED'],
        'awaiting info': ['INFO_REQUESTED'],
        'info requested': ['INFO_REQUESTED'],
        approved: ['APPROVED'],
        declined: ['DECLINED'],
      };
      const has = (...values: (string | null | undefined)[]) =>
        values.some((v) => v?.toLowerCase().includes(lower));
      const foundFirms = firms
        .map(firmItem)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .filter(
          (f) =>
            f.id === lower ||
            (firmWords[word]?.includes(f.status) ?? false) ||
            has(f.name, f.owner?.name, f.owner?.email),
        );
      const foundApplications = [...rows]
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
        .filter(
          (r) =>
            r.id === lower ||
            (appWords[word]?.includes(r.status) ?? false) ||
            has(r.legalName, r.dbaName, r.contactName, r.contactEmail),
        );
      return {
        firms: {
          total: foundFirms.length,
          items: foundFirms.slice(0, q.limit).map((f) => ({
            id: f.id,
            name: f.name,
            status: f.status,
            ownerName: f.owner?.name ?? null,
            ownerEmail: f.owner?.email ?? null,
          })),
        },
        applications: {
          total: foundApplications.length,
          items: foundApplications.slice(0, q.limit).map((r) => ({
            id: r.id,
            legalName: r.legalName,
            status: r.status,
            contactName: r.contactName,
            contactEmail: r.contactEmail,
            submittedAt: r.submittedAt,
          })),
        },
      };
    },

    /**
     * SA-DSH-F06, as the API: the same buckets; applications on their submitted day, firms
     * Active from their creation (the mock keeps no setup time); no revenue (no payments).
     */
    growth: async (query) => {
      await mockDelay();
      const q = parseInput(AdminGrowthQuery, query);
      const bucket = bucketOf(q.from, q.to);
      const day = (iso: string) => easternToday(new Date(iso));
      const within = (iso: string, b: { start: string; end: string }) =>
        day(iso) >= b.start && day(iso) <= b.end;
      return {
        from: q.from,
        to: q.to,
        bucket,
        points: growthBuckets(q.from, q.to, bucket).map((b) => ({
          ...b,
          applications: rows.filter((r) => within(r.submittedAt, b)).length,
          activations: 0,
          activeFirms: firms.filter((f) => f.firm.status === 'ACTIVE' && day(f.createdAt) <= b.end)
            .length,
          revenueCents: 0,
        })),
      };
    },

    systemStatus: async () => {
      await mockDelay();
      // The mockup's System Status: every service online.
      return {
        storage: 'online' as const,
        email: 'online' as const,
        portals: 'online' as const,
        checkedAt: new Date().toISOString(),
      };
    },
  };
}
