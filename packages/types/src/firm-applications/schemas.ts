import { z } from 'zod';
import { Email } from '../auth/schemas.js';
import { Phone } from '../client-auth/schemas.js';
import { CalendarDate, ContactMethod } from '../clients/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import { BusinessStatus, MembershipRole, MembershipStatus, ScanStatus } from '../db-enums.js';
import { BusinessSummary } from '../schemas.js';
import { stored } from '../website-inquiries/stored-text.js';

// Firm applications (R4): a business applies on the firm site without an account; a Firmivra
// Super Admin reviews it, requests information, approves or declines; approval creates the firm
// (PENDING_SETUP) and invites the primary administrator as its owner, whose setup Finish makes it
// ACTIVE. Plus the Super Admin's firms list and dashboard counts.
// Public route: POST /api/v1/firm-applications. Super Admin routes: /api/v1/admin/... (the
// Super Admin site's session only).
// EIN: an application never stores it in full (the firm's encryption key doesn't exist yet). The
// API keeps the last 4 digits and a keyed hash for the duplicate check, in columns of their own
// (never in the stored form); the owner enters the full EIN again in setup step 2.
// Responses are plain objects (a field the API adds later is dropped, so an open page keeps
// working); requests are strict (unknown fields are refused).

const DateTime = z.iso.datetime({ offset: true });

/** `{ CODE: 'Label' }` to a z.enum of its codes. */
const codes = <T extends Record<string, string>>(labels: T) =>
  z.enum(Object.keys(labels) as [Extract<keyof T, string>, ...Extract<keyof T, string>[]]);

// ---------- Choice lists ----------
// One list each: code (stored) and label (shown). Octavia confirms them; until then a change is one
// line here. Never remove a code that applications use; add a new one instead.

export const PRACTICE_TYPES = {
  TAX_ACCOUNTING: 'Tax & Accounting',
  BOOKKEEPING: 'Bookkeeping',
  PAYROLL: 'Payroll',
  BUSINESS_CONSULTING: 'Business Consulting',
  OTHER: 'Other',
} as const;
export const PracticeType = codes(PRACTICE_TYPES);
export type PracticeType = z.infer<typeof PracticeType>;

export const ENTITY_TYPES = {
  SOLE_PROPRIETOR: 'Sole proprietor',
  LLC: 'LLC',
  S_CORP: 'S-Corp',
  C_CORP: 'C-Corp',
  PARTNERSHIP: 'Partnership',
  NONPROFIT: 'Nonprofit',
} as const;
export const EntityType = codes(ENTITY_TYPES);
export type EntityType = z.infer<typeof EntityType>;

export const FIRM_SERVICES = {
  TAX_PREPARATION: 'Tax Preparation',
  TAX_PLANNING: 'Tax Planning',
  BOOKKEEPING: 'Bookkeeping',
  PAYROLL: 'Payroll',
  BUSINESS_CONSULTING: 'Business Consulting',
  BUSINESS_DEVELOPMENT: 'Business Development',
} as const;
export const FirmService = codes(FIRM_SERVICES);
export type FirmService = z.infer<typeof FirmService>;

/** The plans an applicant can ask for now: the codes of GET /public/plans. */
export const CURRENT_FIRM_PLANS = {
  SOLOFIRM: 'SoloFirm',
  SOLOFIRM_PRO: 'SoloFirm Pro',
  DUOFIRM: 'DuoFirm',
  TEAMFIRM: 'TeamFirm',
  GROWFIRM: 'GrowFirm',
  SCALEFIRM: 'ScaleFirm',
} as const;
/** With the earlier plans that stored applications still name. */
export const FIRM_PLANS = {
  ...CURRENT_FIRM_PLANS,
  STARTER: 'Starter',
  PROFESSIONAL: 'Professional',
  ENTERPRISE: 'Enterprise',
} as const;
export const FirmPlan = codes(FIRM_PLANS);
export type FirmPlan = z.infer<typeof FirmPlan>;

/** Estimated clients per year. */
export const CLIENT_VOLUMES = {
  UNDER_100: 'Fewer than 100',
  FROM_100: '100 to 249',
  FROM_250: '250 to 499',
  FROM_500: '500+',
} as const;
export const ClientVolume = codes(CLIENT_VOLUMES);
export type ClientVolume = z.infer<typeof ClientVolume>;

export const CREDENTIAL_TYPES = {
  PTIN: 'PTIN',
  EFIN: 'EFIN',
  CPA_LICENSE: 'CPA license',
  ENROLLED_AGENT: 'Enrolled Agent (EA)',
  ATTORNEY: 'Attorney (bar number)',
  OTHER: 'Other',
} as const;
export const CredentialType = codes(CREDENTIAL_TYPES);
export type CredentialType = z.infer<typeof CredentialType>;

/**
 * The credentials an applicant must list for each practice type (the spec: "use the selection to
 * determine any required credential fields"). Empty until Octavia says which.
 */
export const REQUIRED_CREDENTIALS: Readonly<Record<PracticeType, readonly CredentialType[]>> = {
  TAX_ACCOUNTING: [],
  BOOKKEEPING: [],
  PAYROLL: [],
  BUSINESS_CONSULTING: [],
  OTHER: [],
};

// ---------- Fields ----------
/**
 * 9 digits; dashes and spaces are dropped. Write-only: only `einLast4` ever comes back. Setup
 * Step 2 (settings) takes the EIN with the same rule.
 */
export const Ein = z
  .string()
  .transform((s) => s.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\d{9}$/, 'Enter the 9-digit EIN'));

/** A website without `http://` or `https://` is read as `https://`. */
const withScheme = (s: string) => (/^https?:\/\//i.test(s) ? s : `https://${s}`);

/** An http(s) address; `example.com` becomes `https://example.com`. */
const Website = z
  .string()
  .trim()
  .transform(withScheme)
  .pipe(
    z
      .url({ protocol: /^https?$/, hostname: z.regexes.domain, error: 'Enter a valid website' })
      .max(200, 'Use at most 200 characters'),
  );

/**
 * The host of a website read the way the Website field reads it (`example.com` is
 * `https://example.com`), or null when that isn't a URL whose host is a domain name, which the
 * field refuses (`N/A`, `ftp://example.com`). For a stored website, which the database doesn't
 * check: the EMAIL_DOMAIN check reads it with this.
 */
export function websiteHost(website: string): string | null {
  const url = withScheme(website.trim());
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return z.regexes.domain.test(host) ? host : null;
}

/** A US address (the beta serves US firms only). */
const AddressInput = z.strictObject({
  line1: text(200, 'one', 'Enter the street address'),
  line2: clearable(text(200)),
  city: text(100, 'one', 'Enter the city'),
  state: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Use the two-letter state code'),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{5}(?:-\d{4})?$/, 'Enter a valid ZIP code'),
});

export const FirmAddress = z.object({
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
});
export type FirmAddress = z.infer<typeof FirmAddress>;

// ---------- Submit (public) ----------
/**
 * POST /firm-applications ("Create a Business Account"; no sign-in). Grouped like the review page.
 * Optional fields: leave them out, or send `null` or `''`.
 */
export const SubmitFirmApplicationRequest = z
  .strictObject({
    business: z.strictObject({
      practiceType: PracticeType,
      /** Becomes the firm's name, locked after approval. */
      legalName: text(200, 'one', 'Enter the legal business name'),
      dbaName: clearable(text(200)),
      entityType: EntityType,
      ein: clearable(Ein),
      email: clearable(Email),
      phone: clearable(Phone),
      website: clearable(Website),
      address: AddressInput,
      services: z
        .array(FirmService)
        .min(1, 'Choose at least one service')
        .max(20)
        .transform((list) => [...new Set(list)]),
    }),
    /** The person who becomes the firm's owner (first Firm Admin) after approval. */
    primaryAdmin: z.strictObject({
      /** At most 120 characters on one line: the owner invite's name rule (#52's invites_name). */
      fullName: text(120, 'one', 'Enter the full name'),
      email: Email,
      phone: Phone,
      title: clearable(text(100)),
      preferredContact: ContactMethod.optional().default('EMAIL'),
      alternatePhone: clearable(Phone),
    }),
    account: z.strictObject({
      requestedPlan: FirmPlan,
      teamSize: z
        .number('Enter the team size')
        .int('Enter a whole number')
        .min(1, 'Enter at least 1')
        .max(10_000),
      clientVolume: ClientVolume,
      heardFrom: clearable(text(200)),
      /** Empty means "as soon as possible". */
      requestedStartDate: clearable(CalendarDate),
      additionalInfo: clearable(text(2000, 'many')),
    }),
    credentials: z
      .array(
        z.strictObject({
          type: CredentialType,
          number: text(50, 'one', 'Enter the credential number'),
          issuedBy: clearable(text(100)),
        }),
      )
      .max(20)
      .optional()
      .default([]),
    /**
     * Both must be ticked before the form can be sent. The API records the version of Firmivra's
     * terms in force with the application.
     */
    agreement: z.strictObject({
      acceptedTerms: z.literal(true, 'Accept the terms to continue'),
      certifiedAccurate: z.literal(true, 'Confirm that the information is accurate'),
    }),
    /**
     * The form's bot trap: an input people never see (off screen, `tabIndex={-1}`,
     * `autoComplete="off"`, `aria-hidden`, with an everyday name such as `fax`). Send its value as
     * it is. A filled one gets the same `{ received: true }` and the application is dropped.
     */
    // No length limit of its own (the body limit applies): a 400 naming the field would tip off a bot.
    honeypot: z.string().optional(),
  })
  .superRefine((body, ctx) => {
    for (const type of REQUIRED_CREDENTIALS[body.business.practiceType]) {
      if (!body.credentials.some((c) => c.type === type)) {
        ctx.addIssue({
          code: 'custom',
          path: ['credentials'],
          message: `Add your ${CREDENTIAL_TYPES[type]}`,
        });
      }
    }
  });
export type SubmitFirmApplicationRequest = z.input<typeof SubmitFirmApplicationRequest>;

/**
 * Always the same answer, also for a repeat or an email that already has an account, so the form
 * never tells anyone who has applied. 429 RATE_LIMITED after too many from one address.
 */
export const SubmitFirmApplicationResponse = z.object({ received: z.literal(true) });
export type SubmitFirmApplicationResponse = z.infer<typeof SubmitFirmApplicationResponse>;

// ---------- Review (Super Admin) ----------
/**
 * An application's id, in a response or a path (anything else in a path gets 400
 * VALIDATION_FAILED). Seeded ids are RFC 9562 too since R0's #89 (LVP's application is
 * `00000000-0000-4005-8000-000000000001`).
 */
export const FirmApplicationId = z.uuid();
/** A firm (business) id in a path. */
export const FirmId = z.uuid();

/**
 * An application's status (the Oct 31 review's workflow, SA-APP-F01 to F05): a new one is Pending;
 * a reviewer opening it makes it In Review (once, POST .../open); Request Additional Information
 * makes it Awaiting Information until the applicant responds, which brings it back to In Review.
 * Approved and Declined are final. Nothing returns to Pending.
 */
export const FirmApplicationReviewStatus = z.enum([
  'PENDING_REVIEW',
  'IN_REVIEW',
  'INFO_REQUESTED',
  'APPROVED',
  'DECLINED',
]);
export type FirmApplicationReviewStatus = z.infer<typeof FirmApplicationReviewStatus>;

/** The screens' words for each status. */
export const FIRM_APPLICATION_STATUS_LABELS: Record<FirmApplicationReviewStatus, string> = {
  PENDING_REVIEW: 'Pending',
  IN_REVIEW: 'In Review',
  INFO_REQUESTED: 'Awaiting Information',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
};

/**
 * SA-APP-F07: the application's latest event, for "Last activity" (list column and detail).
 * DECIDED is an approval or a decline; OWNER_INVITED an owner invitation sent or sent again.
 */
export const FirmApplicationActivityEvent = z.enum([
  'SUBMITTED',
  'REVIEW_STARTED',
  'INFO_REQUESTED',
  'RESPONSE_RECEIVED',
  'NOTE_SAVED',
  'REVIEWER_ASSIGNED',
  'DECIDED',
  'OWNER_INVITED',
]);
export type FirmApplicationActivityEvent = z.infer<typeof FirmApplicationActivityEvent>;
export const FIRM_APPLICATION_ACTIVITY_LABELS: Record<FirmApplicationActivityEvent, string> = {
  SUBMITTED: 'Submitted',
  REVIEW_STARTED: 'Review started',
  INFO_REQUESTED: 'Information requested',
  RESPONSE_RECEIVED: 'Response received',
  NOTE_SAVED: 'Note added',
  REVIEWER_ASSIGNED: 'Reviewer assigned',
  DECIDED: 'Decision',
  OWNER_INVITED: 'Invitation sent',
};
export const FirmApplicationActivity = z.object({
  at: DateTime,
  event: FirmApplicationActivityEvent,
});
export type FirmApplicationActivity = z.infer<typeof FirmApplicationActivity>;

/**
 * SA-APP-F08: the information request's state. NONE: never asked. WAITING: an open request (`at`:
 * when it was asked). RESPONDED: the latest request was answered (`at`: when).
 */
export const FirmApplicationRequestState = z.object({
  state: z.enum(['NONE', 'WAITING', 'RESPONDED']),
  at: DateTime.nullable(),
});
export type FirmApplicationRequestState = z.infer<typeof FirmApplicationRequestState>;

/** A Firmivra Super Admin shown next to a decision or a history entry. */
export const AdminRef = z.object({ userId: z.uuid(), name: z.string() });
export type AdminRef = z.infer<typeof AdminRef>;

/** One row of the applications list (mockup "Firm Applications"). */
export const FirmApplicationListItem = z.object({
  id: FirmApplicationId,
  status: FirmApplicationReviewStatus,
  legalName: z.string(),
  dbaName: z.string().nullable(),
  /**
   * False when the stored form could not be read: the row shows what the table's own columns hold
   * (names, contact, dates, status). The practice type, entity type and plan are then null and
   * `services` is empty; the screen shows "—" for them.
   */
  formReadable: z.boolean(),
  practiceType: PracticeType.nullable(),
  entityType: EntityType.nullable(),
  services: z.array(FirmService),
  requestedPlan: FirmPlan.nullable(),
  /** The primary administrator. */
  contactName: z.string(),
  contactEmail: z.string(),
  /** Null only when the form could not be read and the application has no phone of its own. */
  contactPhone: z.string().nullable(),
  submittedAt: DateTime,
  /** When it was approved or declined. */
  decidedAt: DateTime.nullable(),
  /** SA-APP-F06: the reviewer it is assigned to, or null. */
  assignedReviewer: AdminRef.nullable(),
  /** SA-APP-F07. */
  lastActivity: FirmApplicationActivity,
  /** SA-APP-F08. */
  requestState: FirmApplicationRequestState,
  /** SA-APP-Y01: the firm account's status once approval created it ("Account" column). */
  accountStatus: BusinessStatus.nullable(),
});
export type FirmApplicationListItem = z.infer<typeof FirmApplicationListItem>;

/**
 * GET /admin/firm-applications. Search matches the legal name, DBA, contact name and email.
 * `from` and `to` bound the submission time (`to` exclusive); the screen turns "Last 30 days"
 * into these in the viewer's time zone.
 */
export const ListFirmApplicationsQuery = z
  .strictObject({
    status: FirmApplicationReviewStatus.optional(),
    search: SearchText.optional(),
    from: DateTime.optional(),
    to: DateTime.optional(),
    /** `activity`: by last activity, most recent first (SA-APP-F07). */
    order: z.enum(['newest', 'oldest', 'activity']).optional().default('newest'),
    page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  })
  .refine(
    (q) => !q.from || !q.to || Date.parse(q.from) < Date.parse(q.to),
    'The start must be before the end',
  );
export type ListFirmApplicationsQuery = z.input<typeof ListFirmApplicationsQuery>;

/** Numbered pages ("Showing 1 of 1 applications"). */
const page = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item).max(100),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  });

export const ListFirmApplicationsResponse = page(FirmApplicationListItem);
export type ListFirmApplicationsResponse = z.infer<typeof ListFirmApplicationsResponse>;

/**
 * GET /admin/firm-applications/counts: the stat cards and the tab counts, without filters.
 * "This month" is the calendar month in US Eastern time.
 */
export const FirmApplicationCounts = z.object({
  /** The sum of the five statuses (SA-APP-Y04). */
  all: z.number().int().min(0),
  pendingReview: z.number().int().min(0),
  inReview: z.number().int().min(0),
  awaitingInformation: z.number().int().min(0),
  approved: z.number().int().min(0),
  declined: z.number().int().min(0),
  approvedThisMonth: z.number().int().min(0),
  declinedThisMonth: z.number().int().min(0),
});
export type FirmApplicationCounts = z.infer<typeof FirmApplicationCounts>;

/**
 * Checks the API runs when the application is opened. WARN asks the Super Admin to look; it never
 * blocks an action.
 */
export const FirmApplicationCheck = z.object({
  key: z.enum([
    /**
     * Another application has the same EIN (keyed hash; a firm keeps its EIN encrypted with its
     * own key, so firms aren't compared). SKIPPED without an EIN.
     */
    'DUPLICATE_EIN',
    /** Another application or firm has the same legal name. */
    'DUPLICATE_NAME',
    /** Another application uses the primary administrator's email. */
    'DUPLICATE_EMAIL',
    /**
     * The administrator's email domain matches the website. A free email address (Gmail, Outlook
     * and the like) is a WARN whatever the website; SKIPPED without a website, or when the stored
     * one isn't an address with a domain name (`websiteHost`).
     */
    'EMAIL_DOMAIN',
  ]),
  result: z.enum(['PASS', 'WARN', 'SKIPPED']),
  /** One sentence for the screen, e.g. "Same EIN as Example Payroll Group (declined)". */
  note: z.string(),
});
export type FirmApplicationCheck = z.infer<typeof FirmApplicationCheck>;

/** One entry of "Application History" (and the firm's "Recent Activity"), newest first. */
export const FirmApplicationEvent = z.object({
  type: z.enum([
    'SUBMITTED',
    /** A reviewer opened it: Pending to In Review. */
    'REVIEW_STARTED',
    /** `message`: what was asked. */
    'INFO_REQUESTED',
    /** The applicant answered a request. */
    'RESPONSE_RECEIVED',
    /** Internal notes saved (never their text). */
    'NOTE_SAVED',
    /** `message`: the reviewer's name, or "Unassigned". */
    'REVIEWER_ASSIGNED',
    'APPROVED',
    /** `message`: the reason. */
    'DECLINED',
    /** The owner's activation link was sent (on approval, or sent again). */
    'OWNER_INVITED',
    /** The owner finished setup; the firm is ACTIVE. */
    'FIRM_ACTIVATED',
  ]),
  at: DateTime,
  /** The Super Admin who acted; null for the applicant and the owner. */
  by: AdminRef.nullable(),
  message: z.string().nullable(),
});
export type FirmApplicationEvent = z.infer<typeof FirmApplicationEvent>;

/** A file the applicant sent with a response; reviewers open it only once scanned clean. */
export const FirmApplicationResponseFileView = z.object({
  id: z.uuid(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  scanStatus: ScanStatus,
});
export type FirmApplicationResponseFileView = z.infer<typeof FirmApplicationResponseFileView>;

/** One information request with the applicant's responses (SA-APP-F03, F04, F08). */
export const FirmApplicationInfoRequestView = z.object({
  id: z.uuid(),
  reason: z.string(),
  requestedBy: AdminRef.nullable(),
  requestedAt: DateTime,
  expiresAt: DateTime,
  /** EXPIRED: still open in the database, but its link's time has passed. */
  status: z.enum(['OPEN', 'RESPONDED', 'SUPERSEDED', 'EXPIRED']),
  closedAt: DateTime.nullable(),
  responses: z.array(
    z.object({
      id: z.uuid(),
      text: z.string().nullable(),
      submittedAt: DateTime,
      files: z.array(FirmApplicationResponseFileView),
    }),
  ),
});
export type FirmApplicationInfoRequestView = z.infer<typeof FirmApplicationInfoRequestView>;

/**
 * GET /admin/firm-applications/{id}: the review page, every field the applicant sent.
 *
 * `formReadable` false: the stored form could not be read (an older or hand-edited application).
 * `business`, `primaryAdmin` and `account` are then null and `credentials` is empty. The page shows
 * the top-level name and contact fields in the Business Information and Primary Administrator
 * cards, "The application form could not be read" in place of the other details and the Account
 * Details card, and the checks, notes, history and actions as usual.
 */
export const FirmApplicationRecord = z.object({
  id: FirmApplicationId,
  status: FirmApplicationReviewStatus,
  submittedAt: DateTime,
  /**
   * The table's own columns, there whatever the stored form holds: the legal name and DBA, and the
   * primary administrator's name, email and phone.
   */
  legalName: z.string(),
  dbaName: z.string().nullable(),
  contactName: z.string(),
  contactEmail: z.string(),
  contactPhone: z.string().nullable(),
  /** False when the stored form could not be read (see above). */
  formReadable: z.boolean(),
  /** Null when `formReadable` is false. */
  business: z
    .object({
      practiceType: PracticeType,
      legalName: z.string(),
      dbaName: z.string().nullable(),
      entityType: EntityType,
      /**
       * The only part of the EIN the API keeps, from a column of its own (`ein_last4`), never from
       * the stored form. Null when the application has no EIN.
       */
      einLast4: z
        .string()
        .regex(/^\d{4}$/)
        .nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      website: z.string().nullable(),
      address: FirmAddress,
      services: z.array(FirmService),
    })
    .nullable(),
  /** Null when `formReadable` is false. */
  primaryAdmin: z
    .object({
      fullName: z.string(),
      email: z.string(),
      phone: z.string(),
      title: z.string().nullable(),
      preferredContact: ContactMethod,
      alternatePhone: z.string().nullable(),
    })
    .nullable(),
  /** Null when `formReadable` is false. */
  account: z
    .object({
      requestedPlan: FirmPlan,
      teamSize: z.number().int(),
      clientVolume: ClientVolume,
      heardFrom: z.string().nullable(),
      /** Null: as soon as possible. */
      requestedStartDate: CalendarDate.nullable(),
      additionalInfo: z.string().nullable(),
    })
    .nullable(),
  /** Empty when `formReadable` is false. */
  credentials: z.array(
    z.object({ type: CredentialType, number: z.string(), issuedBy: z.string().nullable() }),
  ),
  /** Uploaded files; always empty until uploads exist (R5). */
  documents: z.array(
    z.object({ id: z.uuid(), name: z.string(), fileName: z.string(), uploadedAt: DateTime }),
  ),
  checks: z.array(FirmApplicationCheck),
  /** Only Firmivra administrators see these. */
  internalNotes: z.string().nullable(),
  /** Set once approved or declined. `reason`: the decline reason; null when approved. */
  decision: z
    .object({ by: AdminRef.nullable(), at: DateTime, reason: z.string().nullable() })
    .nullable(),
  /**
   * The free portal address approve uses unless the Super Admin picks another: PENDING_REVIEW, or
   * APPROVED while `firm` is null.
   */
  suggestedSlug: z.string().nullable(),
  /** APPROVED: the firm it created. */
  firm: BusinessSummary.nullable(),
  /** APPROVED: the owner's activation link (7 days). ACCEPTED once they have signed in. */
  ownerInvite: z
    .object({ status: z.enum(['SENT', 'EXPIRED', 'ACCEPTED']), expiresAt: DateTime })
    .nullable(),
  history: z.array(FirmApplicationEvent),
  /** SA-APP-F06. */
  assignedReviewer: AdminRef.nullable(),
  /** SA-APP-F07. */
  lastActivity: FirmApplicationActivity,
  /** SA-APP-F08. */
  requestState: FirmApplicationRequestState,
  /** SA-APP-F03, F04, F08: every request, newest first, each with its responses and files. */
  requests: z.array(FirmApplicationInfoRequestView),
  /**
   * What the signed-in reviewer may do now (SA-APP-Y03): request (or request again), approve and
   * decline while Pending, In Review or Awaiting Information; assign and resend the owner
   * invitation are a Super Admin's.
   */
  can: z.object({
    requestInfo: z.boolean(),
    approve: z.boolean(),
    decline: z.boolean(),
    assign: z.boolean(),
    resendOwnerInvite: z.boolean(),
  }),
});
export type FirmApplicationRecord = z.infer<typeof FirmApplicationRecord>;

/** GET /admin/firm-applications/reviewers: who an application can be assigned to. */
export const FirmApplicationReviewers = z.object({ items: z.array(AdminRef) });
export type FirmApplicationReviewers = z.infer<typeof FirmApplicationReviewers>;

/** PUT /admin/firm-applications/{id}/reviewer: assign, reassign, or `null` to unassign. */
export const AssignFirmReviewerRequest = z.strictObject({ userId: z.uuid().nullable() });
export type AssignFirmReviewerRequest = z.input<typeof AssignFirmReviewerRequest>;

/**
 * GET /admin/firm-applications/{id}/files/{fileId}: a short-lived link to view or download a
 * response file. Only a file whose scan came back clean (409 FILE_NOT_READY otherwise).
 */
export const FirmApplicationFileLink = z.object({ url: z.string(), fileName: z.string() });
export type FirmApplicationFileLink = z.infer<typeof FirmApplicationFileLink>;

/**
 * Portal addresses no firm may have: the site's own paths and names kept for Firmivra. The API and
 * the approve dialog use this list.
 */
export const RESERVED_FIRM_SLUGS: readonly string[] = [
  '_next',
  'admin',
  'api',
  'app',
  'apply',
  'dev',
  'help',
  'portal',
  'sign-in',
  'static',
  'status',
  'support',
  'welcome',
  'www',
];

/**
 * A new firm's portal address, as the database allows it (businesses_slug_format): lower-case
 * letters and digits with single inner hyphens, at most 63 characters, and not reserved.
 */
export const NewFirmSlug = z
  .string()
  .trim()
  .toLowerCase()
  .max(63, 'Use at most 63 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lower-case letters, digits and single hyphens')
  .refine((slug) => !RESERVED_FIRM_SLUGS.includes(slug), 'This address is reserved');

/**
 * POST /admin/firm-applications/{id}/approve. Creates the firm (PENDING_SETUP, named after the
 * legal name) at `slug` (default `suggestedSlug`) and emails the primary administrator an owner
 * activation link. 409 APPLICATION_DECIDED, SLUG_TAKEN or OWNER_NAME_TOO_LONG. If the firm could
 * not be created (its address was taken in between: SLUG_TAKEN after the decision), the
 * application is APPROVED with `firm` null and `suggestedSlug` set; approving it again finishes.
 */
export const ApproveFirmApplicationRequest = z.strictObject({ slug: NewFirmSlug.optional() });
export type ApproveFirmApplicationRequest = z.input<typeof ApproveFirmApplicationRequest>;

/**
 * POST /admin/firm-applications/{id}/request-info (SA-APP-F03): emails the applicant `message` (what
 * is needed) with a protected link to answer on this application. The status becomes Awaiting
 * Information. "Request again" while a request is open closes the earlier one (its link stops
 * working). A message the same as the last one is 400 VALIDATION_FAILED. 409 APPLICATION_DECIDED.
 */
export const RequestFirmInfoRequest = z.strictObject({
  message: text(2000, 'many', 'Enter what you need from the applicant'),
});
export type RequestFirmInfoRequest = z.input<typeof RequestFirmInfoRequest>;

/**
 * POST /admin/firm-applications/{id}/decline. The reason is emailed to the applicant: label the
 * field "Reason (sent to the applicant)"; internal remarks go in the notes. It must differ from the
 * last information request (400 VALIDATION_FAILED, checked after the application is found).
 * 409 APPLICATION_DECIDED.
 */
export const DeclineFirmApplicationRequest = z.strictObject({
  reason: text(1000, 'many', 'Enter the reason'),
});
export type DeclineFirmApplicationRequest = z.input<typeof DeclineFirmApplicationRequest>;

/** PUT /admin/firm-applications/{id}/notes ("Save Note"): replaces the notes; `''` clears them. */
export const SaveFirmNotesRequest = z.strictObject({
  notes: z
    .string()
    .trim()
    .max(5000, 'Use at most 5000 characters')
    .regex(/^(?:[^\p{Cc}]|[\t\n\r])*$/u, 'Remove the special characters')
    .transform((s) => (s === '' ? null : s))
    .nullable(),
});
export type SaveFirmNotesRequest = z.input<typeof SaveFirmNotesRequest>;

// ---------- Firms (Super Admin) ----------
/** The firms page's filter: INACTIVE is SUSPENDED or CLOSED. */
export const FirmStatusFilter = z.enum(['ACTIVE', 'PENDING_SETUP', 'INACTIVE']);
export type FirmStatusFilter = z.infer<typeof FirmStatusFilter>;

/** One row of the firms list (mockup "Firms"). */
export const FirmListItem = BusinessSummary.extend({
  /**
   * The firm's owner (or, before activation, the invited primary administrator). Null when neither
   * is known, e.g. before activation when the application's form could not be read.
   */
  owner: z.object({ name: z.string(), email: z.string(), phone: z.string().nullable() }).nullable(),
  /**
   * The plan the application asked for; null for a firm without an application, or when its form
   * could not be read.
   */
  plan: FirmPlan.nullable(),
  approvedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type FirmListItem = z.infer<typeof FirmListItem>;

/** SA-FRM-Y08: the columns the firms list sorts by (firm name; the day Firmivra approved it). */
export const FirmSort = z.enum(['name', 'approved']);
export type FirmSort = z.infer<typeof FirmSort>;

/**
 * GET /admin/firms. Search matches the firm name, owner name and owner email. Newest first, or by
 * `sort` (SA-FRM-Y08): `order` asc is A to Z or oldest first; a firm never approved (created by
 * hand) sorts after the approved ones either way. `plan`: the plan its application asked for.
 */
export const ListFirmsQuery = z.strictObject({
  status: FirmStatusFilter.optional(),
  search: SearchText.optional(),
  plan: FirmPlan.optional(),
  sort: FirmSort.optional(),
  /** With `sort`: asc (the default) or desc. */
  order: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
});
export type ListFirmsQuery = z.input<typeof ListFirmsQuery>;

export const ListFirmsResponse = page(FirmListItem);
export type ListFirmsResponse = z.infer<typeof ListFirmsResponse>;

/** GET /admin/firms/counts: the stat cards. */
export const FirmCounts = z.object({
  active: z.number().int().min(0),
  pendingSetup: z.number().int().min(0),
  inactive: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type FirmCounts = z.infer<typeof FirmCounts>;

/** SA-FRM-F05 / SA-AUD-R2: read-only, one-firm staff and active-session projection. */
export const FirmUsersUsageQuery = z.strictObject({
  staffPage: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  sessionsPage: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(25),
});
export type FirmUsersUsageQuery = z.input<typeof FirmUsersUsageQuery>;

export const FirmStaffUsageRow = z.object({
  membershipId: z.uuid(),
  name: z.string().nullable(),
  email: Email,
  role: MembershipRole,
  status: MembershipStatus,
  lastSignInAt: DateTime.nullable(),
});

export const FirmActiveStaffSession = z.object({
  id: z.uuid(),
  membershipId: z.uuid(),
  memberName: z.string().nullable(),
  memberEmail: Email,
  role: MembershipRole,
  startedAt: DateTime,
  lastSeenAt: DateTime,
  device: z.string(),
  place: z.string().nullable(),
  ip: z.string().nullable(),
  activeNow: z.boolean(),
});

export const FirmUsersUsage = z.object({
  asOf: DateTime,
  staff: z.object({
    total: z.number().int().min(0),
    active: z.number().int().min(0),
    invited: z.number().int().min(0),
    locked: z.number().int().min(0),
    deactivated: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    items: z.array(FirmStaffUsageRow).max(50),
  }),
  clients: z.object({
    total: z.number().int().min(0),
    active: z.number().int().min(0),
    invited: z.number().int().min(0),
    pendingApproval: z.number().int().min(0),
    declined: z.number().int().min(0),
    disabled: z.number().int().min(0),
  }),
  sessions: z.object({
    asOf: DateTime,
    total: z.number().int().min(0),
    activeNow: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    items: z.array(FirmActiveStaffSession).max(50),
  }),
});
export type FirmUsersUsage = z.infer<typeof FirmUsersUsage>;

/**
 * GET /admin/firms/{id}: the firm page. Its details, notes and activity are its application's
 * (null for a firm created without one, such as the beta firm); notes are saved on the application.
 * An application whose form could not be read has `formReadable` false, as on its review page.
 */
/**
 * One entry of a firm's Account History (SA-FRM-F03, F04, Y07, Y10). ACTIVATED: the owner finished
 * setup. SUSPENDED, REACTIVATED and CLOSED: a Super Admin's account action, with its reason; a firm
 * closed before closures were recorded shows CLOSED at its closure time with no one and no reason.
 */
export const FirmAccountEvent = z.object({
  /** INFO_REQUESTED (SA-FRM-F06): a Super Admin asked the owner for information; see `ticket`. */
  type: z.enum(['ACTIVATED', 'SUSPENDED', 'REACTIVATED', 'CLOSED', 'INFO_REQUESTED']),
  at: DateTime,
  /** The Super Admin who acted; null for activation and for older closures. */
  by: AdminRef.nullable(),
  /** The reason; for INFO_REQUESTED, the request's subject. */
  reason: z.string().nullable(),
  /** INFO_REQUESTED: the Support ticket the request is (Support > the ticket). */
  ticket: z.object({ id: z.uuid(), number: z.number().int().positive() }).nullable().optional(),
});
export type FirmAccountEvent = z.infer<typeof FirmAccountEvent>;

export const FirmRecord = FirmListItem.extend({
  application: FirmApplicationRecord.nullable(),
  /** When the owner finished setup (the firm's first Active); null before. */
  activatedAt: DateTime.nullable().optional(),
  /** SA-FRM-F03: when the firm was closed (UTC, set by the database); null unless Closed. */
  closedAt: DateTime.nullable().optional(),
  /** SA-FRM-F03, F04, Y07, Y10: the account's lifecycle, newest first. */
  accountHistory: z.array(FirmAccountEvent).optional(),
  /**
   * SA-FRM-F02: what the Actions menu offers for the firm's status now (the API refuses the rest
   * with 409 FIRM_STATUS_CHANGED). Suspend: Active or Pending Setup. Reactivate: Suspended.
   * Close: any status but Closed.
   */
  can: z
    .object({
      suspend: z.boolean(),
      reactivate: z.boolean(),
      close: z.boolean(),
      /** SA-FRM-F06: Active, with an active owner to answer (409 FIRM_CANNOT_ANSWER otherwise). */
      requestInfo: z.boolean().optional(),
    })
    .optional(),
});
export type FirmRecord = z.infer<typeof FirmRecord>;

/**
 * POST /admin/firms/{id}/suspend, /reactivate and /close (SA-FRM-F03, F04, Y10): the account
 * actions, Super Admin only. The reason is kept in the firm's Account History and the audit log;
 * it is never sent to the firm. Suspend: from Active or Pending Setup; the firm's people are
 * refused (403 BUSINESS_INACTIVE) until it is reactivated. Reactivate: from Suspended, back to
 * Active (or Pending Setup if the owner never finished setup). Close: from any status but Closed;
 * final, and the database records the closure time. The firm's subscription and recurring invoices
 * follow in the same change: paused, started again, or ended. 409 FIRM_STATUS_CHANGED when the firm is no
 * longer in a status the action starts from; 404 for an unknown firm. Answers the firm page.
 */
export const FirmAccountActionRequest = z.strictObject({
  reason: stored(1000, 'many', 'Enter the reason'),
});
export type FirmAccountActionRequest = z.input<typeof FirmAccountActionRequest>;
export const FIRM_ACCOUNT_ACTIONS = ['suspend', 'reactivate', 'close'] as const;

/**
 * POST /admin/firms/{id}/request-info (SA-FRM-F06, Y09): Firmivra asks the firm's owner for
 * information. It becomes a Support ticket to the owner (subject "Information request: …",
 * Waiting on Customer, source Internal, assigned to the Super Admin), an Information requested
 * entry in the firm's Account History, and an email to the owner, who answers in Settings >
 * Requests from Firmivra. The same `requestId` again answers the same ticket. 409
 * FIRM_CANNOT_ANSWER unless the firm is Active with an active owner; Support's own refusals
 * (403 when the Super Admin is not on the support team) pass through. Answers the firm page.
 */
export const RequestFirmInformationRequest = z.strictObject({
  requestId: z.uuid(),
  subject: text(120, 'one', 'Enter a subject'),
  message: text(4000, 'many', 'Write what you need from the firm'),
  /** The day to answer by (YYYY-MM-DD, today or later in US Eastern time); optional. */
  replyBy: CalendarDate.optional(),
});
export type RequestFirmInformationRequest = z.input<typeof RequestFirmInformationRequest>;
export type FirmAccountAction = (typeof FIRM_ACCOUNT_ACTIONS)[number];

// ---------- Dashboard (Super Admin) ----------
/** GET /admin/dashboard: the stat cards and "Tasks Requiring Attention". */
export const AdminDashboard = z.object({
  pendingApplications: z.number().int().min(0),
  activeFirms: z.number().int().min(0),
  /**
   * Staff and client logins (the staff and clients identity pools; Super Admins not counted).
   * Nullable only for older API builds; the API always sends a number.
   */
  totalUsers: z.number().int().min(0).nullable(),
  /**
   * SA-DSH-F10: staff and client logins created this week, from Monday 00:00 UTC (the Reports
   * Users view the row opens counts the same days); nullable like `totalUsers`.
   */
  newUsersThisWeek: z.number().int().min(0).nullable(),
  /**
   * SA-DSH-F09: support tickets with status Open that this viewer's Support list shows: every one,
   * or only their own with "View own tickets". Null when their support role shows none.
   */
  openTickets: z.number().int().min(0).nullable().optional(),
  /**
   * SA-DSH-F11: subscriptions renewing this week, Monday to Sunday (UTC): Active or Past Due,
   * Auto-Renew on, next billing in the week (Subscriptions' "Renewing this week").
   */
  renewalsThisWeek: z.number().int().min(0).nullable().optional(),
  /** In cents. 0 while Firmivra does not bill firms (Subscriptions and Billing come later). */
  monthlyRevenueCents: z.number().int().nullable(),
});
export type AdminDashboard = z.infer<typeof AdminDashboard>;

// ---------- Header search (SA-DSH-F01) ----------

/**
 * GET /admin/search: firms and applications, never people (her rule: no employee or user search).
 * `q` (2 to 100 characters) matches a firm's name, its owner's name and email, an application's
 * legal and DBA names, its applicant's name and email, either's id exactly, and status words:
 * firms "active", "pending" (setup), "suspended", "closed", "inactive"; applications "pending",
 * "in review", "awaiting information", "approved", "declined". Newest first; `limit` per type.
 */
export const AdminSearchQuery = z.strictObject({
  q: SearchText.pipe(z.string().min(2, 'Type at least 2 characters')),
  limit: z.coerce.number().int().min(1).max(50).optional().default(5),
});
export type AdminSearchQuery = z.input<typeof AdminSearchQuery>;

export const AdminSearchFirm = z.object({
  id: FirmId,
  name: z.string(),
  status: BusinessStatus,
  ownerName: z.string().nullable(),
  ownerEmail: z.string().nullable(),
});
export type AdminSearchFirm = z.infer<typeof AdminSearchFirm>;

export const AdminSearchApplication = z.object({
  id: FirmApplicationId,
  legalName: z.string(),
  status: FirmApplicationReviewStatus,
  contactName: z.string(),
  contactEmail: z.string(),
  submittedAt: DateTime,
});
export type AdminSearchApplication = z.infer<typeof AdminSearchApplication>;

export const AdminSearchResult = z.object({
  firms: z.object({ total: z.number().int().min(0), items: z.array(AdminSearchFirm) }),
  applications: z.object({
    total: z.number().int().min(0),
    items: z.array(AdminSearchApplication),
  }),
});
export type AdminSearchResult = z.infer<typeof AdminSearchResult>;

// ---------- Platform Growth (SA-DSH-F06) ----------

/** The longest range Platform Growth draws: two years and a day (Last Year plus this year). */
export const GROWTH_MAX_DAYS = 731;

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/**
 * GET /admin/dashboard/growth: from and to are US Eastern calendar days (the platform's), both
 * included. An end before the start, or more than GROWTH_MAX_DAYS, is 400 VALIDATION_FAILED.
 */
export const AdminGrowthQuery = z
  .strictObject({ from: CalendarDate, to: CalendarDate })
  .refine((q) => q.to >= q.from, { path: ['to'], message: 'The end date is before the start date' })
  .refine((q) => dayNumber(q.to) - dayNumber(q.from) + 1 <= GROWTH_MAX_DAYS, {
    path: ['to'],
    message: 'Choose two years or less',
  });
export type AdminGrowthQuery = z.input<typeof AdminGrowthQuery>;

/**
 * One point of the chart: a day (31 days or fewer), a week from Monday (up to about six months),
 * else a calendar month; the first and last are cut to the range.
 */
export const AdminGrowthPoint = z.object({
  start: CalendarDate,
  end: CalendarDate,
  /** Applications submitted in the bucket. */
  applications: z.number().int().min(0),
  /** Firms whose owner finished setup in the bucket. */
  activations: z.number().int().min(0),
  /** Firms set up by the bucket's last day and not closed by then. */
  activeFirms: z.number().int().min(0),
  /** Firmivra's payments collected in the bucket, less refunds (cents). */
  revenueCents: z.number().int(),
});
export type AdminGrowthPoint = z.infer<typeof AdminGrowthPoint>;

export const AdminGrowth = z.object({
  from: CalendarDate,
  to: CalendarDate,
  bucket: z.enum(['DAY', 'WEEK', 'MONTH']),
  points: z.array(AdminGrowthPoint),
});
export type AdminGrowth = z.infer<typeof AdminGrowth>;

/** One service's state on the dashboard's System Status card. */
export const ServiceHealth = z.enum(['online', 'degraded', 'offline']);
export type ServiceHealth = z.infer<typeof ServiceHealth>;

/**
 * GET /admin/system-status: real checks of the services behind the platform, cached about 60 s.
 * Platform and Database come from the public /health.
 */
export const AdminSystemStatus = z.object({
  /** A tiny object written, read back and deleted under a key no firm uses. */
  storage: ServiceHealth,
  /** From this API's recent sends: degraded when the latest in the last hour failed. */
  email: ServiceHealth,
  /** Each active firm's portal address, resolved as the portal does. Null with no active firm. */
  portals: ServiceHealth.nullable(),
  checkedAt: DateTime,
});
export type AdminSystemStatus = z.infer<typeof AdminSystemStatus>;

/** Stable `error.code` values of this module, besides the generic ones in ApiError. */
export const FirmApplicationErrorCode = z.enum([
  /** 409: the application is already approved or declined. */
  'APPLICATION_DECIDED',
  /** 409: another firm has this portal address. */
  'SLUG_TAKEN',
  /** 409: no owner link to send (not approved, or the owner has already signed in). */
  'INVITE_NOT_NEEDED',
  /**
   * 409 on approve: the primary administrator's name can't be used for the owner invite (over 120
   * characters, or characters the invite refuses). Only applications from before Oct 8 can hold
   * one; Phase 1 has no edit, so the applicant applies again.
   */
  'OWNER_NAME_TOO_LONG',
]);
export type FirmApplicationErrorCode = z.infer<typeof FirmApplicationErrorCode>;

// ---------- The applicant's response (SA-APP-F04, Y02, Y05, Y06) ----------

/** Files on one response: PDF, JPG or PNG, 10 MB each, at most 10 (Y06; the database agrees). */
export const APPLICATION_RESPONSE_LIMITS = {
  maxFiles: 10,
  maxBytes: 10 * 1024 * 1024,
  maxTextLength: 5000,
} as const;
export const ApplicationResponseContentType = z.enum([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);
export type ApplicationResponseContentType = z.infer<typeof ApplicationResponseContentType>;

/** The answer page's error codes and their words (the API sends the same messages). */
export const APPLICATION_RESPONSE_ERRORS = {
  LINK_EXPIRED:
    'This link no longer works. It may have expired, been answered, or been replaced by a newer request.',
  SESSION_EXPIRED: 'Your session ended. Open the link from the email again.',
  CODE_INVALID: 'That code is not right or has expired. Check it, or ask for a new code.',
  CODE_LOCKED: 'Too many tries. Ask for a new code.',
  UPLOAD_EXPIRED: 'The upload took too long. Attach the file again.',
  UPLOAD_MISMATCH: 'The file did not upload correctly. Attach it again.',
  FILE_PASSWORD_PROTECTED: 'Remove the password from the file, then attach it again.',
  FILE_HAS_MACROS: 'This file cannot be attached.',
} as const;

/** The emailed link's token (after "#token="), never stored: the API keeps its SHA-256 only. */
const ResponseLinkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is not valid');
/** What the code check gives back: the applicant's 30-minute pass for this one request. */
const ResponseSession = z.string().min(1).max(4096);

/**
 * POST /firm-applications/respond/open (public). The request the link answers. A link that is
 * unknown, answered, replaced by a newer request or past its 14 days is 410 LINK_EXPIRED, the same
 * for each, so a guess learns nothing.
 */
export const OpenApplicationResponseRequest = z.strictObject({ token: ResponseLinkToken });
export type OpenApplicationResponseRequest = z.input<typeof OpenApplicationResponseRequest>;
export const ApplicationResponseRequestView = z.object({
  legalName: z.string(),
  /** What the reviewer asked for. */
  reason: z.string(),
  requestedAt: DateTime,
  expiresAt: DateTime,
  /** The application's contact email, masked ("ca***@example.test"): where the code goes. */
  codeSentTo: z.string(),
});
export type ApplicationResponseRequestView = z.infer<typeof ApplicationResponseRequestView>;

/**
 * POST /firm-applications/respond/code (public): a 6-digit code to the contact email, valid 10
 * minutes; a new one replaces the earlier. Always `{ sent: true }`; one code each 45 seconds and
 * 10 a day per request (above that nothing is sent). 410 LINK_EXPIRED.
 */
export const SendApplicationResponseCodeRequest = z.strictObject({ token: ResponseLinkToken });
export type SendApplicationResponseCodeRequest = z.input<typeof SendApplicationResponseCodeRequest>;
export const SendApplicationResponseCodeResponse = z.object({ sent: z.literal(true) });
export type SendApplicationResponseCodeResponse = z.infer<
  typeof SendApplicationResponseCodeResponse
>;

/**
 * POST /firm-applications/respond/verify (public): the newest code, used once, before it expires.
 * 400 CODE_INVALID (wrong, expired or used; ask for a new one), 429 CODE_LOCKED after 5 tries,
 * 410 LINK_EXPIRED.
 */
export const VerifyApplicationResponseCodeRequest = z.strictObject({
  token: ResponseLinkToken,
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type VerifyApplicationResponseCodeRequest = z.input<
  typeof VerifyApplicationResponseCodeRequest
>;
export const ApplicationResponseSession = z.object({
  session: ResponseSession,
  expiresAt: DateTime,
});
export type ApplicationResponseSession = z.infer<typeof ApplicationResponseSession>;

/**
 * POST /firm-applications/respond/uploads (public, with the session): where to PUT one file. Then
 * PUT it and send its `uploadToken` with the response. 410 SESSION_EXPIRED (verify again) or
 * LINK_EXPIRED.
 */
export const CreateApplicationResponseUploadRequest = z.strictObject({
  session: ResponseSession,
  fileName: text(255, 'one', 'The file needs a name'),
  contentType: ApplicationResponseContentType,
  sizeBytes: z
    .number()
    .int()
    .positive()
    .max(APPLICATION_RESPONSE_LIMITS.maxBytes, 'Each file can be at most 10 MB'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type CreateApplicationResponseUploadRequest = z.input<
  typeof CreateApplicationResponseUploadRequest
>;

/**
 * POST /firm-applications/respond (public, with the session): the answer, on the same application.
 * Written text, files, or both. The request closes, the application goes back to In Review (Y02)
 * and the reviewer (or every Super Admin when none is assigned) gets a notification (Y05). 410
 * SESSION_EXPIRED, LINK_EXPIRED or UPLOAD_EXPIRED; 409 UPLOAD_MISMATCH or FILE_UNREADABLE.
 */
export const SubmitApplicationResponseRequest = z
  .strictObject({
    session: ResponseSession,
    text: z
      .string()
      .trim()
      .max(APPLICATION_RESPONSE_LIMITS.maxTextLength, 'Write at most 5000 characters')
      .optional()
      .transform((v) => v || undefined),
    uploadTokens: z
      .array(z.string().min(1).max(8192))
      .max(APPLICATION_RESPONSE_LIMITS.maxFiles, 'Attach at most 10 files')
      .optional()
      .default([]),
  })
  .refine((b) => !!b.text || b.uploadTokens.length > 0, {
    message: 'Write an answer or attach a file',
    path: ['text'],
  });
export type SubmitApplicationResponseRequest = z.input<typeof SubmitApplicationResponseRequest>;
export const SubmitApplicationResponseResponse = z.object({ submittedAt: DateTime });
export type SubmitApplicationResponseResponse = z.infer<typeof SubmitApplicationResponseResponse>;
