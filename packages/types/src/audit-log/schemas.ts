import { z } from 'zod';
import { AUDIT_LOG_MAX_RANGE_DAYS } from './constants.js';

// Audit log viewer (R12): the firm's own audit log, read-only, newest first.
// Firm route: /api/v1/business/audit-log, Owner and Admin (the roles matrix; 403 FORBIDDEN for
// Staff). Super Admin route: /api/v1/admin/firms/{businessId}/audit-log, only with an active
// support grant for that firm (R8): without one it is 403 SUPPORT_GRANT_REQUIRED, and a grant
// being revoked at that moment is 409 CONFLICT with `retryAfter: 2` (Retry-After: 2). Each read
// writes `support.viewed` to both logs. Never another firm's.
// - A Super Admin's action in the firm through a support grant is written to both logs: the
//   firm's, where it shows as "Firmivra Support" (no user id, no IP), and the platform's, with
//   the person.
// - Reading this log is logged too: the first page of each read writes `audit_log.viewed` with
//   the filters (never the rows), as client reads write `client.viewed` and `clients.listed`.
// Metadata is what the action recorded: ids and hashes, never passwords, codes, tokens, SSNs or
// document content (CLAUDE.md rule 4); `{}` when the action recorded none.
// Responses are plain objects; requests are strict.

const DateTime = z.iso.datetime({ offset: true });
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/**
 * The longest range in elapsed time: the most calendar days, and the hour the clocks add when they
 * go back once more than forward (Nov 1, 2025 to Nov 1, 2026 in New York). One day more is at
 * least 23 hours longer, so it never fits.
 */
const MAX_RANGE_MS = AUDIT_LOG_MAX_RANGE_DAYS * DAY_MS + HOUR_MS;
/** One line of at most `max` characters, without control characters. */
const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\p{Cc}]+$/u, 'Remove the special characters');

export const AuditActorKind = z.enum(['STAFF', 'CLIENT', 'PLATFORM', 'SIGNER', 'VISITOR']);
export type AuditActorKind = z.infer<typeof AuditActorKind>;

/** Audit Log Review 3, AL-R01: who opened a signing link before verifying. */
export const UNVERIFIED_VISITOR = 'Unverified visitor';

/**
 * Who did it: a person of the firm or a client, Firmivra Support (never the person), or (Audit Log
 * Review 3, AL-R01) a Firm Sign signer: SIGNER with the name on the signing request once they are
 * verified, VISITOR ("Unverified visitor") for a link opened or a code asked for before that.
 * Never a signer's email, phone or code. Null is the system itself (an automated event).
 */
export const AuditActor = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['STAFF', 'CLIENT']), userId: z.uuid(), name: z.string() }),
  /** A Super Admin through a support grant: never their id or name. */
  z.object({ kind: z.literal('PLATFORM'), userId: z.null(), name: z.literal('Firmivra Support') }),
  z.object({ kind: z.literal('SIGNER'), userId: z.null(), name: z.string() }),
  z.object({ kind: z.literal('VISITOR'), userId: z.null(), name: z.literal(UNVERIFIED_VISITOR) }),
]);
export type AuditActor = z.infer<typeof AuditActor>;

export const AuditEntry = z
  .object({
    id: z.uuid(),
    at: DateTime,
    /** For example "client_account.approved", "appointment.rescheduled". */
    action: z.string(),
    /** Null for the system and signed-out requests. */
    actor: AuditActor.nullable(),
    /**
     * The record: its type, its id, and (Audit Log Review 2, M01a) its current name, looked up
     * when the log is read; "Deleted <type>" with `deleted` when the record is gone; null for a
     * type the log does not name, or under a Super Admin's support read.
     */
    entity: z.object({
      type: z.string(),
      id: z.string().nullable(),
      name: z.string().nullable().default(null),
      deleted: z.boolean().default(false),
      /**
       * Audit Log Review 3, AL-R02: whether this reader may open the record's page (its type has
       * one, the record still exists and the reader's role reaches it). No link otherwise.
       */
      linked: z.boolean().default(false),
    }),
    /**
     * AL-R05: what came of it. DENIED for a refused request, FAILED for a recorded failure,
     * COMPLETED for every other entry (a change that did not happen writes no row).
     */
    outcome: z.enum(['COMPLETED', 'DENIED', 'FAILED']).optional(),
    metadata: z.record(z.string(), z.unknown()),
    /** The request's IP; always null for Firmivra Support. */
    ip: z.string().nullable(),
    requestId: z.string().nullable(),
  })
  .refine((e) => e.actor?.kind !== 'PLATFORM' || e.ip === null, {
    message: 'A Firmivra Support row has no IP',
    path: ['ip'],
  });
export type AuditEntry = z.infer<typeof AuditEntry>;

/**
 * Filters: a date range, both ends or neither (then the last 30 days), at most 366 days, inclusive
 * at both ends, so a screen sending the end of a day gets that day's last rows; an action or its
 * prefix ("appointment." for every appointment action); the person; the record; (Audit Log Review
 * 3, AL-R04) the client a row concerns: the client's own record and portal accounts, the records
 * that belong to them (engagements, invoices, documents and so on), the rows that name them, and
 * what they did themselves. Only a client of the firm the reader may see matches anything.
 */
export const AuditLogQuery = z
  .strictObject({
    from: DateTime.optional(),
    to: DateTime.optional(),
    action: z
      .string()
      .regex(/^[a-z_]+(\.[a-z_]+)*\.?$/, 'Use an action like "client.created" or "client."')
      .max(80)
      .optional(),
    actorUserId: z.uuid().optional(),
    entityType: z
      .string()
      .regex(/^[a-z_]+$/)
      .max(40)
      .optional(),
    entityId: oneLine(100).optional(),
    clientId: z.uuid().optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  })
  .refine((q) => (q.from === undefined) === (q.to === undefined), {
    message: 'Give both from and to, or neither',
    path: ['to'],
  })
  // Audit Log Review 2, T10a: a reversed range has its own message.
  .refine((q) => !q.from || !q.to || Date.parse(q.to) >= Date.parse(q.from), {
    message: 'The To date is before the From date',
    path: ['to'],
  })
  .refine(
    (q) =>
      !q.from ||
      !q.to ||
      Date.parse(q.to) < Date.parse(q.from) ||
      Date.parse(q.to) - Date.parse(q.from) <= MAX_RANGE_MS,
    { message: `Use a range of at most ${AUDIT_LOG_MAX_RANGE_DAYS} days`, path: ['to'] },
  );
export type AuditLogQuery = z.input<typeof AuditLogQuery>;

export const AuditLogPage = z.object({
  items: z.array(AuditEntry).max(100),
  nextCursor: z.string().nullable(),
  /** AL-R05: every entry matching the filters, on every page. */
  total: z.number().int().nonnegative().optional(),
  /**
   * AL-R12: how long the firm's entries are kept (Firmivra's audit retention policy, days), and
   * that the app never deletes or changes one. Not the 30-day default view. Compliance Review 3,
   * D03: `source` is FIRM when the firm set its own audit history period (`audit.retention_days`).
   */
  retention: z
    .object({
      days: z.number().int().positive(),
      source: z.enum(['FIRMIVRA', 'FIRM']).default('FIRMIVRA'),
      appDeletes: z.literal(false),
    })
    .nullable()
    .default(null),
  /**
   * AL-R04: the filtered client's name, when `clientId` is a client of the firm this reader may
   * see, so a reload or a shared link names it without opening the client (which would log a
   * `client.viewed`). Null without the filter, for a client out of reach, and on a support read.
   */
  client: z.object({ id: z.uuid(), name: z.string() }).nullable().default(null),
});
export type AuditLogPage = z.infer<typeof AuditLogPage>;

export const AuditLogErrorCode = z.enum([
  /** 403: a Super Admin needs an active support grant for this firm (R8). */
  'SUPPORT_GRANT_REQUIRED',
]);
export type AuditLogErrorCode = z.infer<typeof AuditLogErrorCode>;
