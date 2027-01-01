import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { type Database, Prisma, type TxClient } from '@firmivra/db';
import { ZIP_DATA } from '@firmivra/types/zip-data';
import {
  clearedFieldIssues,
  parseZipBook,
  serviceIdsOf,
  setZipBook,
  zipCityCheck,
  zipStateCheck,
  type BulkClientsRequest,
  type ArchivePreview,
  type BulkClientsResponse,
  type ClientExportLink,
  type ClientListItem,
  type ClientListRow,
  type ClientOverviewSummary,
  type ClientProfile,
  type ClientRecord,
  type ClientServiceRef,
  type ClientsSummary,
  type CreateClientRequest,
  type ExportClientsRequest,
  type ListClientsQuery,
  type ClientSort,
  type ListClientsResponse,
  type RevealedTaxId,
  type TaxIdField,
  type UpdateClientProfileRequest,
  type UpdateClientRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { lockClientEmails } from '../client-auth/client-records.js';
import { FieldEncryption } from '../field-encryption/field-encryption.service.js';
import { REPORT_FILES, type ReportFiles } from '../reports/report-files.js';
import { addressChanged } from '../communications/communications.common.js';
import { reassignClientTasks } from '../workspaces/tasks.service.js';
import { uuidv7 } from './client-ids.js';
import { SERVICE_ACTIVITY } from './client-activity.js';
import {
  changedFields,
  type DateOfBirthView,
  readDateOfBirth,
  readTaxId,
  secretColumns,
  taxIdViewDenied,
} from './client-secrets.js';
import { auditChanges } from '../audit/audit-changes.js';

type ListQuery = z.output<typeof ListClientsQuery>;
type ExportBody = z.output<typeof ExportClientsRequest>;
type BulkStage = Extract<z.output<typeof BulkClientsRequest>, { action: 'STAGE' }>['status'];
type CreateBody = z.output<typeof CreateClientRequest>;
type UpdateBody = z.output<typeof UpdateClientRequest>;
type ProfileBody = z.output<typeof UpdateClientProfileRequest>;
type BulkBody = z.output<typeof BulkClientsRequest>;

/** The firm's time zone (business settings), so days and months are the firm's. */
const zone = (businessId: string) => Prisma.sql`
  SELECT COALESCE(
    (SELECT timezone FROM business_settings WHERE business_id = ${businessId}::uuid),
    'America/New_York') AS tz`;

interface SummaryCounts {
  total_now: number;
  total_before: number;
  new_now: number;
  new_before: number;
  active: number;
  stage_new: number;
  pending_docs: number;
  balances: number;
  inactive: number;
}

/** Who acts: the signed-in member and their role in this firm (from TenantGuard). */
export interface ClientsActor {
  userId: string;
  role: 'OWNER' | 'ADMIN' | 'STAFF';
  /**
   * Tax Returns F31/F32: their role may see a full SSN or EIN (TAX_ID_FULL_VIEW_ROLES). Set by
   * the clients routes; left out, the full number is not offered.
   */
  taxIdFullView?: boolean;
}

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const forbidden = () =>
  new ForbiddenException({ code: 'FORBIDDEN', message: 'This action is not permitted' });
const duplicateEmail = () =>
  new ConflictException({ code: 'DUPLICATE_EMAIL', message: 'Another client has this email' });
const archived = () =>
  new ConflictException({ code: 'CLIENT_ARCHIVED', message: 'Restore the client first' });

function customFieldValueMatches(type: string, value: string | number | boolean | null): boolean {
  if (value === null) return true;
  if (type === 'TEXT') return typeof value === 'string';
  if (type === 'NUMBER') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'BOOLEAN') return typeof value === 'boolean';
  if (type !== 'DATE' || typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Clients Review 2: what else a list search finds. The Client ID: "CL-10024" or "10024", or the
 * record's own id. A phone typed as shown, "(202) 555-0103" or "+1 202-555-0103": phones are kept
 * as E.164, so its digits are matched (without a leading 1 when it has 11).
 */
export function searchExtras(search: string): Prisma.ClientWhereInput[] {
  const text = search.trim();
  const out: Prisma.ClientWhereInput[] = [];
  const number = /^(?:CL-?)?(\d{1,9})$/i.exec(text)?.[1];
  if (number) out.push({ clientNumber: Number(number) });
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
    out.push({ id: text.toLowerCase() });
  }
  if (/^[\d\s().+-]+$/.test(text)) {
    const digits = text.replace(/\D/g, '');
    const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (national.length >= 4) out.push({ phone: { contains: national } });
  }
  return out;
}

/** LIKE wildcards in a search term are plain characters (Prisma's `contains` does not escape). */
export function likeEscape(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The opaque paging cursor: the last row's creation time and id. */
export function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString('base64url');
}

/** Clients Review 2 (G12): each order, with the id last so a page never repeats or skips a row. */
const LIST_ORDER: Record<ClientSort, Prisma.ClientOrderByWithRelationInput[]> = {
  NEWEST: [{ createdAt: 'desc' }, { id: 'desc' }],
  OLDEST: [{ createdAt: 'asc' }, { id: 'asc' }],
  NAME_ASC: [{ displayName: 'asc' }, { id: 'asc' }],
  NAME_DESC: [{ displayName: 'desc' }, { id: 'desc' }],
};

export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const createdAt = new Date(at ?? '');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!id || !uuid.test(id) || Number.isNaN(createdAt.getTime())) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'The cursor is not valid',
    });
  }
  return { createdAt, id };
}

const listSelect = {
  id: true,
  clientNumber: true,
  accountType: true,
  displayName: true,
  email: true,
  phone: true,
  archivedAt: true,
  createdAt: true,
  assignedMember: { select: { userId: true, user: { select: { name: true } } } },
  accounts: { where: { portalRole: 'PRIMARY' }, take: 1, select: { status: true } },
} satisfies Prisma.ClientSelect;

const recordSelect = {
  ...listSelect,
  // Clients Review 3 R17: the stage, in the profile header.
  status: true,
  updatedAt: true,
  profile: true,
  complianceFacts: true,
  accounts: {
    orderBy: { createdAt: 'asc' },
    select: { id: true, email: true, portalRole: true, status: true },
  },
} satisfies Prisma.ClientSelect;

type ListRow = Prisma.ClientGetPayload<{ select: typeof listSelect }>;
type RecordRow = Prisma.ClientGetPayload<{ select: typeof recordSelect }>;

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** Clients Review 2 §5: what a possible duplicate shows of each match the caller may see. */
const duplicateSelect = {
  id: true,
  displayName: true,
  clientNumber: true,
  archivedAt: true,
  assignedUserId: true,
  accountType: true,
  email: true,
  phone: true,
  status: true,
  assignedMember: { select: { user: { select: { name: true } } } },
} satisfies Prisma.ClientSelect;
type DuplicateRow = Prisma.ClientGetPayload<{ select: typeof duplicateSelect }>;

/**
 * Clients Review 2 §6: a business name's key for a probable match: lower case, no punctuation,
 * the usual company endings left out ("Smith & Co., LLC" and "smith co" are the same). The SQL in
 * companyInUse builds the same key from each stored name (the endings pattern is a parameter).
 */
const COMPANY_ENDINGS =
  'llc|inc|incorporated|corp|corporation|co|company|ltd|limited|the|pllc|pc|lp|llp';
const COMPANY_ENDINGS_SQL = `\\m(${COMPANY_ENDINGS})\\M`;
export function companyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .replace(new RegExp(`\\b(${COMPANY_ENDINGS})\\b`, 'g'), '')
    .replace(/\s+/g, '');
}

const duplicateMatch = (r: DuplicateRow, reason: 'PHONE' | 'NAME') => ({
  id: r.id,
  name: r.displayName,
  clientNumber: `CL-${r.clientNumber}`,
  archived: r.archivedAt !== null,
  accountType: r.accountType,
  contact: r.email ?? r.phone,
  assignedTo: r.assignedMember?.user.name ?? null,
  status: r.status,
  reason,
});

function toListItem(row: ListRow): ClientListItem {
  return {
    id: row.id,
    clientNumber: `CL-${row.clientNumber}`,
    accountType: row.accountType,
    displayName: row.displayName,
    email: row.email,
    phone: row.phone,
    assignedTo: row.assignedMember
      ? { userId: row.assignedMember.userId, name: row.assignedMember.user.name }
      : null,
    portalStatus: row.accounts[0]?.status ?? null,
    archivedAt: iso(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * `dob`: decrypted by the caller (firm staff see it in full), or flagged unavailable.
 * `taxIdFullView`: the viewer may ask for the full SSN or EIN (never part of the record itself).
 */
function toRecord(row: RecordRow, dob: DateOfBirthView, taxIdFullView: boolean): ClientRecord {
  const p = row.profile;
  const cf = row.complianceFacts;
  const primary = row.accounts.find((a) => a.portalRole === 'PRIMARY');
  return {
    ...toListItem({ ...row, accounts: primary ? [primary] : [] }),
    profile: {
      firstName: p?.firstName ?? null,
      middleName: p?.middleName ?? null,
      lastName: p?.lastName ?? null,
      preferredName: p?.preferredName ?? null,
      businessName: p?.businessName ?? null,
      entityType: p?.entityType ?? null,
      ...dob,
      ssnLast4: p?.ssnLast4 ?? null,
      einLast4: p?.einLast4 ?? null,
      einStatus: p?.einStatus ?? null,
      address: {
        line1: p?.addressLine1 ?? null,
        line2: p?.addressLine2 ?? null,
        city: p?.city ?? null,
        state: p?.state ?? null,
        postalCode: p?.postalCode ?? null,
        country: p?.country ?? 'US',
      },
      customFields: customFieldValues(p?.customFields),
      preferredContactMethod: p?.preferredContactMethod ?? null,
      referralSource: p?.referralSource ?? null,
      additionalInfo: p?.additionalInfo ?? null,
      fiscalYearEndMonth: cf?.fiscalYearEndMonth ?? null,
      fiscalYearEndDay: cf?.fiscalYearEndDay ?? null,
      priorYearTaxLiabilityCents: cf?.priorYearTaxLiabilityCents ?? null,
      priorYearTaxYear: cf?.priorYearTaxYear ?? null,
      priorYearTaxLiabilitySource: cf?.priorYearTaxLiabilitySource ?? null,
      priorYearTaxLiabilityAsOf: cf?.priorYearTaxLiabilityAsOf
        ? cf.priorYearTaxLiabilityAsOf.toISOString().slice(0, 10)
        : null,
      responsibleParty:
        p?.responsiblePartyName && p.responsiblePartyEmail && p.responsiblePartyPhone
          ? {
              name: p.responsiblePartyName,
              email: p.responsiblePartyEmail,
              phone: p.responsiblePartyPhone,
            }
          : null,
      updatedAt: iso(p?.updatedAt ?? null),
    },
    portalLogins: row.accounts.map((a) => ({
      clientAccountId: a.id,
      email: a.email,
      portalRole: a.portalRole,
      status: a.status,
    })),
    updatedAt: row.updatedAt.toISOString(),
    taxIdFullViewAllowed: taxIdFullView,
    status: row.status,
  };
}

function customFieldValues(value: Prisma.JsonValue | null | undefined) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, field]) =>
        /^[a-z][a-zA-Z0-9_]{0,39}$/.test(key) &&
        (field === null ||
          typeof field === 'string' ||
          typeof field === 'boolean' ||
          (typeof field === 'number' && Number.isFinite(field))),
    ),
  ) as Record<string, string | number | boolean | null>;
}

/**
 * An advisory workstream the client is enrolled in (Octavia's E3): the counterpart of a PENDING or
 * ACTIVE engagement. Interested, proposed, completed and declined ones are not enrolments.
 */
const ENROLLED_WORKSTREAMS = ['ACCEPTED', 'IN_PROGRESS', 'AWAITING_CLIENT', 'ON_HOLD'] as const;

/**
 * Clients enrolled in any of these services, as the service tabs count one (Clients Review 3 R07:
 * More Filters takes several).
 */
const enrolledIn = (serviceIds: string[]): Prisma.ClientWhereInput => ({
  OR: [
    {
      // N8-23: as the tab's count, a requested (pending) service is not enrolled.
      engagements: { some: { serviceId: { in: serviceIds }, status: 'ACTIVE' } },
    },
    // Octavia's E3: an advisory enrollment is a workstream, not an engagement.
    {
      advisoryRecords: {
        some: {
          archivedAt: null,
          workstreams: {
            some: { serviceId: { in: serviceIds }, status: { in: [...ENROLLED_WORKSTREAMS] } },
          },
        },
      },
    },
  ],
});
/** N8-12: an intake form sent and not finished (the client's or the firm's turn). */
const OPEN_INTAKES = [
  'SENT',
  'IN_PROGRESS',
  'NEEDS_CORRECTION',
  'SUBMITTED',
  'UNDER_REVIEW',
] as const;

/** The plain profile columns of a request; SSN, EIN and date of birth go through `secretColumns`. */
function profileData(body: ProfileBody): Prisma.ClientProfileUncheckedUpdateInput {
  const {
    address,
    customFields: _customFields,
    ssn: _s,
    ein: _e,
    dateOfBirth: _d,
    responsibleParty,
    fiscalYearEndMonth: _fym,
    fiscalYearEndDay: _fyd,
    priorYearTaxLiabilityCents: _pyc,
    priorYearTaxYear: _pyy,
    priorYearTaxLiabilitySource: _pys,
    priorYearTaxLiabilityAsOf: _pya,
    ...rest
  } = body;
  const data: Record<string, unknown> = { ...rest };
  // E5: the three together, or none (client_profiles_responsible_party).
  if (responsibleParty !== undefined) {
    data['responsiblePartyName'] = responsibleParty?.name ?? null;
    data['responsiblePartyEmail'] = responsibleParty?.email ?? null;
    data['responsiblePartyPhone'] = responsibleParty?.phone ?? null;
  }
  // A-X01: Not Applicable or To Be Applied For keeps no number (client_profiles_ein_status); a
  // number sent without a status is Has EIN.
  if (body.einStatus && body.einStatus !== 'HAS_EIN') {
    data['einEnc'] = null;
    data['einLast4'] = null;
  } else if (body.ein && body.einStatus === undefined) {
    data['einStatus'] = 'HAS_EIN';
  }
  if (address) {
    data['addressLine1'] = address.line1;
    data['addressLine2'] = address.line2;
    data['city'] = address.city;
    data['state'] = address.state;
    data['postalCode'] = address.postalCode;
    data['country'] = address.country;
  }
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
}

/**
 * Clients Review 2 (Edit validation, on the server): 400 VALIDATION_FAILED naming each required
 * field the change clears (clearedFieldIssues, the web form's rules), the paths without `prefix`
 * (the profile route's body is the profile).
 */
function refuseCleared(issues: { path: string[]; message: string }[], prefix?: string): void {
  if (issues.length === 0) return;
  throw new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'The request is not valid',
    details: issues.map((i) => ({
      path: (i.path[0] === prefix ? i.path.slice(1) : i.path).join('.'),
      message: i.message,
    })),
  });
}

const lastDayOfMonth = (m: number) => {
  if (m === 2) return 29;
  if ([4, 6, 9, 11].includes(m)) return 30;
  return 31;
};

async function syncComplianceFacts(
  tx: TxClient,
  businessId: string,
  clientId: string,
  body: ProfileBody,
  actorUserId: string,
) {
  const {
    fiscalYearEndMonth,
    fiscalYearEndDay,
    priorYearTaxLiabilityCents,
    priorYearTaxYear,
    priorYearTaxLiabilitySource,
    priorYearTaxLiabilityAsOf,
  } = body;
  if (
    fiscalYearEndMonth === undefined &&
    fiscalYearEndDay === undefined &&
    priorYearTaxLiabilityCents === undefined &&
    priorYearTaxYear === undefined &&
    priorYearTaxLiabilitySource === undefined &&
    priorYearTaxLiabilityAsOf === undefined
  ) {
    return;
  }
  const current = await tx.clientComplianceFacts.findUnique({
    where: { businessId_clientId: { businessId, clientId } },
  });
  const m =
    fiscalYearEndMonth === undefined ? (current?.fiscalYearEndMonth ?? null) : fiscalYearEndMonth;
  const d = m
    ? fiscalYearEndDay === undefined
      ? (current?.fiscalYearEndDay ?? lastDayOfMonth(m))
      : (fiscalYearEndDay ?? lastDayOfMonth(m))
    : null;

  const cents =
    priorYearTaxLiabilityCents === undefined
      ? (current?.priorYearTaxLiabilityCents ?? null)
      : priorYearTaxLiabilityCents;
  const year =
    cents !== null
      ? priorYearTaxYear === undefined
        ? (current?.priorYearTaxYear ?? new Date().getFullYear() - 1)
        : (priorYearTaxYear ?? new Date().getFullYear() - 1)
      : null;
  const source =
    priorYearTaxLiabilitySource === undefined
      ? (current?.priorYearTaxLiabilitySource ?? null)
      : priorYearTaxLiabilitySource;
  const asOf =
    priorYearTaxLiabilityAsOf === undefined
      ? (current?.priorYearTaxLiabilityAsOf ?? null)
      : priorYearTaxLiabilityAsOf
        ? new Date(priorYearTaxLiabilityAsOf)
        : null;

  await tx.clientComplianceFacts.upsert({
    where: { businessId_clientId: { businessId, clientId } },
    create: {
      businessId,
      clientId,
      fiscalYearEndMonth: m,
      fiscalYearEndDay: d,
      priorYearTaxLiabilityCents: cents,
      priorYearTaxYear: year,
      priorYearTaxLiabilitySource: source,
      priorYearTaxLiabilityAsOf: asOf,
      updatedByUserId: actorUserId,
    },
    update: {
      fiscalYearEndMonth: m,
      fiscalYearEndDay: d,
      priorYearTaxLiabilityCents: cents,
      priorYearTaxYear: year,
      priorYearTaxLiabilitySource: source,
      priorYearTaxLiabilityAsOf: asOf,
      updatedByUserId: actorUserId,
    },
  });
}

// Clients Review 3 R03 (city, Dec 26): the ZIP, city and state list bundled in packages/types
// (GeoNames, CC BY 4.0), loaded once; the checks below and the forms' share it.
setZipBook(parseZipBook(ZIP_DATA));

/**
 * Clients Review 3 R03 (ZIP validity on the server; P4-6 warned only): the US address as saved
 * (the parts sent over what is stored) against the ZIP code list (zipStateCheck in
 * packages/types). A ZIP of another state, one not in the list or a prefix no US ZIP code has
 * (00000 among them), is 400 VALIDATION_FAILED on the ZIP's field, in the transaction, so nothing
 * is saved. A city other than the ZIP's listed place is refused the same way on the city's field
 * unless the request confirms it (`confirmCity`: one ZIP can have several accepted names). Kept
 * as typed: leading zeros and ZIP+4 stay.
 */
async function refuseZip(
  tx: TxClient,
  businessId: string,
  clientId: string,
  prefix: string,
  confirmCity: boolean,
): Promise<void> {
  const saved = await tx.clientProfile.findFirst({
    where: { businessId, clientId },
    select: { country: true, state: true, postalCode: true, city: true },
  });
  if (!saved?.postalCode || !saved.state || (saved.country ?? 'US') !== 'US') return;
  const problem = zipStateCheck(saved.postalCode, saved.state);
  const city = confirmCity
    ? undefined
    : zipCityCheck(saved.postalCode, saved.state, saved.city ?? '');
  if (!problem && !city) return;
  throw new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'The request is not valid',
    details: problem
      ? [{ path: `${prefix}address.postalCode`, message: problem.message }]
      : [{ path: `${prefix}address.city`, message: city?.message ?? '' }],
  });
}

/**
 * Clients Review 2 §5 (duplicate safeguards, P4-5): a client created or saved past the duplicate
 * warning (Create Anyway, Save Anyway) is audited with the clients it matched, by id only (never a
 * name, email or phone), and why (PHONE, NAME); nothing when it matched none.
 */
function overrideOf(
  byPhone: string[],
  byName: string[],
): { matchedClientIds: string[]; reasons: ('PHONE' | 'NAME')[] } | null {
  const ids = [...new Set([...byPhone, ...byName])];
  if (ids.length === 0) return null;
  return {
    matchedClientIds: ids,
    reasons: [
      ...(byPhone.length ? (['PHONE'] as const) : []),
      ...(byName.length ? (['NAME'] as const) : []),
    ],
  };
}

/**
 * The firm's clients (R10 step 3; contract in packages/types/src/clients). Every query runs in
 * the firm's business scope with `businessId` from TenantGuard. Owner and Admin reach every
 * client; Staff only those assigned to them (others are 404). Every read and change is audited
 * with ids and field names only, never names, emails or other values.
 */
@Injectable()
export class ClientsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly fe: FieldEncryption,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
  ) {}

  /**
   * The record as the firm sees it: SSN and EIN as last 4 only, the date of birth in full (or null
   * with `dateOfBirthUnavailable` when it can't be read). After a write that set the date of birth
   * (`written.dateOfBirth`), the one just written, without decrypting it again.
   */
  private async record(
    businessId: string,
    actor: ClientsActor,
    row: RecordRow,
    written?: { dateOfBirth?: string | null },
  ): Promise<ClientRecord> {
    const full = actor.taxIdFullView === true;
    if (written?.dateOfBirth !== undefined) {
      return toRecord(
        row,
        { dateOfBirth: written.dateOfBirth, dateOfBirthUnavailable: false },
        full,
      );
    }
    return toRecord(
      row,
      await readDateOfBirth(this.fe, businessId, row.id, row.profile?.dobEnc),
      full,
    );
  }

  /** Which clients the actor may reach. */
  private reach(actor: ClientsActor): Prisma.ClientWhereInput {
    return actor.role === 'STAFF' ? { assignedUserId: actor.userId } : {};
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  async list(
    businessId: string,
    actor: ClientsActor,
    q: ListQuery,
    audited = true,
    onlyIds?: string[],
  ): Promise<ListClientsResponse> {
    if (actor.role === 'STAFF' && q.assignedUserId) throw forbidden();
    const after = q.cursor ? decodeCursor(q.cursor) : undefined;
    const term = q.search ? likeEscape(q.search) : undefined;
    const days = await this.dayBounds(businessId, q.lastActivityFrom, q.lastActivityTo);
    // E2: the clients whose latest event falls in those days (inclusive, the firm's time zone).
    const active = days ? [...(await this.activity(businessId, { between: days })).keys()] : null;
    const completed = await this.dayBounds(businessId, q.completedFrom, q.completedTo);
    // K1 and V1 (Dashboard Review 2): a past period's card, as the books stood at its end.
    const engagementThen = !!(q.asOf && q.serviceId && q.engagementStatus && !completed);
    const then = q.asOf
      ? await this.onBooksAt(
          businessId,
          q.asOf,
          engagementThen ? { serviceId: q.serviceId!, status: q.engagementStatus! } : null,
        )
      : null;
    const owing = q.owes ? await this.owing(businessId, q.owes) : null;
    // More Filters (Octavia's E2 additions): each narrows the list on the firm's days.
    const added = q.addedFrom ? await this.dayBounds(businessId, q.addedFrom, undefined) : null;
    const visits = await this.dayBounds(businessId, q.appointmentFrom, q.appointmentTo);
    const day = (d: string | undefined) => (d ? new Date(`${d}T00:00:00Z`) : undefined);
    const balance = q.balance ? await this.owing(businessId, 'BALANCE') : null;
    const missing = q.documents ? await this.owing(businessId, 'DOCUMENTS') : null;
    const filters: Prisma.ClientWhereInput[] = [
      { businessId },
      this.reach(actor),
      q.status === 'active' && !then ? { archivedAt: null } : {},
      q.status === 'archived' && !then ? { archivedAt: { not: null } } : {},
      then ? { id: { in: then } } : {},
      // FC-04: UNASSIGNED, the clients nobody is assigned to.
      q.assignedUserId === 'UNASSIGNED'
        ? { assignedUserId: null }
        : q.assignedUserId
          ? { assignedUserId: q.assignedUserId }
          : {},
      q.clientStatus ? { status: q.clientStatus } : {},
      // D4: a dashboard service card's list, exactly what it counts.
      engagementThen
        ? {}
        : q.serviceId && (q.engagementStatus || completed)
          ? {
              engagements: {
                some: {
                  serviceId: q.serviceId,
                  ...(q.engagementStatus ? { status: q.engagementStatus } : {}),
                  ...(completed
                    ? { completedAt: { gte: completed.start, lt: completed.end } }
                    : {}),
                },
              },
            }
          : q.serviceId || q.serviceIds
            ? enrolledIn(q.serviceId ? [q.serviceId] : serviceIdsOf(q.serviceIds))
            : {},
      active ? { id: { in: active } } : {},
      owing ? { id: { in: owing } } : {},
      onlyIds ? { id: { in: onlyIds } } : {},
      added?.start ? { createdAt: { gte: added.start } } : {},
      q.deadlineFrom || q.deadlineTo
        ? {
            complianceDeadlines: {
              some: {
                status: { notIn: ['COMPLETED', 'NOT_APPLICABLE', 'CANCELLED'] },
                dueOn: { gte: day(q.deadlineFrom), lte: day(q.deadlineTo) },
              },
            },
          }
        : {},
      visits
        ? {
            appointments: {
              some: { status: 'SCHEDULED', startsAt: { gte: visits.start, lt: visits.end } },
            },
          }
        : {},
      q.accountType ? { accountType: q.accountType } : {},
      q.state ? { profile: { state: { equals: q.state, mode: 'insensitive' } } } : {},
      q.place
        ? {
            profile: {
              OR: [
                { city: { contains: likeEscape(q.place), mode: 'insensitive' } },
                { county: { contains: likeEscape(q.place), mode: 'insensitive' } },
              ],
            },
          }
        : {},
      balance ? (q.balance === 'DUE' ? { id: { in: balance } } : { id: { notIn: balance } }) : {},
      missing
        ? q.documents === 'MISSING'
          ? { id: { in: missing } }
          : { id: { notIn: missing } }
        : {},
      q.tagId ? { tags: { some: { tagId: q.tagId } } } : {},
      q.source ? { source: q.source } : {},
      q.priority ? { priority: q.priority } : {},
      term
        ? {
            OR: [
              { displayName: { contains: term, mode: 'insensitive' } },
              // FS-006: a company name narrows the recipient lookup as well as a person's name.
              { profile: { businessName: { contains: term, mode: 'insensitive' } } },
              { email: { contains: term, mode: 'insensitive' } },
              { phone: { contains: term, mode: 'insensitive' } },
              ...searchExtras(q.search ?? ''),
            ],
          }
        : {},
    ];
    const db = this.database.forBusiness(businessId);
    const where: Prisma.ClientWhereInput = {
      AND: [
        ...filters,
        after
          ? {
              OR: [
                { createdAt: { lt: after.createdAt } },
                { createdAt: after.createdAt, id: { lt: after.id } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await Promise.all([
      db.client.findMany({
        where,
        orderBy: LIST_ORDER[q.sort ?? 'NEWEST'],
        ...(q.page ? { skip: (q.page - 1) * q.limit, take: q.limit } : { take: q.limit + 1 }),
        select: { ...listSelect, status: true },
      }),
      db.client.count({ where: { AND: filters } }),
    ]);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const work = await this.workOf(
      businessId,
      page.map((r) => r.id),
    );
    const latest = await this.activity(businessId, { ids: page.map((r) => r.id) });
    if (audited) {
      await this.audit.log('clients.listed', { type: 'client' }, { count: page.length });
    }
    return {
      items: page.map((row): ClientListRow => ({
        ...toListItem(row),
        status: row.status,
        lastActivityAt: iso(latest.get(row.id) ?? null),
        services: work.services.get(row.id) ?? [],
        missingDocuments: work.missing.get(row.id) ?? 0,
        balanceDueCents: work.balance.get(row.id) ?? 0,
        nextAppointmentAt: iso(work.next.get(row.id) ?? null),
      })),
      nextCursor: !q.page && rows.length > q.limit && last ? encodeCursor(last) : null,
      total,
    };
  }

  /** The firm's calendar days `from` to `to` (both included) as instants; null without either. */
  /**
   * The firm's clients who still owe documents or a balance (Octavia's E1), by the same rules as
   * the summary's Pending Documents and Balances Due cards, so a card's count is what its list shows.
   */
  /**
   * The list's clients as a CSV (Octavia's E2 additions): the same filters and reach as the list,
   * minimal fields (never an SSN, EIN or date of birth), at most 5,000 rows, through the reports
   * file store with a five-minute link. Audited once, with the count and the filter names.
   */
  async exportList(
    businessId: string,
    actor: ClientsActor,
    q: ExportBody,
  ): Promise<ClientExportLink> {
    const { clientIds, ...filters } = q;
    // Export Selected: each one a client the member reaches, or nothing is made.
    const only = clientIds ? [...new Set(clientIds)] : undefined;
    if (only) {
      const reachable = await this.database.forBusiness(businessId).client.count({
        where: { AND: [{ businessId, id: { in: only } }, this.reach(actor)] },
      });
      if (reachable !== only.length) throw notFound();
    }
    const rows: string[][] = [];
    for (let page = 1; page <= 50; page++) {
      const part = await this.list(
        businessId,
        actor,
        { ...filters, page, limit: 100 },
        false,
        only,
      );
      for (const c of part.items) {
        rows.push([
          c.displayName,
          c.accountType === 'BUSINESS' ? 'Business' : 'Individual',
          c.email ?? '',
          c.phone ?? '',
          c.status,
          c.services.map((s) => s.name).join('; '),
          c.assignedTo?.name ?? '',
          String(c.missingDocuments),
          (c.balanceDueCents / 100).toFixed(2),
          c.lastActivityAt?.slice(0, 10) ?? '',
          c.nextAppointmentAt?.slice(0, 10) ?? '',
          c.createdAt.slice(0, 10),
          c.archivedAt ? 'Yes' : 'No',
        ]);
      }
      if (page * 100 >= part.total) break;
    }
    // A cell that a spreadsheet would read as a formula starts with a quote.
    const cell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
    const quote = (v: string) => `"${cell(v).replace(/"/g, '""')}"`;
    const head = [
      'Client',
      'Type',
      'Email',
      'Phone',
      'Stage',
      'Services',
      'Assigned to',
      'Missing documents',
      'Balance due',
      'Last activity',
      'Next appointment',
      'Added',
      'Archived',
    ];
    const csv = `\uFEFF${[head, ...rows].map((r) => r.map(quote).join(',')).join('\r\n')}\r\n`;
    const key = `tenant/${businessId}/reports/clients-${randomUUID()}.csv`;
    const fileName = `clients-${new Date().toISOString().slice(0, 10)}.csv`;
    let url: string;
    try {
      await this.files.put(key, Buffer.from(csv, 'utf8'), 'text/csv; charset=utf-8');
      url = await this.files.presignDownload({ key, fileName, contentType: 'text/csv' });
    } catch {
      throw new ServiceUnavailableException({
        code: 'FILE_STORE_UNAVAILABLE',
        message: 'The file could not be saved. Try again shortly.',
      });
    }
    await this.audit.log(
      'clients.exported',
      { type: 'client' },
      {
        rows: rows.length,
        filters: Object.keys(q)
          .filter((k) => q[k as keyof ExportBody] !== undefined)
          .sort(),
        // Clients Review 3 R15: how many clients were chosen for Export Selected (ids stay out).
        ...(only ? { selected: only.length } : {}),
      },
    );
    return {
      url,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      fileName,
      rowCount: rows.length,
    };
  }

  private async owing(businessId: string, owes: 'DOCUMENTS' | 'BALANCE'): Promise<string[]> {
    const rows = await this.inFirm(businessId, (tx) =>
      owes === 'DOCUMENTS'
        ? tx.$queryRaw<{ id: string }[]>`
            SELECT c.id::text AS id FROM clients c WHERE c.business_id = ${businessId}::uuid
              AND EXISTS (SELECT 1 FROM document_requests d WHERE d.business_id = c.business_id
                AND d.client_id = c.id AND d.status IN ('REQUESTED', 'REJECTED'))`
        : tx.$queryRaw<{ id: string }[]>`
            SELECT c.id::text AS id FROM clients c WHERE c.business_id = ${businessId}::uuid
              AND EXISTS (SELECT 1 FROM invoices i WHERE i.business_id = c.business_id
                AND i.client_id = c.id AND i.status = 'OPEN'
                AND i.total_cents > app_invoice_paid_cents(i.id))`,
    );
    return rows.map((r) => r.id);
  }

  /**
   * Octavia's E2 (Rasel's word, Oct 26): a client's Last Activity is the latest of its events,
   * worked out when the list is read, so no other module has to write it: a message in the
   * client's thread, a document uploaded or requested, a task completed, an appointment held
   * (completed, or scheduled and begun), an invoice sent or paid, an e-sign completed, a note
   * added, an entry on the client's Activity timeline (N8-05: an email or text sent with Add to
   * Client Timeline), and `clients.last_activity_at` (set on e-sign completion). Clients Review 2 (the owner:
   * every recorded client action counts): also the client's own audit rows (profile and contact
   * edits, assignment, tags, status, archive and restore), never a view, list or export. Clients
   * Review 3 R16, so the directory never shows an older date than the client's Activity: the
   * client's Bookkeeping Activity and each change to one of its services. In the firm's scope. With
   * `ids`, those clients only; with `between`, only the clients whose latest event is in it.
   */
  private async activity(
    businessId: string,
    opts: { ids?: string[]; between?: { start: Date | undefined; end: Date | undefined } },
  ): Promise<Map<string, Date>> {
    if (opts.ids && opts.ids.length === 0) return new Map();
    const only = opts.ids ? Prisma.sql`WHERE e.client_id = ANY(${opts.ids}::uuid[])` : Prisma.empty;
    const from = opts.between?.start ?? null;
    const to = opts.between?.end ?? null;
    const having = opts.between
      ? Prisma.sql`HAVING (${from}::timestamptz IS NULL OR MAX(e.at) >= ${from}::timestamptz)
          AND (${to}::timestamptz IS NULL OR MAX(e.at) < ${to}::timestamptz)`
      : Prisma.empty;
    const b = businessId;
    const rows = await this.inFirm(
      businessId,
      (tx) => tx.$queryRaw<{ id: string; at: Date }[]>`
        SELECT e.client_id::text AS id, MAX(e.at) AS at FROM (
          SELECT t.client_id, m.created_at AS at FROM messages m
            JOIN message_threads t ON t.business_id = m.business_id AND t.id = m.thread_id
            WHERE m.business_id = ${b}::uuid AND t.client_id IS NOT NULL
          UNION ALL SELECT client_id, created_at FROM documents WHERE business_id = ${b}::uuid
          UNION ALL SELECT client_id, created_at FROM document_requests
            WHERE business_id = ${b}::uuid
          UNION ALL SELECT client_id, completed_at FROM tasks
            WHERE business_id = ${b}::uuid AND client_id IS NOT NULL AND completed_at IS NOT NULL
          UNION ALL SELECT client_id, starts_at FROM appointments
            WHERE business_id = ${b}::uuid
              AND (status = 'COMPLETED' OR (status = 'SCHEDULED' AND starts_at <= now()))
          UNION ALL SELECT client_id, issued_at FROM invoices
            WHERE business_id = ${b}::uuid AND issued_at IS NOT NULL
          UNION ALL SELECT client_id, paid_at FROM invoices
            WHERE business_id = ${b}::uuid AND paid_at IS NOT NULL
          UNION ALL SELECT client_id, completed_at FROM esign_requests
            WHERE business_id = ${b}::uuid AND client_id IS NOT NULL AND completed_at IS NOT NULL
          UNION ALL SELECT client_id, created_at FROM notes WHERE business_id = ${b}::uuid
          UNION ALL SELECT client_id, occurred_at FROM client_timeline_entries
            WHERE business_id = ${b}::uuid
          UNION ALL SELECT id, last_activity_at FROM clients
            WHERE business_id = ${b}::uuid AND last_activity_at IS NOT NULL
          UNION ALL SELECT a.entity_id::uuid, a.created_at FROM audit_logs a
            WHERE a.business_id = ${b}::uuid AND a.entity_type = 'client'
              AND a.entity_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND a.action !~ '(viewed|listed|exported)$'
          UNION ALL SELECT en.client_id, ba.created_at FROM bookkeeping_activity ba
            JOIN engagements en ON en.business_id = ba.business_id AND en.id = ba.engagement_id
            WHERE ba.business_id = ${b}::uuid
              AND ba.details->>'noteId' IS NULL AND ba.details->>'documentId' IS NULL
          UNION ALL SELECT en.client_id, a.created_at FROM audit_logs a
            JOIN engagements en ON en.business_id = a.business_id AND en.id::text = a.entity_id
            WHERE a.business_id = ${b}::uuid AND a.entity_type = 'engagement'
              AND a.action = ANY(${Object.keys(SERVICE_ACTIVITY)}::text[])
          UNION ALL SELECT en.client_id, i.sent_at FROM intakes i
            JOIN engagements en ON en.business_id = i.business_id AND en.id = i.engagement_id
            WHERE i.business_id = ${b}::uuid AND i.sent_at IS NOT NULL
          UNION ALL SELECT en.client_id, s.submitted_at FROM intake_submissions s
            JOIN intakes i ON i.business_id = s.business_id AND i.id = s.intake_id
            JOIN engagements en ON en.business_id = i.business_id AND en.id = i.engagement_id
            WHERE s.business_id = ${b}::uuid AND s.submitted_at IS NOT NULL
          UNION ALL SELECT en.client_id, i.completed_at FROM intakes i
            JOIN engagements en ON en.business_id = i.business_id AND en.id = i.engagement_id
            WHERE i.business_id = ${b}::uuid AND i.completed_at IS NOT NULL
        ) e
        ${only}
        GROUP BY e.client_id
        ${having}`,
    );
    return new Map(rows.map((r) => [r.id, r.at]));
  }

  /**
   * The clients on the firm's books at the end of `day` (added by then, not archived then), the
   * way a past period's dashboard card counts them; with `engagement`, only those with an
   * engagement of that service in that status then (dashboard-cards.service countOf).
   */
  private async onBooksAt(
    businessId: string,
    day: string,
    engagement: { serviceId: string; status: string } | null,
  ): Promise<string[]> {
    const rows = await this.inFirm(
      businessId,
      (tx) => tx.$queryRaw<{ id: string }[]>`
        WITH s AS (${zone(businessId)}),
        p AS (SELECT ((${day}::date + 1)::timestamp AT TIME ZONE s.tz) AS k_end FROM s)
        SELECT c.id FROM clients c, p
        WHERE c.business_id = ${businessId}::uuid AND c.created_at < p.k_end
          AND (c.archived_at IS NULL OR c.archived_at >= p.k_end)
          AND (${engagement?.serviceId ?? null}::uuid IS NULL OR EXISTS (
            SELECT 1 FROM engagements e
            WHERE e.business_id = c.business_id AND e.client_id = c.id
              AND e.service_id = ${engagement?.serviceId ?? null}::uuid AND e.created_at < p.k_end
              AND COALESCE(
                (SELECT h.status FROM engagement_status_history h
                  WHERE h.business_id = e.business_id AND h.engagement_id = e.id
                    AND h.changed_at < p.k_end ORDER BY h.changed_at DESC LIMIT 1),
                e.status)::text = ${engagement?.status ?? null}))`,
    );
    return rows.map((r) => r.id);
  }

  private async dayBounds(
    businessId: string,
    from: string | undefined,
    to: string | undefined,
  ): Promise<{ start: Date | undefined; end: Date | undefined } | null> {
    if (!from && !to) return null;
    const [row] = await this.inFirm(
      businessId,
      (tx) => tx.$queryRaw<{ start: Date | null; end: Date | null }[]>`
        WITH s AS (${zone(businessId)})
        SELECT (${from ?? null}::date::timestamp AT TIME ZONE s.tz) AS start,
          ((${to ?? null}::date + 1)::timestamp AT TIME ZONE s.tz) AS "end"
        FROM s`,
    );
    return { start: row?.start ?? undefined, end: row?.end ?? undefined };
  }

  /**
   * The work around a page of clients, in the firm's scope: the services they are in (open
   * engagements, and advisory workstreams they are enrolled in), document requests still owed
   * (REQUESTED or REJECTED), the balance on OPEN invoices and the next SCHEDULED appointment.
   */
  private async workOf(businessId: string, ids: string[]) {
    const services = new Map<string, ClientServiceRef[]>();
    const missing = new Map<string, number>();
    const balance = new Map<string, number>();
    const next = new Map<string, Date>();
    if (ids.length === 0) return { services, missing, balance, next };
    const db = this.database.forBusiness(businessId);
    const [engagements, workstreams, requests, appointments, owed] = await Promise.all([
      db.engagement.findMany({
        where: { businessId, clientId: { in: ids }, status: { in: ['PENDING', 'ACTIVE'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          clientId: true,
          status: true,
          service: { select: { id: true, name: true, kind: true } },
        },
      }),
      db.advisoryWorkstream.findMany({
        where: {
          businessId,
          status: { in: [...ENROLLED_WORKSTREAMS] },
          advisoryClient: { clientId: { in: ids }, archivedAt: null },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          advisoryClient: { select: { clientId: true } },
          service: { select: { id: true, name: true, kind: true } },
        },
      }),
      db.documentRequest.groupBy({
        by: ['clientId'],
        where: { businessId, clientId: { in: ids }, status: { in: ['REQUESTED', 'REJECTED'] } },
        _count: { _all: true },
      }),
      db.appointment.groupBy({
        by: ['clientId'],
        where: {
          businessId,
          clientId: { in: ids },
          status: 'SCHEDULED',
          startsAt: { gt: new Date() },
        },
        _min: { startsAt: true },
      }),
      this.inFirm(
        businessId,
        (tx) => tx.$queryRaw<{ clientId: string; cents: number }[]>`
          SELECT i.client_id::text AS "clientId",
            COALESCE(sum(GREATEST(0, i.total_cents - app_invoice_paid_cents(i.id))), 0)::float8 AS cents
          FROM invoices i
          WHERE i.business_id = ${businessId}::uuid AND i.client_id = ANY(${ids}::uuid[])
            AND i.status = 'OPEN'
          GROUP BY i.client_id`,
      ),
    ]);
    const enrolled = [
      ...engagements.map((e) => ({ ...e, requested: e.status === 'PENDING' })),
      ...workstreams.map((w) => ({
        clientId: w.advisoryClient.clientId,
        service: w.service,
        requested: false,
      })),
    ];
    for (const e of enrolled) {
      const list = services.get(e.clientId) ?? [];
      const seen = list.find((s) => s.id === e.service.id);
      // N8-23: a requested (pending) service shows as such; one enrolled for real wins.
      if (!seen) list.push(e.requested ? { ...e.service, requested: true } : { ...e.service });
      else if (seen.requested && !e.requested) delete seen.requested;
      services.set(e.clientId, list);
    }
    for (const r of requests) missing.set(r.clientId, r._count._all);
    // P4-1: a lead's own appointment (no client) is no client's next one.
    for (const a of appointments)
      if (a.clientId && a._min.startsAt) next.set(a.clientId, a._min.startsAt);
    for (const o of owed) balance.set(o.clientId, Math.round(o.cents));
    return { services, missing, balance, next };
  }

  /**
   * The list's KPI cards and tab counts (GET /business/clients/summary), in the firm's scope and
   * time zone. Staff count only the clients assigned to them, as their list shows.
   */
  async summary(businessId: string, actor: ClientsActor): Promise<ClientsSummary> {
    const staff = actor.role === 'STAFF' ? actor.userId : null;
    const mine = Prisma.sql`(${staff}::uuid IS NULL OR c.assigned_user_id = ${staff}::uuid)`;
    const live = Prisma.sql`c.business_id = ${businessId}::uuid AND c.archived_at IS NULL AND ${mine}`;
    const { counts, byService } = await this.inFirm(businessId, async (tx) => {
      const [counts] = await tx.$queryRaw<SummaryCounts[]>`
        WITH s AS (${zone(businessId)}),
        p AS (
          SELECT date_trunc('month', now() AT TIME ZONE tz) AT TIME ZONE tz AS month_start,
            (date_trunc('month', now() AT TIME ZONE tz) - interval '1 month') AT TIME ZONE tz AS last_month_start
          FROM s)
        SELECT
          (SELECT count(*)::int FROM clients c WHERE ${live}) AS total_now,
          (SELECT count(*)::int FROM clients c WHERE c.business_id = ${businessId}::uuid
            AND c.created_at < p.month_start
            AND (c.archived_at IS NULL OR c.archived_at >= p.month_start) AND ${mine}) AS total_before,
          (SELECT count(*)::int FROM clients c WHERE c.business_id = ${businessId}::uuid
            AND c.created_at >= p.month_start AND ${mine}) AS new_now,
          (SELECT count(*)::int FROM clients c WHERE c.business_id = ${businessId}::uuid
            AND c.created_at >= p.last_month_start AND c.created_at < p.month_start
            AND ${mine}) AS new_before,
          (SELECT count(*)::int FROM clients c WHERE ${live}
            AND c.status = 'ACTIVE') AS active,
          (SELECT count(*)::int FROM clients c WHERE ${live} AND c.status = 'NEW') AS stage_new,
          (SELECT count(*)::int FROM clients c WHERE ${live} AND EXISTS (
            SELECT 1 FROM document_requests d WHERE d.business_id = c.business_id
              AND d.client_id = c.id AND d.status IN ('REQUESTED', 'REJECTED'))) AS pending_docs,
          (SELECT count(*)::int FROM clients c WHERE ${live} AND EXISTS (
            SELECT 1 FROM invoices i WHERE i.business_id = c.business_id AND i.client_id = c.id
              AND i.status = 'OPEN' AND i.total_cents > app_invoice_paid_cents(i.id))) AS balances,
          (SELECT count(*)::int FROM clients c WHERE ${live} AND c.status = 'INACTIVE') AS inactive
        FROM p`;
      const byService = await tx.$queryRaw<(ClientServiceRef & { count: number })[]>`
        SELECT sv.id::text AS id, sv.name, sv.kind::text AS kind,
          count(DISTINCT c.id)::int AS count
        FROM services sv
        LEFT JOIN (
          SELECT e.service_id, e.client_id FROM engagements e
            -- N8-23: a requested (pending) service is not counted as enrolled.
            WHERE e.business_id = ${businessId}::uuid AND e.status = 'ACTIVE'
          UNION
          SELECT w.service_id, a.client_id FROM advisory_workstreams w
            JOIN advisory_clients a ON a.business_id = w.business_id AND a.id = w.advisory_client_id
            WHERE w.business_id = ${businessId}::uuid AND a.archived_at IS NULL
              AND w.status::text IN (${Prisma.join([...ENROLLED_WORKSTREAMS])})
        ) en ON en.service_id = sv.id
        LEFT JOIN clients c ON c.business_id = sv.business_id AND c.id = en.client_id
          AND c.archived_at IS NULL AND ${mine}
        WHERE sv.business_id = ${businessId}::uuid AND sv.archived_at IS NULL
          -- Clients Review 2 (N8-33): a draft or inactive service is no tab or Service choice.
          AND sv.status = 'ACTIVE'
        GROUP BY sv.id, sv.name, sv.kind
        ORDER BY sv.name, sv.id
        LIMIT 100`;
      if (!counts) throw new Error('clients summary returned no row');
      return { counts, byService };
    });
    await this.audit.log('clients.summary_viewed', { type: 'client' });
    const c = counts;
    const kpi = (value: number, previous: number | null) => ({ value, previous });
    return {
      kpis: {
        totalClients: kpi(c.total_now, c.total_before),
        // Clients Review 2: New Clients counts what its New tab lists (stage NEW, not archived);
        // the clients added this month are their own figure.
        newClients: kpi(c.stage_new, null),
        addedThisMonth: kpi(c.new_now, c.new_before),
        activeClients: kpi(c.active, null),
        pendingDocuments: kpi(c.pending_docs, null),
        balancesDue: kpi(c.balances, null),
        inactiveClients: kpi(c.inactive, null),
      },
      counts: {
        all: c.total_now,
        active: c.active,
        new: c.stage_new,
        inactive: c.inactive,
        byService,
      },
    };
  }

  /**
   * Clients Review 2 N8-12: one client's Overview summaries (GET /business/clients/{id}/summary),
   * with the client's own reach (404 otherwise), each counted by the rule of the place its card
   * opens: the balance, missing documents and next appointment as the list's columns count them
   * (workOf), unread messages as the Messages badge does, open intake forms as the client's
   * Intake Forms tab lists them, and the Pending or Active enrollments the Overview's Active
   * Services lists (an advisory enrollment counts once, unless an engagement shows its service).
   * Audited as a view of the client, with no figures.
   */
  async overview(
    businessId: string,
    actor: ClientsActor,
    id: string,
  ): Promise<ClientOverviewSummary> {
    const row = await this.inFirm(businessId, (tx) => this.find(tx, businessId, actor, id));
    const [work, extra] = await Promise.all([
      this.workOf(businessId, [row.id]),
      this.inFirm(businessId, async (tx) => {
        const now = new Date();
        const [unread, intakes, invoices, engagements, workstreams, next, timeZone] =
          await Promise.all([
            tx.$queryRaw<{ count: number }[]>`
              SELECT count(*)::int AS count
              FROM messages m
              JOIN message_threads t ON t.business_id = m.business_id AND t.id = m.thread_id
              WHERE m.business_id = ${businessId}::uuid AND t.client_id = ${row.id}::uuid
                AND m.direction = 'CLIENT_TO_FIRM' AND m.read_at IS NULL`,
            tx.intake.count({
              where: {
                businessId,
                status: { in: [...OPEN_INTAKES] },
                engagement: { clientId: row.id },
              },
            }),
            tx.$queryRaw<{ count: number }[]>`
              SELECT count(*)::int AS count FROM invoices i
              WHERE i.business_id = ${businessId}::uuid AND i.client_id = ${row.id}::uuid
                AND i.status = 'OPEN' AND i.total_cents > app_invoice_paid_cents(i.id)`,
            tx.engagement.findMany({
              where: { businessId, clientId: row.id },
              select: { status: true, serviceId: true },
            }),
            tx.advisoryWorkstream.findMany({
              where: {
                businessId,
                status: { in: [...ENROLLED_WORKSTREAMS] },
                advisoryClient: { clientId: row.id, archivedAt: null },
              },
              select: { serviceId: true },
            }),
            tx.appointment.findFirst({
              where: { businessId, clientId: row.id, status: 'SCHEDULED', startsAt: { gt: now } },
              orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
              select: { id: true, startsAt: true, type: { select: { name: true } } },
            }),
            firmTimeZone(tx, businessId),
          ]);
        // As the Active Services card: each Pending or Active engagement, then each advisory
        // service no engagement of the client shows.
        const shown = new Set(engagements.map((e) => e.serviceId));
        const advisory = new Set(
          workstreams.map((w) => w.serviceId).filter((serviceId) => !shown.has(serviceId)),
        );
        const enrolled = engagements.filter((e) => e.status === 'PENDING' || e.status === 'ACTIVE');
        return {
          unread: unread[0]?.count ?? 0,
          intakes,
          openInvoices: invoices[0]?.count ?? 0,
          activeServices: enrolled.length + advisory.size,
          next,
          timeZone,
        };
      }),
    ]);
    await this.audit.log('client.viewed', { type: 'client', id: row.id }, { view: 'summary' });
    return {
      balanceDueCents: work.balance.get(row.id) ?? 0,
      openInvoices: extra.openInvoices,
      missingDocuments: work.missing.get(row.id) ?? 0,
      unreadMessages: extra.unread,
      openIntakeForms: extra.intakes,
      activeServices: extra.activeServices,
      nextAppointment: extra.next
        ? {
            id: extra.next.id,
            startsAt: extra.next.startsAt.toISOString(),
            typeName: extra.next.type?.name ?? null,
          }
        : null,
      timeZone: extra.timeZone,
    };
  }

  /**
   * Owner and Admin (the route says so): assign, archive or restore up to 100 clients. Each one
   * goes through the same path as a single change (its lock, checks and audit entry); one whose
   * state refuses the change (CLIENT_ARCHIVED for ASSIGN) is skipped with its code and the rest
   * still change. An id that is not one of the firm's clients, or a new assignee who is not an
   * active member of the firm, refuses the whole request (404) before anything changes, and the
   * answer never says which id.
   */
  async bulk(
    businessId: string,
    actor: ClientsActor,
    body: BulkBody,
  ): Promise<BulkClientsResponse> {
    if (actor.role === 'STAFF') throw forbidden();
    const ids = [...new Set(body.clientIds)];
    const reachable = await this.database.forBusiness(businessId).client.count({
      where: { AND: [{ businessId, id: { in: ids } }, this.reach(actor)] },
    });
    if (reachable !== ids.length) throw notFound();
    if (body.action === 'ASSIGN' && body.assignedUserId) {
      const userId = body.assignedUserId;
      await this.inFirm(businessId, (tx) => this.activeMember(tx, businessId, userId));
    }
    if (body.action === 'TAG') {
      const tag = await this.database.forBusiness(businessId).tag.findFirst({
        where: { businessId, id: body.tagId, archivedAt: null },
        select: { id: true },
      });
      if (!tag) throw notFound();
    }
    // R18: who is already so. An archived client still goes to ASSIGN, TAG and STAGE, which skip
    // it with CLIENT_ARCHIVED.
    const before = new Map(
      (
        await this.database.forBusiness(businessId).client.findMany({
          where: { businessId, id: { in: ids } },
          select: { id: true, assignedUserId: true, archivedAt: true },
        })
      ).map((c) => [c.id, c]),
    );
    let updated = 0;
    let unchanged = 0;
    const skipped: BulkClientsResponse['skipped'] = [];
    for (const id of ids) {
      try {
        const was = before.get(id);
        let changed = true;
        if (body.action === 'ASSIGN') {
          if (was && !was.archivedAt && was.assignedUserId === body.assignedUserId) {
            changed = false;
          } else {
            await this.update(businessId, actor, id, { assignedUserId: body.assignedUserId });
          }
        } else if (body.action === 'TAG') {
          changed = await this.addTag(businessId, actor, id, body.tagId);
        } else if (body.action === 'STAGE') {
          changed = await this.setStage(businessId, actor, id, body.status);
        } else if (was && !!was.archivedAt === (body.action === 'ARCHIVE')) {
          changed = false;
        } else {
          await this.setArchived(businessId, actor, id, body.action === 'ARCHIVE');
        }
        if (changed) updated += 1;
        else unchanged += 1;
      } catch (e) {
        if (!(e instanceof NotFoundException) && !(e instanceof ConflictException)) throw e;
        const code = (e.getResponse() as { code?: string }).code ?? 'CONFLICT';
        skipped.push({ clientId: id, code });
      }
    }
    await this.audit.log(
      'clients.bulk_changed',
      { type: 'client' },
      { action: body.action, updated, unchanged, skipped: skipped.length },
    );
    return { updated, unchanged, skipped };
  }

  /**
   * Bulk Add Tag (E2 additions): the tag joins the client's tags (one it has already is left as
   * it is), audited as the client's tags set, as the client's own Tags card does. An archived
   * client is skipped (CLIENT_ARCHIVED).
   */
  private async addTag(
    businessId: string,
    actor: ClientsActor,
    id: string,
    tagId: string,
  ): Promise<boolean> {
    const added = await this.inFirm(businessId, async (tx) => {
      const current = await this.findForChange(tx, businessId, actor, id);
      if (current.archivedAt) throw archived();
      const made = await tx.clientTag.createMany({
        data: [{ businessId, clientId: current.id, tagId, addedByUserId: actor.userId }],
        skipDuplicates: true,
      });
      return made.count;
    });
    if (added) {
      await this.audit.log(
        'client.tags_set',
        { type: 'client', id },
        { added, removed: 0, bulk: true, addedTagIds: [tagId], removedTagIds: [] },
      );
    }
    return added > 0;
  }

  /**
   * Bulk Change Status (E2 additions): the client's stage, Inactive included. Audited as
   * `client.updated` with the field, from and to, as Update Client Status (AU-F27) is, so the
   * Status Changed trigger sees it. An archived client is skipped (CLIENT_ARCHIVED).
   */
  private async setStage(
    businessId: string,
    actor: ClientsActor,
    id: string,
    to: BulkStage,
  ): Promise<boolean> {
    return this.inFirm(businessId, async (tx) => {
      const current = await this.findForChange(tx, businessId, actor, id);
      if (current.archivedAt) throw archived();
      const was = await tx.client.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: current.id } },
        select: { status: true },
      });
      if (was.status === to) return false;
      await tx.client.update({
        where: { businessId_id: { businessId, id: current.id } },
        data: { status: to, updatedByUserId: actor.userId },
      });
      await this.audit.logIn(
        tx,
        'client.updated',
        { type: 'client', id },
        { fields: ['status'], from: was.status, to, bulk: true },
        { businessId },
      );
      return true;
    });
  }

  async get(businessId: string, actor: ClientsActor, id: string): Promise<ClientRecord> {
    const row = await this.inFirm(businessId, (tx) => this.find(tx, businessId, actor, id));
    await this.audit.log('client.viewed', { type: 'client', id });
    return this.record(businessId, actor, row);
  }

  async create(businessId: string, actor: ClientsActor, body: CreateBody): Promise<ClientRecord> {
    if (actor.role === 'STAFF' && body.assignedUserId) throw forbidden();
    const profile = body.profile ? profileData(body.profile) : {};
    const assignedUserId = actor.role === 'STAFF' ? actor.userId : (body.assignedUserId ?? null);
    // Sealed before the transaction, to the id the client is then created with.
    const id = uuidv7();
    const secrets = body.profile ? await secretColumns(this.fe, businessId, id, body.profile) : {};
    const created = await this.write(businessId, async (tx) => {
      if (assignedUserId) await this.activeMember(tx, businessId, assignedUserId);
      await this.uniqueEmail(tx, businessId, body.email ?? null);
      const byPhone = await this.phoneInUse(
        tx,
        businessId,
        actor,
        body.phone ?? null,
        null,
        body.allowDuplicatePhone,
      );
      const byName = await this.companyInUse(
        tx,
        businessId,
        actor,
        body.accountType,
        body.displayName,
        null,
        body.allowDuplicatePhone,
      );
      const client = await tx.client.create({
        data: {
          id,
          businessId,
          accountType: body.accountType,
          displayName: body.displayName,
          email: body.email ?? null,
          phone: body.phone ?? null,
          assignedUserId,
        },
        select: { id: true },
      });
      await tx.clientProfile.create({
        data: {
          businessId,
          clientId: client.id,
          ...profile,
          ...secrets,
        } as Prisma.ClientProfileUncheckedCreateInput,
      });
      if (body.profile?.address) {
        const confirmed = body.profile.address.confirmCity === true;
        await refuseZip(tx, businessId, client.id, 'profile.', confirmed);
      }
      if (body.profile) {
        await syncComplianceFacts(tx, businessId, client.id, body.profile, actor.userId);
      }
      return { row: await this.find(tx, businessId, actor, client.id), byPhone, byName };
    });
    const anyway = overrideOf(created.byPhone, created.byName);
    await this.audit.log(
      'client.created',
      { type: 'client', id: created.row.id },
      {
        fields: Object.keys(body).sort(),
        profileFields: changedFields(body.profile ?? {}),
        ...(anyway ? { createdAnyway: anyway } : {}),
      },
    );
    return this.record(businessId, actor, created.row, {
      dateOfBirth: body.profile?.dateOfBirth ?? null,
    });
  }

  async update(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: UpdateBody,
  ): Promise<ClientRecord> {
    if (actor.role === 'STAFF' && body.assignedUserId !== undefined) throw forbidden();
    // Clients Review 2 (Edit validation): the email and phone are changed, never cleared.
    refuseCleared(clearedFieldIssues({ email: body.email, phone: body.phone }));
    const { allowDuplicatePhone, ...changes } = body;
    const data = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
    const row = await this.write(businessId, async (tx) => {
      const current = await this.findForChange(tx, businessId, actor, id);
      if (current.archivedAt) throw archived();
      if (body.assignedUserId) await this.activeMember(tx, businessId, body.assignedUserId);
      const byPhone =
        body.phone && body.phone !== current.phone
          ? await this.phoneInUse(tx, businessId, actor, body.phone, id, allowDuplicatePhone)
          : [];
      if (body.email !== undefined && body.email !== current.email) {
        await this.uniqueEmail(tx, businessId, body.email);
      }
      // §6: a business renamed (or made a business) to a likely match pauses too.
      const type = body.accountType ?? current.accountType;
      const name = body.displayName ?? current.displayName;
      const byName =
        name !== current.displayName || type !== current.accountType
          ? await this.companyInUse(tx, businessId, actor, type, name, id, allowDuplicatePhone)
          : [];
      await tx.client.update({ where: { businessId_id: { businessId, id } }, data });
      // Communications Review 3 R09: a new address is tried again even if the old one bounced.
      // Follow-up of the lead's Dec 16 review: the cleared bounce is audited.
      for (const [channel, moved] of [
        ['EMAIL', !!body.email && body.email !== current.email],
        ['SMS', !!body.phone && body.phone !== current.phone],
      ] as const)
        if (
          moved &&
          (await addressChanged(tx, businessId, { clientId: id }, channel, actor.userId))
        )
          await this.audit.logIn(
            tx,
            'communication_consent.bounce_cleared',
            { type: 'client', id },
            { channel, reason: 'address_changed' },
            { businessId },
          );
      // A new assignee: the open tasks the previous Staff assignee held move along (R12).
      const before = current.assignedMember?.userId ?? null;
      const reassigned = body.assignedUserId !== undefined && body.assignedUserId !== before;
      const tasksMoved = reassigned
        ? await reassignClientTasks(tx, businessId, id, before, body.assignedUserId ?? null)
        : undefined;
      // Audit Log Review 2, R03: each changed field's old and new value.
      const changes = auditChanges({ ...current, assignedUserId: before }, data, {
        fields: Object.keys(data),
      });
      return {
        row: await this.find(tx, businessId, actor, id),
        tasksMoved,
        changes,
        anyway: overrideOf(byPhone, byName),
      };
    });
    await this.audit.log(
      'client.updated',
      { type: 'client', id },
      {
        ...row.changes,
        ...(row.tasksMoved === undefined ? {} : { tasksMoved: row.tasksMoved }),
        ...(row.anyway ? { savedAnyway: row.anyway } : {}),
      },
    );
    return this.record(businessId, actor, row.row, {});
  }

  /**
   * The firm's edit of the client's profile. SSN, EIN and date of birth are stored only through
   * the field-encryption helper; the response has SSN and EIN as their last 4 digits and the
   * date of birth in full. The audit names the fields, never a value.
   */
  async updateProfile(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: ProfileBody,
  ): Promise<ClientProfile> {
    // Reach and archive first; seal outside any transaction; then write under the client's lock
    // (checked again there: an archive or reassignment may have committed meanwhile).
    const reachable = await this.inFirm(businessId, (tx) => this.find(tx, businessId, actor, id));
    if (reachable.archivedAt) throw archived();
    const secrets = await secretColumns(this.fe, businessId, reachable.id, body);
    const updated = await this.inFirm(businessId, async (tx) => {
      const current = await this.findForChange(tx, businessId, actor, id);
      if (current.archivedAt) throw archived();
      // E5: a Business keeps its responsible party; it is changed, never cleared.
      if (body.responsibleParty === null && current.accountType === 'BUSINESS') {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'The request is not valid',
          details: [
            { path: 'responsibleParty', message: 'A business keeps its responsible party' },
          ],
        });
      }
      // Clients Review 2 (Edit validation): the address, and a Business's name, are changed,
      // never cleared; a part of the address left out keeps what is stored.
      refuseCleared(
        clearedFieldIssues({ accountType: current.accountType, profile: body }),
        'profile',
      );
      const data = { ...profileData(body), ...secrets };
      const changedCustomFieldKeys: string[] = [];
      if (body.customFields !== undefined) {
        const entries = Object.entries(body.customFields);
        const definitions = await tx.automationCustomField.findMany({
          where: { businessId, key: { in: entries.map(([key]) => key) }, archivedAt: null },
          select: { key: true, valueType: true },
        });
        const byKey = new Map(definitions.map((definition) => [definition.key, definition]));
        const stored = current.profile?.customFields;
        const next =
          stored && typeof stored === 'object' && !Array.isArray(stored)
            ? ({ ...stored } as Record<string, Prisma.JsonValue>)
            : ({} as Record<string, Prisma.JsonValue>);
        for (const [key, value] of entries) {
          const definition = byKey.get(key);
          if (!definition || !customFieldValueMatches(definition.valueType, value)) {
            throw new BadRequestException({
              code: 'VALIDATION_FAILED',
              message: 'The request is not valid',
              details: [
                {
                  path: `customFields.${key}`,
                  message: definition
                    ? 'Use a value that matches this field type'
                    : 'Unknown custom field',
                },
              ],
            });
          }
          const previous = next[key];
          if (value === null ? previous === undefined || previous === null : previous === value)
            continue;
          changedCustomFieldKeys.push(key);
          if (value === null) delete next[key];
          else next[key] = value;
        }
        data['customFields'] = next as Prisma.InputJsonValue;
      }
      await tx.clientProfile.upsert({
        where: { clientId: current.id },
        create: {
          businessId,
          clientId: current.id,
          ...data,
        } as Prisma.ClientProfileUncheckedCreateInput,
        update: data,
      });
      if (body.address) {
        await refuseZip(tx, businessId, current.id, '', body.address.confirmCity === true);
      }
      await syncComplianceFacts(tx, businessId, current.id, body, actor.userId);
      for (const fieldKey of changedCustomFieldKeys) {
        await this.audit.logIn(
          tx,
          'client.custom_field_changed',
          { type: 'client', id: current.id },
          { fieldKey },
        );
      }
      return {
        row: await this.find(tx, businessId, actor, id),
        changedCustomFieldKeys,
      };
    });
    const fields = changedFields(body).filter((field) => field !== 'customFields');
    if (updated.changedCustomFieldKeys.length > 0) fields.push('customFields');
    if (fields.length > 0) {
      await this.audit.log('client.profile_updated', { type: 'client', id }, { fields });
    }
    return (await this.record(businessId, actor, updated.row, { dateOfBirth: body.dateOfBirth }))
      .profile;
  }

  /**
   * Tax Returns F31/F32: one view of the client's full SSN or EIN, for the Owner, an Admin or a
   * Tax Preparer (TAX_ID_FULL_VIEW_ROLES) who can read the client. A client out of reach is 404
   * as on a read; another role 403 TAX_ID_FULL_VIEW_DENIED; none on file 404; a value that can't
   * be decrypted now 503. Each view is audited with the field only, never the number, and the
   * number goes back only after its audit row is written.
   */
  async revealTaxId(
    businessId: string,
    actor: ClientsActor,
    id: string,
    field: TaxIdField,
  ): Promise<RevealedTaxId> {
    const row = await this.inFirm(businessId, (tx) =>
      tx.client.findFirst({
        where: { AND: [{ businessId, id }, this.reach(actor)] },
        select: { id: true, profile: { select: { ssnEnc: true, einEnc: true } } },
      }),
    );
    if (!row) throw notFound();
    if (actor.taxIdFullView !== true) throw taxIdViewDenied();
    const sealed = field === 'ssn' ? row.profile?.ssnEnc : row.profile?.einEnc;
    if (!sealed) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: `No ${field === 'ssn' ? 'SSN' : 'EIN'} is on file for this client.`,
      });
    }
    const value = await readTaxId(this.fe, businessId, row.id, field, sealed);
    await this.audit.log('client.tax_id_viewed', { type: 'client', id: row.id }, { field });
    return { field, value };
  }

  /** Owner and Admin: how many active recurring invoices archiving these clients would pause. */
  async archivePreview(
    businessId: string,
    actor: ClientsActor,
    clientIds: string[],
  ): Promise<ArchivePreview> {
    const ids = [...new Set(clientIds)];
    const preview = await this.inFirm(businessId, async (tx) => {
      const reachable = await tx.client.count({
        where: { AND: [{ businessId, id: { in: ids } }, this.reach(actor)] },
      });
      if (reachable !== ids.length) throw notFound();
      return {
        recurringInvoices: await tx.recurringInvoice.count({
          where: { businessId, status: 'ACTIVE', client: { id: { in: ids }, archivedAt: null } },
        }),
      };
    });
    await this.audit.log('clients.archive_previewed', { type: 'client' }, { clients: ids.length });
    return preview;
  }

  /**
   * Owner and Admin (the route says so). Hidden from the default list; never deleted. Its active
   * recurring invoices are paused; restoring the client leaves them so, for someone to resume.
   */
  async archive(businessId: string, actor: ClientsActor, id: string): Promise<ClientRecord> {
    return this.setArchived(businessId, actor, id, true);
  }

  async restore(businessId: string, actor: ClientsActor, id: string): Promise<ClientRecord> {
    return this.setArchived(businessId, actor, id, false);
  }

  /**
   * Clients Review 3 R17: Set status, Mark Inactive or Reactivate for one client (Owner and Admin,
   * the route says so). Audited as bulk Change Status is: `client.updated` with the field, from
   * and to, so the Status Changed trigger sees it. The same stage again writes nothing (the answer
   * is then a read, as a repeated archive is). An archived client is 409 CLIENT_ARCHIVED: Archive
   * stays its own action. The services' plan status is never touched.
   */
  async setStatus(
    businessId: string,
    actor: ClientsActor,
    id: string,
    to: BulkStage,
  ): Promise<ClientRecord> {
    const { row, changed } = await this.inFirm(businessId, async (tx) => {
      const current = await this.findForChange(tx, businessId, actor, id);
      if (current.archivedAt) throw archived();
      const was = await tx.client.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: current.id } },
        select: { status: true },
      });
      if (was.status === to) {
        return { row: await this.find(tx, businessId, actor, id), changed: false };
      }
      await tx.client.update({
        where: { businessId_id: { businessId, id: current.id } },
        data: { status: to, updatedByUserId: actor.userId },
      });
      await this.audit.logIn(
        tx,
        'client.updated',
        { type: 'client', id },
        { fields: ['status'], from: was.status, to },
        { businessId },
      );
      return { row: await this.find(tx, businessId, actor, id), changed: true };
    });
    if (!changed) await this.audit.log('client.viewed', { type: 'client', id });
    return this.record(businessId, actor, row);
  }

  private async setArchived(
    businessId: string,
    actor: ClientsActor,
    id: string,
    archive: boolean,
  ): Promise<ClientRecord> {
    const { row, changed, details } = await this.inFirm(businessId, async (tx) => {
      const current = await this.findForChange(tx, businessId, actor, id);
      if (!!current.archivedAt === archive) {
        return { row: current, changed: false, details: undefined };
      }
      const after = await tx.client.update({
        where: { businessId_id: { businessId, id } },
        data: { archivedAt: archive ? new Date() : null },
        select: { clientNumber: true, archivedAt: true },
      });
      const paused = archive ? await this.pauseRecurring(tx, businessId, id) : 0;
      return {
        row: await this.find(tx, businessId, actor, id),
        changed: true,
        // Clients Review 2: the entry names the client and what changed, before and after.
        details: {
          clientNumber: `CL-${after.clientNumber}`,
          changes: [
            {
              field: 'archivedAt',
              from: iso(current.archivedAt),
              to: iso(after.archivedAt),
            },
          ],
          ...(paused ? { recurringInvoicesPaused: paused } : {}),
        },
      };
    });
    // Nothing changed: the answer is still a read of the client's record (its date of birth).
    if (!changed) {
      await this.audit.log('client.viewed', { type: 'client', id });
      return this.record(businessId, actor, row);
    }
    await this.audit.log(
      archive ? 'client.archived' : 'client.restored',
      { type: 'client', id },
      details,
    );
    return this.record(businessId, actor, row, {});
  }

  /** An archived client is not billed: each active recurring invoice is paused, and says why. */
  private async pauseRecurring(tx: TxClient, businessId: string, clientId: string) {
    const paused = await tx.recurringInvoice.updateManyAndReturn({
      where: { businessId, clientId, status: 'ACTIVE' },
      data: { status: 'PAUSED', pausedAt: new Date() },
      select: { id: true },
    });
    for (const { id } of paused) {
      await this.audit.logIn(
        tx,
        'recurring_invoice.paused',
        { type: 'recurring_invoice', id },
        { clientId, reason: 'client_archived' },
      );
    }
    return paused.length;
  }

  /** A change in the firm's scope; a unique email collision becomes 409 DUPLICATE_EMAIL. */
  private async write<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    try {
      return await this.inFirm(businessId, fn);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw duplicateEmail();
      throw e;
    }
  }

  private async find(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
  ): Promise<RecordRow> {
    const row = await tx.client.findFirst({
      where: { AND: [{ businessId, id }, this.reach(actor)] },
      select: recordSelect,
    });
    if (!row) throw notFound();
    return row;
  }

  /**
   * `find` for a change: the client's row is locked first, so an archive or a reassignment at
   * the same time waits for this change (or has committed and is seen here). Without it, a
   * change read before an archive or reassignment could still land after it. FOR NO KEY UPDATE,
   * not FOR UPDATE: it does not conflict with the FOR KEY SHARE that adding a row under the
   * client takes (the foreign key check), so neither waits for the other.
   */
  private async findForChange(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
  ): Promise<RecordRow> {
    await tx.$queryRaw`
      SELECT 1 FROM clients WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
      FOR NO KEY UPDATE`;
    return this.find(tx, businessId, actor, id);
  }

  /** The assignee is an active member of this firm (another firm's or a former member is 404). */
  private async activeMember(tx: TxClient, businessId: string, userId: string): Promise<void> {
    const member = await tx.membership.findFirst({
      where: { businessId, userId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!member) throw notFound();
  }

  /**
   * Clients Review 2 §6: a business client whose name likely matches another business client's
   * (companyKey) pauses Add and Edit with 409 POSSIBLE_DUPLICATE until the person confirms it (the
   * same Create Anyway as the phone). Named matches are the ones the caller may see; nothing is
   * merged. Individuals are matched by phone and email only. Once confirmed (`allow`), the
   * matched clients' ids, for the audit row (§5 safeguards, P4-5).
   */
  private async companyInUse(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    accountType: string,
    name: string,
    exceptId: string | null,
    allow: boolean | undefined,
  ): Promise<string[]> {
    if (accountType !== 'BUSINESS') return [];
    const key = companyKey(name);
    if (key.length < 2) return [];
    const found = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM clients
      WHERE business_id = ${businessId}::uuid AND account_type = 'BUSINESS'
        AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)
        AND regexp_replace(
              regexp_replace(
                regexp_replace(lower(display_name), '[^a-z0-9 ]', '', 'g'),
                ${COMPANY_ENDINGS_SQL}, '', 'g'),
              '[[:space:]]+', '', 'g') = ${key}
      ORDER BY created_at, id
      LIMIT 20`;
    if (found.length === 0 || allow) return found.map((f) => f.id);
    const rows = await tx.client.findMany({
      where: { businessId, id: { in: found.map((f) => f.id) } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: duplicateSelect,
    });
    const visible =
      actor.role === 'STAFF' ? rows.filter((r) => r.assignedUserId === actor.userId) : rows;
    throw new ConflictException({
      code: 'POSSIBLE_DUPLICATE',
      message: 'Another business client has a similar name',
      details: {
        count: rows.length,
        matches: visible.slice(0, 5).map((r) => duplicateMatch(r, 'NAME')),
      },
    });
  }

  /**
   * Clients Review 2 (C2-038): a phone another client of the firm already has (archived ones too)
   * pauses Add and Edit with 409 DUPLICATE_PHONE until the person confirms it. Phones are kept as
   * E.164, so "(202) 555-0103" and "2025550103" are the same number here. The answer names only
   * the matches the caller may see (Staff: their own clients) and counts them all; nothing is
   * merged. Once confirmed (`allow`), the matched clients' ids, for the audit row (P4-5).
   */
  private async phoneInUse(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    phone: string | null,
    exceptId: string | null,
    allow: boolean | undefined,
  ): Promise<string[]> {
    if (!phone) return [];
    const rows = await tx.client.findMany({
      where: { businessId, phone, ...(exceptId ? { id: { not: exceptId } } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 20,
      select: duplicateSelect,
    });
    if (rows.length === 0 || allow) return rows.map((r) => r.id);
    const visible =
      actor.role === 'STAFF' ? rows.filter((r) => r.assignedUserId === actor.userId) : rows;
    throw new ConflictException({
      code: 'DUPLICATE_PHONE',
      message: 'Another client has this phone number',
      details: {
        count: rows.length,
        matches: visible.slice(0, 5).map((r) => duplicateMatch(r, 'PHONE')),
      },
    });
  }

  /**
   * One email per firm, archived clients included (the unique index from R0 is the last line).
   * Changes to a firm's client emails run one at a time, so two at once cannot both pass.
   */
  private async uniqueEmail(tx: TxClient, businessId: string, email: string | null): Promise<void> {
    if (!email) return;
    await lockClientEmails(tx, businessId);
    const taken = await tx.client.findFirst({ where: { businessId, email }, select: { id: true } });
    if (taken) throw duplicateEmail();
  }
}
