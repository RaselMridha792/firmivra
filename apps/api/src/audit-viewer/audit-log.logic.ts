import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import {
  type AuditActor,
  type AuditEntry,
  type AuditLogQuery,
  UNVERIFIED_VISITOR,
} from '@firmivra/types';
import type { z } from 'zod';
import { LINKED_TYPES, recordKey, type RecordNames } from './audit-log.names.js';

/** The parsed query (defaults applied). */
export type AuditLogFilters = z.output<typeof AuditLogQuery>;

const DAY_MS = 24 * 60 * 60_000;
/** Without from and to: the last 30 days. */
export const DEFAULT_RANGE_DAYS = 30;
/**
 * The range the database is asked for is kept inside these bounds: no audit row is older or
 * newer, and PostgreSQL refuses some dates JavaScript accepts (year 0, years before 4713 BC).
 */
const FLOOR = new Date('1970-01-01T00:00:00.000Z');
const CEILING = new Date('9999-12-31T23:59:59.999Z');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Exactly what `Date.toISOString()` writes for a four-digit year. */
const ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const badCursor = () =>
  new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The cursor is not valid' });

const clamp = (d: Date) => (d < FLOOR ? FLOOR : d > CEILING ? CEILING : d);

/** The dates to read: the query's (both or neither, checked by the contract) or the last 30 days. */
export function resolveRange(q: Pick<AuditLogFilters, 'from' | 'to'>, now: Date) {
  if (q.from !== undefined && q.to !== undefined) {
    return { from: clamp(new Date(q.from)), to: clamp(new Date(q.to)) };
  }
  return { from: new Date(now.getTime() - DEFAULT_RANGE_DAYS * DAY_MS), to: now };
}

/** AL-R12: Firmivra's audit retention when the policy row has none (7 years). */
export const DEFAULT_RETENTION_DAYS = 2555;

/**
 * AL-R12: the days a firm's entries are kept, from the platform security policy's
 * `audit_retention` (`{ retentionDays }`); a missing or unusable value falls back to the
 * 7-year default.
 */
export function retentionDaysOf(policy: unknown): number {
  const days =
    policy && typeof policy === 'object' && !Array.isArray(policy)
      ? (policy as Record<string, unknown>)['retentionDays']
      : undefined;
  return typeof days === 'number' && Number.isInteger(days) && days > 0
    ? days
    : DEFAULT_RETENTION_DAYS;
}

/** LIKE wildcards in the action prefix are plain characters (Prisma's `startsWith` does not escape). */
export function likeEscape(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The action filter: an exact action, or every action under a prefix ending in ".". */
export function actionFilter(action: string | undefined) {
  if (action === undefined) return {};
  return action.endsWith('.')
    ? { action: { startsWith: likeEscape(action) } }
    : { action: { equals: action } };
}

/**
 * What a cursor is good for: one reader's read of one firm's log with these filters (not the page
 * size). Only a read whose first page wrote `audit_log.viewed` hands out a cursor, so a later
 * page is never a way to read without that row, and a cursor never moves to another firm, another
 * reader or other filters.
 */
export interface CursorScope {
  businessId: string;
  userId: string;
  filters: Pick<
    AuditLogFilters,
    'from' | 'to' | 'action' | 'actorUserId' | 'entityType' | 'entityId' | 'clientId'
  >;
}

/** HMAC-SHA256 of the position and everything the cursor is bound to. */
function cursorMac(key: Uint8Array, scope: CursorScope, position: string): Buffer {
  const { from, to, action, actorUserId, entityType, entityId, clientId } = scope.filters;
  const filters = [from, to, action, actorUserId, entityType, entityId, clientId].map(
    (v) => v ?? null,
  );
  return createHmac('sha256', key)
    .update(JSON.stringify([scope.businessId, scope.userId, ...filters, position]))
    .digest();
}

/** Base64url position, ".", base64url MAC (32 bytes: 43 characters). */
const SIGNED_CURSOR = /^([A-Za-z0-9_-]{1,150})\.([A-Za-z0-9_-]{43})$/;

/**
 * The opaque paging cursor: the last row's time and id (rows are newest first, then by id),
 * signed with the server's key for `scope`.
 */
export function encodeCursor(
  row: { createdAt: Date; id: string },
  key: Uint8Array,
  scope: CursorScope,
): string {
  const position = `${row.createdAt.toISOString()}|${row.id}`;
  const mac = cursorMac(key, scope, position).toString('base64url');
  return `${Buffer.from(position).toString('base64url')}.${mac}`;
}

/**
 * Refuses (400) anything `encodeCursor` did not write for this firm, reader and filters, so a
 * crafted, changed or borrowed cursor never reaches SQL.
 */
export function decodeCursor(
  cursor: string,
  key: Uint8Array,
  scope: CursorScope,
): { createdAt: Date; id: string } {
  const [, encoded, mac] = SIGNED_CURSOR.exec(cursor) ?? [];
  if (encoded === undefined || mac === undefined) throw badCursor();
  const position = Buffer.from(encoded, 'base64url').toString('utf8');
  const given = Buffer.from(mac, 'base64url');
  const expected = cursorMac(key, scope, position);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw badCursor();
  const parts = position.split('|');
  const [at, id] = parts;
  if (parts.length !== 2 || !at || !id || !ISO_MS.test(at) || !UUID.test(id)) throw badCursor();
  const createdAt = new Date(at);
  if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== at) throw badCursor();
  if (createdAt < FLOOR || createdAt > CEILING) throw badCursor();
  return { createdAt, id: id.toLowerCase() };
}

/** What the database tells the firm about an actor id. */
export interface KnownActors {
  /** Super Admins with a support access request or grant for this firm. */
  supportAdmins: ReadonlySet<string>;
  /** The firm's own people (members and clients), as row-level security shows them. */
  people: ReadonlyMap<string, { pool: 'STAFF' | 'CLIENT' | 'ADMIN'; name: string }>;
  /** AL-R01: Firm Sign signers by recipient id, with the name on the signing request. */
  signers?: ReadonlyMap<string, string>;
}

export const FIRMIVRA_SUPPORT = {
  kind: 'PLATFORM',
  userId: null,
  name: 'Firmivra Support',
} as const satisfies AuditActor;

/**
 * Who did it, as the firm may see it:
 * - no actor: the system or a signed-out request (null);
 * - a Super Admin (support access for this firm, or an ADMIN login): Firmivra Support, never the
 *   person, and the IP is dropped;
 * - the firm's member or client: STAFF or CLIENT with their name;
 * - anyone else (not linked to this firm, for example the replaced login of an unfinished
 *   sign-up): null, and the IP is dropped too, since the firm cannot tell who it was.
 */
export function actorOf(
  actorUserId: string | null,
  known: KnownActors,
): { actor: AuditActor | null; hideIp: boolean } {
  if (actorUserId === null) return { actor: null, hideIp: false };
  if (known.supportAdmins.has(actorUserId)) return { actor: FIRMIVRA_SUPPORT, hideIp: true };
  const person = known.people.get(actorUserId);
  if (!person) return { actor: null, hideIp: true };
  if (person.pool === 'ADMIN') return { actor: FIRMIVRA_SUPPORT, hideIp: true };
  return { actor: { kind: person.pool, userId: actorUserId, name: person.name }, hideIp: false };
}

/** AL-R01: before a signer is verified (no portal or in-person session vouches for them). */
const BEFORE_VERIFIED = new Set([
  'esign.signer_link_opened',
  'esign.signer_code_sent',
  'esign.signer_auth_failed',
]);
/** Sessions that already are the verification: the client's portal sign-in, the firm in person. */
const VERIFIED_SESSIONS = new Set(['PORTAL_SESSION', 'IN_PERSON']);

/**
 * Audit Log Review 3, AL-R01: a Firm Sign signer's own action (written without a login, so it used
 * to show as System). A link opened, a code sent or a code refused before verification is an
 * Unverified visitor; once verified, every action is the signer's, by the name on the request
 * ("Signer" when that is no longer there). Null for every other row.
 */
export function signerActor(
  row: Pick<AuditRow, 'action' | 'actorUserId' | 'entityType' | 'entityId' | 'metadata'>,
  signers: ReadonlyMap<string, string> = new Map(),
): AuditActor | null {
  if (
    row.actorUserId !== null ||
    row.entityType !== 'esign_recipient' ||
    !row.entityId ||
    !row.action.startsWith('esign.signer_')
  ) {
    return null;
  }
  const method = metadataOf(row.metadata)['authMethod'];
  const vouched = typeof method === 'string' && VERIFIED_SESSIONS.has(method);
  if (BEFORE_VERIFIED.has(row.action) && !vouched) {
    return { kind: 'VISITOR', userId: null, name: UNVERIFIED_VISITOR };
  }
  return {
    kind: 'SIGNER',
    userId: null,
    name: signers.get(row.entityId.toLowerCase()) ?? 'Signer',
  };
}

/**
 * AL-R05: what came of an entry. The stored outcome where the row has one; otherwise a refused
 * request (`access.denied`, `document.upload_refused`, `auth.sign_in_blocked`) is DENIED, an
 * action that records a failure (`payment.failed`) is FAILED, and every other entry is a change
 * that happened (a failed change writes no row).
 */
export function outcomeOf(
  action: string,
  stored?: 'SUCCESS' | 'FAILURE' | 'DENIED' | null,
): AuditEntry['outcome'] {
  if (stored === 'DENIED' || action === 'access.denied') return 'DENIED';
  if (!stored && /[._](refused|blocked)$/.test(action)) return 'DENIED';
  if (stored === 'FAILURE' || /(^|[._])(failed|failure)$/.test(action)) return 'FAILED';
  return 'COMPLETED';
}

/** The stored row, without the user agent or the firm. */
export interface AuditRow {
  id: string;
  createdAt: Date;
  action: string;
  actorUserId: string | null;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  ip: string | null;
  requestId: string | null;
  outcome?: 'SUCCESS' | 'FAILURE' | 'DENIED' | null;
}

/** Metadata is always an object: `{}` when the action recorded none. */
export function metadataOf(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return { value };
}

/**
 * One row as the reader sees it. `links`: whether this reader may open the firm's record pages
 * (the firm's Owner and Admins; never a Super Admin's support read, which also gets no names).
 */
export function toEntry(
  row: AuditRow,
  known: KnownActors,
  names: RecordNames = new Map(),
  links = false,
): AuditEntry {
  const signer = signerActor(row, known.signers);
  const { actor, hideIp } = signer
    ? { actor: signer, hideIp: false }
    : actorOf(row.actorUserId, known);
  const named = row.entityId ? names.get(recordKey(row.entityType, row.entityId)) : undefined;
  const linked =
    links &&
    LINKED_TYPES.has(row.entityType) &&
    !!row.entityId &&
    UUID.test(row.entityId) &&
    !named?.deleted;
  return {
    id: row.id,
    at: row.createdAt.toISOString(),
    action: row.action,
    actor,
    entity: {
      type: row.entityType,
      id: row.entityId,
      name: named?.name ?? null,
      deleted: named?.deleted ?? false,
      linked,
    },
    outcome: outcomeOf(row.action, row.outcome),
    metadata: metadataOf(row.metadata),
    ip: hideIp ? null : row.ip,
    requestId: row.requestId,
  };
}

/**
 * What `audit_log.viewed` records: the filters as read, never the rows and never free text. The
 * record filter is the only free text (any line of up to 100 characters), so it is kept only when
 * it is an id (a UUID, as the log's records are); anything else is `entityIdText: true`, since a
 * reader may type anything there, an SSN or an email included (CLAUDE.md rule 4).
 */
export function viewedMetadata(q: AuditLogFilters, range: { from: Date; to: Date }) {
  const entity =
    q.entityId === undefined
      ? {}
      : UUID.test(q.entityId)
        ? { entityId: q.entityId }
        : { entityIdText: true };
  return {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    defaultRange: q.from === undefined,
    ...(q.action !== undefined ? { action: q.action } : {}),
    ...(q.actorUserId !== undefined ? { actorUserId: q.actorUserId } : {}),
    ...(q.entityType !== undefined ? { entityType: q.entityType } : {}),
    ...entity,
    // Not `clientId`: reading the log about a client is not an action on the client (AL-R04).
    ...(q.clientId !== undefined ? { clientFilterId: q.clientId } : {}),
    limit: q.limit,
  };
}

/** "2026-11-15 14:50:22 CST": a time in the firm's zone, the zone named, for the export. */
export function zonedTime(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }).formatToParts(at);
  const p = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value;
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')}:${p('second')} ${p('timeZoneName')}`;
}
