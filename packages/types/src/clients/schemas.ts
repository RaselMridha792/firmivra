import { z } from 'zod';
import { Email, PASSWORD_MAX_LENGTH } from '../auth/schemas.js';
import { Phone } from '../client-auth/schemas.js';
import {
  ClientAccountType,
  ClientPortalRole,
  ClientPriority,
  ClientStatus,
  ContactMethod,
  EinStatus,
  EngagementStatus,
  LeadSource,
  ServiceKind,
} from '../db-enums.js';
import { US_STATES } from '../intake/options.js';
import { ClientAccountStatus } from '../schemas.js';
import { clearable, clearableInt, SearchText, text } from './text.js';
import { zipCityCheck, zipStateCheck } from './zip-state.js';

// Database enums, also exported from here as before db-enums.ts (other modules import them).
export { ClientAccountType, ClientPortalRole, ContactMethod };

// Client records (R10): the firm's clients list and record, the client's profile and their tax
// status per year, plus the client's own My Profile in the portal.
// Firm routes: /api/v1/business/clients/... Owner and Admin see every client of the firm; Staff
// see and edit only the clients assigned to them (any other is 404). Only Owner and Admin change
// the assignee, filter by assignee, archive and restore (403 for Staff).
// Portal routes: /api/v1/portal/{firmSlug}/me/... (the signed-in client's own record only).
// SSN and EIN: only the last 4 digits ever leave the API. Date of birth: in full to the firm's
// staff and to the client's primary login, never in lists.
// Responses are plain objects (a field the API adds later is dropped, so an open page keeps
// working); requests are strict (unknown fields such as businessId are refused).

const DateTime = z.iso.datetime({ offset: true });
/** A calendar date, YYYY-MM-DD. */
export const CalendarDate = z.iso.date();
/** A past (or today's) calendar date, e.g. a date of birth. */
const PastDate = CalendarDate.refine(
  (d) => d <= new Date().toISOString().slice(0, 10),
  'The date cannot be in the future',
).refine((d) => d >= '1900-01-01', 'Enter a date from 1900 on');

/** A client id in a path: anything else gets 400 VALIDATION_FAILED. */
export const ClientId = z.uuid();
/** A tax year, 2000-2100: a number, or exactly four digits in a path (not 02026, 2026.0 or 0x7EA). */
export const TaxYear = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d{4}$/)
      .transform(Number),
  ])
  .pipe(z.number().int().min(2000).max(2100));

// INDIVIDUAL or BUSINESS, EMAIL / PHONE / TEXT, PRIMARY / SPOUSE / AUTHORIZED: the database
// enums, generated into db-enums.ts (exported from the package there).

/** A firm member shown next to a record (assigned to, changed by). */
export const MemberRef = z.object({ userId: z.uuid(), name: z.string() });
export type MemberRef = z.infer<typeof MemberRef>;

export const Address = z.object({
  line1: z.string().nullable(),
  line2: z.string().nullable(),
  city: z.string().nullable(),
  /** Two-letter state code for US addresses. */
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string(),
});
export type Address = z.infer<typeof Address>;

const last4 = z
  .string()
  .regex(/^\d{4}$/)
  .nullable();

// ---------- The firm's clients ----------
/** One row of the clients list (no profile, SSN, EIN or date of birth). */
export const ClientListItem = z.object({
  id: z.uuid(),
  /** Clients Review 2 §3: the Client ID people see and search by, "CL-10024" (never changes). */
  clientNumber: z.string(),
  accountType: ClientAccountType,
  displayName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  assignedTo: MemberRef.nullable(),
  /** The primary portal login's status; null when the client has no login. */
  portalStatus: ClientAccountStatus.nullable(),
  archivedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type ClientListItem = z.infer<typeof ClientListItem>;

/** A service the client has open work in (an engagement that is PENDING or ACTIVE). */
export const ClientServiceRef = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: ServiceKind,
  /**
   * Clients Review Two N8-23: a requested (PENDING) service, not started yet: from Begin Online,
   * the portal, or an intake sent with no active service. Shown "Requested", never as enrolled,
   * and left out of the counts. An active service of the same kind wins.
   */
  requested: z.boolean().optional(),
});
export type ClientServiceRef = z.infer<typeof ClientServiceRef>;

/**
 * One row of the clients list (clients.jpg, R1): the record's list fields plus the work around it.
 * Only values the data holds: a client with no open request has 0 missing documents, no invoice
 * a 0 balance, no visit `lastActivityAt` null.
 */
export const ClientListRow = ClientListItem.extend({
  /** The firm's own stage for the client (NEW, PENDING_DOCUMENTS, IN_PROGRESS, ACTIVE, ON_HOLD, INACTIVE). */
  status: ClientStatus,
  /** Services with open engagements, by name. */
  services: z.array(ClientServiceRef).max(50),
  /** Document requests the client still owes (REQUESTED, or REJECTED and asked again). */
  missingDocuments: z.number().int().nonnegative(),
  /** What the client owes on OPEN invoices, in cents. */
  balanceDueCents: z.number().int().nonnegative(),
  /**
   * Octavia's E2: the client's latest event: a message in its thread, a document uploaded or
   * requested, a task completed, an appointment held, an invoice sent or paid, an e-sign
   * completed or a note added. Worked out when the list is read; `lastActivityFrom`/`To` filter
   * on it.
   */
  lastActivityAt: DateTime.nullable(),
  /** The next SCHEDULED appointment; null when none is booked. */
  nextAppointmentAt: DateTime.nullable(),
});
export type ClientListRow = z.infer<typeof ClientListRow>;

/**
 * GET /business/clients. Search matches the name, email and phone. Newest first. Staff get only
 * their own clients; `assignedUserId` is for Owner and Admin (403 for Staff). Paging: `cursor`
 * (from nextCursor), or `page` for numbered pages (not both); `total` counts every match.
 */
/**
 * Clients Review 3 (R07): More Filters' several services, as `id,id` (two to ten, each once).
 * A client matches with an enrolled service in any of them, as the service tabs count one.
 */
export const ServiceIdList = z
  .string()
  .max(400)
  .refine((v) => {
    const ids = v.split(',');
    return (
      ids.length >= 2 &&
      ids.length <= 10 &&
      new Set(ids).size === ids.length &&
      ids.every((id) => z.uuid().safeParse(id).success)
    );
  }, 'Choose two to ten services');
export const serviceIdsOf = (v: string | undefined): string[] => (v ? v.split(',') : []);

/** Clients Review 2 (G12): the list's orders (table and cards alike). */
export const ClientSort = z.enum(['NEWEST', 'OLDEST', 'NAME_ASC', 'NAME_DESC']);
export type ClientSort = z.infer<typeof ClientSort>;

export const ListClientsQuery = z
  .strictObject({
    search: SearchText.optional(),
    status: z.enum(['active', 'archived', 'all']).optional().default('active'),
    /**
     * A member's clients, or UNASSIGNED for the clients with nobody assigned (Clients Review 2,
     * FC-04); either combines with the other filters, such as the New stage.
     */
    assignedUserId: z.union([z.uuid(), z.literal('UNASSIGNED')]).optional(),
    /** The firm's stage (the list's tabs: Active, New, ...). */
    clientStatus: ClientStatus.optional(),
    /** Clients with an open engagement in this service (the service tabs). */
    serviceId: z.uuid().optional(),
    /** R07: clients enrolled in any of these services (More Filters); not with serviceId. */
    serviceIds: ServiceIdList.optional(),
    /**
     * With serviceId (D4, a dashboard service card): clients with an engagement of that service in
     * this status, instead of an open one.
     */
    engagementStatus: EngagementStatus.optional(),
    /**
     * With serviceId: clients with an engagement of that service completed on these days (the
     * firm's calendar), as a dashboard card's Completed in the period counts them.
     */
    completedFrom: CalendarDate.optional(),
    completedTo: CalendarDate.optional(),
    /**
     * As the firm's books stood at the end of this day (the firm's calendar), as a dashboard card
     * of a past period counts them (Dashboard Review 2, K1 and V1): clients added by then and not
     * archived then, whatever `status` says; with serviceId and engagementStatus, an engagement
     * of that service in that status then (its status history).
     */
    asOf: CalendarDate.optional(),
    /** Last activity on or after / on or before these days (the firm's calendar days). */
    lastActivityFrom: CalendarDate.optional(),
    lastActivityTo: CalendarDate.optional(),
    /**
     * Clients who still owe something, as the Pending Documents and Balances Due cards count them
     * (Octavia's E1): DOCUMENTS, at least one document request REQUESTED or REJECTED; BALANCE, an
     * unpaid balance on an OPEN invoice, overdue or not.
     */
    owes: z.enum(['DOCUMENTS', 'BALANCE']).optional(),
    // ---- Octavia's approved additions (Oct 25 review, E2 additions): Added Last 30 Days and
    // More Filters. Each narrows the list; days are the firm's calendar days, both ends included.
    /** Added on or after this day (Added Last 30 Days: the creation date, not the New stage). */
    addedFrom: CalendarDate.optional(),
    /** An open compliance deadline (not completed, cancelled or not applicable) due on these days. */
    deadlineFrom: CalendarDate.optional(),
    deadlineTo: CalendarDate.optional(),
    /** A scheduled appointment on these days. */
    appointmentFrom: CalendarDate.optional(),
    appointmentTo: CalendarDate.optional(),
    /** The primary client type, separate from the business's entity type. */
    accountType: ClientAccountType.optional(),
    /** The profile's state (two letters) and its city or county (part of either). */
    state: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'Use a two-letter state code')
      .optional(),
    place: SearchText.optional(),
    /** DUE: an unpaid balance on an OPEN invoice; NONE: nothing owed. */
    balance: z.enum(['DUE', 'NONE']).optional(),
    /** MISSING: a document request still owed (REQUESTED or REJECTED); NONE: nothing owed. */
    documents: z.enum(['MISSING', 'NONE']).optional(),
    /** One of the firm's tags (Settings > Tags). */
    tagId: z.uuid().optional(),
    /** Where the client came from (the lead sources). */
    source: LeadSource.optional(),
    priority: ClientPriority.optional(),
    /**
     * Clients Review 2 (G12): the order, newest first by default. Another order goes with
     * numbered pages only (the cursor follows newest first).
     */
    sort: ClientSort.optional(),
    /** From the previous page's nextCursor. */
    cursor: z.string().max(200).optional(),
    /** A numbered page, 1 first. */
    page: z.coerce.number().int().min(1).max(10_000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .refine((q) => !(q.cursor && q.page), { message: 'Use cursor or page, not both', path: ['page'] })
  .refine((q) => !(q.serviceId && q.serviceIds), {
    message: 'Use serviceId or serviceIds, not both',
    path: ['serviceIds'],
  })
  .refine((q) => !q.sort || q.sort === 'NEWEST' || q.page, {
    message: 'This order works with numbered pages',
    path: ['sort'],
  })
  .refine(
    (q) => !q.lastActivityFrom || !q.lastActivityTo || q.lastActivityFrom <= q.lastActivityTo,
    { message: 'The start is after the end', path: ['lastActivityTo'] },
  )
  .refine((q) => q.serviceId || (!q.engagementStatus && !q.completedFrom && !q.completedTo), {
    message: 'Choose the service first',
    path: ['serviceId'],
  })
  .refine((q) => !q.completedFrom || !q.completedTo || q.completedFrom <= q.completedTo, {
    message: 'The start is after the end',
    path: ['completedTo'],
  })
  .refine((q) => !q.deadlineFrom || !q.deadlineTo || q.deadlineFrom <= q.deadlineTo, {
    message: 'The start is after the end',
    path: ['deadlineTo'],
  })
  .refine((q) => !q.appointmentFrom || !q.appointmentTo || q.appointmentFrom <= q.appointmentTo, {
    message: 'The start is after the end',
    path: ['appointmentTo'],
  });
export type ListClientsQuery = z.input<typeof ListClientsQuery>;

/**
 * POST /business/clients/export (Octavia's E2 additions): the clients the list's filters show, as
 * a CSV, for the Owner and anyone whose grid grants Clients EXPORT (403 otherwise, checked on the
 * server). The same filters as the list, without paging; at most 5,000 rows. Minimal fields: the
 * name, type, email, phone, stage, services, assignee, missing documents, balance, last activity,
 * next appointment and the day added; never an SSN, EIN or date of birth. Audited with the count.
 */
export const ExportClientsRequest = z
  .strictObject({
    search: SearchText.optional(),
    status: z.enum(['active', 'archived', 'all']).optional().default('active'),
    assignedUserId: z.uuid().optional(),
    clientStatus: ClientStatus.optional(),
    serviceId: z.uuid().optional(),
    /** R07: any of these services (More Filters), as the list. */
    serviceIds: ServiceIdList.optional(),
    /** With serviceId: a dashboard service card's clients, as the list (D4). */
    engagementStatus: EngagementStatus.optional(),
    completedFrom: CalendarDate.optional(),
    completedTo: CalendarDate.optional(),
    lastActivityFrom: CalendarDate.optional(),
    lastActivityTo: CalendarDate.optional(),
    owes: z.enum(['DOCUMENTS', 'BALANCE']).optional(),
    addedFrom: CalendarDate.optional(),
    deadlineFrom: CalendarDate.optional(),
    deadlineTo: CalendarDate.optional(),
    appointmentFrom: CalendarDate.optional(),
    appointmentTo: CalendarDate.optional(),
    accountType: ClientAccountType.optional(),
    state: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'Use a two-letter state code')
      .optional(),
    place: SearchText.optional(),
    balance: z.enum(['DUE', 'NONE']).optional(),
    documents: z.enum(['MISSING', 'NONE']).optional(),
    tagId: z.uuid().optional(),
    source: LeadSource.optional(),
    priority: ClientPriority.optional(),
    /**
     * Bulk Actions' Export Selected: only these of the list's clients (each must be one the member
     * reaches; 404 otherwise).
     */
    clientIds: z.array(z.uuid()).min(1).max(100).optional(),
  })
  .refine((q) => !(q.serviceId && q.serviceIds), {
    message: 'Use serviceId or serviceIds, not both',
    path: ['serviceIds'],
  });
export type ExportClientsRequest = z.input<typeof ExportClientsRequest>;

/** A short-lived link to the CSV (five minutes), and how many clients it holds. */
export const ClientExportLink = z.object({
  url: z.string(),
  expiresAt: DateTime,
  fileName: z.string(),
  rowCount: z.number().int(),
});
export type ClientExportLink = z.infer<typeof ClientExportLink>;

export const ListClientsResponse = z.object({
  items: z.array(ClientListRow).max(100),
  /** Null on the last page (and with `page`). */
  nextCursor: z.string().nullable(),
  /** Every client that matches the filters. */
  total: z.number().int().nonnegative(),
});
export type ListClientsResponse = z.infer<typeof ListClientsResponse>;

/** A KPI card: the number now, and the same number for the period before (null: no history keeps it). */
export const ClientsKpi = z.object({
  value: z.number().int().nonnegative(),
  previous: z.number().int().nonnegative().nullable(),
});
export type ClientsKpi = z.infer<typeof ClientsKpi>;

/**
 * GET /business/clients/summary (clients.jpg's cards and tabs). Staff count only their own
 * clients, as the list shows them. Months are the firm's (business settings time zone).
 */
export const ClientsSummary = z.object({
  kpis: z.object({
    /** Clients not archived; previous: at the start of this month. */
    totalClients: ClientsKpi,
    /**
     * Not archived, stage NEW: the New tab lists the same clients (Clients Review 2: it counted
     * clients added this month, which differed from its tab); previous is null.
     */
    newClients: ClientsKpi,
    /** Clients added this month, archived ones too; previous: last month. */
    addedThisMonth: ClientsKpi.optional(),
    /**
     * Not archived, stage ACTIVE (the Active tab lists the same clients with clientStatus=ACTIVE);
     * previous is null (stage changes keep no history).
     */
    activeClients: ClientsKpi,
    /** Not archived, with at least one missing document; previous is null. */
    pendingDocuments: ClientsKpi,
    /** Not archived, owing on an OPEN invoice; previous is null. */
    balancesDue: ClientsKpi,
    /**
     * Not archived, stage INACTIVE (the Inactive tab; archiving is separate and hides the client);
     * previous is null.
     */
    inactiveClients: ClientsKpi,
  }),
  /** The tabs' counts. */
  counts: z.object({
    all: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    new: z.number().int().nonnegative(),
    inactive: z.number().int().nonnegative(),
    /** Not archived clients with an open engagement in each service the firm offers, by name. */
    byService: z.array(ClientServiceRef.extend({ count: z.number().int().nonnegative() })).max(100),
  }),
});
export type ClientsSummary = z.infer<typeof ClientsSummary>;

/**
 * GET /business/clients/{id}/summary (Clients Review 2 N8-12): the client's Overview summaries,
 * each counted from the source its click-through lists, with the client's reach (Staff: their own
 * clients; 404 otherwise). The same rules as the clients list's columns:
 * - `balanceDueCents`: what OPEN invoices still owe (the Invoices tab's Balance due);
 *   `openInvoices`: those of them with something still owed.
 * - `missingDocuments`: document requests still owed (REQUESTED or REJECTED: Requested, Missing).
 * - `unreadMessages`: the client's messages the firm has not read (the Messages tab's Unread).
 * - `openIntakeForms`: intake forms sent and not finished (Sent, In Progress, Needs Correction,
 *   Submitted, Under Review); Completed, Expired, Archived and drafts are not counted.
 * - `activeServices`: enrollments Pending or Active, as the Overview's Active Services lists them.
 * - `nextAppointment`: the client's next scheduled appointment, from now; its date is shown in
 *   `timeZone`, the firm's.
 */
export const ClientOverviewSummary = z.object({
  balanceDueCents: z.number().int().nonnegative(),
  openInvoices: z.number().int().nonnegative(),
  missingDocuments: z.number().int().nonnegative(),
  unreadMessages: z.number().int().nonnegative(),
  openIntakeForms: z.number().int().nonnegative(),
  activeServices: z.number().int().nonnegative(),
  nextAppointment: z
    .object({ id: z.uuid(), startsAt: DateTime, typeName: z.string().nullable() })
    .nullable(),
  timeZone: z.string(),
});
export type ClientOverviewSummary = z.infer<typeof ClientOverviewSummary>;

/**
 * POST /business/clients/bulk (the list's Bulk Actions), Owner and Admin: the same change to up
 * to 100 clients. ASSIGN sets (or with null clears) the assignee; ARCHIVE and RESTORE as for one
 * client. An id that is not one of the firm's clients, or an assignee who is not an active
 * member, refuses the whole request (404 NOT_FOUND) before anything changes. Then each client is
 * changed and audited on its own; one whose state refuses it (CLIENT_ARCHIVED for ASSIGN) is
 * skipped with its code and the rest still change.
 */
export const BulkClientsRequest = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('ASSIGN'),
    clientIds: z.array(z.uuid()).min(1).max(100),
    assignedUserId: z.uuid().nullable(),
  }),
  z.strictObject({
    action: z.literal('ARCHIVE'),
    clientIds: z.array(z.uuid()).min(1).max(100),
  }),
  z.strictObject({
    action: z.literal('RESTORE'),
    clientIds: z.array(z.uuid()).min(1).max(100),
  }),
  /**
   * Octavia's E2 additions: add one of the firm's live tags to each (a client that has it already
   * is unchanged). Another firm's or an archived tag refuses the whole request (404).
   */
  z.strictObject({
    action: z.literal('TAG'),
    clientIds: z.array(z.uuid()).min(1).max(100),
    tagId: z.uuid(),
  }),
  /** Octavia's E2 additions: set each one's stage (Inactive included); audited per client. */
  z.strictObject({
    action: z.literal('STAGE'),
    clientIds: z.array(z.uuid()).min(1).max(100),
    status: ClientStatus,
  }),
]);
export type BulkClientsRequest = z.infer<typeof BulkClientsRequest>;

export const BulkClientsResponse = z.object({
  /** Clients this request changed. */
  updated: z.number().int().nonnegative(),
  /**
   * Clients Review 3 R18: clients already so (the same assignee, stage or tag; archived already
   * for ARCHIVE, current for RESTORE). Nothing is written or audited for them, so the same
   * request sent twice changes nothing the second time and says so.
   */
  unchanged: z.number().int().nonnegative(),
  skipped: z.array(z.object({ clientId: z.uuid(), code: z.string() })).max(100),
});
export type BulkClientsResponse = z.infer<typeof BulkClientsResponse>;

/**
 * POST /business/clients/archive-preview (Owner and Admin): what archiving these clients would also
 * do, before they are archived. Nothing changes. Another firm's client refuses the request (404).
 */
export const ArchivePreviewRequest = z.strictObject({
  clientIds: z.array(z.uuid()).min(1).max(100),
});
export type ArchivePreviewRequest = z.input<typeof ArchivePreviewRequest>;
export const ArchivePreview = z.object({
  /** Active recurring invoices archiving pauses. Restoring the client does not resume them. */
  recurringInvoices: z.number().int().nonnegative(),
});
export type ArchivePreview = z.infer<typeof ArchivePreview>;

/** P4-6: one soft warning about a saved field (ClientProfile.warnings). */
export const ClientProfileWarning = z.object({
  path: z.string(),
  code: z.enum(['ZIP_STATE_MISMATCH', 'ZIP_UNVERIFIED']),
  message: z.string(),
});
export type ClientProfileWarning = z.infer<typeof ClientProfileWarning>;

const ClientCustomFieldValue = z.union([
  z.string().max(2000),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const ClientCustomFields = z.record(
  z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/),
  ClientCustomFieldValue,
);

/** The profile as the firm sees it. */
export const ClientProfile = z.object({
  firstName: z.string().nullable(),
  middleName: z.string().nullable(),
  lastName: z.string().nullable(),
  preferredName: z.string().nullable(),
  /** BUSINESS clients: legal name and entity type (LLC, S corp...). */
  businessName: z.string().nullable(),
  entityType: z.string().nullable(),
  dateOfBirth: CalendarDate.nullable(),
  /**
   * True when a date of birth is on file but can't be read right now (no firm key, KMS down, a
   * damaged value): `dateOfBirth` is then null, and the screen asks for it to be entered again.
   */
  dateOfBirthUnavailable: z.boolean(),
  /** The only part of the SSN the API ever returns. */
  ssnLast4: last4,
  /** BUSINESS clients: the only part of the EIN the API ever returns. */
  einLast4: last4,
  /**
   * Advisory Review 2 A-X01 (Octavia's B15): Has EIN, Not Applicable or To Be Applied For, kept
   * apart from the number (never saved as one); null when not set yet.
   */
  einStatus: EinStatus.nullable(),
  address: Address,
  /** Firm-defined scalar fields; the firm controls which keys are accepted. */
  customFields: ClientCustomFields.default({}),
  preferredContactMethod: ContactMethod.nullable(),
  referralSource: z.string().nullable(),
  additionalInfo: z.string().nullable(),
  fiscalYearEndMonth: z.number().int().min(1).max(12).nullable().optional(),
  fiscalYearEndDay: z.number().int().min(1).max(31).nullable().optional(),
  priorYearTaxLiabilityCents: z.number().int().min(0).nullable().optional(),
  priorYearTaxYear: z.number().int().min(1900).max(2100).nullable().optional(),
  priorYearTaxLiabilitySource: z.string().nullable().optional(),
  priorYearTaxLiabilityAsOf: CalendarDate.nullable().optional(),
  /**
   * Octavia's E5: a BUSINESS client's responsible party, the person linked to the business (not
   * replacing it): full name, email and E.164 phone, all three or none.
   */
  responsibleParty: z.object({ name: z.string(), email: z.string(), phone: z.string() }).nullable(),
  updatedAt: DateTime.nullable(),
  /**
   * Clients Review 2 §5 (P4-6): soft warnings about the address just saved, only on the answer to
   * a change that sent the address (POST /business/clients with `profile.address`, PUT .../profile
   * with `address`); never on a read. The ZIP's first three digits against the state, by the same
   * table as the forms (zipStateCheck): ZIP_STATE_MISMATCH or ZIP_UNVERIFIED (a prefix the table
   * doesn't know), each naming its field (`profile.address.postalCode` on create,
   * `address.postalCode` on the profile route). Clients Review 3 R03: both are now refused (400
   * VALIDATION_FAILED on the ZIP's field), so a saved address carries none, and so is a city other
   * than the ZIP's listed place unless the request confirms it (`address.confirmCity`).
   */
  warnings: z.array(ClientProfileWarning).optional(),
});
export type ClientProfile = z.infer<typeof ClientProfile>;

/** GET /business/clients/{id}: the record page (header, overview, contact, profile). */
export const ClientRecord = ClientListItem.extend({
  profile: ClientProfile,
  portalLogins: z.array(
    z.object({
      clientAccountId: z.uuid(),
      email: z.string(),
      portalRole: ClientPortalRole,
      status: ClientAccountStatus,
    }),
  ),
  updatedAt: DateTime,
  /**
   * Tax Returns F31/F32: the signed-in member may see the full SSN or EIN, one view at a time
   * (POST .../tax-ids/reveal; TAX_ID_FULL_VIEW_ROLES). Absent (an older API) reads as false.
   */
  taxIdFullViewAllowed: z.boolean().optional(),
  /**
   * Clients Review 3 R17: the firm's own stage for the client, shown in the profile header (as
   * the list's Status column). Absent (an older API) shows no stage.
   */
  status: ClientStatus.optional(),
});
export type ClientRecord = z.infer<typeof ClientRecord>;

/**
 * POST /business/clients/{id}/status (Clients Review 3 R17): Set status, Mark Inactive and
 * Reactivate for one client, Owner and Admin. Audited as bulk Change Status is (`client.updated`
 * with the field, from and to). The same stage again changes nothing and writes no entry. Archive
 * stays its own action (409 CLIENT_ARCHIVED here); a service's plan status is never touched.
 */
export const SetClientStatusRequest = z.strictObject({ status: ClientStatus });
export type SetClientStatusRequest = z.infer<typeof SetClientStatusRequest>;

const addressShape = {
  line1: clearable(text(200)),
  line2: clearable(text(200)),
  city: clearable(text(100)),
  state: clearable(text(50)),
  postalCode: clearable(z.string().regex(/^[A-Za-z0-9 -]{3,10}$/, 'Enter a valid ZIP code')),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Use a two-letter country code')
    .optional(),
};
// Clients Review 2 (Edit validation): a US address takes a 5-digit ZIP or ZIP+4 on the API as on
// Add and Edit; kept as typed, so leading zeros stay.
const usZip = (
  address: { postalCode?: string | null; country?: string },
  ctx: z.RefinementCtx,
): void => {
  const zip = address.postalCode?.trim();
  if (zip && (address.country ?? 'US') === 'US' && !/^\d{5}(-\d{4})?$/.test(zip)) {
    ctx.addIssue({ code: 'custom', path: ['postalCode'], message: 'Enter a 5-digit ZIP code' });
  }
};
const AddressInput = z.strictObject(addressShape).superRefine(usZip);
/**
 * A firm's client address (Add New Client, Edit). Clients Review 3 R03: `confirmCity` says the
 * user kept a city that differs from the place the ZIP code list gives for the ZIP (one ZIP can
 * have several accepted city names); without it the server refuses that city (400
 * VALIDATION_FAILED on the city's field). It is not stored.
 */
const ClientAddressInput = z
  .strictObject({ ...addressShape, confirmCity: z.literal(true).optional() })
  .superRefine(usZip);

const digits = (count: number, message: string) =>
  z
    .string()
    .transform((s) => s.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(new RegExp(`^\\d{${count}}$`), message));

/** A-X01: an EIN goes only with Has EIN (or no status): a status is never an EIN. */
const einWithStatus = (b: { ein?: string | null; einStatus?: string | null }) =>
  !b.ein || !b.einStatus || b.einStatus === 'HAS_EIN';
const EIN_STATUS_ISSUE = {
  path: ['ein'],
  message: 'An EIN goes with Has EIN; clear it for Not Applicable or To Be Applied For',
};

/** The profile fields a request may send (see UpdateClientProfileRequest). */
const ProfileFields = z.strictObject({
  firstName: clearable(text(100)),
  middleName: clearable(text(100)),
  lastName: clearable(text(100)),
  preferredName: clearable(text(100)),
  businessName: clearable(text(200)),
  entityType: clearable(text(50)),
  dateOfBirth: clearable(PastDate),
  ssn: clearable(digits(9, 'Enter the 9-digit SSN')),
  ein: clearable(digits(9, 'Enter the 9-digit EIN')),
  /**
   * A-X01: the EIN's status. Not Applicable or To Be Applied For clears a stored number and takes
   * none; a number sent without a status is Has EIN.
   */
  einStatus: clearable(EinStatus),
  address: ClientAddressInput.optional(),
  preferredContactMethod: clearable(ContactMethod),
  referralSource: clearable(text(200)),
  additionalInfo: clearable(text(2000, 'many')),
  fiscalYearEndMonth: clearableInt(1, 12),
  fiscalYearEndDay: clearableInt(1, 31),
  priorYearTaxLiabilityCents: clearableInt(0, 2_000_000_000),
  priorYearTaxYear: clearableInt(1900, 2100),
  priorYearTaxLiabilitySource: clearable(text(200)),
  priorYearTaxLiabilityAsOf: clearable(CalendarDate),
  /** E5: a Business client's responsible party, all three together; `null` clears it. */
  responsibleParty: z
    .strictObject({
      name: text(200, 'one', 'Enter their full name'),
      email: Email,
      phone: Phone,
    })
    .nullable()
    .optional(),
});
const ProfileUpdateFields = ProfileFields.extend({
  customFields: ClientCustomFields.refine(
    (fields) => Object.keys(fields).length > 0,
    'Add at least one custom field',
  ).optional(),
});

/**
 * PUT /business/clients/{id}/profile (firm). Send only the fields to change; `null` or `''`
 * clears one. `ssn`, `ein` (9 digits, dashes allowed) and `dateOfBirth` are stored encrypted and
 * come back only as ssnLast4, einLast4 and dateOfBirth.
 */
export const UpdateClientProfileRequest = ProfileUpdateFields.refine(
  (body) => Object.values(body).some((v) => v !== undefined),
  'Change at least one field',
).refine(einWithStatus, EIN_STATUS_ISSUE);
export type UpdateClientProfileRequest = z.input<typeof UpdateClientProfileRequest>;

/**
 * POST /business/clients: a client with no portal login yet. `assignedUserId` is for Owner and
 * Admin; a client Staff create is assigned to them.
 */
export const CreateClientRequest = z.strictObject({
  accountType: ClientAccountType.optional().default('INDIVIDUAL'),
  displayName: text(200, 'one', 'Enter a name'),
  email: clearable(Email),
  phone: clearable(Phone),
  assignedUserId: z.uuid().optional(),
  /** The same fields as the profile update; `{}` is the same as leaving it out. */
  profile: ProfileFields.refine(einWithStatus, EIN_STATUS_ISSUE).optional(),
  /**
   * Clients Review 2 (C2-038): a phone another client of the firm already has is 409
   * DUPLICATE_PHONE (details: `count` and the `matches` the caller may see, each with `id`,
   * `name`, `clientNumber` and `archived`). Sent again with true once the person confirms it is a
   * different client, it is saved. Nothing is ever merged.
   */
  allowDuplicatePhone: z.boolean().optional(),
});
export type CreateClientRequest = z.input<typeof CreateClientRequest>;

/** The details of a 409 DUPLICATE_PHONE: how many clients share it, and those the caller may see. */
export const DuplicatePhoneDetails = z.object({
  count: z.number().int().nonnegative(),
  matches: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      clientNumber: z.string(),
      archived: z.boolean(),
      /** Clients Review 2 §5: what tells two clients apart, beside the name and Client ID. */
      accountType: ClientAccountType,
      /** The match's email, else its phone; null when it has neither. */
      contact: z.string().nullable(),
      /** The assigned staff member's name; null when unassigned. */
      assignedTo: z.string().nullable(),
      status: ClientStatus,
      /** Why it may be the same client: the same phone, or a probable name match. */
      reason: z.enum(['PHONE', 'NAME']),
    }),
  ),
});
export type DuplicatePhoneDetails = z.infer<typeof DuplicatePhoneDetails>;

/** What a firm form holds for a client, whichever form it is (Add New Client, Edit Details). */
export interface ClientFormFields {
  accountType?: 'INDIVIDUAL' | 'BUSINESS';
  email?: string | null;
  phone?: string | null;
  profile?: {
    businessName?: string | null;
    address?: {
      line1?: string | null;
      city?: string | null;
      state?: string | null;
      postalCode?: string | null;
      country?: string;
      /** R03: the user kept a city other than the ZIP's listed place. */
      confirmCity?: boolean;
      /** R03: this edit leaves the address as saved, so its ZIP, state and city aren't checked. */
      unchanged?: boolean;
    } | null;
    responsibleParty?: { name?: string; email?: string; phone?: string } | null;
  } | null;
}

/**
 * What the firm's client forms require (Octavia's D1 and E5, review of Oct 25), with the path of
 * each missing field in the create request's shape: the email, phone and address for both types
 * (a home address for an Individual, the business's for a Business; a US address takes a state
 * code and a 5-digit ZIP), and for a Business its Business Name and its responsible party (full
 * name, email and phone). The API takes the looser requests, which the calendar's quick add uses
 * with a name and a contact only; it refuses clearing a Business's responsible party.
 */
export function clientFormIssues(body: ClientFormFields): { path: string[]; message: string }[] {
  const out: { path: string[]; message: string }[] = [];
  const need = (path: string[], value: unknown, message: string) => {
    if (typeof value !== 'string' || !value.trim()) out.push({ path, message });
  };
  need(['email'], body.email, 'Enter an email address');
  need(['phone'], body.phone, 'Enter a phone number');
  const address = body.profile?.address;
  const at = (key: string) => ['profile', 'address', key];
  need(at('line1'), address?.line1, 'Enter the street address');
  need(at('city'), address?.city, 'Enter the city');
  need(at('state'), address?.state, 'Choose the state');
  need(at('postalCode'), address?.postalCode, 'Enter the ZIP code');
  if ((address?.country ?? 'US') === 'US') {
    if (address?.state && !(address.state.toUpperCase() in US_STATES)) {
      out.push({ path: at('state'), message: 'Choose the state' });
    }
    if (address?.postalCode && !/^\d{5}(-\d{4})?$/.test(address.postalCode)) {
      out.push({ path: at('postalCode'), message: 'Enter a 5-digit ZIP code' });
    } else if (address?.postalCode && address.state && !address.unchanged) {
      // Clients Review 3 R03: the ZIP must exist and belong to the state (kept as typed, so
      // leading zeros and ZIP+4 stay).
      const problem = zipStateCheck(address.postalCode, address.state);
      if (problem) out.push({ path: at('postalCode'), message: problem.message });
      // R03 (Dec 26): a city other than the ZIP's listed place waits for the user's confirmation.
      const city = address.confirmCity
        ? undefined
        : zipCityCheck(address.postalCode, address.state, address.city ?? '');
      if (city) out.push({ path: at('city'), message: city.message });
    }
  }
  if (body.accountType === 'BUSINESS') {
    need(['profile', 'businessName'], body.profile?.businessName, 'Enter the business name');
    const party = body.profile?.responsibleParty;
    const rp = (key: string) => ['profile', 'responsibleParty', key];
    need(rp('name'), party?.name, "Enter the responsible party's full name");
    need(rp('email'), party?.email, "Enter the responsible party's email");
    need(rp('phone'), party?.phone, "Enter the responsible party's phone");
  }
  return out;
}

/**
 * Clients Review 2 (Edit validation, on the server): of the fields clientFormIssues requires, the
 * ones a change clears: sent as null or blank, or inside an object sent as null (a responsible
 * party). A field left out keeps what is stored, so a record saved before these rules (no address
 * yet) can still change its other fields; a format issue of a value sent is not a clearing. The
 * Business rules apply when `accountType` (the stored one, or the new one) is BUSINESS.
 */
export function clearedFieldIssues(body: ClientFormFields): { path: string[]; message: string }[] {
  const cleared = (path: string[]): boolean => {
    let at: unknown = body;
    for (const key of path) {
      if (at === null) return true;
      if (typeof at !== 'object' || !(key in at)) return false;
      at = (at as Record<string, unknown>)[key];
    }
    return at === null || (typeof at === 'string' && !at.trim());
  };
  return clientFormIssues(body).filter((issue) => cleared(issue.path));
}

/** The firm's new-client form (Octavia's D1 and E5): CreateClientRequest plus clientFormIssues. */
export const NewClientForm = CreateClientRequest.superRefine((body, ctx) => {
  for (const issue of clientFormIssues(body)) ctx.addIssue({ code: 'custom', ...issue });
});
export type NewClientForm = z.input<typeof NewClientForm>;

/** PATCH /business/clients/{id}. `null` or `''` clears email or phone; the assignee is Owner/Admin. */
export const UpdateClientRequest = z
  .strictObject({
    accountType: ClientAccountType.optional(),
    displayName: text(200, 'one', 'Enter a name').optional(),
    email: clearable(Email),
    phone: clearable(Phone),
    assignedUserId: z.uuid().nullable().optional(),
    /** As on create: confirms a phone another client already has (409 DUPLICATE_PHONE). */
    allowDuplicatePhone: z.boolean().optional(),
  })
  .refine(
    ({ allowDuplicatePhone: _confirm, ...body }) =>
      Object.values(body).some((v) => v !== undefined),
    'Change at least one field',
  );
export type UpdateClientRequest = z.input<typeof UpdateClientRequest>;

// ---------- Tax status per year (firm) ----------
export const TaxStatusRef = z.object({ id: z.uuid(), name: z.string() });

/** One tax year of a client: the firm's status for it and the note the client sees. */
export const ClientTaxYear = z.object({
  taxYear: z.number().int(),
  status: TaxStatusRef,
  /** Shown to the client in the portal. */
  clientNote: z.string().nullable(),
  updatedBy: MemberRef.nullable(),
  updatedAt: DateTime,
});
export type ClientTaxYear = z.infer<typeof ClientTaxYear>;

/** GET /business/clients/{id}/tax-years: newest year first. */
export const ClientTaxYearList = z.object({ items: z.array(ClientTaxYear) });

/** PUT /business/clients/{id}/tax-years/{year}: sets (or first adds) that year's status. */
export const SetClientTaxYearRequest = z.strictObject({
  taxStatusId: z.uuid(),
  clientNote: clearable(text(1000, 'many')),
});
export type SetClientTaxYearRequest = z.input<typeof SetClientTaxYearRequest>;

/** GET /business/clients/{id}/tax-years/{year}/history: newest first. */
export const ClientTaxYearHistory = z.object({
  items: z.array(
    z.object({
      status: TaxStatusRef,
      clientNote: z.string().nullable(),
      changedBy: MemberRef.nullable(),
      changedAt: DateTime,
    }),
  ),
});
export type ClientTaxYearHistory = z.infer<typeof ClientTaxYearHistory>;

// ---------- The client's own record (portal) ----------
/**
 * GET /portal/{firmSlug}/me/profile (mockup "My Profile"). Name and date of birth are locked.
 * Spouse and authorized logins see the record without the date of birth (null) and cannot edit
 * it (`portalRole` tells the screen to hide the controls).
 */
/**
 * GET /portal/{firmSlug}/me/profile. The date of birth is the primary login's only. An AUTHORIZED
 * login sees the name only (Rasel's q21): every other field reads as empty, as for a client with
 * nothing on file, and `email` is always the signed-in login's own.
 */
export const MyProfile = z.object({
  portalRole: ClientPortalRole,
  fullName: z.string(),
  dateOfBirth: CalendarDate.nullable(),
  /**
   * True when a date of birth is on file but can't be read right now (no firm key, KMS down, a
   * damaged value): `dateOfBirth` is then null, and the portal shows it as unavailable and asks
   * the client to contact the firm.
   */
  dateOfBirthUnavailable: z.boolean(),
  /** The login email; changing it is an account (sign-in) change, not a profile edit. */
  email: z.string(),
  /**
   * Client Portal Review 3 R15 (verified channel destinations): the login proved it reads this
   * email (a code at sign-up or at an email change). Optional for older readers.
   */
  emailVerified: z.boolean().optional(),
  phone: z.string().nullable(),
  /**
   * R15: the primary login proved `phone` by a text code, and it is a number texts can go to.
   * Cleared when the number changes. False for a spouse or authorized login, whose texts go to
   * their own number (not this one). Optional for older readers.
   */
  phoneVerified: z.boolean().optional(),
  address: Address,
  preferredContactMethod: ContactMethod.nullable(),
  referralSource: z.string().nullable(),
  additionalInfo: z.string().nullable(),
});
export type MyProfile = z.infer<typeof MyProfile>;

/**
 * PATCH /portal/{firmSlug}/me/profile ("Save Changes"), the primary login only (403 otherwise).
 * Name and date of birth are not here. `null` or `''` clears a field.
 */
export const UpdateMyProfileRequest = z
  .strictObject({
    phone: clearable(Phone),
    address: AddressInput.optional(),
    preferredContactMethod: clearable(ContactMethod),
    referralSource: clearable(text(200)),
    additionalInfo: clearable(text(2000, 'many')),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), 'Change at least one field');
export type UpdateMyProfileRequest = z.input<typeof UpdateMyProfileRequest>;

/** POST /portal/{firmSlug}/me/profile/name-change: a task for the firm's staff (primary login). */
export const RequestNameChangeRequest = z.strictObject({
  newName: text(200, 'one', 'Enter the new name'),
  reason: clearable(text(500, 'many')),
});
export type RequestNameChangeRequest = z.input<typeof RequestNameChangeRequest>;

/**
 * Client Portal Review 3 R15: POST /portal/{firmSlug}/me/profile/email-change: a 6-digit code to
 * the new sign-in email, after the current password (400 VALIDATION_FAILED on `currentPassword`
 * when wrong). The answer is the same whether or not another login uses the email: that address
 * gets an "already in use" notice instead of a code. 400 SAME_EMAIL.
 */
export const RequestEmailChangeRequest = z.strictObject({
  email: Email,
  currentPassword: z
    .string()
    .min(1, 'Enter your current password')
    .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`),
});
export type RequestEmailChangeRequest = z.input<typeof RequestEmailChangeRequest>;

/**
 * POST /portal/{firmSlug}/me/profile/email-change/verify: the code from the new address. The
 * sign-in email changes everywhere at once (login and portal account), or nowhere.
 */
export const VerifyEmailChangeRequest = z.strictObject({
  email: Email,
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type VerifyEmailChangeRequest = z.input<typeof VerifyEmailChangeRequest>;

/** GET /portal/{firmSlug}/me/tax-years: the status name and note per year, newest first. */
export const MyTaxYearList = z.object({
  items: z.array(
    z.object({
      taxYear: z.number().int(),
      status: z.string(),
      clientNote: z.string().nullable(),
      updatedAt: DateTime,
    }),
  ),
});
export type MyTaxYearList = z.infer<typeof MyTaxYearList>;

/** Stable `error.code` values of this module, besides the generic ones in ApiError. */
export const ClientErrorCode = z.enum([
  /** 409: another client of the firm has this email. */
  'DUPLICATE_EMAIL',
  /**
   * 409 (Clients Review 2 §6): a business client of the firm has a likely matching name (case,
   * punctuation and endings such as LLC or Inc aside). Details as DUPLICATE_PHONE's, each match's
   * reason NAME; sent again with `allowDuplicatePhone` (the same Create Anyway), it is saved.
   */
  'POSSIBLE_DUPLICATE',
  /** 409: the record is archived; restore it first. */
  'CLIENT_ARCHIVED',
  /** 409: the tax status is archived and cannot be assigned. */
  'TAX_STATUS_ARCHIVED',
  /** 409: a name change request is already open. */
  'NAME_CHANGE_PENDING',
  /**
   * 503: SSN, EIN and date of birth can't be saved right now (no firm key yet, KMS down). Reads
   * never fail for it: an unreadable date of birth is null with `dateOfBirthUnavailable`.
   */
  'ENCRYPTION_UNAVAILABLE',
]);
export type ClientErrorCode = z.infer<typeof ClientErrorCode>;
