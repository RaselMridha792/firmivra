import { z } from 'zod';
import { Email } from '../auth/schemas.js';
import { CalendarDate, MemberRef } from '../clients/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import { IntakeFormStatus, IntakeStatus } from '../db-enums.js';
import { UPLOAD_LIMITS } from '../documents/schemas.js';
import { ActionMessage } from '../templates/action-message.js';
import { FormColors } from './definition.js';

/** The longest message a form's email carries (the database's own limit for it). */
export const INTAKE_MESSAGE_MAX = 500;

/** The most a firm may set as its intake files' size limit: the documents' limit, in MB. */
export const INTAKE_MAX_FILE_SIZE_MB = UPLOAD_LIMITS.maxBytes / (1024 * 1024);

/**
 * Max file size per file, in MB, as Intake Form Settings offers it (Octavia's I10, review of Oct
 * 21: keep 2, 5 and 10 MB, add 50 and 100 MB). A firm that saved another size before (the API took
 * any size from 1 to 100 MB, so 25 MB) keeps it, enforced, until it changes the setting: the API
 * takes a save that leaves the size as it is, and refuses a change to a size not listed here.
 */
export const INTAKE_FILE_SIZE_CHOICES = [2, 5, 10, 50, 100] as const;

// Intake Forms workspace (R43 contract, for Arfan's screens): the dashboard (KPIs, status tabs,
// table, status chart, templates sidebar), Frame 1 the form builder, Frame 2 Send Intake Form,
// Frame 3 the form detail / submission review, Frame 4 the template library and Frame 5 the
// firm's intake settings. Designs: docs/mockups/firm-workspace/intake-forms/source/. Brief:
// docs/work/briefs/intake-forms-contract.md.
// It adds to R11's intake contract (definition.ts, answers.ts, intakes.ts), which stays as it
// is: an assigned form is an `intakes` row (status IntakeStatus, SENT shows as Not Started), a
// form or template is an `intake_forms` row (IntakeFormStatus). The responses of one assigned
// form are R11's IntakeView (GET /business/intakes/{id}), unchanged.
// Firm routes under /api/v1/business (`@Access('INTAKE_FORMS')`); Staff see the forms of their
// own clients and leads (others 404). Every send, reminder, review and setting change is
// audited. Answers and files are never sent by plain email: recipients get a secure link or
// the portal. Responses are plain objects; requests are strict.

const DateTime = z.iso.datetime({ offset: true });

export const IntakeFormId = z.uuid();
export const AssignedFormId = z.uuid();

/** The library's category tabs (Personal Tax, Business Tax, ... Client Onboarding). */
export const FormCategory = z.enum([
  'PERSONAL_TAX',
  'BUSINESS_TAX',
  'BOOKKEEPING',
  'PAYROLL',
  'TAX_PLANNING',
  'ADVISORY',
  'CLIENT_ONBOARDING',
  'OTHER',
]);
export type FormCategory = z.infer<typeof FormCategory>;

export const FORM_CATEGORY_LABELS: Record<FormCategory, string> = {
  PERSONAL_TAX: 'Personal Tax',
  BUSINESS_TAX: 'Business Tax',
  BOOKKEEPING: 'Bookkeeping',
  PAYROLL: 'Payroll',
  TAX_PLANNING: 'Tax Planning',
  ADVISORY: 'Advisory',
  CLIENT_ONBOARDING: 'Client Onboarding',
  OTHER: 'Other',
};

const NamedRef = z.object({ id: z.uuid(), name: z.string() });

/** Who a form is for. */
export const FormRecipient = z.object({
  kind: z.enum(['CLIENT', 'LEAD']),
  id: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  /**
   * Intake Review 2 USABILITY-03: the client's or lead's assigned staff member. Assign Staff
   * offers them and the Owner and Admins; anyone else is 409 CLIENT_NOT_ASSIGNED.
   */
  assignedUserId: z.uuid().nullable().default(null),
});
export type FormRecipient = z.infer<typeof FormRecipient>;

// ---------- Dashboard ----------

/** Status tabs: All Forms, Sent (= Not Started), In Progress, Submitted, Completed, Expired. */
/**
 * The list's tabs, and `open` (not a tab: the dashboard's Intake stage, C5): every form not
 * finished, i.e. sent, in progress, to correct, submitted or under review.
 */
export const AssignedFormTab = z.enum([
  'all',
  'sent',
  'in_progress',
  'submitted',
  'completed',
  'expired',
  'open',
  /** Archived forms, outside "all" (Client Portal module item 1): listed only on their own. */
  'archived',
  /**
   * Intake Forms Review 3 (IF-N5): the staff queue. Submissions awaiting review (Submitted),
   * revisions waiting on the client (Needs Correction), and requests past their due date (Sent or
   * In Progress, due before today). Each form once.
   */
  'needs_attention',
]);
export type AssignedFormTab = z.infer<typeof AssignedFormTab>;

/** One row of the dashboard table. */
export const AssignedFormRow = z.object({
  id: z.uuid(),
  recipient: FormRecipient,
  form: NamedRef,
  service: NamedRef.nullable(),
  /** R11's IntakeStatus; INTAKE_STATUS_LABELS has the words (SENT = Not Started). */
  status: IntakeStatus,
  sentAt: DateTime.nullable(),
  lastActivityAt: DateTime.nullable(),
  assignedTo: MemberRef.nullable(),
  dueOn: CalendarDate.nullable(),
  /** The day it expires (UTC); `expiresAt` is the exact time (EXPIRY-01). */
  expiresOn: CalendarDate.nullable(),
  /** Intake Forms Review Two EXPIRY-01: the exact expiration; null: it does not expire. */
  expiresAt: DateTime.nullable().default(null),
});
export type AssignedFormRow = z.infer<typeof AssignedFormRow>;

/**
 * GET /business/intakes: every assigned form (R11 lists only one client's). Search matches the
 * client or lead, email, form name, service and status. Newest sent first.
 */
export const AssignedFormsQuery = z.strictObject({
  tab: AssignedFormTab.optional().default('all'),
  search: SearchText.optional(),
  assignedUserId: z.uuid().optional(),
  formId: z.uuid().optional(),
  serviceId: z.uuid().optional(),
  /** One client's forms (the Client Portal module's Intake Forms tab). */
  clientId: z.uuid().optional(),
  from: CalendarDate.optional(),
  to: CalendarDate.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(8),
});
export type AssignedFormsQuery = z.input<typeof AssignedFormsQuery>;

export const AssignedFormPage = z.object({
  items: z.array(AssignedFormRow).max(100),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type AssignedFormPage = z.infer<typeof AssignedFormPage>;

const Count = z.object({ value: z.number().int(), previous: z.number().int().nullable() });

/** GET /business/intakes/summary: the five cards and the Form Status Chart (same dataset). */
export const IntakeDashboardSummary = z.object({
  total: Count,
  sent: Count,
  inProgress: Count,
  completed: Count,
  expired: Count,
  /** Current counts per status for the chart; the chart's legend and total reconcile with it. */
  byStatus: z.object({
    notStarted: z.number().int(),
    inProgress: z.number().int(),
    submitted: z.number().int(),
    completed: z.number().int(),
    expired: z.number().int(),
  }),
});
export type IntakeDashboardSummary = z.infer<typeof IntakeDashboardSummary>;

// ---------- Forms and templates (builder, library) ----------

/** The builder's question types (Add Questions). */
export const QuestionType = z.enum([
  'SHORT_ANSWER',
  'PARAGRAPH',
  'MULTIPLE_CHOICE',
  'CHECKBOXES',
  'DROPDOWN',
  'DATE',
  'FILE_UPLOAD',
  'NUMBER',
  'CURRENCY',
  'EMAIL',
  'PHONE',
  'YES_NO',
  'SIGNATURE',
  'SECTION_BREAK',
  'INSTRUCTION_TEXT',
]);
export type QuestionType = z.infer<typeof QuestionType>;

/** A camelCase key, unique in the form (the answers' key, as in R11's engine). */
const Key = z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/, 'Not a valid key');

/** "Show this question only when ..." (Logic & Rules). Only "equals" until more is designed. */
export const QuestionCondition = z.strictObject({
  questionKey: Key,
  equals: z.union([z.string().max(200), z.boolean(), z.number()]),
});
export type QuestionCondition = z.infer<typeof QuestionCondition>;

export const FormQuestion = z.strictObject({
  key: Key,
  type: QuestionType,
  label: text(300),
  help: clearable(text(500, 'many')),
  required: z.boolean().default(false),
  /** MULTIPLE_CHOICE, CHECKBOXES, DROPDOWN. */
  options: z.array(text(200)).max(100).optional(),
  showIf: QuestionCondition.optional(),
});
export type FormQuestion = z.input<typeof FormQuestion>;

export const FormSection = z.strictObject({
  key: Key,
  title: text(120),
  description: clearable(text(500, 'many')),
  questions: z.array(FormQuestion).max(100),
});
export type FormSection = z.input<typeof FormSection>;

/** Form Settings (Frame 1); the firm's defaults (Frame 5) fill what is not set. */
export const FormSettingsInput = z.strictObject({
  requireAllQuestions: z.boolean().optional(),
  allowFileUploads: z.boolean().optional(),
  requireSignature: z.boolean().optional(),
  /**
   * Intake Forms Review 3 (R3/Appt-R10): "No agreement for this form". On, a client submits this
   * form without signing (unless the firm's Require Signature setting is on). Off, the client
   * signs the firm-wide and this service's published agreements, and submits without signing only
   * when none is published.
   */
  noAgreement: z.boolean().optional(),
  showProgressBar: z.boolean().optional(),
  /** Days after sending; null = no expiration. */
  expiresAfterDays: z.number().int().min(1).max(365).nullable().optional(),
  successMessage: clearable(text(200, 'many')),
  /** Intake guide A SH-02.1: the form's own colours; null = the firm's. */
  colors: FormColors.nullable().optional(),
});
export type FormSettingsInput = z.input<typeof FormSettingsInput>;

export const FormSettings = z.object({
  requireAllQuestions: z.boolean(),
  allowFileUploads: z.boolean(),
  requireSignature: z.boolean(),
  /** R3/Appt-R10: the form needs no agreement signature (see FormSettingsInput). */
  noAgreement: z.boolean().optional(),
  showProgressBar: z.boolean(),
  expiresAfterDays: z.number().int().nullable(),
  successMessage: z.string().nullable(),
  /** SH-02.1: the form's own colours; null = the firm's. */
  colors: FormColors.nullable().optional(),
});
export type FormSettings = z.infer<typeof FormSettings>;

/** A form or template in a list (library cards, the dashboard's Form Templates). */
export const IntakeFormListItem = z.object({
  id: z.uuid(),
  name: z.string(),
  category: FormCategory,
  service: NamedRef.nullable(),
  description: z.string().nullable(),
  isTemplate: z.boolean(),
  /** Firm-made (Custom Templates) or a Firmivra starter. */
  custom: z.boolean(),
  status: IntakeFormStatus,
  questionCount: z.number().int(),
  usageCount: z.number().int(),
  lastUsedAt: DateTime.nullable(),
  updatedAt: DateTime,
  /** The owner shown on the card (the last editor until Octavia says otherwise). */
  owner: MemberRef.nullable(),
  /** Intake Review 2 24c-i: archived (listed only with `archived=true`); Restore brings it back. */
  archived: z.boolean().default(false),
});
export type IntakeFormListItem = z.infer<typeof IntakeFormListItem>;

/** GET /business/intake-forms. */
export const IntakeFormsQuery = z.strictObject({
  templates: z.enum(['true', 'false', 'all']).optional().default('all'),
  category: FormCategory.optional(),
  search: SearchText.optional(),
  status: IntakeFormStatus.optional(),
  sort: z.enum(['updated', 'name', 'used', 'recent']).optional().default('updated'),
  /** Intake Review 2 24c-i: 'true' lists only the archived forms and templates (the Archived view). */
  archived: z.enum(['true', 'false']).optional().default('false'),
});
export type IntakeFormsQuery = z.input<typeof IntakeFormsQuery>;

export const IntakeFormList = z.object({ items: z.array(IntakeFormListItem).max(500) });
export type IntakeFormList = z.infer<typeof IntakeFormList>;

/** GET /business/intake-forms/{id}: the builder's form. */
export const IntakeFormDetail = IntakeFormListItem.extend({
  internalNotes: z.string().nullable(),
  sections: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      description: z.string().nullable(),
      questions: z.array(
        z.object({
          key: z.string(),
          type: QuestionType,
          label: z.string(),
          help: z.string().nullable(),
          required: z.boolean(),
          options: z.array(z.string()).optional(),
          showIf: z
            .object({
              questionKey: z.string(),
              equals: z.union([z.string(), z.boolean(), z.number()]),
            })
            .optional(),
        }),
      ),
    }),
  ),
  settings: FormSettings,
  /** Published versions are frozen; sent forms keep the version they were sent with. */
  version: z.number().int(),
  publishedAt: DateTime.nullable(),
});
export type IntakeFormDetail = z.infer<typeof IntakeFormDetail>;

/** POST /business/intake-forms (Save as Draft on a new form) and PUT .../{id} (save the draft). */
export const SaveIntakeFormRequest = z.strictObject({
  name: text(120),
  category: FormCategory,
  serviceId: z.uuid().nullable().optional(),
  /** Visible to the client. */
  description: clearable(text(500, 'many')),
  internalNotes: clearable(text(500, 'many')),
  isTemplate: z.boolean().default(false),
  /** Starting point: copy a template's or another form's sections (new forms only). */
  startFrom: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('SCRATCH') }),
      z.strictObject({ kind: z.literal('TEMPLATE'), formId: z.uuid() }),
      z.strictObject({ kind: z.literal('DUPLICATE'), formId: z.uuid() }),
    ])
    .optional(),
  sections: z.array(FormSection).max(30).optional(),
  settings: FormSettingsInput.optional(),
});
export type SaveIntakeFormRequest = z.input<typeof SaveIntakeFormRequest>;

export const IntakeFormLibrarySummary = z.object({
  total: z.number().int(),
  /** Templates used at least 50 times (a proposal: Octavia to define "Most Used"). */
  mostUsed: z.number().int(),
  custom: z.number().int(),
  updatedLast30Days: z.number().int(),
  /** Template Categories sidebar counts. */
  byCategory: z.array(z.object({ category: FormCategory, count: z.number().int() })),
});
export type IntakeFormLibrarySummary = z.infer<typeof IntakeFormLibrarySummary>;

// ---------- Public link (Octavia's I3; Rasel, Oct 22) ----------
// GET /business/intake-forms/{id}/public-link answers a `PublicLink` (public-links/schemas.ts):
// the link and embed code a firm puts behind a button on its own website. Only a service's main
// form has one: its default template (`isTemplate`) of a service of one of the six Begin Online
// kinds. The link is that service's Begin Online page, `{PORTAL_BASE_URL}/{firmSlug}/begin/{path}`
// (`beginOnlinePageUrl`), not a page of its own, and the embed code is `publicEmbedCode` of it.
// Every other form or template answers 404 NOT_FOUND, and so does a main form whose kind's page
// belongs to another of the firm's services (one Begin Online service per kind). `state`, the
// first that applies: ARCHIVED when the service is archived, DRAFT when no version is published,
// INACTIVE when the service is not active, HIDDEN when it is not on Begin Online, else LIVE.
// Every member who can open the form can read its link; reading it changes nothing.

// ---------- Send Intake Form ----------

export const FormDeliveryChannel = z.enum(['EMAIL', 'SMS', 'PORTAL']);
export type FormDeliveryChannel = z.infer<typeof FormDeliveryChannel>;

/** Reminder schedule (Edit Schedule): after sending, and before expiration. */
export const ReminderSchedule = z.strictObject({
  enabled: z.boolean(),
  firstAfterDays: z.number().int().min(1).max(60).optional(),
  finalAfterDays: z.number().int().min(1).max(90).optional(),
  hoursBeforeExpiration: z.number().int().min(1).max(168).optional(),
});
export type ReminderSchedule = z.input<typeof ReminderSchedule>;

/**
 * POST /business/intakes/send (Send Form). One assigned form per recipient and form: sending
 * again what is already open resends it (409 FORM_ALREADY_OPEN unless `resend`). Retry-safe.
 */
export const SendIntakeFormRequest = z.strictObject({
  idempotencyKey: z.uuid(),
  recipient: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('CLIENT'), id: z.uuid() }),
    z.strictObject({ kind: z.literal('LEAD'), id: z.uuid() }),
    z.strictObject({
      kind: z.literal('NEW_CONTACT'),
      name: text(120),
      email: Email,
      phone: clearable(text(40)),
    }),
  ]),
  formId: z.uuid(),
  /** The client's engagement it belongs to; the API picks the open one for the form's service. */
  engagementId: z.uuid().optional(),
  /**
   * A9 (Octavia's Appointments review): the client's appointment this form is for (its type's
   * required intake). The appointment then shows the form and whether it is completed. A client
   * only; 409 APPOINTMENT_MISMATCH for another client's or a cancelled appointment.
   */
  appointmentId: z.uuid().optional(),
  /**
   * Tax Returns Review 3 Missing 05: the client's tax return this form is for (Send an Intake Form
   * from the return). A client only, never archived; 400 (`taxReturnId`) for another client's.
   */
  taxReturnId: z.uuid().optional(),
  channel: FormDeliveryChannel,
  subject: text(200),
  message: text(INTAKE_MESSAGE_MAX, 'many'),
  /** Templates Review 3 M05: the active Email template the words came from; its use is recorded. */
  templateId: z.uuid().optional(),
  dueOn: CalendarDate.nullable().optional(),
  /**
   * Intake Forms Review Two EXPIRY-01. `expiresAt`: the exact expiration (later than now; the
   * screen picks a date and time in the firm's time zone). `expiresOn`: a whole day, which ends at
   * 11:59 PM in the firm's time zone. Null (either): it never expires. Neither: the form's own
   * default, else the firm's (Default Form Expiration), to the end of that day. Not both.
   */
  expiresOn: CalendarDate.nullable().optional(),
  expiresAt: DateTime.nullable().optional(),
  assignedUserId: z.uuid().nullable().optional(),
  reminders: ReminderSchedule.optional(),
  allowSaveAndContinue: z.boolean().default(true),
  /** Email only: a copy to the signed-in member. */
  sendMeCopy: z.boolean().default(false),
});
export type SendIntakeFormRequest = z.input<typeof SendIntakeFormRequest>;

/** Save as Draft on the send screen: nothing is sent. */
export const SaveSendDraftRequest = SendIntakeFormRequest.omit({
  idempotencyKey: true,
  templateId: true,
}).partial();
export type SaveSendDraftRequest = z.input<typeof SaveSendDraftRequest>;

export const SendDraft = z.object({
  id: z.uuid(),
  data: z.record(z.string(), z.unknown()),
  updatedAt: DateTime,
});
export type SendDraft = z.infer<typeof SendDraft>;

export const SendIntakeFormResult = z.object({
  form: AssignedFormRow,
  delivery: z.object({
    channel: FormDeliveryChannel,
    /**
     * Intake Forms Review Two 19b: what really happened, never a bell item counted as an email.
     * By Email: SENT when the mail service accepted the email (not proof it reached the inbox),
     * RETRYING when the first attempt failed and the outbox tries again for about 25 minutes,
     * FAILED when no email could be sent (`reason` says why). In the portal: SENT when the portal
     * notice was written. FAILED keeps the assigned form; offer Resend. SKIPPED (Clients Review 3
     * R01): no email went out on purpose (the client turned these emails off, email is only
     * written to the log, or the login has no address); the portal notice is there.
     */
    status: z.enum(['SENT', 'RETRYING', 'FAILED', 'SKIPPED']),
    /** Masked address: "d***@example.test". */
    to: z.string(),
    /** The client's portal notice (the bell item) was written. */
    portalNotice: z.boolean().default(false),
    /** Why the email was not sent (yet), in words for the member; null when it was. */
    reason: z.string().nullable().default(null),
    /**
     * Review Two 19b: when the mail service accepted the email, and its reference for it (the
     * first 8 characters of the provider's message id). Both null when it was not accepted, or
     * the send went through a path that keeps no provider answer. Accepted is not delivered:
     * Clients Review 3 R01: the mail service's delivered and bounced events arrive later (where
     * the event feed is set up) and show in the form's History, never in this answer.
     */
    acceptedAt: DateTime.nullable().default(null),
    providerRef: z.string().nullable().default(null),
  }),
});
export type SendIntakeFormResult = z.infer<typeof SendIntakeFormResult>;

// ---------- Detail / submission review ----------

export const AssignedFormEvent = z.object({
  id: z.uuid(),
  at: DateTime,
  kind: z.enum([
    'SENT',
    'RESENT',
    'REMINDER',
    'OPENED',
    'SAVED',
    'UPLOADED',
    'SUBMITTED',
    'REVIEW_STARTED',
    'REVISION_REQUESTED',
    'COMPLETED',
    'ASSIGNED',
    'EXTENDED',
    'ARCHIVED',
    // The schedule job set it Expired at its expiration.
    'EXPIRED',
    // Intake Forms Review 3, R2-19b/21: a member turned the form's secure link off.
    'LINK_OFF',
  ]),
  label: z.string(),
  by: z.string().nullable(),
});
export type AssignedFormEvent = z.infer<typeof AssignedFormEvent>;

export const FormDocument = z.object({
  id: z.uuid(),
  fileName: z.string(),
  contentType: z.string(),
  /** The upload question it answers. */
  questionLabel: z.string().nullable(),
  /** That question's key; null for a file of no question (BK-02.2: what is still outstanding). */
  slot: z.string().nullable().default(null),
  uploadedAt: DateTime,
  scanStatus: z.enum(['PENDING', 'CLEAN', 'INFECTED', 'FAILED']),
});
export type FormDocument = z.infer<typeof FormDocument>;

export const FormNote = z.object({
  id: z.uuid(),
  text: z.string(),
  by: MemberRef.nullable(),
  at: DateTime,
});
export type FormNote = z.infer<typeof FormNote>;

/**
 * GET /business/intakes/{id}/record: the header, the Submission Summary, documents, notes and
 * history. The answers themselves are R11's IntakeView (`api.intakeForms.responses`).
 */
export const AssignedFormRecord = AssignedFormRow.extend({
  /** Intake Review 2 23-g: "SUB-00012" (`submissionIdOf`); null when the form has no number. */
  submissionId: z.string().nullable().default(null),
  submittedAt: DateTime.nullable(),
  completedAt: DateTime.nullable(),
  completedBy: MemberRef.nullable(),
  /** Submission Summary: answerable questions answered and required uploads, 0 to 100. */
  progress: z.object({
    percent: z.number().int().min(0).max(100),
    allQuestionsAnswered: z.boolean(),
    requiredDocumentsUploaded: z.boolean(),
    submitted: z.boolean(),
    readyForReview: z.boolean(),
  }),
  documents: z.array(FormDocument),
  notes: z.array(FormNote),
  history: z.array(AssignedFormEvent),
  /** Communication tab: sends, reminders and follow-ups. */
  communications: z.array(AssignedFormEvent),
  revisionNote: z.string().nullable(),
  /** USABILITY-03: the form version this one was sent with (Duplicate copies exactly it). */
  formVersionId: z.uuid().nullable().default(null),
  /**
   * Intake Forms Review 3, R2-19b/21: the no-login secure link of a form sent by email (a
   * lead's, or a client's). `active` while it opens the form (a client's only while the client
   * can still act on it: Sent, In Progress, Needs Correction; the link not past `expiresAt`).
   * `expiresAt` while a link is kept: Turn off secure link (`api.intakeForms.turnOffSecureLink`)
   * ends it at once, offered while `expiresAt` is ahead. Each email of the form gives a new link
   * that replaces the older one; a client's submit or completion ends it.
   */
  secureLink: z
    .object({ active: z.boolean(), expiresAt: DateTime.nullable() })
    .default({ active: false, expiresAt: null }),
  /**
   * Review Two 19b: only in the answer to Resend or Remind, what really happened, as a send's
   * `delivery` says it (SENT: the mail service took the email or the portal notice was written;
   * RETRYING: the outbox tries again; FAILED: nothing reached them, `reason` says why; SKIPPED:
   * no email went out on purpose, `reason` says why). History records the same. Absent
   * everywhere else.
   */
  delivery: z
    .object({
      status: z.enum(['SENT', 'RETRYING', 'FAILED', 'SKIPPED']),
      reason: z.string().nullable(),
      /** Clients Review 3 R01: how it went (EMAIL or PORTAL), and to whom: a masked address. */
      channel: FormDeliveryChannel.optional(),
      to: z.string().optional(),
      /** As a send's `delivery` says (19b). */
      acceptedAt: DateTime.nullable().default(null),
      providerRef: z.string().nullable().default(null),
    })
    .optional(),
});
export type AssignedFormRecord = z.infer<typeof AssignedFormRecord>;

export const AddFormNoteRequest = z.strictObject({ text: text(2000, 'many') });
export type AddFormNoteRequest = z.input<typeof AddFormNoteRequest>;

/**
 * POST /business/intakes/{id}/remind (Send Follow-Up). Templates Review 3 M05: `message` is the
 * reminder in the firm's own words, from one of its Email templates. It goes by email with the
 * form's link, whatever way the form was sent, and becomes the form's message. Without it the
 * form's own words go again.
 */
export const RemindIntakeRequest = z.strictObject({
  message: ActionMessage.extend({
    text: z.string().trim().min(1, 'Enter the message').max(INTAKE_MESSAGE_MAX),
  }).optional(),
});
export type RemindIntakeRequest = z.input<typeof RemindIntakeRequest>;

/** Row More menu: assign, extend expiration. */
export const UpdateAssignedFormRequest = z
  .strictObject({
    assignedUserId: z.uuid().nullable(),
    dueOn: CalendarDate.nullable(),
    /** Extend Expiration (EXPIRY-01): an exact time later than now, or a whole day; null: none. */
    expiresOn: CalendarDate.nullable(),
    expiresAt: DateTime.nullable(),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Change something first');
export type UpdateAssignedFormRequest = z.input<typeof UpdateAssignedFormRequest>;

/** A short-lived link (Export PDF). */
export const FormFileLink = z.object({ url: z.string(), expiresAt: DateTime });
export type FormFileLink = z.infer<typeof FormFileLink>;

// ---------- Intake Form Settings (Frame 5) ----------

/**
 * The first and final reminder choices (Octavia's I8): 5, 10, 15 and 30 minutes; 1, 2, 3, 6 and 12
 * hours; 1, 2, 3, 5, 7, 10, 14, 21 and 30 days. The first counts from when the form is sent, the
 * final back from when it expires (Review Two 10c), so both lists offer 5 minutes and neither
 * depends on the other. A saved time that is not one of these is shown as it is.
 */
export const INTAKE_REMINDER_MINUTES = [
  5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 7200, 10080, 14400, 20160, 30240, 43200,
] as const;

/**
 * The expiration alert choices, in minutes before the form expires (Octavia's I9): 30 minutes;
 * 1, 2, 3, 5, 6, 10, 12, 24, 42 and 72 hours (42 as she saw it, not 48). Null is No alert.
 */
export const INTAKE_ALERT_MINUTES = [
  30, 60, 120, 180, 300, 360, 600, 720, 1440, 2520, 4320,
] as const;

/** "30 minutes", "1 hour", "42 hours": an alert time in words, in hours as her list has them. */
export function intakeAlertWords(minutes: number): string {
  if (minutes % 60 !== 0) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = minutes / 60;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/** "30 minutes", "1 hour", "12 hours", "1 day", "3 days": a reminder time in words. */
export function intakeDurationWords(minutes: number): string {
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  if (minutes % 1440 === 0) return unit(minutes / 1440, 'day');
  if (minutes % 60 === 0) return unit(minutes / 60, 'hour');
  return unit(minutes, 'minute');
}

/**
 * The six retention categories of Review Two 14b, in her order: what each covers and when its
 * minimum starts, as the settings screen says them. A record with no job or task has no start yet
 * (an open decision): it is kept and counted by no minimum.
 */
export const INTAKE_RETENTION_CATEGORIES = [
  {
    key: 'clientDocuments',
    label: 'Client-sent documents',
    covers:
      'Files a client uploads: in the portal, for a request or with an intake form. A lead’s files count once the lead becomes a client.',
    starts: 'When the service (job) the file belongs to is completed.',
  },
  {
    key: 'firmDocuments',
    label: 'Company-sent documents',
    covers: 'Files your firm shares with a client.',
    starts: 'When the service (job) the file belongs to is completed.',
  },
  {
    key: 'intakeSubmissions',
    label: 'Submitted intake forms',
    covers: 'A submitted form’s answers, signature and uploads.',
    starts: 'When the service (job) the form was sent for is completed.',
  },
  {
    key: 'portalMessages',
    label: 'Portal messages',
    covers: 'Messages between your firm and a client in the portal.',
    starts: 'When the service (job) or task the conversation is about is completed.',
  },
  {
    key: 'systemEmails',
    label: 'System-sent emails',
    covers: 'Emails Firmivra sends for your firm: reminders, notices and links.',
    starts: 'When the job or task the email was about is completed.',
  },
  {
    key: 'taxReturnDocuments',
    label: 'Tax return documents',
    covers: 'The documents of a tax return.',
    starts: 'When the tax return’s service (job) is completed.',
  },
] as const;
export type IntakeRetentionCategory = (typeof INTAKE_RETENTION_CATEGORIES)[number]['key'];

/** 14b: whole years, 1 to 30 (the database's range). */
const RetentionYearsInput = z
  .number()
  .int('Enter whole years')
  .min(1, 'Enter 1 to 30 years')
  .max(30, 'Enter 1 to 30 years');

export const IntakeRetentionYears = z.object({
  clientDocuments: z.number().int().nullable(),
  firmDocuments: z.number().int().nullable(),
  intakeSubmissions: z.number().int().nullable(),
  portalMessages: z.number().int().nullable(),
  systemEmails: z.number().int().nullable(),
  taxReturnDocuments: z.number().int().nullable(),
});
export type IntakeRetentionYears = z.infer<typeof IntakeRetentionYears>;

/** A category's effective minimum: its own years, else Apply to all's, else none (null). */
export const effectiveRetentionYears = (
  security: { dataRetentionYears: number | null; retention: IntakeRetentionYears },
  key: IntakeRetentionCategory,
): number | null => security.retention[key] ?? security.dataRetentionYears;

export const IntakeSettings = z.object({
  general: z.object({
    defaultExpirationDays: z.number().int().nullable(),
    allowSaveAndResume: z.boolean(),
    requireSignature: z.boolean(),
    autoSubmissionId: z.boolean(),
    defaultOwner: MemberRef.nullable(),
  }),
  clientExperience: z.object({
    showProgressBar: z.boolean(),
    mobileFriendly: z.boolean(),
    thankYouMessage: z.string().nullable(),
    redirectAfterCompletion: z.boolean(),
    redirectUrl: z.string().nullable(),
  }),
  notifications: z.object({
    sendClientConfirmation: z.boolean(),
    notifyAssignedStaff: z.boolean(),
    /**
     * INTAKE_REMINDER_MINUTES. The first: minutes after the form is sent. The final: minutes
     * before it expires (Review Two 10c; the field keeps its name), so a form with no expiration
     * gets the first reminder only. Null for both: no reminders (each new send's default is off).
     * There is no first reminder without a final one.
     */
    firstReminderAfterMinutes: z.number().int().nullable(),
    finalReminderAfterMinutes: z.number().int().nullable(),
    /** Minutes before the form expires (INTAKE_ALERT_MINUTES); null is No alert. */
    expirationAlertMinutes: z.number().int().nullable(),
    /**
     * Notify additional emails (Octavia's I7): up to 10 more addresses told when a client submits
     * a form, with the form's title only (no client name, no answers). Lower case, each once.
     */
    additionalEmails: z.array(z.string()),
  }),
  automation: z.object({
    /** Trigger not defined yet (Octavia): kept off until it is. */
    autoCreateClient: z.boolean(),
    autoCreateFollowUpTask: z.boolean(),
    routeByServiceType: z.boolean(),
    defaultFollowUpOwner: MemberRef.nullable(),
    /** Automation Rules card: rules in the Automations module that use intake events. */
    automationRuleCount: z.number().int().optional(),
  }),
  branding: z.object({
    /** The firm's logo and colours (Settings); forms use them when on. */
    useFirmBranding: z.boolean(),
  }),
  security: z.object({
    /** Always true: files are always stored encrypted (shown, not a switch). */
    encryptedUploads: z.literal(true),
    acceptedFileTypes: z.array(z.string()),
    /**
     * The firm's largest intake file, in MB: portal intakes and Begin Online refuse a bigger one
     * at the upload ticket (400 VALIDATION_FAILED at `sizeBytes`). It may be a size no longer
     * offered (a 25 MB saved before INTAKE_FILE_SIZE_CHOICES): show it as it is.
     */
    maxFileSizeMb: z.number().int(),
    consentRequired: z.boolean(),
    /**
     * Review Two 14b, Apply to all: the minimum years of every category not set on its own; null
     * is not set. A change is 1 to 30, but a value saved under I12's single period (up to 100)
     * reads as it is and is never rewritten on read: show it, with how to change it.
     */
    dataRetentionYears: z.number().int().nullable(),
    /**
     * Review Two 14b: each category's own minimum, in whole years (1 to 30); null is not set on
     * its own, so Apply to all holds. The clock starts when the record's job or task is completed;
     * nothing is deleted or archived when a minimum ends.
     */
    retention: IntakeRetentionYears,
  }),
  updatedAt: DateTime.nullable(),
  version: z.string(),
});
export type IntakeSettings = z.infer<typeof IntakeSettings>;

/** PUT /business/intake-settings: Save Changes / Save Settings. Only the groups sent change. */
export const UpdateIntakeSettingsRequest = z.strictObject({
  version: z.string().min(1).max(100),
  general: z
    .strictObject({
      defaultExpirationDays: z.number().int().min(1).max(365).nullable(),
      allowSaveAndResume: z.boolean(),
      requireSignature: z.boolean(),
      autoSubmissionId: z.boolean(),
      defaultOwnerUserId: z.uuid().nullable(),
    })
    .partial()
    .optional(),
  clientExperience: z
    .strictObject({
      showProgressBar: z.boolean(),
      mobileFriendly: z.boolean(),
      thankYouMessage: clearable(text(500, 'many')),
      redirectAfterCompletion: z.boolean(),
      redirectUrl: clearable(z.url({ protocol: /^https$/ }).max(2048)),
    })
    .partial()
    .optional(),
  notifications: z
    .strictObject({
      sendClientConfirmation: z.boolean(),
      notifyAssignedStaff: z.boolean(),
      /** 5 minutes to 30 days; null turns reminders off (the final then goes null too). */
      firstReminderAfterMinutes: z.number().int().min(5).max(43200).nullable(),
      /** Before the form expires (10c): 5 minutes to 60 days, whatever the first is. */
      finalReminderAfterMinutes: z.number().int().min(5).max(86400).nullable(),
      /** 30 minutes to 7 days before expiry; null is No alert. */
      expirationAlertMinutes: z.number().int().min(30).max(10080).nullable(),
      /** Replaces the list; at most 10, each a valid address once (letter case ignored). */
      additionalEmails: z
        .array(Email)
        .max(10, 'Add at most 10 addresses')
        .refine((list) => new Set(list).size === list.length, 'Add each address once'),
    })
    .partial()
    .optional(),
  automation: z
    .strictObject({
      autoCreateClient: z.boolean(),
      autoCreateFollowUpTask: z.boolean(),
      routeByServiceType: z.boolean(),
      defaultFollowUpOwnerUserId: z.uuid().nullable(),
    })
    .partial()
    .optional(),
  branding: z.strictObject({ useFirmBranding: z.boolean() }).optional(),
  security: z
    .strictObject({
      acceptedFileTypes: z
        .array(z.enum(['PDF', 'JPG', 'PNG', 'HEIC', 'DOC', 'DOCX', 'XLS', 'XLSX', 'CSV']))
        .min(1),
      /**
       * One of INTAKE_FILE_SIZE_CHOICES, or the size the firm already has (so a saved 25 MB can
       * be sent back unchanged). The API decides, since it depends on the saved value: any other
       * size is 400 VALIDATION_FAILED at `security.maxFileSizeMb` ("Choose 2, 5, 10, 50 or 100 MB").
       */
      maxFileSizeMb: z.number().int().min(1).max(INTAKE_MAX_FILE_SIZE_MB),
      consentRequired: z.boolean(),
      /**
       * Apply to all's years: 1 to 30 (14b, as each category), or null for not set. A value saved
       * under I12 (up to 100) still reads as it is; it can only be changed to 1 to 30 or cleared.
       */
      dataRetentionYears: RetentionYearsInput.nullable(),
      /** The categories sent change; null clears one (Apply to all then holds for it). */
      retention: z
        .strictObject({
          clientDocuments: RetentionYearsInput.nullable(),
          firmDocuments: RetentionYearsInput.nullable(),
          intakeSubmissions: RetentionYearsInput.nullable(),
          portalMessages: RetentionYearsInput.nullable(),
          systemEmails: RetentionYearsInput.nullable(),
          taxReturnDocuments: RetentionYearsInput.nullable(),
        })
        .partial(),
      /**
       * Apply to all six: every category takes Apply to all's years (this request's
       * dataRetentionYears, else the saved one; 400 at `security.dataRetentionYears` when neither
       * is set). Each can still be changed on its own afterwards.
       */
      applyRetentionToAll: z.boolean(),
    })
    .partial()
    .optional(),
});
export type UpdateIntakeSettingsRequest = z.input<typeof UpdateIntakeSettingsRequest>;

/** Recent Changes. */
export const IntakeSettingsChange = z.object({
  id: z.uuid(),
  at: DateTime,
  label: z.string(),
  by: z.string().nullable(),
});
export type IntakeSettingsChange = z.infer<typeof IntakeSettingsChange>;

export const IntakeSettingsChangeList = z.object({ items: z.array(IntakeSettingsChange).max(100) });
export type IntakeSettingsChangeList = z.infer<typeof IntakeSettingsChangeList>;

export const ResetIntakeSettingsRequest = z.strictObject({
  confirm: z.literal(true, { error: 'Confirm the reset first' }),
});
export type ResetIntakeSettingsRequest = z.input<typeof ResetIntakeSettingsRequest>;

export const IntakeWorkspaceErrorCode = z.enum([
  /** 409: this recipient already has this form open; resend it instead. */
  'FORM_ALREADY_OPEN',
  /** 409 (A9): the appointment is not this client's, or it is cancelled. */
  'APPOINTMENT_MISMATCH',
  /** 409: a published version cannot be edited: save a new draft version. */
  'FORM_PUBLISHED',
  /** 400: a question with no label or a choice question with no options (publish). */
  'FORM_INCOMPLETE',
  /** 400: SMS without the firm's SMS sender or the recipient's mobile number. */
  'SMS_UNAVAILABLE',
  /** 409: a lead has no portal access; choose Email or SMS. */
  'PORTAL_UNAVAILABLE',
  /** 409: someone saved the settings after they were loaded. */
  'SAVE_CONFLICT',
  /** 409: the form has no published version yet: publish it before sending. */
  'FORM_NOT_PUBLISHED',
  /** 409: the client has no active engagement for the form's service. */
  'NO_ENGAGEMENT',
  /** 409: not possible in the form's status (remind a submitted form, change an archived one). */
  'INVALID_STATUS',
  /** 503: leads and new contacts need the secure link page, which does not exist yet. */
  'LEAD_LINK_UNAVAILABLE',
  /** 503: assigned-form notes need their table (schema request). */
  'NOTES_UNAVAILABLE',
]);
export type IntakeWorkspaceErrorCode = z.infer<typeof IntakeWorkspaceErrorCode>;

// ---------- Records check (Intake Forms Review Two 18c) ----------

/**
 * GET /business/intake-forms/records-check (Owner and Admin, read-only): the firm's own form
 * templates, their versions and the forms assigned from each, counted from the database so the
 * library cards and the assigned-form counts can be reconciled. Ids and counts only: no form
 * content, no client name. `issues` lists, in words, every record whose identity does not hold
 * together (a version number missing from a template's run, a version with no template, an
 * assigned form on a version that does not exist). An empty list means none was found.
 */
export const IntakeRecordsCheck = z.object({
  /** The time of the check (the counts are live). */
  checkedAt: DateTime,
  totals: z.object({
    templates: z.number().int(),
    liveTemplates: z.number().int(),
    archivedTemplates: z.number().int(),
    versions: z.number().int(),
    /** Assigned forms, every status including drafts and archived ones. */
    assignedForms: z.number().int(),
    /** Assigned forms whose status is Archived. */
    archivedAssignedForms: z.number().int(),
    /** Null when the database has no deletion history to count. */
    deleted: z.number().int().nullable(),
    /** Whether the per-template assigned counts add up to `assignedForms`. */
    reconciled: z.boolean(),
  }),
  templates: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      archived: z.boolean(),
      versions: z.array(
        z.object({
          id: z.uuid(),
          version: z.number().int(),
          status: z.string(),
          assigned: z.number().int(),
          submitted: z.number().int(),
          archivedAssigned: z.number().int(),
        }),
      ),
      assigned: z.number().int(),
      submitted: z.number().int(),
      /** Assigned forms whose status is Archived. */
      archivedAssigned: z.number().int(),
    }),
  ),
  /** Versions with no template (should be none). */
  versionsWithoutTemplate: z.number().int(),
  issues: z.array(z.string()),
});
export type IntakeRecordsCheck = z.infer<typeof IntakeRecordsCheck>;
