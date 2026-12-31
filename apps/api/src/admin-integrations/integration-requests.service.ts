import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@firmivra/db';
import {
  type AdminIntegrationRequestDetail,
  type AdminIntegrationRequestEvent,
  type AdminIntegrationRequestRow,
  INTEGRATION_REQUEST_STATUS_LABELS,
  integrationRequestReference,
  type IntegrationRequestStatus,
  isIntegrationRequestNoticeStatus,
  type ListAdminIntegrationRequestsQuery,
  type ListAdminIntegrationRequestsResponse,
  type UpdateAdminIntegrationRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { PlatformPrisma } from '../database/database.module.js';
import { AdminPrisma } from '../firm-applications/admin-prisma.js';
import {
  INTEGRATION_REQUEST_ACTIONS as ACTIONS,
  INTEGRATION_REQUEST_ENTITY as ENTITY,
  integrationRequestLabel,
  NoticeMeta,
  StatusChangeMeta,
} from '../integrations/integration-request-notices.js';
import { auditIn } from './integration-records.js';

type ListQuery = z.output<typeof ListAdminIntegrationRequestsQuery>;
type Update = z.output<typeof UpdateAdminIntegrationRequest>;

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "IR-01A1E79C", "IR-01a1", "ir01a1e79c" or "01A1E79C": the start of a request's id. */
const REFERENCE = /^(?:IR-?([0-9a-f]{1,8})|([0-9a-f]{8}))$/i;

/**
 * Integrations Review 3 (B02): the requests a reference names. A reference is the first eight hex
 * digits of the id, so it is the range of ids that start with them; a full id names one request.
 */
export function referenceFilter(search: string): Prisma.IntegrationRequestWhereInput | null {
  const value = search.trim();
  if (UUID.test(value)) return { id: value.toLowerCase() };
  const match = REFERENCE.exec(value);
  const hex = (match?.[1] ?? match?.[2])?.toLowerCase();
  if (!hex) return null;
  return {
    id: {
      gte: `${hex.padEnd(8, '0')}-0000-0000-0000-000000000000`,
      lte: `${hex.padEnd(8, 'f')}-ffff-ffff-ffff-ffffffffffff`,
    },
  };
}

function whereOf(q: ListQuery): Prisma.IntegrationRequestWhereInput {
  const and: Prisma.IntegrationRequestWhereInput[] = [];
  if (q.status) and.push({ status: q.status });
  if (q.firm) and.push({ businessId: q.firm });
  const search = q.search?.trim();
  if (search) {
    const reference = referenceFilter(search);
    and.push({
      OR: [
        { providerName: { contains: search, mode: 'insensitive' } },
        ...(reference ? [reference] : []),
      ],
    });
  }
  return and.length ? { AND: and } : {};
}

const rowSelect = {
  id: true,
  businessId: true,
  requestedByUserId: true,
  providerName: true,
  category: true,
  status: true,
  statusChangedAt: true,
  createdAt: true,
} as const satisfies Prisma.IntegrationRequestSelect;
type Row = Prisma.IntegrationRequestGetPayload<{ select: typeof rowSelect }>;

const detailSelect = {
  ...rowSelect,
  websiteUrl: true,
  connectTo: true,
  businessReason: true,
  internalNote: true,
} as const satisfies Prisma.IntegrationRequestSelect;

type Person = { name: string; email: string | null };
const FORMER: Person = { name: 'Former member', email: null };

/**
 * Integrations Review 3 (R07, B02, O13): the Super Admin's Integration Requests. Every firm's
 * requests in admin scope (AdminPrisma: `integration_requests` lets admin scope read every row and
 * change only the status and the internal note; its trigger stamps the time of a status change).
 * The admin site never opens a firm's scope: firms' names come from admin scope, the requester's
 * and the Super Admins' names and emails from the platform's logins (PlatformPrisma, as Audit &
 * Security names its actors). A change commits with its platform audit row (old and new status;
 * whether there is a note, never its text); Under Review, Available or Declined is a decision whose
 * notice the platform's job sends (IntegrationRequestNoticeJob), so saving never waits on it.
 */
@Injectable()
export class AdminIntegrationRequestsService {
  constructor(
    private readonly admin: AdminPrisma,
    private readonly platform: PlatformPrisma,
  ) {}

  async list(q: ListQuery): Promise<ListAdminIntegrationRequestsResponse> {
    const where = whereOf(q);
    const db = this.admin.db;
    const [rows, total] = await Promise.all([
      db.integrationRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: rowSelect,
      }),
      db.integrationRequest.count({ where }),
    ]);
    const [firms, people] = await Promise.all([
      this.firmNames(rows.map((r) => r.businessId)),
      this.people(rows.map((r) => r.requestedByUserId)),
    ]);
    return {
      items: rows.map((r) => rowOf(r, firms, people)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async get(id: string): Promise<AdminIntegrationRequestDetail> {
    const db = this.admin.db;
    const [r, trail] = await Promise.all([
      db.integrationRequest.findUnique({ where: { id }, select: detailSelect }),
      db.auditLog.findMany({
        where: { businessId: null, category: 'INTEGRATION', entityType: ENTITY, entityId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 200,
        select: {
          id: true,
          action: true,
          actorUserId: true,
          subjectUserId: true,
          parentEventId: true,
          metadata: true,
          createdAt: true,
        },
      }),
    ]);
    if (!r) throw notFound();
    const [firms, people] = await Promise.all([
      this.firmNames([r.businessId]),
      this.people([r.requestedByUserId, ...trail.flatMap((t) => [t.actorUserId, t.subjectUserId])]),
    ]);
    const answered = new Set(trail.map((t) => t.parentEventId));
    const nameOf = (userId: string | null) =>
      userId ? (people.get(userId)?.name ?? FORMER.name) : 'Firmivra platform';
    const history: AdminIntegrationRequestEvent[] = [
      {
        id: `submitted-${r.id}`,
        at: r.createdAt.toISOString(),
        kind: 'SUBMITTED',
        actor: nameOf(r.requestedByUserId),
        from: null,
        to: 'NEW',
        recipient: null,
        channel: null,
        reason: null,
      },
    ];
    let noticePending = false;
    for (const t of trail) {
      const base = {
        id: t.id,
        at: t.createdAt.toISOString(),
        actor: nameOf(t.actorUserId),
        from: null,
        to: null,
        recipient: null,
        channel: null,
        reason: null,
      } satisfies Omit<AdminIntegrationRequestEvent, 'kind'>;
      if (t.action === ACTIONS.statusChanged) {
        const meta = StatusChangeMeta.safeParse(t.metadata);
        if (!meta.success) continue;
        if (meta.data.noticeDue && !answered.has(t.id)) noticePending = true;
        history.push({ ...base, kind: 'STATUS_CHANGED', from: meta.data.from, to: meta.data.to });
      } else if (t.action === ACTIONS.noteChanged) {
        history.push({ ...base, kind: 'NOTE_CHANGED' });
      } else if (t.action === ACTIONS.noticeSent || t.action === ACTIONS.noticeSkipped) {
        const meta = NoticeMeta.safeParse(t.metadata);
        if (!meta.success) continue;
        const recipient = t.subjectUserId
          ? { userId: t.subjectUserId, name: nameOf(t.subjectUserId) }
          : null;
        history.push(
          t.action === ACTIONS.noticeSent
            ? { ...base, kind: 'NOTICE_SENT', to: meta.data.status, recipient, channel: 'IN_APP' }
            : {
                ...base,
                kind: 'NOTICE_SKIPPED',
                to: meta.data.status,
                recipient,
                reason: meta.data.reason ?? null,
              },
        );
      }
    }
    return {
      ...rowOf(r, firms, people),
      websiteUrl: r.websiteUrl,
      connectTo: r.connectTo,
      businessReason: r.businessReason,
      internalNote: r.internalNote,
      noticePending,
      history,
    };
  }

  /**
   * R07 / O13: a new status and/or internal note. The row is locked first, so the status it moves
   * from is the one saved. Saving the status it already has is no change (no row, no notice); a
   * change to Under Review, Available or Declined marks the notice due (`noticeDue`).
   */
  async update(id: string, body: Update): Promise<AdminIntegrationRequestDetail> {
    await this.admin.transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
        {
          status: IntegrationRequestStatus;
          internal_note: string | null;
          business_id: string;
          requested_by_user_id: string;
          provider_name: string;
        }[]
      >`SELECT status, internal_note, business_id, requested_by_user_id, provider_name
          FROM integration_requests WHERE id = ${id}::uuid FOR UPDATE`;
      if (!current) throw notFound();
      const status = body.status ?? current.status;
      const note = body.internalNote === undefined ? current.internal_note : body.internalNote;
      const statusChanged = status !== current.status;
      const noteChanged = note !== current.internal_note;
      if (!statusChanged && !noteChanged) return;
      await tx.integrationRequest.update({
        where: { id },
        data: {
          ...(statusChanged ? { status } : {}),
          ...(noteChanged ? { internalNote: note } : {}),
        },
        select: { id: true },
      });
      const audit = {
        entity: { type: ENTITY, id },
        label: integrationRequestLabel(id, current.provider_name),
        subject: { businessId: current.business_id, userId: current.requested_by_user_id },
      };
      if (statusChanged) {
        await auditIn(tx, {
          ...audit,
          action: ACTIONS.statusChanged,
          metadata: {
            reference: integrationRequestReference(id),
            from: current.status,
            to: status,
            noticeDue: isIntegrationRequestNoticeStatus(status),
            fields: ['status'],
          },
        });
        // Octavia (Dec 24): every Super Admin gets a bell item for every status change, the
        // interim ones included (the firm hears of Under Review, Available and Unavailable).
        // createMany: no RETURNING, since an admin may insert another's item but reads only their own.
        const admins = await tx.platformAdmin.findMany({
          where: { role: 'SUPER_ADMIN' },
          select: { userId: true },
        });
        const from = INTEGRATION_REQUEST_STATUS_LABELS[current.status];
        const to = INTEGRATION_REQUEST_STATUS_LABELS[status];
        if (admins.length > 0) {
          await tx.platformNotification.createMany({
            data: admins.map(({ userId }) => ({
              recipientUserId: userId,
              category: 'INTEGRATIONS' as const,
              type: 'integration_request.status_changed',
              title: `${audit.label}: ${to}`.slice(0, 200),
              body: `Integration request status changed from ${from} to ${to}.`,
              sourceType: ENTITY,
              sourceId: id,
              sourceLabel: audit.label.slice(0, 200),
              businessId: current.business_id,
              eventKey: `integration_request.status_changed:${id}:${randomUUID()}`,
            })),
          });
        }
      }
      if (noteChanged) {
        await auditIn(tx, {
          ...audit,
          action: ACTIONS.noteChanged,
          metadata: {
            reference: integrationRequestReference(id),
            noteSet: note !== null,
            fields: ['internalNote'],
          },
        });
      }
    });
    return this.get(id);
  }

  /** Firms' names, by id (admin scope reads every firm's name). */
  private async firmNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const firms = await this.admin.db.business.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(firms.map((f) => [f.id, f.name]));
  }

  /** Logins' names and emails, by id: the platform's own table, as Audit & Security reads it. */
  private async people(ids: (string | null)[]): Promise<Map<string, Person>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return new Map();
    const users = await this.platform.db.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true, email: true },
    });
    return new Map(users.map((u) => [u.id, { name: u.name, email: u.email }]));
  }
}

function rowOf(
  r: Row,
  firms: Map<string, string>,
  people: Map<string, Person>,
): AdminIntegrationRequestRow {
  const person = people.get(r.requestedByUserId) ?? FORMER;
  return {
    id: r.id,
    reference: integrationRequestReference(r.id),
    firm: { id: r.businessId, name: firms.get(r.businessId) ?? 'Unknown firm' },
    providerName: r.providerName,
    category: r.category,
    requestedBy: { userId: r.requestedByUserId, ...person },
    status: r.status,
    statusChangedAt: r.statusChangedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}
