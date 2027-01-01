import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, DocumentRequestStatus, Prisma, TxClient } from '@firmivra/db';
import type {
  CreateDocumentRequestRequest,
  FirmDocumentRequest,
  ListDocumentRequestsQuery,
  MyDocumentRequest,
  NotificationEvent,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { recordTemplateUse } from '../templates/template-use.js';
import { visibleTo } from '../templates/templates.common.js';
import {
  type FirmActor,
  findTarget,
  forbidden,
  holdEngagement,
  isOpen,
  LIVE_DOCUMENT,
  documentSelect,
  toMyDocument,
  lockClient,
  lockReachableClient,
  lockRequest,
  SENT_ITEMS,
  myRequestSelect,
  notFound,
  OPEN_REQUEST,
  peopleOf,
  type PortalCaller,
  portalLogin,
  reachableClient,
  refusal,
  type RequestRow,
  requestSelect,
  toFirmRequest,
  toMyRequest,
} from './document-records.js';

type ListQuery = z.output<typeof ListDocumentRequestsQuery>;
type CreateBody = z.output<typeof CreateDocumentRequestRequest>;
type Decision = 'accepted' | 'rejected' | 'cancelled';

/** What the client is told about a decision: a cancel tells nobody (no event for it). */
const DECISION_EVENTS = {
  accepted: 'document-request.accepted',
  rejected: 'document-request.rejected',
  cancelled: null,
} as const satisfies Record<Decision, NotificationEvent | null>;

/** The lists show at most this many (contract: FirmDocumentRequestList, MyDocumentRequestList). */
export const MAX_REQUESTS = 200;

const calendarDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

/**
 * Document requests (R5 step 7). The firm asks for a document within an open service ("Request a
 * document"), then accepts the upload, marks it missing (the client is asked again, with the
 * reason) or cancels it; requests are never deleted. The client answers with an upload (confirm
 * makes it SUBMITTED) or "I don't have this" (NOT_AVAILABLE, with a reason). Staff reach only
 * the clients assigned to them (others are 404). Household logins (Rasel, q12): an AUTHORIZED
 * login sees only the open requests and never answers "I don't have this" (403). Changes lock
 * the client, then the request (the module's lock order). Every list and change is audited with
 * ids and codes only, never titles or reasons. Once a change commits, R6's Notifier tells the
 * other side (the bell, and the email copy where the event has one).
 */
@Injectable()
export class DocumentRequestsService {
  private readonly logger = new Logger(DocumentRequestsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  // ---------- Firm ----------

  /** The client's requests, newest first. */
  async list(
    businessId: string,
    actor: FirmActor,
    clientId: string,
    q: ListQuery,
  ): Promise<FirmDocumentRequest[]> {
    const items = await this.inFirm(businessId, async (tx) => {
      await reachableClient(tx, businessId, actor, clientId);
      const rows = await tx.documentRequest.findMany({
        where: {
          businessId,
          clientId,
          ...(q.status && { status: q.status }),
          ...(q.serviceId && { engagementId: q.serviceId }),
          // A draft request's items show on the requests dashboard, not as the client's requests.
          ...SENT_ITEMS,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MAX_REQUESTS,
        select: requestSelect,
      });
      return this.shaped(tx, rows);
    });
    await this.audit.log(
      'document_requests.listed',
      { type: 'client', id: clientId },
      { count: items.length },
    );
    return items;
  }

  /**
   * "Request a document": 404 for a client, service or category the member doesn't reach, then
   * 409 NO_OPEN_SERVICE (also for an archived client) or CATEGORY_ARCHIVED. The client's PRIMARY
   * login gets the bell item and its email copy (`document.requested`: the title and due date).
   */
  async create(
    businessId: string,
    actor: FirmActor,
    clientId: string,
    body: CreateBody,
  ): Promise<FirmDocumentRequest> {
    const request = await this.inFirm(businessId, async (tx) => {
      const { archived } = await lockReachableClient(tx, businessId, actor, clientId);
      // TR-2: made from a tax return, the request names that return (this client's) and its year.
      const taxReturn = body.taxReturnId
        ? await tx.taxReturn.findFirst({
            where: { businessId, clientId, id: body.taxReturnId },
            select: { id: true, taxYear: true },
          })
        : null;
      if (body.taxReturnId && !taxReturn) throw notFound();
      await holdEngagement(tx, businessId, body.serviceId);
      const target = await findTarget(tx, businessId, clientId, {
        serviceId: body.serviceId,
        categoryId: body.categoryId,
        clientArchived: archived,
      });
      // Templates M14: checked before anything is made.
      if (body.messageTemplateId) {
        const template = await tx.messageTemplate.findFirst({
          where: {
            AND: [
              {
                businessId,
                id: body.messageTemplateId,
                status: 'ACTIVE',
                kind: 'DOCUMENT_REQUEST',
              },
              visibleTo(actor),
            ],
          },
          select: { id: true },
        });
        if (!template) throw notFound();
      }
      const row = await tx.documentRequest.create({
        data: {
          businessId,
          clientId,
          engagementId: target.engagement.id,
          categoryId: target.category?.id ?? null,
          title: body.title,
          instructions: body.instructions ?? null,
          dueOn: body.dueOn ? calendarDate(body.dueOn) : null,
          taxReturnId: taxReturn?.id ?? null,
          taxYear: taxReturn?.taxYear ?? null,
          requestedByUserId: actor.userId,
        },
        select: requestSelect,
      });
      await this.audit.logIn(
        tx,
        'document_request.created',
        { type: 'document_request', id: row.id },
        {
          clientId: row.clientId,
          serviceId: row.engagement.id,
          categoryId: row.category?.id ?? null,
          taxReturnId: taxReturn?.id ?? null,
        },
        { businessId },
      );
      if (body.messageTemplateId) {
        await recordTemplateUse(
          tx,
          {
            businessId,
            templateId: body.messageTemplateId,
            purpose: 'MESSAGE',
            entityType: 'document_request',
            entityId: row.id,
            usedByUserId: actor.userId,
          },
          this.audit,
        );
      }
      return (await this.shaped(tx, [row]))[0]!;
    });
    await this.tell(businessId, 'document.requested', request.id, actor.userId);
    return request;
  }

  /**
   * Accepts the newest file (q22: only a CLEAN one). 409 REQUEST_CLOSED (accepted or cancelled),
   * NOTHING_SUBMITTED (not SUBMITTED, or no clean file), SCAN_PENDING (still being checked).
   */
  accept(businessId: string, actor: FirmActor, id: string): Promise<FirmDocumentRequest> {
    return this.decide(businessId, actor, id, 'accepted', async (tx, status) => {
      if (status !== 'SUBMITTED') throw refusal('NOTHING_SUBMITTED');
      const newest = await tx.document.findFirst({
        where: { businessId, requestId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, scanStatus: true },
      });
      if (newest?.scanStatus === 'PENDING') throw refusal('SCAN_PENDING');
      if (newest?.scanStatus !== 'CLEAN') throw refusal('NOTHING_SUBMITTED');
      return {
        data: { status: 'ACCEPTED', statusNote: null, resolvedAt: new Date() },
        documentId: newest.id,
      };
    });
  }

  /**
   * "Mark missing" and Request Replacement: the reason goes to the client, who is asked again.
   * 409 as for accept. An item of a request (packet) the client already submitted opens that
   * packet again, so the portal takes the replacement (an upload needs an OPEN packet); the
   * client submits it again. Audited as `document_request_packet.reopened`, in the same
   * transaction. Lock order as uploads: the item (locked by decide), then the packet.
   */
  reject(
    businessId: string,
    actor: FirmActor,
    id: string,
    reason: string,
  ): Promise<FirmDocumentRequest> {
    return this.decide(businessId, actor, id, 'rejected', async (tx, status, packetId) => {
      if (status !== 'SUBMITTED') throw refusal('NOTHING_SUBMITTED');
      if (packetId) {
        const reopened = await tx.documentRequestPacket.updateMany({
          where: { businessId, id: packetId, status: 'SUBMITTED' },
          data: { status: 'OPEN' },
        });
        if (reopened.count > 0) {
          await this.audit.logIn(
            tx,
            'document_request_packet.reopened',
            { type: 'document_request_packet', id: packetId },
            { requestId: id, reason: 'replacement_requested' },
            { businessId },
          );
        }
      }
      return { data: { status: 'REJECTED', statusNote: reason } };
    });
  }

  /** Never deleted: cancelled, whatever the client did. 409 REQUEST_CLOSED once closed. */
  cancel(businessId: string, actor: FirmActor, id: string): Promise<FirmDocumentRequest> {
    return this.decide(businessId, actor, id, 'cancelled', () =>
      Promise.resolve({ data: { status: 'CANCELLED', resolvedAt: new Date() } }),
    );
  }

  /**
   * One decision at a time per request: the client is locked (Staff must reach it, else 404),
   * then the request FOR UPDATE; an accepted or cancelled request is 409 REQUEST_CLOSED, then the
   * decision's own 409s. Audited in the same transaction; the client is told once it commits.
   */
  private async decide(
    businessId: string,
    actor: FirmActor,
    id: string,
    decision: Decision,
    change: (
      tx: TxClient,
      status: DocumentRequestStatus,
      packetId: string | null,
    ) => Promise<{ data: Prisma.DocumentRequestUpdateInput; documentId?: string }>,
  ): Promise<FirmDocumentRequest> {
    const request = await this.inFirm(businessId, async (tx) => {
      const found = await tx.documentRequest.findFirst({
        where: { businessId, id },
        select: { clientId: true },
      });
      if (!found) throw notFound();
      await lockReachableClient(tx, businessId, actor, found.clientId);
      const locked = await lockRequest(tx, businessId, id);
      if (!locked) throw notFound();
      if (locked.status === 'ACCEPTED' || locked.status === 'CANCELLED') {
        throw refusal('REQUEST_CLOSED');
      }
      const { data, documentId } = await change(tx, locked.status, locked.packet_id);
      const row = await tx.documentRequest.update({ where: { id }, data, select: requestSelect });
      await this.audit.logIn(
        tx,
        `document_request.${decision}`,
        { type: 'document_request', id: row.id },
        { clientId: row.clientId, from: locked.status, ...(documentId && { documentId }) },
        { businessId },
      );
      return (await this.shaped(tx, [row]))[0]!;
    });
    const event = DECISION_EVENTS[decision];
    if (event) await this.tell(businessId, event, id, actor.userId);
    return request;
  }

  private async shaped(tx: TxClient, rows: RequestRow[]): Promise<FirmDocumentRequest[]> {
    const people = await peopleOf(
      tx,
      rows.map((r) => r.requestedByUserId),
    );
    return rows.map((r) => toFirmRequest(r, people));
  }

  /**
   * A bell item (and the event's email copy) through R6's Notifier, after the change committed.
   * The Notifier resolves on a database or delivery failure; anything else is logged with the
   * request's id and never undoes the change.
   */
  private async tell(
    businessId: string,
    event: NotificationEvent,
    requestId: string,
    actorUserId: string,
  ): Promise<void> {
    try {
      await this.notifier.notify({ businessId, event, recordId: requestId, actorUserId });
    } catch (error) {
      this.logger.warn(
        `${event} for document request ${requestId} not written (${errorName(error)})`,
      );
    }
  }

  // ---------- Portal ----------

  /**
   * The client's requests, open ones first, then the newest. An AUTHORIZED login sees only the
   * open ones. Client Portal Review 3 R01 (the lead's Dec 16 review): a cancelled standalone
   * request is listed too, so View Items' "Canceled or expired" can show it. A packet item the
   * firm removed is cancelled as well, and is never listed (as in the client's packet).
   */
  async mine(caller: PortalCaller): Promise<MyDocumentRequest[]> {
    const { items, clientId } = await this.inFirm(caller.businessId, async (tx) => {
      const login = await portalLogin(tx, caller);
      if (!login.clientId) return { items: [], clientId: null };
      const where = { businessId: caller.businessId, clientId: login.clientId, ...SENT_ITEMS };
      const order = [{ createdAt: 'desc' }, { id: 'desc' }] as const;
      const open = await tx.documentRequest.findMany({
        where: { ...where, status: { in: [...OPEN_REQUEST] } },
        orderBy: [...order],
        take: MAX_REQUESTS,
        select: myRequestSelect,
      });
      const closed = login.household
        ? await tx.documentRequest.findMany({
            where: {
              ...where,
              status: { notIn: [...OPEN_REQUEST] },
              NOT: { status: 'CANCELLED', packetId: { not: null } },
            },
            orderBy: [...order],
            take: MAX_REQUESTS - open.length,
            select: myRequestSelect,
          })
        : [];
      // R07: each request's own files, newest first (every replacement kept), for View.
      const rows = [...open, ...closed];
      const files = login.household
        ? await tx.document.findMany({
            where: {
              businessId: caller.businessId,
              clientId: login.clientId,
              requestId: { in: rows.map((r) => r.id) },
              direction: 'CLIENT_TO_FIRM',
              ...LIVE_DOCUMENT,
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 500,
            select: documentSelect,
          })
        : [];
      const people = await peopleOf(
        tx,
        files.map((f) => f.uploadedByUserId),
      );
      return {
        items: rows.map((r) => ({
          ...toMyRequest(r),
          files: files
            .filter((f) => f.requestId === r.id)
            .slice(0, 20)
            .map((f) => toMyDocument(f, people)),
        })),
        clientId: login.clientId,
      };
    });
    if (clientId) {
      await this.audit.log(
        'document_requests.listed',
        { type: 'client', id: clientId },
        { count: items.length, clientAccountId: caller.clientAccountId },
      );
    }
    return items;
  }

  /**
   * "I don't have this", with the client's reason: 403 for an AUTHORIZED login, 404 for a
   * request that isn't this client's, 409 NO_OPEN_SERVICE for an archived client (as its
   * uploads), then REQUEST_CLOSED unless it is open (REQUESTED or REJECTED). Lock order: the
   * client, then the request. The firm is told once it commits.
   */
  async notAvailable(caller: PortalCaller, id: string, reason: string): Promise<MyDocumentRequest> {
    const answered = await this.inFirm(caller.businessId, async (tx) => {
      const login = await portalLogin(tx, caller);
      if (!login.household) throw forbidden();
      const client = login.clientId && (await lockClient(tx, caller.businessId, login.clientId));
      if (!client) throw notFound();
      const locked = await lockRequest(tx, caller.businessId, id);
      if (locked?.client_id !== login.clientId) throw notFound();
      // An archived client has no open service, as for its uploads.
      if (client.archived) throw refusal('NO_OPEN_SERVICE');
      if (!isOpen(locked.status)) throw refusal('REQUEST_CLOSED');
      const row = await tx.documentRequest.update({
        where: { id },
        data: { status: 'NOT_AVAILABLE', statusNote: reason },
        select: myRequestSelect,
      });
      await this.audit.logIn(
        tx,
        'document_request.not_available',
        { type: 'document_request', id: row.id },
        { clientId: row.clientId, from: locked.status, clientAccountId: caller.clientAccountId },
        { businessId: caller.businessId },
      );
      return toMyRequest(row);
    });
    await this.tell(caller.businessId, 'document-request.not-available', id, caller.userId);
    return answered;
  }
}
