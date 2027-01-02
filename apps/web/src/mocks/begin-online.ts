import {
  ApiRequestError,
  BEGIN_ONLINE_ERRORS,
  BEGIN_ONLINE_FORM_ORDER,
  BEGIN_ONLINE_LIMITS,
  type BeginContact,
  type BeginDraft,
  type BeginOnlineClient,
  beginOnlinePrefill,
  BeginSubmitRequest,
  ConfirmUploadRequest,
  CreateIntakeUploadRequest,
  EmailResumeLinkRequest,
  FirmSlug,
  type FormColors,
  INTAKE_FORMS,
  type IntakeAnswers,
  IntakeFormKey,
  IntakeKey,
  IntakeUploadId,
  maskIntakeAnswers,
  parseInput,
  ResumeBeginDraftRequest,
  SaveIntakeStepRequest,
  StartBeginDraftRequest,
  StartShareDraftRequest,
  IntakeShareToken,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { publicAgreementsMock } from './agreements';
import {
  answersOrFail,
  checkFixture,
  checkMockLegal,
  checkMockSignature,
  createMockSlotUploads,
  fileView,
  keptFiles,
  MOCK_INTAKE_FILE_SIZE_MB,
  mockForm,
  type MockSlotFile,
  MOCK_NO_AGREEMENT_WORD,
  mockSubmitBlock,
  slotCounts,
  storeStep,
} from './intake';
import { mockBusiness } from './me';

/**
 * Mock data for `api.beginOnline(slug)` (R11): Begin Online on the `lvp` portal, without an
 * account (any other firm is 404). Synthetic data only. Same input checks, answer checks
 * (`checkIntakeAnswers`, `restoreMaskedNumbers`) and error codes as the API; the "browser's
 * draft" (the API's signed HttpOnly cookie) is kept in memory, so a page reload starts over. Only
 * the forms in INTAKE_FORMS are offered (another answers 404). No form carries an agreement: the
 * review step shows the form's block from R14's `api.publicAgreements(slug).block({ form })`
 * (its mock's `legal` is Terms 2 and Privacy 1, so a submit sends `acceptLegal`). Nothing is
 * built until the first call, and the fixture draft's answers are checked against its form then.
 * To see each state on a screen:
 *   - Resume links: open `/lvp/begin/resume#token=` + one of MOCK_RESUME_TOKENS: `saved` (a
 *     half-filled Annual Tax for Avery Example: step 1 saved, one file), `expired` (410
 *     DRAFT_EXPIRED; any unknown token answers the same) or `submitted` (409 DRAFT_SUBMITTED).
 *   - "Save and Continue Later" sends nothing in mock mode and renews nothing; it always answers
 *     `{ received: true }`, and the fourth request within a minute answers 429 RATE_LIMITED (the
 *     API's per-IP limit; its silent per-address limit answers the same `{ received: true }`).
 *   - Starting with an email that contains "ratelimit" answers 429 RATE_LIMITED.
 *   - A start, a save or an upload renews the draft to 30 days, never past 90 days after the
 *     start. An expired draft is never renewed: it loses its answers and files and only becomes
 *     expired (410 DRAFT_EXPIRED).
 *   - Uploads: a new file is CHECKING (scan PENDING) for 4 s, then READY (CLEAN); a name with
 *     "virus" ends BLOCKED (INFECTED), one with "unreadable" BLOCKED (FAILED); an .xlsx or .docx
 *     named "password" or "macro" is refused as the API would. Only CLEAN and PENDING files
 *     answer a required slot; every file counts toward the slot's `maxFiles` and the draft's
 *     limit, at step 1 and again at step 3 (409 TOO_MANY_FILES). The ticket URL starts with
 *     `mock:`, so `uploadFile()` skips the PUT. A ticket belongs to the draft that asked for it:
 *     once a start or a resume has replaced this browser's draft, it answers 410 UPLOAD_EXPIRED.
 *     The firm's limit per file is 10 MB (MOCK_INTAKE_FILE_SIZE_MB, the API's default; the form's
 *     and the draft's `maxFileSizeMb`): a larger file's ticket answers 400 VALIDATION_FAILED at
 *     `sizeBytes`, "Files can be at most 10 MB".
 *   - `forms` lists the services in the page's order (BEGIN_ONLINE_FORM_ORDER); `start` fills
 *     the form's contact fields with `beginOnlinePrefill`, as the API does.
 *   - A save (or a submit's answers) with a new SSN or EIN ending in 0503 (MOCK_KEY_DOWN_LAST4
 *     in ./intake) answers 503 ENCRYPTION_UNAVAILABLE and saves nothing.
 *   - Appointments Review 4 (R10): starting with an email that contains "agreementoff" (e.g.
 *     `agreementoff@lvp.test`) makes the draft's service one whose agreement is off: its block
 *     says `signatureRequired: false`, and its submit takes no signature, only `acceptLegal`
 *     (missing 400 VALIDATION_FAILED, other versions 409 TERMS_OUTDATED).
 *   - Submit needs `signature` (400 VALIDATION_FAILED without it) and checks the whole form: 400
 *     VALIDATION_FAILED names the first problem. Then the signature is checked against the
 *     form's block as the API does (`checkMockSignature` in ./intake): an agreement left out or
 *     at an older version or bodySha256 409 AGREEMENT_OUTDATED; `acceptLegal` missing 400
 *     VALIDATION_FAILED, other Terms or Privacy versions 409 TERMS_OUTDATED; a required box not
 *     ticked 400 ACKNOWLEDGMENT_REQUIRED; a name with a no-break space 400 SIGNATURE_MISMATCH.
 *     "noagreement" in a text answer answers 409 NO_INTAKE_AGREEMENT (the start's email fills the
 *     form's email, so starting as `noagreement@lvp.test` works too, and the block says
 *     `ready: false`). A submit deletes the files
 *     whose slot is not a shown upload field, keeps only the answers of shown fields, then locks
 *     the draft: it answers 409 DRAFT_SUBMITTED, and `start` begins a new one.
 */
export const MOCK_RESUME_TOKENS = {
  saved: 'mockSavedAnnualTaxDraft00000000000000000001',
  expired: 'mockExpiredBookkeepingDraft0000000000000002',
  submitted: 'mockSubmittedPayrollDraft000000000000000003',
} as const;

const DAY = 86_400_000;
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const notFound = () => fail(404, 'NOT_FOUND', 'Not found');
const rateLimited = () => fail(429, 'RATE_LIMITED', 'Too many requests');

/**
 * INTAKE-ACCESS-02: the mock's share links (mocks/intake-forms.ts makes them): 32 hex characters
 * and "mockshare00", each a shared Quarterly Taxes form. Any other token is 410 LINK_INVALID.
 */
const SHARED_FORM: IntakeFormKey = 'QUARTERLY_TAX';
const isMockShare = (token: string) => /^[0-9a-f]{32}mockshare00$/.test(token);
/** SH-02.1: a shared link whose token starts with "c0104" is a form with its own colours. */
const sharedColors = (token: string): { colors?: FormColors } =>
  token.startsWith('c0104') ? { colors: { main: '#14532d', accent: '#9d174d' } } : {};
const linkInvalid = () =>
  fail(
    410,
    'LINK_INVALID',
    'This link is not valid or has expired. Ask your firm to send a new one.',
  );
const now = () => new Date().toISOString();
const inDays = (days: number, from = Date.now()) => new Date(from + days * DAY).toISOString();
/** The tax year the mock firm prepares: the current one, as the mockups show it. */
const taxYear = () => new Date().getFullYear();
let draftIds = 0;
/** A new draft's lead id. */
const newDraftId = () => `0199b6ab-0000-7000-8000-${String(100 + draftIds++).padStart(12, '0')}`;

/** A draft as the mock stores it (the API's leads row and its answers). */
export interface MockBeginDraft {
  /** The lead's id: upload tickets belong to it. */
  id: string;
  form: IntakeFormKey;
  contact: BeginContact;
  answers: IntakeAnswers;
  files: MockSlotFile[];
  savedSteps: string[];
  taxYear: number;
  startedAt: string;
  expiresAt: string;
  updatedAt: string;
  submitted: boolean;
  /** SH-02.1: the shared form's own colours. */
  colors?: FormColors;
}

/**
 * Appointments Review 4 (R10): a draft started with "agreementoff" in its email is for a service
 * whose client agreement staff turned off: its block says `signatureRequired: false` and its submit
 * is sent unsigned, with the Terms and Privacy acceptance on its own.
 */
const agreementOff = (d: MockBeginDraft) => d.contact.email.toLowerCase().includes('agreementoff');

/** The visitor's own activity renews a draft: 30 days from now, never past 90 days from start. */
const renew = (d: MockBeginDraft) => {
  const cap = Date.parse(d.startedAt) + BEGIN_ONLINE_LIMITS.maxDraftDays * DAY;
  d.expiresAt = new Date(
    Math.min(Date.now() + BEGIN_ONLINE_LIMITS.draftDays * DAY, cap),
  ).toISOString();
  d.updatedAt = now();
};

/** The drafts behind the mock's resume links. Built on first use: importing this runs nothing. */
function resumeFixtures(): Map<string, MockBeginDraft> {
  const avery: BeginContact = {
    firstName: 'Avery',
    lastName: 'Example',
    email: 'avery.example@lvp.test',
    phone: '+14045550147',
  };
  const draft = (form: IntakeFormKey, data: Partial<MockBeginDraft>): MockBeginDraft => ({
    id: newDraftId(),
    form,
    contact: avery,
    answers: { firstName: avery.firstName, lastName: avery.lastName, email: avery.email },
    files: [],
    savedSteps: [],
    taxYear: taxYear(),
    startedAt: inDays(-5),
    expiresAt: inDays(25),
    updatedAt: inDays(-5),
    submitted: false,
    ...data,
  });
  const saved = draft('ANNUAL_TAX', {
    answers: {
      firstName: 'Avery',
      lastName: 'Example',
      dateOfBirth: '1988-02-14',
      phone: '+14045550147',
      email: 'avery.example@lvp.test',
      ssn: { last4: '0147' },
      street: '200 Sample Street',
      city: 'Decatur',
      state: 'GA',
      zip: '30030',
      filingStatus: 'MARRIED_FILING_JOINTLY',
      spouseFirstName: 'Jordan',
      spouseLastName: 'Example',
      spouseSsn: { last4: '0148' },
      spouseDateOfBirth: '1989-07-30',
      claimedAsDependent: false,
      returnTypes: ['PERSONAL'],
      legalStatus: 'US_CITIZEN',
      armedForces: false,
      hasDependents: true,
      dependents: [
        {
          id: 'dependent-1',
          firstName: 'Riley',
          lastName: 'Example',
          dateOfBirth: '2016-05-03',
          relationship: 'DAUGHTER',
          ssn: { last4: '0149' },
          monthsLivedWithYou: '12',
          otherCanClaim: 'NO',
          childTaxCreditAnswer: 'YES',
        },
      ],
      incomeWages: true,
    },
    files: [
      {
        upload: {
          id: '0199b6a9-0000-7000-8000-000000000051',
          slot: 'governmentId',
          fileName: 'Drivers_License.pdf',
          contentType: 'application/pdf',
          sizeBytes: 182_400,
          uploadedAt: inDays(-5),
        },
        scan: 'CLEAN',
        readyAt: 0,
      },
    ],
    savedSteps: ['personal'],
  });
  checkFixture('resume draft "saved"', mockForm(saved.form), saved.answers, null);
  return new Map([
    [MOCK_RESUME_TOKENS.saved, saved],
    // These two answer before their form is needed.
    [MOCK_RESUME_TOKENS.expired, draft('BOOKKEEPING', { expiresAt: inDays(-1) })],
    [MOCK_RESUME_TOKENS.submitted, draft('PAYROLL', { submitted: true })],
  ]);
}

let mocks: Map<string, BeginOnlineClient> | undefined;

/**
 * `api.beginOnline(slug)` in mock mode: one mock per firm, so a draft (and an upload's three
 * steps) reach the same mock however often the page calls `api.beginOnline(slug)`.
 */
export function beginOnlineMock(firmSlug: string): BeginOnlineClient {
  mocks ??= new Map();
  const slug = firmSlug.trim().toLowerCase();
  let mock = mocks.get(slug);
  if (!mock) {
    mock = createBeginOnlineMock(firmSlug);
    mocks.set(slug, mock);
  }
  return mock;
}

/**
 * An in-memory `api.beginOnline(slug)`: only `lvp` (the mock firm) offers Begin Online. `drafts`
 * holds this browser's draft per service (the API's draft cookie); a test passes its own map to
 * read what a submit stored, which no route shows once the draft is submitted.
 */
export function createBeginOnlineMock(
  firmSlug: string,
  drafts = new Map<IntakeFormKey, MockBeginDraft>(),
): BeginOnlineClient {
  const current = drafts;
  let tokens: Map<string, MockBeginDraft> | undefined;
  const byToken = () => (tokens ??= resumeFixtures());
  const uploads = createMockSlotUploads();
  let linkRequests: number[] = [];

  /** The firm, checked first like the API's route: a bad slug is 400, another firm 404. */
  const firm = () => {
    if (parseInput(FirmSlug, firmSlug) !== mockBusiness.slug) throw notFound();
  };
  const usable = (d: MockBeginDraft) => {
    if (d.submitted) throw fail(409, 'DRAFT_SUBMITTED', BEGIN_ONLINE_ERRORS.DRAFT_SUBMITTED);
    if (Date.parse(d.expiresAt) <= Date.now()) {
      // As the API: the answers and files go, and the lead only becomes EXPIRED.
      d.answers = {};
      d.files = [];
      throw fail(410, 'DRAFT_EXPIRED', BEGIN_ONLINE_ERRORS.DRAFT_EXPIRED);
    }
    return d;
  };
  /** This browser's draft for the service: 404 when there is none. */
  const mine = (form: IntakeFormKey) => {
    const d = current.get(form);
    if (!d) throw notFound();
    return usable(d);
  };
  const view = (d: MockBeginDraft): BeginDraft => {
    const definition = { ...mockForm(d.form), ...(d.colors ? { colors: d.colors } : {}) };
    return structuredClone({
      form: d.form,
      version: definition.version,
      title: definition.title,
      definition,
      taxYear: d.taxYear,
      maxFileSizeMb: MOCK_INTAKE_FILE_SIZE_MB,
      contact: d.contact,
      answers: maskIntakeAnswers(definition, d.answers),
      uploads: d.files.map(fileView),
      savedSteps: definition.steps.map((s) => s.key).filter((k) => d.savedSteps.includes(k)),
      // As the API: the firm asks for consent (the setting's default).
      consentRequired: true,
      expiresAt: d.expiresAt,
      updatedAt: d.updatedAt,
    });
  };
  const saveStep = (d: MockBeginDraft, step: string, answers: Record<string, unknown>) => {
    const definition = mockForm(d.form);
    const clean = answersOrFail(definition, answers, { mode: 'save', step });
    d.answers = storeStep(definition, step, clean, d.answers);
    if (!d.savedSteps.includes(step)) d.savedSteps.push(step);
    renew(d);
  };

  const self: BeginOnlineClient = {
    forms: async () => {
      await mockDelay();
      firm();
      // A spec limits the firm's online forms with sessionStorage 'firmivra-mock:begin-forms': a
      // comma list of form keys, or empty for a firm with none (as Test Firm B on dev).
      const limit =
        typeof window === 'undefined' ? null : sessionStorage.getItem('firmivra-mock:begin-forms');
      const allowed = limit === null ? null : new Set(limit.split(',').filter(Boolean));
      return BEGIN_ONLINE_FORM_ORDER.flatMap((form) => {
        if (allowed && !allowed.has(form)) return [];
        const definition = INTAKE_FORMS[form];
        return definition ? [{ form, title: definition.title, version: definition.version }] : [];
      });
    },
    form: async (form) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      firm();
      const definition = mockForm(key);
      return structuredClone({
        form: key,
        version: definition.version,
        title: definition.title,
        definition,
        taxYear: taxYear(),
        maxFileSizeMb: MOCK_INTAKE_FILE_SIZE_MB,
      });
    },
    agreements: async (form) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      firm();
      const d = mine(key);
      const block = await publicAgreementsMock(firmSlug).block({ form: key });
      // AT-07.3: the block of a firm with no agreement, as its submit then answers.
      if (d.contact.email.toLowerCase().includes(MOCK_NO_AGREEMENT_WORD)) {
        return { ...block, ready: false, agreements: [] };
      }
      // Appointments Review 4 (R10): nothing to sign for a service whose agreement is off.
      return agreementOff(d) ? { ...block, signatureRequired: false } : block;
    },
    shareForm: async (token) => {
      await mockDelay();
      firm();
      if (!isMockShare(parseInput(IntakeShareToken, token))) throw linkInvalid();
      const definition = { ...mockForm(SHARED_FORM), ...sharedColors(token) };
      return structuredClone({
        form: SHARED_FORM,
        version: definition.version,
        title: definition.title,
        definition,
        taxYear: taxYear(),
        maxFileSizeMb: MOCK_INTAKE_FILE_SIZE_MB,
      });
    },
    startShare: async (token, body) => {
      const input = parseInput(StartShareDraftRequest, body);
      if (!isMockShare(parseInput(IntakeShareToken, token))) throw linkInvalid();
      if (input.website?.trim())
        throw fail(400, 'VALIDATION_FAILED', 'Check the highlighted answers');
      // The link's campaign (Leads row 24) goes to the lead's source detail in the API.
      const { website: _honeypot, utm: _campaign, ...contact } = input;
      await self.start(SHARED_FORM, contact);
      return view(Object.assign(mine(SHARED_FORM), sharedColors(token)));
    },
    start: async (form, body) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      const { framed: _framed, ...contact } = parseInput(StartBeginDraftRequest, body);
      firm();
      const definition = mockForm(key);
      if (contact.email.includes('ratelimit')) throw rateLimited();
      const d: MockBeginDraft = {
        id: newDraftId(),
        form: key,
        contact: { ...contact, phone: contact.phone ?? null },
        // The form's own contact fields start filled in, as the API does.
        answers: beginOnlinePrefill(definition, contact),
        files: [],
        savedSteps: [],
        taxYear: taxYear(),
        startedAt: now(),
        expiresAt: now(),
        updatedAt: now(),
        submitted: false,
      };
      renew(d);
      current.set(key, d);
      return view(d);
    },
    get: async (form) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      firm();
      return view(mine(key));
    },
    saveStep: async (form, step, body) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      const stepKey = parseInput(IntakeKey, step);
      const { answers } = parseInput(SaveIntakeStepRequest, body);
      firm();
      const d = mine(key);
      saveStep(d, stepKey, answers);
      return { step: stepKey, savedAt: d.updatedAt };
    },
    emailResumeLink: async (body) => {
      await mockDelay();
      parseInput(EmailResumeLinkRequest, body);
      firm();
      // Per IP address (this browser): the fourth within a minute is 429. Nothing is renewed.
      const minuteAgo = Date.now() - 60_000;
      linkRequests = linkRequests.filter((t) => t > minuteAgo);
      if (linkRequests.length >= 3) throw rateLimited();
      linkRequests.push(Date.now());
      return { received: true };
    },
    resume: async (body) => {
      await mockDelay();
      const { token } = parseInput(ResumeBeginDraftRequest, body);
      firm();
      const d = byToken().get(token);
      if (!d) throw fail(410, 'DRAFT_EXPIRED', BEGIN_ONLINE_ERRORS.DRAFT_EXPIRED);
      usable(d);
      current.set(d.form, d);
      return view(d);
    },
    uploads: async (form) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      firm();
      return mine(key).files.map(fileView);
    },
    createUpload: async (form, body) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      const b = parseInput(CreateIntakeUploadRequest, body);
      firm();
      const d = mine(key);
      return uploads.ticket(d.id, mockForm(key), d.files, b);
    },
    confirmUpload: async (form, body) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      const { uploadToken } = parseInput(ConfirmUploadRequest, body);
      firm();
      const d = mine(key);
      const file = uploads.confirm(d.id, uploadToken, mockForm(key), d);
      renew(d);
      return fileView(file);
    },
    removeUpload: async (form, id) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      const fileId = parseInput(IntakeUploadId, id);
      firm();
      const d = mine(key);
      if (!d.files.some((f) => f.upload.id === fileId)) throw notFound();
      d.files = d.files.filter((f) => f.upload.id !== fileId);
      renew(d);
      return { ok: true };
    },
    submit: async (form, body) => {
      await mockDelay();
      const key = parseInput(IntakeFormKey, form);
      const { answers, signature, acceptLegal, consent } = parseInput(BeginSubmitRequest, body);
      firm();
      const d = mine(key);
      // As the API: unsigned only for a service whose agreement is off (Appointments Review 4,
      // R10), refused before anything is saved otherwise.
      if (!signature && !agreementOff(d)) {
        throw fail(400, 'VALIDATION_FAILED', 'signature: Sign the agreement to submit this form.');
      }
      const definition = mockForm(key);
      if (answers) saveStep(d, definition.steps.at(-1)!.key, answers);
      // As the API: the answers stay saved, then no consent is a 400.
      if (!consent) throw fail(400, 'CONSENT_REQUIRED', BEGIN_ONLINE_ERRORS.CONSENT_REQUIRED);
      const kept = keptFiles(definition, d.answers, d.files);
      const clean = answersOrFail(definition, d.answers, {
        mode: 'submit',
        uploads: slotCounts(kept),
      });
      const block = mockSubmitBlock(firmSlug, key, 'begin', clean);
      if (signature) checkMockSignature(block, signature, 'begin');
      else checkMockLegal(block, acceptLegal, 'acceptLegal');
      // As the API, in one transaction: the files of hidden slots are deleted and the answers of
      // hidden fields dropped, then the lead leaves DRAFT.
      d.files = kept;
      d.answers = clean;
      d.submitted = true;
      d.updatedAt = now();
      return { received: true, form: key, submittedAt: d.updatedAt, confirmationEmail: true };
    },
  };
  return self;
}
