import {
  AddFormNoteRequest,
  ApiRequestError,
  type AssignedFormEvent,
  type AssignedFormRecord,
  type AssignedFormRow,
  AssignedFormsQuery,
  beginOnlinePageUrl,
  FORM_CATEGORY_LABELS,
  type FormCategory,
  INTAKE_FILE_SIZE_CHOICES,
  INTAKE_FORMS,
  intakeFields,
  type IntakeAnswers,
  type IntakeFormDetail,
  type IntakeFormKey,
  type IntakeFormsClient,
  type IntakesClient,
  type IntakeSummary,
  IntakeFormsQuery,
  type IntakeSettings,
  type IntakeStatus,
  type IntakeView,
  type MemberRef,
  parseInput,
  type PermissionCapability,
  publicIntakeEmbedCode,
  publicButtonCode,
  publicPortalEntryUrl,
  type IntakeShare,
  SaveIntakeShareRequest,
  RequestIntakeCorrectionRequest,
  ResetIntakeSettingsRequest,
  SaveIntakeFormRequest,
  RemindIntakeRequest,
  SaveSendDraftRequest,
  type SendDraft,
  SendIntakeFormRequest,
  UpdateAssignedFormRequest,
  UpdateIntakeSettingsRequest,
  submissionIdOf,
} from '@firmivra/types';
import { mockDelay, mockGrantsOf } from '../lib/mock';
import { appointmentIntakes } from './appointment-intakes';
import { mockIntakeAnswers } from './intake-forms-answers';
import { teamFixtures } from './team';
import { taxReturnMockOf, taxReturnMockRef } from './tax-return-workspace';

/**
 * Tax Returns Review 3 Missing 05 (mock mode): the forms sent from a tax return, with the return
 * and when the first submission reached it (set once, as intakes.return_received_at).
 */
interface ReturnLink {
  clientId: string;
  taxReturn: { id: string; taxYear: number; formType: string | null };
  receivedAt: string | null;
}
let linkedReturns: Map<string, ReturnLink> | undefined;
const returnLinks = () => (linkedReturns ??= new Map());
/** "2025 1040 Return" (the mock return's label) gives "1040"; "2025 Tax Return" none. */
const formTypeOf = (label: string) => {
  const form = label.split(' ').slice(1, -1).join(' ');
  return form && form !== 'Tax' ? form : null;
};

/** The files of the submitted sample forms, each with the upload question it answers. */
const ANNUAL_FILES: [string, string][] = [
  ['W-2_2025.pdf', 'incomeDocuments'],
  ['Driver_License.jpg', 'governmentId'],
  ['Social_Security_Card.pdf', 'socialSecurityCard'],
  ['Birth_Certificate.pdf', 'dependentDocuments'],
];
const BOOKKEEPING_FILES: [string, string][] = [['EIN_Letter.pdf', 'einDocument']];
const questionOf = (slot: string) =>
  [INTAKE_FORMS.ANNUAL_TAX!, INTAKE_FORMS.BOOKKEEPING!]
    .flatMap(intakeFields)
    .find((f) => f.key === slot)?.label ?? null;

/** A submitted Bookkeeping form of a client who provides some documents later. */
const bookkeepingAnswers = (r: AssignedFormRecord, base: IntakeAnswers): IntakeAnswers => ({
  firstName: base['firstName'] ?? null,
  lastName: base['lastName'] ?? null,
  email: base['email'] ?? null,
  phone: base['phone'] ?? null,
  businessName: `${r.recipient.name.split(' ').at(-1) ?? 'Sample'} Pottery Studio (sample)`,
  entityType: 'LLC',
  commonExpenses: ['NONE'],
  startMonth: '2026-10',
  needsCatchUp: false,
  needsCleanup: 'NOT_SURE',
  documentsTiming: 'LATER',
  lastYearReturn: { notAvailable: true, reason: 'The return is still being prepared.' },
});

/** A submitted Business Development form (BD-02.3), its answers as the client gave them. */
const advisoryAnswers = (r: AssignedFormRecord, base: IntakeAnswers): IntakeAnswers => ({
  fullName: r.recipient.name,
  phone: base['phone'] ?? null,
  email: base['email'] ?? null,
  authorizedRequester: 'ME',
  requesterRole: 'Founder',
  services: ['FORMATION', 'EIN'],
  currentStatus: 'STARTING',
  businessType: 'LLC',
  hasNameInMind: false,
  businessTaxYear: 'CALENDAR',
  accountingMethod: 'CASH',
  usesSoftware: 'NOT_YET',
  hasBookkeeper: 'NO',
  productsOrServices: 'Mobile coffee cart (sample)',
  targetMarket: 'Office parks',
  unique: 'Locally roasted beans',
  nearTermVision: 'Two carts',
  primaryState: 'GA',
  formationPlace: 'ANOTHER_STATE',
  formationState: 'DE',
  registeredAgentStates: ['AL', 'FL'],
  mainGoals: 'Launch by spring',
  timeframe: 'ASAP',
  longTermVision: 'A storefront',
  stage: 'IDEA',
});

/** The categories with a mock service, and the service kind (one of the built-in forms' six). */
const KIND_OF_CATEGORY: Partial<Record<FormCategory, IntakeFormKey>> = {
  PERSONAL_TAX: 'ANNUAL_TAX',
  BUSINESS_TAX: 'QUARTERLY_TAX',
  BOOKKEEPING: 'BOOKKEEPING',
  PAYROLL: 'PAYROLL',
  TAX_PLANNING: 'TAX_PLANNING',
  ADVISORY: 'BUSINESS_DEVELOPMENT',
};
/** The mock firm offers every service on Begin Online but this one (a HIDDEN link). */
const MOCK_NOT_ON_BEGIN_ONLINE: IntakeFormKey = 'BUSINESS_DEVELOPMENT';
const PORTAL = process.env.NEXT_PUBLIC_PORTAL_BASE_URL ?? 'http://portal.localhost:3000';

/**
 * Mock data for `api.intakeForms` (R43 contract, the Intake Forms workspace). Synthetic people
 * only. One store behind the dashboard, the builder, the library and settings, so a form sent
 * from Send Intake Form shows in the table and its record. Same input checks and codes as the
 * API: sending a form the recipient already has open is 409 FORM_ALREADY_OPEN; saving a published
 * form makes its next draft version (the published one stays live); publishing a form with an empty choice question is 400
 * FORM_INCOMPLETE; PORTAL to a lead is 409 PORTAL_UNAVAILABLE; only a service's main form (its
 * first template here) has a public link, its Begin Online page. Staff see only their own forms
 * and cannot change settings. `empty: true` (NEXT_PUBLIC_API_MOCK_EMPTY=intakeForms) starts with
 * no sent forms and only the starter templates.
 */

/** A made-up drawn signature (PNG, base64). */
const SAMPLE_DRAWING =
  'iVBORw0KGgoAAAANSUhEUgAAASwAAABkAQMAAAAGz5+DAAAABlBMVEX///8LHEjH56hgAAAAAnRSTlMA/1uRIrUAAAJrSURBVHja7ZY9ctswEIWB2QIlLpAJruHCQ1xJJQuNyM6lj5CbZJgT5AjGEVCiwBDetyRhiqJkFelCeGYlUx/eYn+0kFLHOtax/svlh2coU8ZnMFfKM3JdKlFRSY8pXZRNypfyGKOk9KhKKYF33PduA/ul0ntI3g/GsYJ7S8pkSPZ3swbFD5YsVP5wMG4/mIukjlX8e+JgdNkPJiPaUfLHQYxGgrHbYHRaWAOV7ldWHpKbYHSEAUaT5KDMaMu2MhQWQnQtJIsfdYks+RWMwS4DjPJiPEvZ7Nb5mbAPGDmgSI6oYcdYrEXABvsO8xumspD0uWJSCcDO4Z3EkeYNVFPoxMC1xw7fwEDEwWG3xPsTpiH+t4Fkg20dKuMh6cKMYbd6BXY2jJ3BnvHwUk8pBMxZ864WbAKWIJkvS94r1gJLwCKfUkdmdfJLYwgxGcYiszoSMHZPwdUzLVjkvwkLjFEwMJJRV7GXCdNBMDY0MGsG0y/Z53WasBMT/EJDxfqpjGssXGGm14wpWmNxwlrFHwFTgnH/ThitMD1jJzytmP4OU7dY4ATz05crTFXMrLFhgy1no/4R1ku4wAZXsR/72IBSxE7tYpIQSS+KRXUCbEKoVaDI/nTJ11g7V0FqitLrUYZAXGGqYtwhXH/pzevx8FUswaTfsmesyzcYOkT6TSX0hRzchjV2WvqNm5w/yEiUv52tLfo3ActoiQ5jw6Z9rMX4ulh8p+/M/RZCZ/jz8OfyPvYKrDEBExBfzLCPNfDn4c8+uuE8iVA/T8C7t8dbmEfpw2X/DvPs/ebS7Z+5dKk8ddHrfPzYOdax/u36BCr5avdkyqOGAAAAAElFTkSuQmCC';

type MockRole = 'OWNER' | 'ADMIN' | 'STAFF';
interface Options {
  role?: MockRole;
  empty?: boolean;
}

const HOUR = 3_600_000;
const uuid = (block: string, n: number) =>
  `0199c0d0-${block}-7000-8000-${String(n).padStart(12, '0')}`;
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const LATER = 'Choose an expiration date and time later than now.';
const copy = <T>(value: T): T => structuredClone(value);
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const day = (hours: number) => ago(hours).slice(0, 10);
/** The team mock's Sam Staff, who works with the first form's client (USABILITY-03). */
const samStaffId = () => teamFixtures().find((m) => m.user.name === 'Sam Staff')!.user.id;

const staff = (n: number, name: string): MemberRef => ({
  userId: `0199c0a0-0b00-7000-8000-${String(n).padStart(12, '0')}`,
  name,
});

interface Store {
  forms: IntakeFormDetail[];
  assigned: AssignedFormRecord[];
  drafts: SendDraft[];
  settings: IntakeSettings;
  changes: { id: string; at: string; label: string; by: string | null }[];
  idempotent: Map<string, string>;
  /** The forms with a published version: a new draft version over it keeps it live (as the API). */
  live: Set<string>;
  next: number;
}

const section = (key: string, title: string, labels: string[]) => ({
  key,
  title,
  description: null,
  questions: labels.map((label, i) => ({
    key: `${key}Q${i + 1}`,
    type:
      i === labels.length - 1 && key === 'uploads'
        ? ('FILE_UPLOAD' as const)
        : ('SHORT_ANSWER' as const),
    label,
    help: null,
    required: true,
  })),
});

function defaultSettings(): IntakeSettings {
  return {
    general: {
      defaultExpirationDays: 14,
      allowSaveAndResume: true,
      requireSignature: false,
      autoSubmissionId: true,
      defaultOwner: null,
    },
    clientExperience: {
      showProgressBar: true,
      mobileFriendly: true,
      thankYouMessage: 'Thank you for completing our intake form. We will be in touch soon!',
      redirectAfterCompletion: false,
      redirectUrl: null,
    },
    notifications: {
      sendClientConfirmation: true,
      notifyAssignedStaff: true,
      firstReminderAfterMinutes: 4320,
      finalReminderAfterMinutes: 10080,
      expirationAlertMinutes: 1440,
      // The firm's contact email starts the list (Rasel, Oct 25).
      additionalEmails: ['office@lvp.test'],
    },
    automation: {
      autoCreateClient: false,
      autoCreateFollowUpTask: false,
      routeByServiceType: false,
      defaultFollowUpOwner: null,
      automationRuleCount: 0,
    },
    branding: { useFirmBranding: true },
    security: {
      encryptedUploads: true,
      acceptedFileTypes: ['PDF', 'JPG', 'PNG'],
      maxFileSizeMb: 10,
      consentRequired: true,
      dataRetentionYears: null,
      retention: {
        clientDocuments: null,
        firmDocuments: null,
        intakeSubmissions: null,
        portalMessages: null,
        systemEmails: null,
        taxReturnDocuments: null,
      },
    },
    updatedAt: null,
    version: 'v1',
  };
}

function seed(empty: boolean): Store {
  const people = [
    staff(1, 'Morgan Avery'),
    staff(3, 'Daniel Okafor'),
    staff(6, 'Hana Kim'),
    staff(7, 'Theo Grant'),
  ];
  // name, category, questions (sections), used, custom
  const library: [string, FormCategory, number, number, boolean][] = [
    ['Personal Tax Intake Form', 'PERSONAL_TAX', 42, 156, false],
    ['Business Tax Intake Form', 'BUSINESS_TAX', 58, 134, false],
    ['Bookkeeping Intake Form', 'BOOKKEEPING', 36, 98, false],
    ['Payroll Setup Form', 'PAYROLL', 28, 87, false],
    ['New Client Intake Form', 'CLIENT_ONBOARDING', 24, 112, false],
    ['Tax Planning Discovery Form', 'TAX_PLANNING', 45, 76, true],
    ['Audit Support Intake Form', 'PERSONAL_TAX', 38, 64, true],
    ['Custom Advisory Intake Form', 'ADVISORY', 31, 52, true],
  ];
  // One service per category, as each real form belongs to one of the firm's services (Client
  // Onboarding has no service kind, so its sample form has none).
  const serviceOf = (category: FormCategory) => {
    const at = Object.keys(KIND_OF_CATEGORY).indexOf(category);
    return at < 0
      ? null
      : { id: uuid('5e00', at + 1), name: `${FORM_CATEGORY_LABELS[category]} service` };
  };
  const forms: IntakeFormDetail[] = library.map(([name, category, questions, used, custom], i) => ({
    id: uuid('0f00', i + 1),
    name,
    category,
    service: serviceOf(category),
    description: `Intake for ${name.replace(' Form', '').toLowerCase()} clients.`,
    isTemplate: true,
    custom,
    status: 'PUBLISHED',
    questionCount: questions,
    usageCount: empty ? 0 : used,
    lastUsedAt: empty ? null : ago(24 * (3 + i * 2)),
    updatedAt: ago(24 * (5 + i)),
    owner: people[i % people.length] ?? null,
    archived: false,
    internalNotes: null,
    sections: [
      section('personal', 'Personal Information', [
        'Full name',
        'Date of birth',
        'Phone',
        'Email',
        'Filing status',
      ]),
      section('address', 'Address Information', ['Street', 'City', 'State']),
      section('income', 'Income Information', [
        'W-2 income',
        '1099 income',
        'Other income',
        'Rental income',
        'Business income',
        'Investments',
      ]),
      section('deductions', 'Deductions & Credits', [
        'Student loan interest',
        'Childcare',
        'Education',
        'Charity',
        'Mortgage interest',
      ]),
      section('uploads', 'Document Uploads', ['Photo ID', 'Tax documents']),
    ],
    settings: {
      requireAllQuestions: true,
      allowFileUploads: true,
      requireSignature: false,
      showProgressBar: true,
      expiresAfterDays: null,
      successMessage: "Thank you! We've received your information and will be in touch soon.",
    },
    version: 1,
    publishedAt: ago(24 * (5 + i)),
  }));
  // client, form index, status, sent hours ago, last activity hours ago, staff
  const rows: [string, number, IntakeStatus, number, number | null, number][] = [
    ['Avery Lawson', 0, 'COMPLETED', 120, 96, 0],
    ['Nina Fairbanks', 1, 'IN_PROGRESS', 72, 20, 1],
    ['Bruno Sandoval', 2, 'SUBMITTED', 60, 40, 2],
    ['Selma Shields', 0, 'SENT', 48, null, 3],
    ['Ravi Greenwood', 1, 'EXPIRED', 400, 330, 1],
    ['Kendra Gill', 2, 'COMPLETED', 150, 130, 0],
    ['Jonah Yates', 0, 'IN_PROGRESS', 40, 10, 1],
    ['Clara Voss', 7, 'SUBMITTED', 30, 12, 2],
    ['Owen Hartley', 4, 'SENT', 20, null, 3],
    ['Grace Pruitt', 3, 'UNDER_REVIEW', 90, 30, 0],
  ];
  const assigned: AssignedFormRecord[] = empty
    ? []
    : rows.map(([name, f, status, sent, last, who], i) => {
        const form = forms[f];
        const [first = name] = name.split(' ');
        const submitted = ['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED'].includes(status);
        const history: AssignedFormEvent[] = [
          {
            id: uuid('0e00', i * 10 + 1),
            at: ago(sent),
            kind: 'SENT',
            label: 'Form sent to client',
            by: people[who]?.name ?? null,
          },
          ...(last !== null
            ? [
                {
                  id: uuid('0e00', i * 10 + 2),
                  at: ago(Math.max(last + 2, sent - 4)),
                  kind: 'OPENED' as const,
                  label: 'Client opened form',
                  by: null,
                },
              ]
            : []),
          ...(submitted && last !== null
            ? [
                {
                  id: uuid('0e00', i * 10 + 3),
                  at: ago(last),
                  kind: 'SUBMITTED' as const,
                  label: 'Form submitted',
                  by: null,
                },
              ]
            : []),
          ...(status === 'COMPLETED' && last !== null
            ? [
                {
                  id: uuid('0e00', i * 10 + 4),
                  at: ago(last - 1),
                  kind: 'COMPLETED' as const,
                  label: 'Marked as completed',
                  by: people[who]?.name ?? null,
                },
              ]
            : []),
          // Clients Review 3 R01: the mail service's events, as the API's History words them:
          // Selma's Resend was delivered; the later reminder bounced.
          ...(name === 'Selma Shields'
            ? [
                {
                  id: uuid('0e00', i * 10 + 5),
                  at: ago(30),
                  kind: 'RESENT' as const,
                  label: 'Form resent: the email was delivered',
                  by: people[who]?.name ?? null,
                },
                {
                  id: uuid('0e00', i * 10 + 6),
                  at: ago(6),
                  kind: 'REMINDER' as const,
                  label:
                    'Reminder email bounced: the mailbox did not take it (it may be full or unavailable)',
                  by: people[who]?.name ?? null,
                },
              ]
            : []),
        ];
        return {
          id: uuid('0a00', i + 1),
          recipient: {
            kind: i === 6 ? 'LEAD' : 'CLIENT',
            id: uuid('1c00', i + 1),
            name,
            email: `${first.toLowerCase()}@example.test`,
            phone: `(555) 040-${String(1000 + i)}`,
            // USABILITY-03: the first form's client works with the team mock's Sam Staff.
            assignedUserId: i === 0 ? samStaffId() : null,
          },
          form: { id: form?.id ?? uuid('0f00', 1), name: form?.name ?? 'Form' },
          service: {
            id: uuid('0e10', f + 1),
            name:
              form?.category === 'BUSINESS_TAX'
                ? 'Business Tax'
                : form?.category === 'BOOKKEEPING'
                  ? 'Bookkeeping'
                  : 'Personal Tax',
          },
          status,
          sentAt: ago(sent),
          lastActivityAt: last === null ? null : ago(last),
          assignedTo: people[who] ?? null,
          dueOn: day(-24 * 7),
          expiresOn: day(-24 * 30),
          // EXPIRY-01: the exact time; the mock's are 11:59 PM New York on that day.
          expiresAt: `${day(-24 * 30)}T04:59:59.999Z`,
          formVersionId: form?.id ?? null,
          submittedAt: submitted && last !== null ? ago(last) : null,
          completedAt: status === 'COMPLETED' && last !== null ? ago(last - 1) : null,
          completedBy: status === 'COMPLETED' ? (people[who] ?? null) : null,
          progress: {
            percent: submitted ? 100 : status === 'IN_PROGRESS' ? 45 : 0,
            allQuestionsAnswered: submitted,
            // BK-02.2: Kendra's Bookkeeping form was sent with two documents still to come.
            requiredDocumentsUploaded: submitted && name !== 'Kendra Gill',
            submitted,
            readyForReview: status === 'SUBMITTED' || status === 'UNDER_REVIEW',
          },
          documents: submitted
            ? (name === 'Kendra Gill'
                ? BOOKKEEPING_FILES
                : name === 'Clara Voss'
                  ? []
                  : ANNUAL_FILES
              ).map(([fileName, slot], k) => ({
                id: uuid('0d00', i * 10 + k),
                fileName,
                contentType: fileName.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf',
                questionLabel: questionOf(slot),
                slot,
                uploadedAt: ago((last ?? 0) + 1),
                scanStatus: 'CLEAN' as const,
              }))
            : [],
          notes: submitted
            ? [
                {
                  id: uuid('0c00', i),
                  text:
                    name === 'Kendra Gill'
                      ? 'Client will send the remaining documents later.'
                      : 'Client provided all requested documents. Looks complete.',
                  by: people[who] ?? null,
                  at: ago(last ?? 0),
                },
              ]
            : [],
          history,
          communications: history.filter((h) => ['SENT', 'RESENT', 'REMINDER'].includes(h.kind)),
          revisionNote: null,
          // Intake Review 2 23-g: the mock firm numbers its forms (Auto-generate submission ID on).
          submissionId: submissionIdOf(i + 1),
          // R2-19b/21: an open form sent by email has its secure link on (Owen: none, no login).
          secureLink: ['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION'].includes(status)
            ? {
                active: name !== 'Owen Hartley',
                expiresAt: name !== 'Owen Hartley' ? ago(-24 * 20) : null,
              }
            : { active: false, expiresAt: null },
        };
      });
  return {
    forms,
    assigned,
    drafts: [],
    settings: defaultSettings(),
    changes: empty
      ? []
      : [
          {
            id: uuid('0b00', 1),
            at: ago(2),
            label: 'Updated form expiration to 14 days',
            by: 'Morgan Avery',
          },
        ],
    idempotent: new Map(),
    live: new Set(forms.map((f) => f.id)),
    next: 100,
  };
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
 * The intake forms sent to one client, as `api.intakeForms` holds them: the Client Portal's form
 * counts are made from these, as the API counts the client's intakes.
 */
export function mockIntakeFormsOfClient(clientId: string): readonly { status: IntakeStatus }[] {
  return storeFor({}).assigned.filter(
    (r) => r.recipient.kind === 'CLIENT' && r.recipient.id === clientId,
  );
}

// As the API's TAB_STATUSES: "all" is every sent form that is not archived.
const TAB_STATUS: Record<string, readonly IntakeStatus[]> = {
  all: [
    'SENT',
    'IN_PROGRESS',
    'SUBMITTED',
    'NEEDS_CORRECTION',
    'UNDER_REVIEW',
    'COMPLETED',
    'EXPIRED',
  ],
  sent: ['SENT'],
  in_progress: ['IN_PROGRESS', 'NEEDS_CORRECTION'],
  submitted: ['SUBMITTED', 'UNDER_REVIEW'],
  completed: ['COMPLETED'],
  expired: ['EXPIRED'],
  open: ['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION', 'SUBMITTED', 'UNDER_REVIEW'],
  archived: ['ARCHIVED'],
};

const toRow = (r: AssignedFormRecord): AssignedFormRow => ({
  id: r.id,
  recipient: r.recipient,
  form: r.form,
  service: r.service,
  status: r.status,
  sentAt: r.sentAt,
  lastActivityAt: r.lastActivityAt,
  assignedTo: r.assignedTo,
  dueOn: r.dueOn,
  expiresOn: r.expiresOn,
  expiresAt: r.expiresAt,
});

/** `api.intakeForms` in mock mode. */
export function createIntakeFormsMock(options: Options = {}): IntakeFormsClient {
  const role = options.role ?? 'OWNER';
  const s = storeFor(options);
  const me = role === 'STAFF' ? staff(3, 'Daniel Okafor') : staff(1, 'Morgan Avery');
  const sees = (r: AssignedFormRecord) => role !== 'STAFF' || r.assignedTo?.userId === me.userId;
  const find = (id: string) => {
    const r = s.assigned.find((x) => x.id === id);
    if (!r || !sees(r)) throw fail(404, 'NOT_FOUND', 'Not found');
    return r;
  };
  const findForm = (id: string) => {
    const f = s.forms.find((x) => x.id === id);
    if (!f) throw fail(404, 'NOT_FOUND', 'Not found');
    return f;
  };
  /** INTAKE-ACCESS-02: each form's switches (a published form shares by link until turned off). */
  const shares = new Map<string, { sharing: boolean; portalPublished: boolean }>();
  const mainLinkOf = (f: IntakeFormDetail) => {
    const kind = KIND_OF_CATEGORY[f.category];
    const open = (x: IntakeFormDetail) => x.isTemplate && x.status !== 'RETIRED';
    const main = s.forms.find((x) => open(x) && x.service && x.service.id === f.service?.id);
    if (!kind || main !== f) return null;
    const url = beginOnlinePageUrl(PORTAL, 'lvp', kind);
    return {
      kind: 'INTAKE_FORM' as const,
      itemId: f.id,
      url,
      embedCode: publicIntakeEmbedCode(url, f.name),
      buttonCode: publicButtonCode(url, f.name),
      portalEntryUrl: publicPortalEntryUrl(PORTAL, 'lvp'),
      state: !s.live.has(f.id)
        ? ('DRAFT' as const)
        : kind === MOCK_NOT_ON_BEGIN_ONLINE
          ? ('HIDDEN' as const)
          : ('LIVE' as const),
    };
  };
  /** Intake Review 2 P4-16: each form's share link generation (Make a New Link adds one). */
  const linkVersions = new Map<string, number>();
  const shareOf = (id: string): IntakeShare => {
    const f = findForm(id);
    const shareable = s.live.has(f.id) && f.status !== 'RETIRED';
    const main = mainLinkOf(f);
    const set = shares.get(id) ?? { sharing: shareable && !main, portalPublished: false };
    // The share link's token: 43 base64url characters, as the API's; its generation (P4-16) last.
    const version = String(linkVersions.get(id) ?? 0).padStart(2, '0');
    const url = `${PORTAL}/lvp/start/${f.id.replace(/-/g, '')}mockshare${version}`;
    return {
      templateId: f.id,
      main: main !== null,
      shareable,
      sharing: !main && set.sharing,
      portalPublished: set.portalPublished,
      link:
        main ??
        (set.sharing
          ? {
              kind: 'INTAKE_FORM',
              itemId: f.id,
              url,
              embedCode: publicIntakeEmbedCode(url, f.name),
              buttonCode: publicButtonCode(url, f.name),
              portalEntryUrl: publicPortalEntryUrl(PORTAL, 'lvp'),
              state: 'LIVE',
            }
          : null),
    };
  };
  const managers = () => {
    if (role === 'STAFF') throw fail(403, 'FORBIDDEN', 'This action is not permitted');
  };
  /** Intake Forms Review 3 (R2-24c), as the API: each builder action by its own permission. */
  const needs = (capability: PermissionCapability) => {
    if (!mockGrantsOf('INTAKE_FORMS', role).includes(capability))
      throw fail(403, 'FORBIDDEN', 'You do not have access to this action');
  };
  const event = (r: AssignedFormRecord, kind: AssignedFormEvent['kind'], label: string) => {
    const e: AssignedFormEvent = {
      id: uuid('0e00', s.next++),
      at: new Date().toISOString(),
      kind,
      label,
      by: me.name,
    };
    r.history.push(e);
    if (['SENT', 'RESENT', 'REMINDER'].includes(kind)) r.communications.push(e);
    r.lastActivityAt = e.at;
  };
  /**
   * The version a record was sent with (18d: the detail shows that version's own sections). The
   * records were sent with the Annual Tax form, the Payroll Setup Form's record with the Payroll
   * form and a few payroll answers of its own.
   */
  const payroll = (r: AssignedFormRecord) =>
    s.forms.find((f) => f.id === r.form.id)?.category === 'PAYROLL';
  /** BK-02.2: one record holds a real Bookkeeping form, its documents to be provided later. */
  const bookkeeping = (r: AssignedFormRecord) => r.recipient.name === 'Kendra Gill';
  /** BD-02.3: one record holds a real Business Development form. */
  const advisory = (r: AssignedFormRecord) => r.recipient.name === 'Clara Voss';
  const answersOf = (r: AssignedFormRecord): IntakeAnswers => {
    const answers = mockIntakeAnswers(r);
    if (bookkeeping(r)) return bookkeepingAnswers(r, answers);
    if (advisory(r)) return advisoryAnswers(r, answers);
    if (!payroll(r) || Object.keys(answers).length === 0) return answers;
    return {
      fullName: r.recipient.name,
      email: answers['email'] ?? null,
      phone: answers['phone'] ?? null,
      businessName: `${r.recipient.name.split(' ').at(-1) ?? 'Sample'} Garden Supply (sample)`,
      totalEmployees: 12,
      fullTimeEmployees: 9,
      partTimeEmployees: 3,
      workStates: ['GA', 'AL'],
      workLocations: [
        { id: 'w1', state: 'GA', workTypes: ['ON_SITE', 'REMOTE'], localities: 'Atlanta' },
        { id: 'w2', state: 'AL', workTypes: ['REMOTE'], localities: null },
      ],
      multiStateEmployees: 'NO',
      startDate: '2026-10-01',
      firstPayDate: '2026-10-16',
      payrollApprover: 'PRIMARY_CONTACT',
    };
  };
  const toView = (r: AssignedFormRecord): IntakeView => ({
    id: r.id,
    status: r.status,
    service: {
      id: r.service?.id ?? uuid('0e10', 1),
      name: r.service?.name ?? 'Personal Tax',
      kind: bookkeeping(r)
        ? 'BOOKKEEPING'
        : advisory(r)
          ? 'BUSINESS_DEVELOPMENT'
          : payroll(r)
            ? 'PAYROLL'
            : 'ANNUAL_TAX',
    },
    engagement: {
      id: uuid('1e00', 1),
      title: `2025 ${r.service?.name ?? 'Personal Tax'}`,
      taxYear: 2025,
    },
    formVersion: 1,
    version: 1,
    dueOn: r.dueOn,
    correctionNote: r.status === 'NEEDS_CORRECTION' ? r.revisionNote : null,
    correctionRequestedAt: r.status === 'NEEDS_CORRECTION' ? r.lastActivityAt : null,
    submittedAt: r.submittedAt,
    // Review 3 Missing 05: the return it was sent from, and when the first submission reached it.
    taxReturn: returnLinks().get(r.id)?.taxReturn ?? null,
    returnReceivedAt: returnLinks().get(r.id)?.receivedAt ?? null,
    createdAt: r.sentAt ?? new Date().toISOString(),
    updatedAt: r.lastActivityAt ?? new Date().toISOString(),
    definition: bookkeeping(r)
      ? INTAKE_FORMS.BOOKKEEPING!
      : advisory(r)
        ? INTAKE_FORMS.BUSINESS_DEVELOPMENT!
        : payroll(r)
          ? INTAKE_FORMS.PAYROLL!
          : INTAKE_FORMS.ANNUAL_TAX!,
    answers: answersOf(r),
    savedSteps: [],
    locked: !['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION'].includes(r.status),
    uploads: r.documents.map((d) => ({
      documentId: d.id,
      slot: d.slot ?? '',
      fileName: d.fileName,
      contentType: d.contentType,
      sizeBytes: 120_000,
      scanStatus: d.scanStatus,
      createdAt: d.uploadedAt,
    })),
    // Intake guide A SH-04.1: a payroll form is signed by drawing here, any other by typing.
    signature: r.submittedAt
      ? {
          printedName: r.recipient.name,
          typedSignature: r.recipient.name,
          method: payroll(r) ? 'DRAWN' : 'TYPED',
          title: null,
          signedAt: r.submittedAt,
          agreements: [{ title: 'Client Intake Agreement (sample)', version: 2 }],
          imagePng: payroll(r) ? SAMPLE_DRAWING : null,
        }
      : null,
  });
  const setStatus = (r: AssignedFormRecord, status: IntakeStatus) => {
    r.status = status;
    r.progress.readyForReview = status === 'SUBMITTED' || status === 'UNDER_REVIEW';
  };
  /**
   * Resend or Remind (19b as the API): only an open form (409 INVALID_STATUS otherwise), and the
   * true result. Owen Hartley stands for a client with no portal sign-in: nothing reaches him,
   * and History says so.
   */
  const nudge = async (
    id: string,
    kind: 'resend' | 'remind',
    body?: RemindIntakeRequest,
  ): Promise<AssignedFormRecord> => {
    if (body) parseInput(RemindIntakeRequest, body);
    await mockDelay();
    const r = find(id);
    if (!['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION'].includes(r.status))
      throw fail(409, 'INVALID_STATUS', 'Only open forms can be resent or reminded');
    const missed = r.recipient.name === 'Owen Hartley';
    const which = kind === 'resend' ? 'Resend' : 'Reminder';
    event(
      r,
      kind === 'resend' ? 'RESENT' : 'REMINDER',
      missed
        ? `${which} not delivered: the client has no portal sign-in`
        : kind === 'resend'
          ? 'Form resent'
          : 'Reminder sent',
    );
    return {
      ...copy(r),
      delivery: missed
        ? {
            status: 'FAILED',
            reason:
              'Nothing was sent: this client has no client portal login yet, and the form opens in the portal. Invite them to the portal, then use Resend.',
            acceptedAt: null,
            providerRef: null,
          }
        : {
            status: 'SENT',
            reason: null,
            acceptedAt: new Date().toISOString(),
            providerRef: 'mock-message-id',
          },
    };
  };

  return {
    summary: async () => {
      await mockDelay();
      const rows = s.assigned.filter(sees);
      const n = (statuses: readonly IntakeStatus[]) =>
        rows.filter((r) => statuses.includes(r.status)).length;
      const has = rows.length > 0;
      return {
        total: { value: rows.length, previous: has ? 20 : null },
        sent: {
          value: n([
            'SENT',
            'IN_PROGRESS',
            'SUBMITTED',
            'UNDER_REVIEW',
            'COMPLETED',
            'NEEDS_CORRECTION',
          ]),
          previous: has ? 14 : null,
        },
        inProgress: { value: n(['IN_PROGRESS', 'NEEDS_CORRECTION']), previous: has ? 7 : null },
        completed: { value: n(['COMPLETED']), previous: has ? 2 : null },
        expired: { value: n(['EXPIRED']), previous: has ? 5 : null },
        byStatus: {
          notStarted: n(['SENT']),
          inProgress: n(['IN_PROGRESS', 'NEEDS_CORRECTION']),
          submitted: n(['SUBMITTED', 'UNDER_REVIEW']),
          completed: n(['COMPLETED']),
          expired: n(['EXPIRED']),
        },
      };
    },
    list: async (query = {}) => {
      await mockDelay();
      const q = parseInput(AssignedFormsQuery, query);
      const search = q.search?.toLowerCase() ?? '';
      const rows = s.assigned
        .filter(sees)
        .filter((r) => (TAB_STATUS[q.tab] ?? []).includes(r.status))
        .filter(
          (r) =>
            !search ||
            [
              r.recipient.name,
              r.recipient.email ?? '',
              r.form.name,
              r.service?.name ?? '',
              r.status,
            ].some((t) => t.toLowerCase().includes(search)),
        )
        .filter((r) => !q.assignedUserId || r.assignedTo?.userId === q.assignedUserId)
        .filter((r) => !q.formId || r.form.id === q.formId)
        .filter((r) => !q.serviceId || r.service?.id === q.serviceId)
        .filter(
          (r) => !q.clientId || (r.recipient.kind === 'CLIENT' && r.recipient.id === q.clientId),
        )
        .filter((r) => !q.from || (r.sentAt ?? '').slice(0, 10) >= q.from)
        .filter((r) => !q.to || (r.sentAt ?? '').slice(0, 10) <= q.to)
        .sort((a, b) => Date.parse(b.sentAt ?? '') - Date.parse(a.sentAt ?? ''))
        .map(toRow);
      const start = (q.page - 1) * q.pageSize;
      return {
        items: copy(rows.slice(start, start + q.pageSize)),
        total: rows.length,
        page: q.page,
        pageSize: q.pageSize,
      };
    },

    send: async (body) => {
      await mockDelay();
      const input = parseInput(SendIntakeFormRequest, body);
      const again = s.idempotent.get(input.idempotencyKey);
      if (again) {
        const r = find(again);
        return {
          form: toRow(r),
          delivery: {
            channel: input.channel,
            status: 'SENT',
            to: 'c***@example.test',
            portalNotice: true,
            reason: null,
            acceptedAt: null,
            providerRef: null,
          },
        };
      }
      // The API's refusals, in its order (intake-send.service.ts). The mock knows no services, so
      // a subject with "noservice" stands for a client with no active service for the form.
      if (input.channel === 'SMS')
        throw fail(400, 'SMS_UNAVAILABLE', 'Text messages are not available for intake forms yet');
      const rc = input.recipient;
      if (rc.kind === 'LEAD' && input.channel === 'PORTAL')
        throw fail(409, 'PORTAL_UNAVAILABLE', 'A lead has no portal access: choose Email');
      if (rc.kind === 'NEW_CONTACT')
        throw fail(503, 'LEAD_LINK_UNAVAILABLE', 'Forms for new contacts are not available yet');
      const form = findForm(input.formId);
      if (form.status !== 'PUBLISHED')
        throw fail(409, 'FORM_NOT_PUBLISHED', 'Publish this form before sending it');
      // Clients Review Two N8-23 as the API: no active service is needed (the API links the form
      // to a pending request for the service), so a send is never refused for that.
      // Review 3 Missing 05, as the API: only the client's own return (400 on taxReturnId).
      const forReturn =
        input.taxReturnId && rc.kind === 'CLIENT' && taxReturnMockOf(rc.id, input.taxReturnId)
          ? taxReturnMockRef(input.taxReturnId)
          : null;
      if (input.taxReturnId && !forReturn)
        throw fail(400, 'VALIDATION_FAILED', "That tax return is not this client's");
      const open = s.assigned.find(
        (r) =>
          r.recipient.id === rc.id &&
          r.form.id === form.id &&
          ['SENT', 'IN_PROGRESS'].includes(r.status),
      );
      if (open)
        throw fail(
          409,
          'FORM_ALREADY_OPEN',
          'This recipient already has this form open: resend it instead',
        );
      const n = s.next++;
      const at = new Date().toISOString();
      // A client or a lead gets this far (as with the API).
      const r: AssignedFormRecord = {
        id: uuid('0a00', n),
        recipient: {
          kind: rc.kind,
          id: rc.id,
          name: 'Selected recipient',
          email: null,
          phone: null,
          assignedUserId: null,
        },
        form: { id: form.id, name: form.name },
        service: form.service,
        status: 'SENT',
        sentAt: at,
        lastActivityAt: at,
        assignedTo: input.assignedUserId
          ? { userId: input.assignedUserId, name: 'Assigned member' }
          : me,
        dueOn: input.dueOn ?? null,
        // EXPIRY-01: a chosen time, else a whole day, else the default of 14 days; null: never.
        expiresOn: input.expiresAt
          ? input.expiresAt.slice(0, 10)
          : input.expiresAt === null
            ? null
            : (input.expiresOn ?? day(-24 * 14)),
        expiresAt:
          input.expiresAt !== undefined
            ? input.expiresAt
            : input.expiresOn === null
              ? null
              : `${input.expiresOn ?? day(-24 * 14)}T23:59:59.999Z`,
        formVersionId: form.id,
        // 23-g, as the database: numbered while Auto-generate submission ID is on.
        submissionId: s.settings.general.autoSubmissionId
          ? submissionIdOf(s.assigned.length + 1)
          : null,
        submittedAt: null,
        completedAt: null,
        completedBy: null,
        progress: {
          percent: 0,
          allQuestionsAnswered: false,
          requiredDocumentsUploaded: false,
          submitted: false,
          readyForReview: false,
        },
        documents: [],
        notes: [],
        history: [],
        communications: [],
        revisionNote: null,
        // R2-19b/21: an emailed form carries a secure link of up to 30 days.
        secureLink:
          input.channel === 'EMAIL'
            ? { active: true, expiresAt: ago(-24 * 14) }
            : { active: false, expiresAt: null },
      };
      event(r, 'SENT', `Form sent by ${input.channel.toLowerCase()}`);
      s.assigned.unshift(r);
      if (forReturn && input.taxReturnId) {
        // The portal is another site in mock mode: "autosubmit" in the subject stands for the
        // client submitting at once. As the API, the first submission marks it received, once.
        const submitted = input.subject.toLowerCase().includes('autosubmit');
        if (submitted) {
          setStatus(r, 'SUBMITTED');
          r.submittedAt = at;
          r.progress.submitted = true;
          event(r, 'SUBMITTED', 'Form submitted by the client');
        }
        returnLinks().set(r.id, {
          clientId: rc.id,
          taxReturn: {
            id: input.taxReturnId,
            taxYear: forReturn.taxYear,
            formType: formTypeOf(forReturn.taxReturn.label),
          },
          receivedAt: submitted ? at : null,
        });
      }
      // A9: a form sent for an appointment shows on that appointment.
      if (input.appointmentId)
        appointmentIntakes().set(input.appointmentId, {
          id: r.id,
          name: form.name,
          completed: false,
        });
      form.usageCount += 1;
      form.lastUsedAt = at;
      s.idempotent.set(input.idempotencyKey, r.id);
      // "undelivered" in the subject: the form is kept but nothing reached the client, as the API
      // answers when the client has no portal sign-in for the bell and its email copy.
      const undelivered = input.subject.toLowerCase().includes('undelivered');
      return {
        form: toRow(r),
        delivery: {
          channel: input.channel,
          status: undelivered ? 'FAILED' : 'SENT',
          to: input.channel === 'PORTAL' ? 'Client portal' : 'c***@example.test',
          // 19b: the portal notice and, when nothing went out, why (as the API says it).
          portalNotice: !undelivered,
          // 19b: the mail service's acceptance of the email: its time and short reference.
          acceptedAt: !undelivered && input.channel === 'EMAIL' ? '2026-11-19T15:04:00.000Z' : null,
          providerRef: !undelivered && input.channel === 'EMAIL' ? '0100019a' : null,
          reason: undelivered
            ? 'Nothing was sent: this client has no client portal login yet, and the form opens in the portal. Invite them to the portal, then use Resend.'
            : null,
        },
      };
    },
    sendDrafts: async () => {
      await mockDelay();
      return copy(s.drafts);
    },
    saveSendDraft: async (body, draftId) => {
      await mockDelay();
      const data = parseInput(SaveSendDraftRequest, body) as Record<string, unknown>;
      const existing = draftId ? s.drafts.find((d) => d.id === draftId) : undefined;
      if (draftId && !existing) throw fail(404, 'NOT_FOUND', 'Not found');
      const d: SendDraft = existing ?? {
        id: uuid('0b10', s.next++),
        data,
        updatedAt: new Date().toISOString(),
      };
      d.data = copy(data);
      d.updatedAt = new Date().toISOString();
      if (!existing) s.drafts.push(d);
      return copy(d);
    },

    record: async (id) => {
      await mockDelay();
      return copy(find(id));
    },
    responses: async (id) => {
      await mockDelay();
      return toView(find(id));
    },
    addNote: async (id, body) => {
      await mockDelay();
      const { text } = parseInput(AddFormNoteRequest, body);
      const r = find(id);
      const note = { id: uuid('0c00', s.next++), text, by: me, at: new Date().toISOString() };
      r.notes.push(note);
      return copy(note);
    },
    update: async (id, body) => {
      await mockDelay();
      const input = parseInput(UpdateAssignedFormRequest, body);
      const r = find(id);
      if (input.assignedUserId) {
        // As the API: a Staff member takes only a form of their own client or lead.
        const member = teamFixtures().find((m) => m.user.id === input.assignedUserId);
        if (!member || member.status !== 'ACTIVE')
          throw new ApiRequestError(409, 'NOT_A_MEMBER', 'The assignee is not an active member');
        if (member.role === 'STAFF' && member.user.id !== r.recipient.assignedUserId)
          throw new ApiRequestError(
            409,
            'CLIENT_NOT_ASSIGNED',
            'This client is not assigned to that staff member',
          );
      }
      if (input.assignedUserId !== undefined) {
        r.assignedTo = input.assignedUserId
          ? { userId: input.assignedUserId, name: 'Assigned member' }
          : null;
        event(r, 'ASSIGNED', 'Assigned staff changed');
      }
      if (input.dueOn !== undefined) r.dueOn = input.dueOn;
      if (input.expiresAt !== undefined || input.expiresOn !== undefined) {
        // EXPIRY-01: later than now, as the API says on the field.
        const at =
          input.expiresAt !== undefined
            ? input.expiresAt
            : input.expiresOn
              ? `${input.expiresOn}T23:59:59.999Z`
              : null;
        if (at && Date.parse(at) <= Date.now())
          throw new ApiRequestError(400, 'VALIDATION_FAILED', LATER, undefined, undefined, [
            { path: 'expiresAt', message: LATER },
          ]);
        r.expiresAt = at;
        r.expiresOn = at ? at.slice(0, 10) : null;
        if (r.status === 'EXPIRED' && (at === null || Date.parse(at) > Date.now()))
          setStatus(r, 'SENT');
        event(r, 'EXTENDED', 'Expiration extended');
      }
      return copy(r);
    },
    // 19b as the API: only an open form, and the answer says what really happened.
    resend: async (id) => nudge(id, 'resend'),
    remind: async (id, body = {}) => nudge(id, 'remind', body),
    // R2-19b/21 as the API: the emailed link off at once, kept in History.
    turnOffSecureLink: async (id) => {
      await mockDelay();
      const r = find(id);
      needs('EDIT');
      if (r.secureLink.expiresAt) {
        r.secureLink = { active: false, expiresAt: null };
        event(r, 'LINK_OFF', 'Secure link turned off');
      }
      return copy(r);
    },
    markReviewed: async (id) => {
      await mockDelay();
      const r = find(id);
      if (!['SUBMITTED', 'UNDER_REVIEW'].includes(r.status))
        throw fail(409, 'INVALID_STATUS', 'Only a submitted form can be marked reviewed');
      setStatus(r, 'COMPLETED');
      r.completedAt = new Date().toISOString();
      r.completedBy = me;
      event(r, 'COMPLETED', 'Marked as completed');
      return toView(r);
    },
    // Clients Review Two N8-17 as the API: completed, and the client New → Active (no client list
    // in this mock, so only the form changes here).
    accept: async (id) => {
      await mockDelay();
      const r = find(id);
      if (!['SUBMITTED', 'UNDER_REVIEW'].includes(r.status))
        throw fail(409, 'INVALID_STATUS', 'Only a submitted form can be accepted');
      setStatus(r, 'COMPLETED');
      r.completedAt = new Date().toISOString();
      r.completedBy = me;
      event(r, 'COMPLETED', 'Accepted');
      return toView(r);
    },
    requestRevision: async (id, body) => {
      await mockDelay();
      managers();
      const { note } = parseInput(RequestIntakeCorrectionRequest, body);
      const r = find(id);
      if (!['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED'].includes(r.status))
        throw fail(409, 'INVALID_STATUS', 'Only a submitted form can be revised');
      setStatus(r, 'NEEDS_CORRECTION');
      r.revisionNote = note;
      event(r, 'REVISION_REQUESTED', 'Revision requested');
      return toView(r);
    },
    archive: async (id) => {
      await mockDelay();
      const r = find(id);
      setStatus(r, 'ARCHIVED');
      event(r, 'ARCHIVED', 'Form archived');
      return copy(r);
    },
    // Intake Forms Review 3 (R2-24c), as the API: the same record back, by its own facts.
    restore: async (id) => {
      await mockDelay();
      const r = find(id);
      if (r.status === 'ARCHIVED') {
        setStatus(r, r.submittedAt ? 'SUBMITTED' : 'SENT');
        event(r, 'RESTORED' as never, 'Form restored');
      }
      return copy(r);
    },
    exportPdf: async (id) => {
      await mockDelay();
      const r = find(id);
      return {
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(`Mock PDF: ${r.form.name} - ${r.recipient.name}`)}`,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      };
    },

    forms: async (query = {}) => {
      await mockDelay();
      const q = parseInput(IntakeFormsQuery, query);
      const search = q.search?.toLowerCase() ?? '';
      // As the API's list: a form with a published version shows it, even under a new draft.
      const shown = (f: IntakeFormDetail) =>
        f.status === 'DRAFT' && s.live.has(f.id) ? { ...f, status: 'PUBLISHED' as const } : f;
      const rows = s.forms
        .map(shown)
        // Intake Review 2 24c-i, as the API: the Archived view lists only the archived ones.
        .filter((f) => f.archived === (q.archived === 'true'))
        .filter((f) => q.templates === 'all' || String(f.isTemplate) === q.templates)
        .filter((f) => !q.category || f.category === q.category)
        .filter((f) => !q.status || f.status === q.status)
        .filter((f) => !search || f.name.toLowerCase().includes(search))
        .sort((a, b) =>
          q.sort === 'name'
            ? a.name.localeCompare(b.name)
            : q.sort === 'used'
              ? b.usageCount - a.usageCount
              : q.sort === 'recent'
                ? Date.parse(b.lastUsedAt ?? '0') - Date.parse(a.lastUsedAt ?? '0')
                : Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
        );
      return rows.map(
        ({
          internalNotes: _n,
          sections: _s,
          settings: _st,
          version: _v,
          publishedAt: _p,
          ...item
        }) => copy(item),
      );
    },
    librarySummary: async () => {
      await mockDelay();
      // The same rows as the library's list (every form not archived), as the API counts them.
      const templates = s.forms.filter((f) => f.status !== 'RETIRED');
      const month = Date.now() - 30 * 24 * HOUR;
      const categories = [...new Set(templates.map((f) => f.category))];
      const most = Math.max(0, ...templates.map((f) => f.usageCount));
      return {
        total: templates.length,
        mostUsed: most > 0 ? templates.filter((f) => f.usageCount === most).length : 0,
        custom: templates.filter((f) => f.custom).length,
        updatedLast30Days: templates.filter((f) => Date.parse(f.updatedAt) >= month).length,
        byCategory: categories.map((category) => ({
          category,
          count: templates.filter((f) => f.category === category).length,
        })),
      };
    },
    form: async (id) => {
      await mockDelay();
      return copy(findForm(id));
    },
    createForm: async (body) => {
      await mockDelay();
      needs('CREATE');
      const input = parseInput(SaveIntakeFormRequest, body);
      const source =
        input.startFrom && input.startFrom.kind !== 'SCRATCH'
          ? findForm(input.startFrom.formId)
          : null;
      const at = new Date().toISOString();
      const sections = input.sections
        ? input.sections.map((sec) => ({
            ...sec,
            description: sec.description ?? null,
            questions: sec.questions.map((q) => ({ ...q, help: q.help ?? null })),
          }))
        : (source?.sections ?? []);
      // The service chosen (its forms' category), as the API files a form under its service.
      const service = input.serviceId
        ? s.forms.find((form) => form.service?.id === input.serviceId)
        : undefined;
      if (input.serviceId && !service) {
        throw fail(404, 'NOT_FOUND', 'Not found');
      }
      // Review Two 17c as the API (intake-builder.service.ts serviceFor): with no service named,
      // the firm's service of the category; none (an Other form has none) is a 400.
      const filed =
        service ??
        (input.category === 'OTHER'
          ? undefined
          : s.forms.find((form) => form.category === input.category && form.service));
      if (!filed) throw fail(400, 'VALIDATION_FAILED', 'Choose the service this form is for');
      const f: IntakeFormDetail = {
        id: uuid('0f00', s.next++),
        name: input.name,
        category: filed.category,
        service: filed.service ?? null,
        description: input.description ?? null,
        archived: false,
        isTemplate: input.isTemplate,
        custom: true,
        status: 'DRAFT',
        questionCount: sections.reduce(
          (n, sec) =>
            n +
            sec.questions.filter((q) => q.type !== 'SECTION_BREAK' && q.type !== 'INSTRUCTION_TEXT')
              .length,
          0,
        ),
        usageCount: 0,
        lastUsedAt: null,
        updatedAt: at,
        owner: me,
        internalNotes: input.internalNotes ?? null,
        sections: copy(sections),
        settings: {
          requireAllQuestions: input.settings?.requireAllQuestions ?? false,
          allowFileUploads: input.settings?.allowFileUploads ?? true,
          requireSignature: input.settings?.requireSignature ?? false,
          showProgressBar: input.settings?.showProgressBar ?? true,
          expiresAfterDays: input.settings?.expiresAfterDays ?? null,
          successMessage: input.settings?.successMessage ?? null,
          colors: input.settings?.colors ?? null,
        },
        version: 1,
        publishedAt: null,
      };
      s.forms.push(f);
      return copy(f);
    },
    saveForm: async (id, body) => {
      await mockDelay();
      needs('EDIT');
      const input = parseInput(SaveIntakeFormRequest, body);
      const f = findForm(id);
      if (f.status === 'RETIRED') throw fail(409, 'INVALID_STATUS', 'This form is archived');
      // Intake guide A SH-02.2, as the API: a form stays with its service and so its agreement.
      if (input.category !== f.category || (input.serviceId && input.serviceId !== f.service?.id)) {
        throw fail(400, 'VALIDATION_FAILED', "A form's service cannot change");
      }
      // As the API: a published version stays as it is; the changes are the next draft version.
      if (f.status === 'PUBLISHED') {
        f.version += 1;
        f.status = 'DRAFT';
        f.publishedAt = null;
      }
      f.name = input.name;
      f.description = input.description ?? null;
      f.internalNotes = input.internalNotes ?? null;
      if (input.sections) {
        f.sections = input.sections.map((sec) => ({
          ...sec,
          description: sec.description ?? null,
          questions: sec.questions.map((q) => ({
            ...q,
            help: q.help ?? null,
            required: q.required ?? false,
          })),
        }));
        f.questionCount = f.sections.reduce((n, sec) => n + sec.questions.length, 0);
      }
      if (input.settings)
        Object.assign(
          f.settings,
          Object.fromEntries(Object.entries(input.settings).filter(([, v]) => v !== undefined)),
        );
      f.updatedAt = new Date().toISOString();
      return copy(f);
    },
    publishForm: async (id) => {
      await mockDelay();
      needs('EDIT');
      const f = findForm(id);
      const bad = f.sections
        .flatMap((sec) => sec.questions)
        .find(
          (q) =>
            ['MULTIPLE_CHOICE', 'CHECKBOXES', 'DROPDOWN'].includes(q.type) && !q.options?.length,
        );
      if (bad) throw fail(400, 'FORM_INCOMPLETE', `Add options to "${bad.label}"`);
      if (f.sections.length === 0) throw fail(400, 'FORM_INCOMPLETE', 'Add at least one section');
      f.status = 'PUBLISHED';
      f.publishedAt = new Date().toISOString();
      s.live.add(f.id);
      return copy(f);
    },
    duplicateForm: async (id, asTemplate = false, formId?: string) => {
      void formId;
      await mockDelay();
      needs('CREATE');
      const f = findForm(id);
      const d: IntakeFormDetail = {
        ...copy(f),
        id: uuid('0f00', s.next++),
        name: `${f.name} (Copy)`,
        status: 'DRAFT',
        isTemplate: asTemplate || f.isTemplate,
        custom: true,
        usageCount: 0,
        lastUsedAt: null,
        publishedAt: null,
        updatedAt: new Date().toISOString(),
        owner: me,
      };
      s.forms.push(d);
      return copy(d);
    },
    archiveForm: async (id) => {
      await mockDelay();
      needs('DELETE');
      const f = findForm(id);
      f.status = 'RETIRED';
      f.archived = true;
      s.live.delete(f.id);
      return copy(f);
    },
    // Intake Review 2 24c-i, as the API: Delete brings it back as a draft to publish.
    restoreForm: async (id) => {
      await mockDelay();
      needs('DELETE');
      const f = findForm(id);
      if (f.archived) {
        f.archived = false;
        f.status = 'DRAFT';
        f.updatedAt = new Date().toISOString();
      }
      return copy(f);
    },
    publicLink: async (id) => {
      await mockDelay();
      const link = mainLinkOf(findForm(id));
      if (!link) throw fail(404, 'NOT_FOUND', 'Not found');
      return link;
    },
    share: async (id) => {
      await mockDelay();
      return shareOf(id);
    },
    saveShare: async (id, body) => {
      await mockDelay();
      needs('MANAGE');
      const input = parseInput(SaveIntakeShareRequest, body);
      const before = shareOf(id);
      if ((input.sharing || input.portalPublished) && !before.shareable) {
        throw fail(409, 'NOT_SHAREABLE', 'Publish the form before you share it');
      }
      shares.set(id, {
        sharing: input.sharing && !before.main,
        portalPublished: input.portalPublished,
      });
      return shareOf(id);
    },
    // P4-16, as the API: a new link generation; a main form has no link of its own (409).
    rotateShare: async (id) => {
      await mockDelay();
      needs('MANAGE');
      const before = shareOf(id);
      if (before.main)
        throw fail(409, 'NOT_SHAREABLE', 'This form is reached through its Begin Online page');
      linkVersions.set(id, (linkVersions.get(id) ?? 0) + 1);
      return shareOf(id);
    },

    settings: async () => {
      await mockDelay();
      return copy(s.settings);
    },
    updateSettings: async (body) => {
      await mockDelay();
      needs('MANAGE');
      const input = parseInput(UpdateIntakeSettingsRequest, body);
      if (input.version !== s.settings.version)
        throw fail(409, 'SAVE_CONFLICT', 'Someone saved the settings first');
      const st = s.settings;
      // As the API: a new size is one of the choices; the saved one stays valid as it is.
      const size = input.security?.maxFileSizeMb;
      const choices: readonly number[] = INTAKE_FILE_SIZE_CHOICES;
      if (size !== undefined && size !== st.security.maxFileSizeMb && !choices.includes(size)) {
        const message = 'Choose 2, 5, 10, 50 or 100 MB';
        throw new ApiRequestError(400, 'VALIDATION_FAILED', message, undefined, undefined, [
          { path: 'security.maxFileSizeMb', message },
        ]);
      }
      const pick = <T extends object>(o: T | undefined) =>
        Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined));
      // As the API: no first reminder is no reminders. The final reminder counts back from the
      // expiry (10c), so it does not depend on the first. No alert (null) is taken.
      const n = { ...st.notifications, ...pick(input.notifications) };
      if (n.firstReminderAfterMinutes === null) n.finalReminderAfterMinutes = null;
      const refuse = (path: string, message: string) =>
        new ApiRequestError(400, 'VALIDATION_FAILED', message, undefined, undefined, [
          { path, message },
        ]);
      const { defaultOwnerUserId, ...general } = input.general ?? {};
      Object.assign(st.general, pick(general));
      if (defaultOwnerUserId !== undefined)
        st.general.defaultOwner = defaultOwnerUserId
          ? { userId: defaultOwnerUserId, name: 'Selected member' }
          : null;
      Object.assign(st.clientExperience, pick(input.clientExperience));
      Object.assign(st.notifications, n);
      const { defaultFollowUpOwnerUserId, ...automation } = input.automation ?? {};
      Object.assign(st.automation, pick(automation));
      if (defaultFollowUpOwnerUserId !== undefined)
        st.automation.defaultFollowUpOwner = defaultFollowUpOwnerUserId
          ? { userId: defaultFollowUpOwnerUserId, name: 'Selected member' }
          : null;
      Object.assign(st.branding, pick(input.branding));
      // 14b as the API: Apply to all fills the six, then the categories sent change.
      const { retention, applyRetentionToAll, ...security } = input.security ?? {};
      Object.assign(st.security, pick(security));
      if (applyRetentionToAll) {
        const years = st.security.dataRetentionYears;
        if (years === null)
          throw refuse('security.dataRetentionYears', 'Enter the years to apply to all six');
        for (const key of Object.keys(
          st.security.retention,
        ) as (keyof typeof st.security.retention)[])
          st.security.retention[key] = years;
      }
      Object.assign(st.security.retention, pick(retention));
      st.version = `v${Number(st.version.slice(1)) + 1}`;
      st.updatedAt = new Date().toISOString();
      s.changes.unshift({
        id: uuid('0b00', s.next++),
        at: st.updatedAt,
        label: 'Intake settings updated',
        by: me.name,
      });
      return copy(st);
    },
    resetSettings: async (body) => {
      await mockDelay();
      needs('MANAGE');
      parseInput(ResetIntakeSettingsRequest, body);
      const version = s.settings.version;
      s.settings = {
        ...defaultSettings(),
        version: `v${Number(version.slice(1)) + 1}`,
        updatedAt: new Date().toISOString(),
      };
      s.changes.unshift({
        id: uuid('0b00', s.next++),
        at: new Date().toISOString(),
        label: 'Settings reset to defaults',
        by: me.name,
      });
      return copy(s.settings);
    },
    testReminder: async () => {
      await mockDelay();
      needs('MANAGE');
      return { ok: true };
    },
    settingsChanges: async () => {
      await mockDelay();
      return copy(s.changes);
    },
  };
}

/**
 * `api.intakes` in mock mode: a client's intakes as R11's GET /business/clients/{id}/intakes
 * answers them, for the Tax Returns Intake Form card (TX-F11). Every client gets last season's
 * submitted intake and the season before's completed one; their ids are records of the intake
 * forms mock, so Open shows that form's page and Request Correction goes through `api.intakeForms`.
 */
/**
 * Intake Review 2 23-g (mock mode): Intake Form Settings > Use this branding on client-facing
 * forms, as the portal info reads it for the forms outside the portal.
 */
export const mockFormBranding = (): boolean => storeFor({}).settings.branding.useFirmBranding;

/**
 * Clients Review 3 R22: the client's intake forms as the client's Activity lists them (sent,
 * submitted, completed), the same forms its Intake Forms tab lists (`createIntakesMock`).
 */
export function mockClientIntakeActivity(clientId: string): readonly {
  id: string;
  title: string;
  sentAt: string | null;
  submittedAt: string | null;
  completedAt: string | null;
}[] {
  const s = storeFor({});
  const linked = s.assigned
    .filter((r) => returnLinks().get(r.id)?.clientId === clientId)
    .map((r) => ({
      id: r.id,
      title: r.form.name,
      sentAt: r.sentAt,
      submittedAt: r.submittedAt,
      completedAt: r.status === 'COMPLETED' ? (r.lastActivityAt ?? r.sentAt) : null,
    }));
  const fixed = [3, 6].map((n) => {
    const record = s.assigned.find((r) => r.id === uuid('0a00', n));
    const status = record?.status ?? (n === 6 ? 'COMPLETED' : 'SUBMITTED');
    return {
      id: uuid('0a00', n),
      title: record?.form.name ?? 'Intake form',
      // Two forms with one name: sent and submitted on different days, so they read apart.
      sentAt: ago(n === 6 ? 150 : 120),
      submittedAt: ago(n === 6 ? 90 : 60),
      completedAt: status === 'COMPLETED' ? ago(40) : null,
    };
  });
  return [...linked, ...fixed];
}

export function createIntakesMock(): IntakesClient {
  const season = new Date().getFullYear() - 1;
  // The same store as `api.intakeForms` in mock mode, so a correction requested there shows here.
  const s = storeFor({});
  const intake = (n: number, taxYear: number, fallback: IntakeStatus): IntakeSummary => {
    const record = s.assigned.find((r) => r.id === uuid('0a00', n));
    return {
      id: uuid('0a00', n),
      status: record?.status ?? fallback,
      service: { id: uuid('5e00', 1), name: 'Individual Tax Return', kind: 'ANNUAL_TAX' },
      engagement: { id: uuid('e900', taxYear), title: `Individual Tax Return ${taxYear}`, taxYear },
      formVersion: 1,
      version: 1,
      dueOn: null,
      correctionNote: record?.status === 'NEEDS_CORRECTION' ? (record.revisionNote ?? null) : null,
      correctionRequestedAt: null,
      submittedAt: ago(60),
      taxReturn: null,
      returnReceivedAt: null,
      createdAt: ago(120),
      updatedAt: ago(40),
    };
  };
  /** Review 3 Missing 05: a form sent from one of the client's returns, as the API lists it. */
  const linked = (r: AssignedFormRecord, link: ReturnLink): IntakeSummary => ({
    id: r.id,
    status: r.status,
    service: {
      id: r.service?.id ?? uuid('5e00', 1),
      name: r.service?.name ?? r.form.name,
      kind: 'ANNUAL_TAX',
    },
    // The return's engagement, as the tax returns mock registers it.
    engagement: {
      id: `0199c1e0-0000-7000-8000-${link.taxReturn.id.slice(-12)}`,
      title: `${link.taxReturn.taxYear} Tax Return`,
      taxYear: link.taxReturn.taxYear,
    },
    formVersion: 1,
    version: 1,
    dueOn: r.dueOn,
    correctionNote: r.status === 'NEEDS_CORRECTION' ? r.revisionNote : null,
    correctionRequestedAt: null,
    submittedAt: r.submittedAt,
    taxReturn: link.taxReturn,
    returnReceivedAt: link.receivedAt,
    createdAt: r.sentAt ?? ago(1),
    updatedAt: r.lastActivityAt ?? ago(1),
  });
  const notHere = () => Promise.reject(fail(501, 'NOT_MOCKED', 'Not in the intakes mock'));
  return {
    listForClient: async (clientId) => {
      await mockDelay();
      const sent = s.assigned.flatMap((r) => {
        const link = returnLinks().get(r.id);
        return link && link.clientId === clientId ? [linked(r, link)] : [];
      });
      return [...sent, intake(3, season, 'SUBMITTED'), intake(6, season - 1, 'COMPLETED')];
    },
    send: notHere,
    get: notHere,
    startReview: notHere,
    complete: notHere,
    requestCorrection: notHere,
    unlock: notHere,
  };
}
