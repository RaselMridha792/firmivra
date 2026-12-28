import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import { AUDIT_LOG_EXPORT_LIMIT, type AuditLogPage, settingEntry } from '@firmivra/types';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { AuditService } from '../audit/audit.service.js';
import { csvRow } from '../bookkeeping/bookkeeping.shared.js';
import { deriveKey, poolSecrets } from '../auth/sealed.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { clientRowsFilter } from './audit-log.clients.js';
import { recordNames, type RecordNames, signerNames } from './audit-log.names.js';
import {
  actionFilter,
  type AuditLogFilters,
  type CursorScope,
  decodeCursor,
  encodeCursor,
  type KnownActors,
  outcomeOf,
  resolveRange,
  retentionDaysOf,
  toEntry,
  viewedMetadata,
  zonedTime,
} from './audit-log.logic.js';

/** The most rows one export holds; a wider export narrows its filters. */
export const EXPORT_LIMIT = AUDIT_LOG_EXPORT_LIMIT;

/** HKDF label for the key that signs paging cursors (the readers are staff logins). */
const CURSOR_KEY_LABEL = 'fv-audit-cursor-v1';

/** Who reads: the firm from TenantGuard and the signed-in member, with their role there. */
export interface AuditLogReader {
  businessId: string;
  userId: string;
  /** The firm role (TenantGuard); absent for a Super Admin's support read. */
  role?: string;
}

/** AL-R02, AL-R04: the firm's Owner and Admins reach every client and every record page. */
const MANAGERS = new Set(['OWNER', 'ADMIN']);

/**
 * A Super Admin's read under a support grant (R8): `read` opens the firm's read-only support
 * scope (SupportScope.read), which itself logs `support.viewed` in both logs.
 */
export interface SupportRead {
  read: <T>(fn: (tx: TxClient) => Promise<T>) => Promise<T>;
}

/** Every column the viewer shows; never the user agent or the firm id. */
const rowSelect = {
  id: true,
  createdAt: true,
  action: true,
  actorUserId: true,
  entityType: true,
  entityId: true,
  metadata: true,
  ip: true,
  requestId: true,
  outcome: true,
} satisfies Prisma.AuditLogSelect;

/**
 * The firm's audit log (R12 step 4; contract in packages/types/src/audit-log). Reads run in the
 * firm's business scope with `businessId` from TenantGuard, so row-level security shows only this
 * firm's rows and only its own people. The first page of each read is itself audited; later
 * pages need a cursor signed for this firm, reader and filters, which only that page hands out.
 */
@Injectable()
export class AuditLogViewerService {
  private readonly cursorKey: Uint8Array;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(ENV) env: Env,
  ) {
    const secret = poolSecrets(env).STAFF;
    if (!secret) throw new Error('No key for audit log cursors');
    this.cursorKey = deriveKey(secret, 'STAFF', CURSOR_KEY_LABEL);
  }

  async list(
    reader: AuditLogReader,
    q: AuditLogFilters,
    support?: SupportRead,
  ): Promise<AuditLogPage> {
    const { businessId } = reader;
    const scope: CursorScope = { businessId, userId: reader.userId, filters: q };
    const after =
      q.cursor !== undefined ? decodeCursor(q.cursor, this.cursorKey, scope) : undefined;
    const range = resolveRange(q, new Date());
    const { rows, known, names, total, client } = await this.read(
      reader,
      q,
      range,
      q.limit + 1,
      after,
      support,
    );
    const links = !support && MANAGERS.has(reader.role ?? '');
    const retention = await this.retention(businessId);

    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    // After the read, so the page never lists its own row. Later pages are the same read. A
    // support read is already in both logs: its support.viewed rows are written as the read
    // begins, in its transaction, so a support read's page 1 lists its own support.viewed.
    if (after === undefined && !support) {
      await this.audit.log('audit_log.viewed', { type: 'audit_log' }, viewedMetadata(q, range));
    }
    return {
      items: page.map((row) => toEntry(row, known, names, links)),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last, this.cursorKey, scope) : null,
      total,
      retention,
      // AL-R04: the filter's label, read with the filter (a support read keeps ids only).
      client: support ? null : client,
    };
  }

  /**
   * AL-R12: how long the firm's entries are kept: Firmivra's audit retention policy (Super Admin
   * security policy, fixed unless the policy allows edits), read in platform scope as the
   * platform's own services read it. The app's database role can never delete or change an entry
   * (it only reads and adds), so nothing is removed before then. Compliance Review 3, D03: the
   * firm's own period (`audit.retention_days`) is named instead when it set one; no period
   * removes anything, a shorter one included.
   */
  private async retention(businessId: string): Promise<NonNullable<AuditLogPage['retention']>> {
    const own = await this.database.withScope({ kind: 'business', businessId }, (tx) =>
      tx.firmSettingPolicy.findUnique({
        where: { businessId_settingKey: { businessId, settingKey: 'audit.retention_days' } },
        select: { value: true },
      }),
    );
    const firmDays = settingEntry('audit.retention_days')?.value.safeParse(own?.value);
    if (firmDays?.success) {
      return { days: firmDays.data as number, source: 'FIRM', appDeletes: false };
    }
    const policy = await this.database.withScope({ kind: 'platform' }, (tx) =>
      tx.platformSecurityPolicy.findUnique({ where: { id: 1 }, select: { auditRetention: true } }),
    );
    return {
      days: retentionDaysOf(policy?.auditRetention),
      source: 'FIRMIVRA',
      appDeletes: false,
    };
  }

  /**
   * Export (Octavia's review, Users & Roles section 9): every entry matching the filters as CSV,
   * newest first, at most EXPORT_LIMIT, with the actor as the viewer shows them (Firmivra Support
   * never named). Metadata is what each action recorded (ids, never secrets). The export is
   * itself logged, after the read, with the filters and the count. Each time is in UTC and in the
   * firm's time zone, with the zone named (Audit Log Review 2, R01c), as the screen shows it.
   */
  async export(reader: AuditLogReader, q: AuditLogFilters): Promise<string> {
    const range = resolveRange(q, new Date());
    const { rows, known, names } = await this.read(reader, q, range, EXPORT_LIMIT);
    const zone = await this.database.withScope(
      { kind: 'business', businessId: reader.businessId },
      (tx) => firmTimeZone(tx, reader.businessId),
    );
    const lines = [
      csvRow([
        // AL-R08: each entry's id, so an export can be checked against the list.
        'Entry id',
        'Time (UTC)',
        `Time (${zone})`,
        'Actor',
        'Actor type',
        'Action',
        'Outcome',
        'Record type',
        'Record id',
        'Record',
        'IP',
        'Request id',
        'Details',
      ]),
      ...rows.map((row) => {
        const e = toEntry(row, known, names);
        return csvRow([
          e.id,
          e.at,
          zonedTime(row.createdAt, zone),
          e.actor?.name ?? 'System',
          e.actor?.kind ?? 'SYSTEM',
          e.action,
          outcomeOf(e.action, row.outcome),
          e.entity.type,
          e.entity.id,
          e.entity.name,
          e.ip,
          e.requestId,
          Object.keys(e.metadata).length ? JSON.stringify(e.metadata) : null,
        ]);
      }),
    ];
    await this.audit.log(
      'audit_log.exported',
      { type: 'audit_log' },
      { ...viewedMetadata(q, range), count: rows.length, capped: rows.length === EXPORT_LIMIT },
    );
    const crlf = String.fromCharCode(13, 10);
    return `${lines.join(crlf)}${crlf}`;
  }

  /**
   * The matching rows (newest first), how many match in all (AL-R05), and the people they name,
   * in the firm's scope.
   */
  private async read(
    reader: AuditLogReader,
    q: AuditLogFilters,
    range: { from: Date; to: Date },
    take: number,
    after?: { createdAt: Date; id: string },
    support?: SupportRead,
  ) {
    const { businessId } = reader;
    const filters: Prisma.AuditLogWhereInput[] = [
      { businessId },
      { createdAt: { gte: range.from, lte: range.to } },
      actionFilter(q.action),
      q.actorUserId !== undefined ? { actorUserId: q.actorUserId } : {},
      q.entityType !== undefined ? { entityType: q.entityType } : {},
      q.entityId !== undefined ? { entityId: q.entityId } : {},
    ];
    const position: Prisma.AuditLogWhereInput = after
      ? {
          OR: [
            { createdAt: { lt: after.createdAt } },
            { createdAt: after.createdAt, id: { lt: after.id } },
          ],
        }
      : {};
    const nothing = () => ({
      rows: [],
      known: { supportAdmins: new Set(), people: new Map() } as KnownActors,
      names: new Map() as RecordNames,
      total: 0,
      client: null,
    });

    const inScope = <T>(fn: (tx: TxClient) => Promise<T>) =>
      support ? support.read(fn) : this.database.withScope({ kind: 'business', businessId }, fn);
    return inScope(async (tx) => {
      // The person filter finds only the firm's own people: filtering by a Super Admin's (or
      // anyone else's) id must not tell the firm that this id acted here.
      if (
        q.actorUserId !== undefined &&
        !(await this.isFirmPerson(tx, businessId, q.actorUserId))
      ) {
        return nothing();
      }
      // AL-R04: a client the reader cannot see (or not the firm's) matches nothing.
      let client: { id: string; name: string } | null = null;
      if (q.clientId !== undefined) {
        const reach =
          support || MANAGERS.has(reader.role ?? '') ? {} : { assignedUserId: reader.userId };
        const concerning = await clientRowsFilter(tx, businessId, q.clientId, reach);
        if (!concerning) return nothing();
        filters.push(concerning.where);
        client = concerning.client;
      }
      const rows = await tx.auditLog.findMany({
        where: { AND: [...filters, position] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
        select: rowSelect,
      });
      const total =
        after === undefined && rows.length < take
          ? rows.length
          : await tx.auditLog.count({ where: { AND: filters } });
      // M01a: the records' current names, for the firm's own reads (a support read keeps ids
      // only: its scope is not the firm's, and a record it cannot see is not a deleted one).
      const names: RecordNames = support ? new Map() : await recordNames(tx, businessId, rows);
      // AL-R01: the signers who acted (their names, never an email or a code).
      const signers = await signerNames(tx, businessId, rows);
      const ids = [
        ...new Set(rows.flatMap((r) => (r.actorUserId === null ? [] : [r.actorUserId]))),
      ];
      if (ids.length === 0) {
        return {
          rows,
          known: { supportAdmins: new Set(), people: new Map(), signers } as KnownActors,
          names,
          total,
          client,
        };
      }
      // Super Admins who asked this firm for support access: the firm sees their requests.
      const grants = await tx.supportAccessGrant.findMany({
        where: { businessId, adminUserId: { in: ids } },
        select: { adminUserId: true },
      });
      // Row-level security shows only this firm's members and clients.
      const people = await tx.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, pool: true, name: true },
      });
      const known: KnownActors = {
        supportAdmins: new Set(grants.map((g) => g.adminUserId)),
        people: new Map(people.map((p) => [p.id, { pool: p.pool, name: p.name }])),
        signers,
      };
      return { rows, known, names, total, client };
    });
  }

  /** A member or client of this firm the log names (row-level security shows only those). */
  private async isFirmPerson(tx: TxClient, businessId: string, userId: string): Promise<boolean> {
    const person = await tx.user.findFirst({
      where: { id: userId, pool: { not: 'ADMIN' } },
      select: { id: true },
    });
    if (!person) return false;
    const grant = await tx.supportAccessGrant.findFirst({
      where: { businessId, adminUserId: userId },
      select: { id: true },
    });
    return grant === null;
  }
}
