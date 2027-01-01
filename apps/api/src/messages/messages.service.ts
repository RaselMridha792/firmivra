import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { databaseErrorCode, type Database, type Prisma, type TxClient } from '@firmivra/db';
import { isLiveDocument } from '../storage/document-records.js';
import {
  type ClientMessagePreference,
  filesOnlyBody,
  MESSAGE_SETTINGS_DEFAULTS,
  type MessageDelivery,
  type MessageEmailChoices,
  resolveEmailChoices,
  type SetClientMessagePreferenceRequest,
} from '@firmivra/types';
import type {
  CreateMessageThreadRequest,
  CreateMyMessageThreadRequest,
  FirmUnreadCount,
  ListMessageThreadsQuery,
  ListMyMessagesQuery,
  Message,
  MessageAttachment,
  MessageDirection,
  MessageSender,
  MessageThread,
  MessageThreadDetail,
  MessageThreadList,
  MyMessage,
  MyMessageFrom,
  MyMessageThread,
  MyMessageThreadDetail,
  MyMessageThreadList,
  UnreadCount,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { legacyFirmRole } from '../common/request-context.js';
import {
  type ClientsActor,
  decodeCursor,
  encodeCursor,
  likeEscape,
} from '../clients/clients.service.js';
import { DATABASE } from '../database/database.module.js';
import { recordTemplateUse, requireUsableTemplate } from '../templates/template-use.js';
import { MessageNotices } from './message-notices.js';

type FirmListQuery = z.output<typeof ListMessageThreadsQuery>;
type MyListQuery = z.output<typeof ListMyMessagesQuery>;
type CreateBody = z.output<typeof CreateMessageThreadRequest>;
type MyCreateBody = z.output<typeof CreateMyMessageThreadRequest>;

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const conflict = (code: string, message: string) => new ConflictException({ code, message });
const repliesClosed = () => conflict('REPLIES_CLOSED', 'Replies are closed on this thread');
const nothingToMark = () => conflict('NOTHING_TO_MARK', 'There is no message to mark unread');
const badRequest = (code: string, message: string) => new BadRequestException({ code, message });
const MB = 1024 * 1024;
const CHECK_VIOLATION = '23514';
const EXCERPT = 140;

const threadSelect = {
  id: true,
  clientId: true,
  engagementId: true,
  subject: true,
  entityType: true,
  entityId: true,
  repliesEnabled: true,
  lastMessageAt: true,
  createdByUserId: true,
  assignedUserId: true,
  archivedAt: true,
  createdAt: true,
  client: { select: { displayName: true } },
} satisfies Prisma.MessageThreadSelect;
type ThreadRow = Prisma.MessageThreadGetPayload<{ select: typeof threadSelect }>;

const messageSelect = {
  id: true,
  threadId: true,
  senderUserId: true,
  direction: true,
  body: true,
  readAt: true,
  createdAt: true,
  attachments: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      document: {
        select: {
          id: true,
          fileName: true,
          contentType: true,
          sizeBytes: true,
          scanStatus: true,
          direction: true,
          uploadedByUserId: true,
          trashedAt: true,
          archivedAt: true,
          supersededAt: true,
        },
      },
    },
  },
  // MSG-F12: the files New Message sent with it, through the delivery that wrote it. Payroll
  // Review 3 (F05): that delivery's channel and state, so an email send is labeled Email.
  outboundRecipients: {
    take: 1,
    select: {
      channel: true,
      status: true,
      outbound: {
        select: {
          files: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              fileName: true,
              contentType: true,
              sizeBytes: true,
              scanStatus: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.MessageSelect;
type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;
type AttachedDocument = MessageRow['attachments'][number]['document'];
/** A thread's latest message, for list rows: no files. */
type LastRow = Omit<MessageRow, 'attachments' | 'outboundRecipients'>;

/** A message's file as both sides show it; the download link is Documents' own (CLEAN only). */
const attachment = (d: AttachedDocument): MessageAttachment => ({
  kind: 'DOCUMENT',
  id: d.id,
  fileName: d.fileName,
  contentType: d.contentType,
  sizeBytes: d.sizeBytes,
  status: d.scanStatus === 'CLEAN' ? 'READY' : d.scanStatus === 'PENDING' ? 'CHECKING' : 'BLOCKED',
});

/** The files New Message sent with a message (MSG-F12), opened through Messages. */
const sentFiles = (m: Pick<MessageRow, 'outboundRecipients'>): MessageAttachment[] =>
  (m.outboundRecipients[0]?.outbound.files ?? []).map((f) => ({
    kind: 'FILE',
    id: f.id,
    fileName: f.fileName,
    contentType: f.contentType,
    sizeBytes: f.sizeBytes,
    status:
      f.scanStatus === 'CLEAN' ? 'READY' : f.scanStatus === 'PENDING' ? 'CHECKING' : 'BLOCKED',
  }));

/** Names of the people who write in this firm: staff by membership, clients by portal login. */
type People = Map<string, { kind: MessageSender['kind']; name: string }>;

const related = (t: ThreadRow) =>
  t.entityType && t.entityId ? { type: t.entityType, id: t.entityId } : null;
/** The side that receives messages of this direction. */
const inbound = (side: 'firm' | 'client'): MessageDirection =>
  side === 'firm' ? 'CLIENT_TO_FIRM' : 'FIRM_TO_CLIENT';
const pageWhere = (cursor?: string): Prisma.MessageThreadWhereInput => {
  if (!cursor) return {};
  const after = decodeCursor(cursor);
  return {
    OR: [
      { lastMessageAt: { lt: after.createdAt } },
      { lastMessageAt: after.createdAt, id: { lt: after.id } },
    ],
  };
};
/** The subject and the messages' text (the portal's search). */
const textWhere = (search?: string): Prisma.MessageThreadWhereInput => {
  if (!search) return {};
  const term = likeEscape(search);
  return {
    OR: [
      { subject: { contains: term, mode: 'insensitive' } },
      { messages: { some: { body: { contains: term, mode: 'insensitive' } } } },
    ],
  };
};
/** A search that is a full phone number in any format: its digits (7 to 15), else null. */
export const phoneDigits = (search: string): string | null => {
  if (!/^[+\d\s().-]+$/.test(search)) return null;
  const digits = search.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
};
/**
 * MSG-F01: the subject, the messages' text, and the client's name and email; a phone number by
 * its digits, so "(404) 555-0187", "404.555.0187" and "+1 404 555 0187" find the same client.
 * Ten digits or more compare the last ten (the number without its country code).
 */
async function searchWhere(
  tx: TxClient,
  businessId: string,
  search?: string,
): Promise<Prisma.MessageThreadWhereInput> {
  if (!search) return {};
  const digits = phoneDigits(search);
  const phoned = digits
    ? await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM clients
        WHERE business_id = ${businessId}::uuid AND phone IS NOT NULL AND (
          CASE WHEN length(${digits}::text) >= 10
            THEN right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = right(${digits}::text, 10)
            ELSE regexp_replace(phone, '[^0-9]', '', 'g') LIKE '%' || ${digits}::text || '%'
          END)`
    : [];
  const term = likeEscape(search);
  return {
    OR: [
      ...(textWhere(search).OR ?? []),
      { client: { displayName: { contains: term, mode: 'insensitive' } } },
      { client: { email: { contains: term, mode: 'insensitive' } } },
      ...(phoned.length > 0 ? [{ clientId: { in: phoned.map((c) => c.id) } }] : []),
    ],
  };
}
const ORDER = [
  { lastMessageAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.MessageThreadOrderByWithRelationInput[];
const nextCursor = (rows: ThreadRow[], limit: number) => {
  const last = rows[limit - 1];
  return rows.length > limit && last?.lastMessageAt
    ? encodeCursor({ createdAt: last.lastMessageAt, id: last.id })
    : null;
};

/**
 * Messages between a firm and its clients (R20; contract in packages/types/src/messages). Every
 * query runs in the firm's business scope with `businessId` from TenantGuard. Owner and Admin
 * reach every client's threads; Staff only their assigned clients' (others are 404). Portal
 * calls take the client from the session's ClientAccount. A GET never changes read state. The
 * audit log gets ids only, never a subject or a message's text.
 */
@Injectable()
export class MessagesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notices: MessageNotices,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  private reach(actor: ClientsActor): Prisma.ClientWhereInput {
    return actor.role === 'STAFF' ? { assignedUserId: actor.userId } : {};
  }

  private async people(tx: TxClient, businessId: string, userIds: string[]): Promise<People> {
    const ids = [...new Set(userIds)];
    const people: People = new Map();
    if (ids.length === 0) return people;
    const [members, logins] = await Promise.all([
      tx.membership.findMany({
        where: { businessId, userId: { in: ids } },
        select: { userId: true, user: { select: { name: true } } },
      }),
      tx.clientAccount.findMany({
        where: { businessId, userId: { in: ids } },
        select: { userId: true, user: { select: { name: true } } },
      }),
    ]);
    for (const m of members) people.set(m.userId, { kind: 'STAFF', name: m.user.name });
    for (const c of logins) people.set(c.userId, { kind: 'CLIENT', name: c.user.name });
    return people;
  }

  private sender(people: People, userId: string, direction: MessageDirection): MessageSender {
    const p = people.get(userId);
    const kind = direction === 'FIRM_TO_CLIENT' ? 'STAFF' : 'CLIENT';
    return { kind, userId, name: p?.name ?? (kind === 'STAFF' ? 'Former staff' : 'Client') };
  }

  /** The latest message of each thread, with no more than one row per thread. */
  private async lastMessages(tx: TxClient, businessId: string, threadIds: string[]) {
    if (threadIds.length === 0) return new Map<string, LastRow>();
    const rows = await tx.$queryRaw<
      {
        id: string;
        thread_id: string;
        sender_user_id: string;
        direction: MessageDirection;
        body: string;
        read_at: Date | null;
        created_at: Date;
      }[]
    >`
      SELECT DISTINCT ON (thread_id) id, thread_id, sender_user_id, direction, body, read_at, created_at
      FROM messages
      WHERE business_id = ${businessId}::uuid AND thread_id = ANY(${threadIds}::uuid[])
      ORDER BY thread_id, created_at DESC, id DESC`;
    return new Map<string, LastRow>(
      rows.map((r) => [
        r.thread_id,
        {
          id: r.id,
          threadId: r.thread_id,
          senderUserId: r.sender_user_id,
          direction: r.direction,
          body: r.body,
          readAt: r.read_at,
          createdAt: r.created_at,
        },
      ]),
    );
  }

  /** Unread messages per thread for one receiving side. */
  private async unreadByThread(
    tx: TxClient,
    businessId: string,
    threadIds: string[],
    side: 'firm' | 'client',
  ): Promise<Map<string, number>> {
    if (threadIds.length === 0) return new Map();
    const rows = await tx.message.groupBy({
      by: ['threadId'],
      where: { businessId, threadId: { in: threadIds }, direction: inbound(side), readAt: null },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.threadId, r._count._all]));
  }

  // ----- Firm side -----

  /** The threads an automation's Send client message opened (the Automations view). */
  private async automated(tx: TxClient, businessId: string, threadIds: string[]) {
    if (threadIds.length === 0) return new Set<string>();
    const rows = await tx.automationActionExecution.findMany({
      where: { businessId, resultKind: 'message_thread', resultId: { in: threadIds } },
      select: { resultId: true },
    });
    return new Set(rows.flatMap((r) => (r.resultId ? [r.resultId] : [])));
  }

  /** The threads as the firm sees them; `viewerId`'s own mute (MSG-F22) is theirs alone. */
  private async firmThreads(tx: TxClient, businessId: string, rows: ThreadRow[], viewerId: string) {
    const ids = rows.map((t) => t.id);
    const [last, unread, automated, mutes] = await Promise.all([
      this.lastMessages(tx, businessId, ids),
      this.unreadByThread(tx, businessId, ids, 'firm'),
      this.automated(tx, businessId, ids),
      ids.length
        ? tx.messageThreadMute.findMany({
            where: { businessId, threadId: { in: ids }, userId: viewerId },
            select: { threadId: true, mutedUntil: true },
          })
        : Promise.resolve([]),
    ]);
    const muted = new Set(
      mutes.filter((m) => !m.mutedUntil || m.mutedUntil > new Date()).map((m) => m.threadId),
    );
    const people = await this.people(tx, businessId, [
      ...rows.flatMap((t) => (t.createdByUserId ? [t.createdByUserId] : [])),
      ...rows.flatMap((t) => (t.assignedUserId ? [t.assignedUserId] : [])),
      ...[...last.values()].map((m) => m.senderUserId),
    ]);
    return rows.map((t): MessageThread => {
      // The firm's queries read client threads only; a lead's (r1_message_thread_lead) has no client.
      if (!t.clientId || !t.client) throw new Error(`message thread ${t.id} has no client`);
      const m = last.get(t.id);
      const starter = t.createdByUserId ? people.get(t.createdByUserId) : undefined;
      return {
        id: t.id,
        client: { id: t.clientId, displayName: t.client.displayName },
        engagementId: t.engagementId,
        subject: t.subject,
        related: related(t),
        repliesEnabled: t.repliesEnabled,
        startedBy:
          t.createdByUserId && starter
            ? { kind: starter.kind, userId: t.createdByUserId, name: starter.name }
            : null,
        lastMessage: m
          ? {
              direction: m.direction,
              senderName: this.sender(people, m.senderUserId, m.direction).name,
              excerpt: m.body.replace(/\s+/g, ' ').trim().slice(0, EXCERPT),
              createdAt: m.createdAt.toISOString(),
            }
          : null,
        unreadCount: unread.get(t.id) ?? 0,
        automated: automated.has(t.id),
        assignedTo: t.assignedUserId
          ? {
              userId: t.assignedUserId,
              name: people.get(t.assignedUserId)?.name ?? 'Former staff',
            }
          : null,
        mutedByMe: muted.has(t.id),
        archivedAt: t.archivedAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
      };
    });
  }

  private async firmDetail(
    tx: TxClient,
    businessId: string,
    t: ThreadRow,
    viewerId: string,
  ): Promise<MessageThreadDetail> {
    const [thread] = await this.firmThreads(tx, businessId, [t], viewerId);
    const rows = await tx.message.findMany({
      where: { businessId, threadId: t.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: messageSelect,
    });
    const people = await this.people(
      tx,
      businessId,
      rows.map((m) => m.senderUserId),
    );
    return { ...(thread as MessageThread), messages: rows.map((m) => this.toMessage(people, m)) };
  }

  private toMessage(people: People, m: MessageRow): Message {
    // Payroll Review 3 (F05): a message New Message delivered by email or text says so, with
    // that delivery's state; one posted in the portal leaves both out (the screen says Portal).
    const delivery = m.outboundRecipients[0];
    return {
      id: m.id,
      threadId: m.threadId,
      direction: m.direction,
      sender: this.sender(people, m.senderUserId, m.direction),
      body: m.body,
      ...(delivery ? { channel: delivery.channel } : {}),
      ...(delivery && delivery.channel !== 'PORTAL' ? { deliveryStatus: delivery.status } : {}),
      readAt: m.readAt?.toISOString() ?? null,
      attachments: [...m.attachments.map((a) => attachment(a.document)), ...sentFiles(m)],
      createdAt: m.createdAt.toISOString(),
    };
  }

  /** The thread, if its client is in the actor's reach; `forChange` locks it first. */
  private async thread(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    forChange = false,
  ): Promise<ThreadRow> {
    if (forChange) {
      await tx.$queryRaw`
        SELECT 1 FROM message_threads WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
    }
    const row = await tx.messageThread.findFirst({
      where: { businessId, id, clientId: { not: null }, client: this.reach(actor) },
      select: threadSelect,
    });
    if (!row) throw notFound();
    return row;
  }

  private async list(
    businessId: string,
    actor: ClientsActor,
    q: FirmListQuery,
    clientId?: string,
  ): Promise<MessageThreadList> {
    const result = await this.inFirm(businessId, async (tx) => {
      if (clientId) {
        const client = await tx.client.findFirst({
          where: { AND: [{ businessId, id: clientId }, this.reach(actor)] },
          select: { id: true },
        });
        if (!client) throw notFound();
      }
      const rows = await tx.messageThread.findMany({
        where: {
          AND: [
            { businessId, clientId: { not: null }, client: this.reach(actor) },
            clientId ? { clientId } : {},
            q.unread ? { messages: { some: { direction: 'CLIENT_TO_FIRM', readAt: null } } } : {},
            { archivedAt: q.archived ? { not: null } : null },
            await searchWhere(tx, businessId, q.search),
            pageWhere(q.cursor),
          ],
        },
        orderBy: ORDER,
        take: q.limit + 1,
        select: threadSelect,
      });
      return {
        items: await this.firmThreads(tx, businessId, rows.slice(0, q.limit), actor.userId),
        nextCursor: nextCursor(rows, q.limit),
      };
    });
    await this.audit.log(
      'message_threads.listed',
      clientId ? { type: 'client', id: clientId } : { type: 'message_thread' },
      { count: result.items.length },
    );
    return result;
  }

  inbox(businessId: string, actor: ClientsActor, q: FirmListQuery): Promise<MessageThreadList> {
    return this.list(businessId, actor, q);
  }

  listForClient(
    businessId: string,
    actor: ClientsActor,
    clientId: string,
    q: FirmListQuery,
  ): Promise<MessageThreadList> {
    return this.list(businessId, actor, q, clientId);
  }

  async get(businessId: string, actor: ClientsActor, id: string): Promise<MessageThreadDetail> {
    const detail = await this.inFirm(businessId, async (tx) =>
      this.firmDetail(tx, businessId, await this.thread(tx, businessId, actor, id), actor.userId),
    );
    await this.audit.log('message_thread.viewed', { type: 'message_thread', id });
    return detail;
  }

  /**
   * A new thread with its first message. `emailNotice: false` (New Message's Email channel, which
   * emails its own notice to the client's address) keeps the bell item and skips this email.
   */
  async create(
    businessId: string,
    actor: ClientsActor,
    clientId: string,
    body: CreateBody,
    options: { emailNotice?: boolean; assignedUserId?: string | null } = {},
  ): Promise<MessageThreadDetail> {
    let choices: MessageEmailChoices | undefined;
    const detail = await this.inFirm(businessId, async (tx) => {
      await tx.$queryRaw`
        SELECT 1 FROM clients WHERE business_id = ${businessId}::uuid AND id = ${clientId}::uuid
        FOR SHARE`;
      const client = await tx.client.findFirst({
        where: { AND: [{ businessId, id: clientId }, this.reach(actor)] },
        select: { archivedAt: true },
      });
      if (!client) throw notFound();
      if (client.archivedAt) throw conflict('CLIENT_ARCHIVED', 'Restore the client first');
      if (body.engagementId) {
        const engagement = await tx.engagement.findFirst({
          where: { businessId, clientId, id: body.engagementId },
          select: { id: true },
        });
        if (!engagement) throw notFound();
      }
      // Templates Review 3: checked before anything is made.
      if (body.messageTemplateId)
        await requireUsableTemplate(tx, businessId, actor, body.messageTemplateId);
      // New Message's Email channel sends its own email: no notice.
      choices = await this.emailChoices(
        tx,
        businessId,
        clientId,
        actor.userId,
        body.delivery,
        options.emailNotice === false,
      );
      const thread = await tx.messageThread.create({
        data: {
          businessId,
          clientId,
          engagementId: body.engagementId ?? null,
          subject: body.subject,
          entityType: body.related?.type ?? null,
          entityId: body.related?.id ?? null,
          repliesEnabled: body.repliesEnabled ?? true,
          createdByUserId: actor.userId,
          assignedUserId: options.assignedUserId ?? null,
        },
        select: { id: true },
      });
      const message = await tx.message.create({
        data: {
          businessId,
          threadId: thread.id,
          senderUserId: actor.userId,
          direction: 'FIRM_TO_CLIENT',
          body: body.body,
          ...choices,
        },
        select: { id: true },
      });
      await this.audit.logIn(
        tx,
        'message_thread.created',
        { type: 'message_thread', id: thread.id },
        {
          clientId,
          messageId: message.id,
        },
      );
      if (body.messageTemplateId) {
        await recordTemplateUse(
          tx,
          {
            businessId,
            templateId: body.messageTemplateId,
            purpose: 'MESSAGE',
            entityType: 'message_thread',
            entityId: thread.id,
            usedByUserId: actor.userId,
          },
          this.audit,
        );
      }
      const made = await this.firmDetail(
        tx,
        businessId,
        await this.thread(tx, businessId, actor, thread.id),
        actor.userId,
      );
      // Clients Review 2 (N8-05): Add to Client Timeline, one entry on the client's Activity (the
      // subject, who and when), never the message. It also counts as the client's Last Activity.
      if (body.addToTimeline) {
        const by = made.messages[0]?.sender.name;
        await tx.clientTimelineEntry.create({
          data: {
            businessId,
            clientId,
            kind: 'MESSAGE',
            sourceType: 'message_thread',
            sourceId: thread.id,
            title: body.subject.trim().slice(0, 200),
            summary: `Sent through the client portal${by ? ` by ${by}` : ''}`.slice(0, 500),
            occurredAt: new Date(),
            createdByUserId: actor.userId,
          },
        });
      }
      return made;
    });
    await this.notify(
      businessId,
      detail.id,
      detail.messages[0]?.id,
      actor.userId,
      'client',
      choices?.emailNotice ?? false,
    );
    return detail;
  }

  async send(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: string | undefined,
    documentIds: readonly string[] = [],
    delivery?: z.output<typeof MessageDelivery>,
    messageTemplateId?: string,
  ): Promise<Message> {
    const sent = await this.inFirm(businessId, async (tx) => {
      const t = await this.thread(tx, businessId, actor, id);
      if (messageTemplateId) await requireUsableTemplate(tx, businessId, actor, messageTemplateId);
      // M22: files with no text: the message says what was sent (the schema needs one of them).
      const text = body ?? (await this.filesLine(tx, businessId, t.clientId, documentIds));
      // A client's thread always has its client (a lead's is another route).
      const choices = t.clientId
        ? await this.emailChoices(tx, businessId, t.clientId, actor.userId, delivery)
        : {
            emailNotice: false,
            emailIncludesBody: false,
            emailIncludesDocuments: false,
            emailAttachesDocuments: false,
          };
      // The same lock as a client reply: two messages on one thread queue, so only the first of
      // an unread run is emailed.
      await this.lockThread(tx, businessId, t.id);
      const email = await this.firstUnread(tx, businessId, t.id, 'FIRM_TO_CLIENT');
      const row = await tx.message.create({
        data: {
          businessId,
          threadId: t.id,
          senderUserId: actor.userId,
          direction: 'FIRM_TO_CLIENT',
          body: text,
          ...choices,
        },
        select: { id: true },
      });
      const attached = await this.attach(tx, businessId, t.clientId, row.id, documentIds);
      // Review 3 F05: PDFs going out locked need this send's password (never stored).
      const pdfs =
        choices.emailAttachesDocuments && attached.length
          ? await tx.document.count({
              where: { businessId, id: { in: attached }, contentType: 'application/pdf' },
            })
          : 0;
      if (pdfs > 0 && !delivery?.documentPassword) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'Enter the password that will lock the PDFs',
          path: 'delivery.documentPassword',
        });
      }
      await this.audit.logIn(
        tx,
        'message.sent',
        { type: 'message', id: row.id },
        {
          threadId: t.id,
          clientId: t.clientId,
          ...(attached.length ? { documentIds: attached } : {}),
        },
      );
      if (messageTemplateId) {
        await recordTemplateUse(
          tx,
          {
            businessId,
            templateId: messageTemplateId,
            purpose: 'MESSAGE',
            entityType: 'message_thread',
            entityId: t.id,
            usedByUserId: actor.userId,
          },
          this.audit,
        );
      }
      const sent = await tx.message.findUniqueOrThrow({
        where: { id: row.id },
        select: messageSelect,
      });
      return {
        threadId: t.id,
        // Review 3 F05: protected PDFs are emailed even inside an unread run; they were chosen
        // for this message.
        email: (email || pdfs > 0) && choices.emailNotice,
        protectedPdfs: pdfs > 0,
        message: this.toMessage(await this.people(tx, businessId, [actor.userId]), sent),
      };
    });
    await this.notify(
      businessId,
      sent.threadId,
      sent.message.id,
      actor.userId,
      'client',
      sent.email,
      sent.protectedPdfs ? delivery?.documentPassword : undefined,
    );
    return sent.message;
  }

  /**
   * M22: "Sent 2 files: a.pdf and b.pdf" for a message of files only. A file that isn't the
   * client's is left out here; attaching it is refused in the same transaction (404).
   */
  private async filesLine(
    tx: TxClient,
    businessId: string,
    clientId: string | null,
    documentIds: readonly string[],
  ): Promise<string> {
    const ids = [...new Set(documentIds.map((d) => d.toLowerCase()))];
    const docs = clientId
      ? await tx.document.findMany({
          where: { businessId, clientId, id: { in: ids } },
          select: { fileName: true },
        })
      : [];
    return filesOnlyBody(docs.length ? docs.map((d) => d.fileName) : ids.map(() => 'a file'));
  }

  /**
   * MSG-F12: files on the firm's reply are the thread client's own documents that the client can
   * see (shared, or their uploads; never internal, trashed or archived), within the firm's
   * Messages Settings. A file still being scanned may go (the client opens it once it passes, as
   * in My Documents); a blocked one may not. Another client's or firm's document is 404.
   * R11: a client login attaches only what My Documents shows it (`client`): the firm's shared
   * files and the household's uploads for PRIMARY and SPOUSE, an AUTHORIZED login its own uploads;
   * anything else is 404, as if it were not there.
   */
  private async attach(
    tx: TxClient,
    businessId: string,
    clientId: string | null,
    messageId: string,
    documentIds: readonly string[],
    client?: { userId: string; household: boolean },
  ): Promise<string[]> {
    if (documentIds.length === 0) return [];
    // A lead's thread has no documents to open.
    if (!clientId)
      throw badRequest(
        'ATTACHMENT_NEEDS_CLIENT',
        "Files go from a client's documents; a lead has none",
      );
    const ids = [...new Set(documentIds.map((d) => d.toLowerCase()))];
    const [docs, settings] = await Promise.all([
      tx.document.findMany({
        where: { businessId, clientId, id: { in: ids }, trashedAt: null, archivedAt: null },
        select: {
          id: true,
          direction: true,
          fileName: true,
          sizeBytes: true,
          scanStatus: true,
          uploadedByUserId: true,
        },
      }),
      tx.messageSettings.findUnique({
        where: { businessId },
        select: { attachmentMaxMb: true, allowedAttachmentTypes: true },
      }),
    ]);
    const types: readonly string[] =
      settings?.allowedAttachmentTypes ?? MESSAGE_SETTINGS_DEFAULTS.allowedAttachmentTypes;
    const maxMb = settings?.attachmentMaxMb ?? MESSAGE_SETTINGS_DEFAULTS.attachmentMaxMb;
    const byId = new Map(docs.map((d) => [d.id, d]));
    for (const id of ids) {
      const d = byId.get(id);
      if (!d) throw notFound();
      if (
        client &&
        !(d.direction === 'FIRM_TO_CLIENT'
          ? client.household
          : d.direction === 'CLIENT_TO_FIRM' &&
            (client.household || d.uploadedByUserId === client.userId))
      )
        throw notFound();
      if (d.direction === 'INTERNAL')
        throw conflict(
          'ATTACHMENT_NOT_SHARED',
          `${d.fileName} is internal: share it with the client in Documents first`,
        );
      if (d.scanStatus === 'INFECTED' || d.scanStatus === 'FAILED')
        throw conflict('FILE_BLOCKED', `${d.fileName} failed its security check`);
      const ext = d.fileName.toLowerCase().split('.').pop() ?? '';
      if (!types.includes(ext))
        throw badRequest('ATTACHMENT_TYPE', `Messages Settings don't allow .${ext} files`);
      if (d.sizeBytes > maxMb * MB)
        throw badRequest('ATTACHMENT_TOO_LARGE', `${d.fileName} is over ${maxMb} MB`);
    }
    await tx.messageAttachment.createMany({
      data: ids.map((documentId) => ({ businessId, messageId, documentId })),
    });
    return ids;
  }

  async setReplies(
    businessId: string,
    actor: ClientsActor,
    id: string,
    repliesEnabled: boolean,
  ): Promise<MessageThread> {
    return this.inFirm(businessId, async (tx) => {
      const t = await this.thread(tx, businessId, actor, id, true);
      if (t.repliesEnabled !== repliesEnabled) {
        await tx.messageThread.update({ where: { id: t.id }, data: { repliesEnabled } });
        await this.audit.logIn(
          tx,
          repliesEnabled ? 'message_thread.replies_opened' : 'message_thread.replies_closed',
          { type: 'message_thread', id: t.id },
          { clientId: t.clientId },
        );
      }
      const [thread] = await this.firmThreads(
        tx,
        businessId,
        [{ ...t, repliesEnabled }],
        actor.userId,
      );
      return thread as MessageThread;
    });
  }

  async markRead(businessId: string, actor: ClientsActor, id: string): Promise<MessageThread> {
    return this.inFirm(businessId, async (tx) => {
      const t = await this.thread(tx, businessId, actor, id);
      await this.markSide(tx, businessId, t.id, 'firm', true);
      return (await this.firmThreads(tx, businessId, [t], actor.userId))[0] as MessageThread;
    });
  }

  async markUnread(businessId: string, actor: ClientsActor, id: string): Promise<MessageThread> {
    return this.inFirm(businessId, async (tx) => {
      const t = await this.thread(tx, businessId, actor, id);
      await this.markSide(tx, businessId, t.id, 'firm', false);
      return (await this.firmThreads(tx, businessId, [t], actor.userId))[0] as MessageThread;
    });
  }

  /**
   * MSG-F22: who owns the conversation (null: unassigned), by New Message's Assign Staff rule
   * (MSG-F16): an active Owner or Admin, or a Staff member assigned to the thread's client. The
   * client's own assigned staff member never changes here.
   */
  async assign(
    businessId: string,
    actor: ClientsActor,
    id: string,
    userId: string | null,
  ): Promise<MessageThread> {
    return this.inFirm(businessId, async (tx) => {
      const t = await this.thread(tx, businessId, actor, id, true);
      if (userId) {
        const member = await tx.membership.findFirst({
          where: { businessId, userId, status: 'ACTIVE' },
          select: { role: true },
        });
        if (!member) throw notFound();
        if (legacyFirmRole(member.role) === 'STAFF') {
          const theirs = await tx.client.count({
            where: { businessId, id: t.clientId as string, assignedUserId: userId },
          });
          if (!theirs)
            throw new BadRequestException({
              code: 'ASSIGNEE_CANNOT_REACH',
              message: 'This staff member does not work with this client',
            });
        }
      }
      if (t.assignedUserId !== userId) {
        await tx.messageThread.update({ where: { id: t.id }, data: { assignedUserId: userId } });
        await this.audit.logIn(
          tx,
          userId ? 'message_thread.assigned' : 'message_thread.unassigned',
          { type: 'message_thread', id: t.id },
          { clientId: t.clientId, assignedUserId: userId, previousUserId: t.assignedUserId },
        );
      }
      const [thread] = await this.firmThreads(
        tx,
        businessId,
        [{ ...t, assignedUserId: userId }],
        actor.userId,
      );
      return thread as MessageThread;
    });
  }

  /**
   * MSG-F22: Mute stops the caller's own internal alerts for the conversation (the bell and email
   * notices to staff); the client's messages still arrive and the thread stays in the inbox.
   */
  async setMuted(
    businessId: string,
    actor: ClientsActor,
    id: string,
    muted: boolean,
  ): Promise<MessageThread> {
    return this.inFirm(businessId, async (tx) => {
      const t = await this.thread(tx, businessId, actor, id);
      const where = { businessId, threadId: t.id, userId: actor.userId };
      const had = await tx.messageThreadMute.findFirst({ where, select: { id: true } });
      if (muted && !had) {
        await tx.messageThreadMute.create({ data: where, select: { id: true } });
      } else if (!muted && had) {
        await tx.messageThreadMute.deleteMany({ where });
      }
      if (muted !== !!had) {
        await this.audit.logIn(
          tx,
          muted ? 'message_thread.muted' : 'message_thread.unmuted',
          { type: 'message_thread', id: t.id },
          { clientId: t.clientId },
        );
      }
      return (await this.firmThreads(tx, businessId, [t], actor.userId))[0] as MessageThread;
    });
  }

  /**
   * MSG-F22: Archive takes the conversation out of the active inbox, its whole history kept;
   * Restore brings it back. A client's new message brings an archived one back too.
   */
  async setArchived(
    businessId: string,
    actor: ClientsActor,
    id: string,
    archived: boolean,
  ): Promise<MessageThread> {
    return this.inFirm(businessId, async (tx) => {
      const t = await this.thread(tx, businessId, actor, id, true);
      let archivedAt = t.archivedAt;
      if ((t.archivedAt !== null) !== archived) {
        archivedAt = archived ? new Date() : null;
        await tx.messageThread.update({ where: { id: t.id }, data: { archivedAt } });
        await this.audit.logIn(
          tx,
          archived ? 'message_thread.archived' : 'message_thread.restored',
          { type: 'message_thread', id: t.id },
          { clientId: t.clientId },
        );
      }
      const [thread] = await this.firmThreads(tx, businessId, [{ ...t, archivedAt }], actor.userId);
      return thread as MessageThread;
    });
  }

  async firmUnreadCount(businessId: string, actor: ClientsActor): Promise<FirmUnreadCount> {
    const rows = await this.inFirm(
      businessId,
      (tx) =>
        tx.$queryRaw<{ client_id: string; count: bigint }[]>`
        SELECT t.client_id, count(*) AS count
        FROM messages m
        JOIN message_threads t ON t.business_id = m.business_id AND t.id = m.thread_id
        JOIN clients c ON c.business_id = t.business_id AND c.id = t.client_id
        WHERE m.business_id = ${businessId}::uuid
          AND m.direction = 'CLIENT_TO_FIRM' AND m.read_at IS NULL
          AND (${actor.role !== 'STAFF'} OR c.assigned_user_id = ${actor.userId}::uuid)
        GROUP BY t.client_id
        ORDER BY t.client_id`,
    );
    const byClient = rows.map((r) => ({ clientId: r.client_id, count: Number(r.count) }));
    return { total: byClient.reduce((sum, r) => sum + r.count, 0), byClient };
  }

  /** Read: every unread message to `side`. Unread: the latest message to `side` again. */
  private async markSide(
    tx: TxClient,
    businessId: string,
    threadId: string,
    side: 'firm' | 'client',
    read: boolean,
  ): Promise<void> {
    // The same lock as a new message: a read can't commit between a send's flood check and its
    // insert, which would leave the new message unread with no email.
    await this.lockThread(tx, businessId, threadId);
    const direction = inbound(side);
    if (read) {
      await tx.message.updateMany({
        where: { businessId, threadId, direction, readAt: null },
        data: { readAt: new Date() },
      });
      return;
    }
    const last = await tx.message.findFirst({
      where: { businessId, threadId, direction },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    if (!last) throw nothingToMark();
    await tx.message.update({ where: { id: last.id }, data: { readAt: null } });
  }

  // ----- Portal side -----

  /** The session's login and client (never from the URL). */
  private async me(tx: TxClient, businessId: string, clientAccountId: string) {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId },
      select: { userId: true, clientId: true, status: true, portalRole: true },
    });
    if (!account?.clientId) throw notFound();
    return {
      userId: account.userId,
      clientId: account.clientId,
      active: account.status === 'ACTIVE',
      /** PRIMARY and SPOUSE see the household's files; AUTHORIZED only its own uploads. */
      household: account.portalRole === 'PRIMARY' || account.portalRole === 'SPOUSE',
    };
  }

  private mineFrom(
    people: People,
    me: string,
    userId: string | null,
  ): { from: MyMessageFrom; senderName: string | null } {
    if (userId === me) return { from: 'ME', senderName: null };
    const p = userId ? people.get(userId) : undefined;
    return p?.kind === 'CLIENT'
      ? { from: 'HOUSEHOLD', senderName: p.name }
      : { from: 'FIRM', senderName: null };
  }

  private async myThreads(
    tx: TxClient,
    businessId: string,
    me: string,
    rows: ThreadRow[],
  ): Promise<MyMessageThread[]> {
    const unread = await this.unreadByThread(
      tx,
      businessId,
      rows.map((t) => t.id),
      'client',
    );
    const people = await this.people(
      tx,
      businessId,
      rows.flatMap((t) => (t.createdByUserId ? [t.createdByUserId] : [])),
    );
    return rows.map((t) => ({
      id: t.id,
      subject: t.subject,
      ...this.mineFrom(people, me, t.createdByUserId),
      related: related(t),
      repliesEnabled: t.repliesEnabled,
      unreadCount: unread.get(t.id) ?? 0,
      lastMessageAt: (t.lastMessageAt ?? t.createdAt).toISOString(),
      createdAt: t.createdAt.toISOString(),
    }));
  }

  private async myDetail(
    tx: TxClient,
    businessId: string,
    me: string,
    t: ThreadRow,
    household: boolean,
  ): Promise<MyMessageThreadDetail> {
    const [thread] = await this.myThreads(tx, businessId, me, [t]);
    const rows = await tx.message.findMany({
      where: { businessId, threadId: t.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: messageSelect,
    });
    const people = await this.people(
      tx,
      businessId,
      rows.map((m) => m.senderUserId),
    );
    return {
      ...(thread as MyMessageThread),
      messages: rows.map((m) => this.toMine(people, me, m, household)),
    };
  }

  private toMine(people: People, me: string, m: MessageRow, household: boolean): MyMessage {
    const from =
      m.direction === 'FIRM_TO_CLIENT'
        ? { from: 'FIRM' as const, senderName: null }
        : this.mineFrom(people, me, m.senderUserId);
    return {
      id: m.id,
      ...from,
      body: m.body,
      unread: m.direction === 'FIRM_TO_CLIENT' && m.readAt === null,
      // My Documents' rule (storage/my-documents.service.ts `visible`): the firm's shared files and
      // the household's uploads for PRIMARY and SPOUSE; an AUTHORIZED login only its own uploads.
      // New Message's files are the firm's: PRIMARY and SPOUSE only (MSG-F12).
      attachments: [
        ...m.attachments
          .map((a) => a.document)
          // CP-PT-03: never a file the firm trashed, archived or replaced (LIVE_DOCUMENT).
          .filter(isLiveDocument)
          .filter((d) =>
            d.direction === 'FIRM_TO_CLIENT'
              ? household
              : d.direction === 'CLIENT_TO_FIRM' && (household || d.uploadedByUserId === me),
          )
          .map(attachment),
        ...(household ? sentFiles(m) : []),
      ],
      createdAt: m.createdAt.toISOString(),
    };
  }

  private async myThread(tx: TxClient, businessId: string, clientId: string, id: string) {
    const row = await tx.messageThread.findFirst({
      where: { businessId, clientId, id },
      select: threadSelect,
    });
    if (!row) throw notFound();
    return row;
  }

  async myList(
    businessId: string,
    clientAccountId: string,
    q: MyListQuery,
  ): Promise<MyMessageThreadList> {
    const { clientId, result } = await this.inFirm(businessId, async (tx) => {
      const me = await this.me(tx, businessId, clientAccountId);
      // Client Portal Review 3 R11 (lead, Dec 11): by who sent any message in the thread, not who
      // started it, so a thread can be in both: "Messages I Sent" has one from this login, and
      // "Messages from {firm}" one from the firm.
      const filter: Prisma.MessageThreadWhereInput =
        q.filter === 'sent'
          ? { messages: { some: { senderUserId: me.userId, direction: 'CLIENT_TO_FIRM' } } }
          : q.filter === 'from-firm'
            ? { messages: { some: { direction: 'FIRM_TO_CLIENT' } } }
            : {};
      const rows = await tx.messageThread.findMany({
        where: {
          AND: [
            { businessId, clientId: me.clientId },
            filter,
            textWhere(q.search),
            pageWhere(q.cursor),
          ],
        },
        orderBy: ORDER,
        take: q.limit + 1,
        select: threadSelect,
      });
      return {
        clientId: me.clientId,
        result: {
          items: await this.myThreads(tx, businessId, me.userId, rows.slice(0, q.limit)),
          nextCursor: nextCursor(rows, q.limit),
        },
      };
    });
    await this.audit.log(
      'portal.message_threads_listed',
      { type: 'client', id: clientId },
      { count: result.items.length },
    );
    return result;
  }

  async myGet(
    businessId: string,
    clientAccountId: string,
    id: string,
  ): Promise<MyMessageThreadDetail> {
    const detail = await this.inFirm(businessId, async (tx) => {
      const me = await this.me(tx, businessId, clientAccountId);
      return this.myDetail(
        tx,
        businessId,
        me.userId,
        await this.myThread(tx, businessId, me.clientId, id),
        me.household,
      );
    });
    await this.audit.log('portal.message_thread_viewed', { type: 'message_thread', id });
    return detail;
  }

  async myCreate(
    businessId: string,
    clientAccountId: string,
    body: MyCreateBody,
  ): Promise<MyMessageThreadDetail> {
    const { detail, userId } = await this.inFirm(businessId, async (tx) => {
      const me = await this.writer(tx, businessId, clientAccountId);
      const thread = await tx.messageThread.create({
        data: {
          businessId,
          clientId: me.clientId,
          subject: body.subject,
          createdByUserId: me.userId,
        },
        select: { id: true },
      });
      const message = await tx.message.create({
        data: {
          businessId,
          threadId: thread.id,
          senderUserId: me.userId,
          direction: 'CLIENT_TO_FIRM',
          body: body.body,
        },
        select: { id: true },
      });
      // R11: the client's secure files, by the same rules as the firm's (their own documents).
      const attached = await this.attach(
        tx,
        businessId,
        me.clientId,
        message.id,
        body.documentIds ?? [],
        { userId: me.userId, household: me.household },
      );
      await this.audit.logIn(
        tx,
        'message_thread.created',
        { type: 'message_thread', id: thread.id },
        {
          clientId: me.clientId,
          messageId: message.id,
          ...(attached.length ? { documentIds: attached } : {}),
        },
      );
      return {
        userId: me.userId,
        detail: await this.myDetail(
          tx,
          businessId,
          me.userId,
          await this.myThread(tx, businessId, me.clientId, thread.id),
          me.household,
        ),
      };
    });
    await this.notify(businessId, detail.id, detail.messages[0]?.id, userId, 'staff', true);
    return detail;
  }

  async myReply(
    businessId: string,
    clientAccountId: string,
    id: string,
    body: string,
    documentIds: readonly string[] = [],
  ): Promise<MyMessage> {
    let sent: { message: MyMessage; userId: string; threadId: string; email: boolean };
    try {
      sent = await this.inFirm(businessId, async (tx) => {
        const me = await this.writer(tx, businessId, clientAccountId);
        await this.lockThread(tx, businessId, id);
        const t = await this.myThread(tx, businessId, me.clientId, id);
        if (!t.repliesEnabled) throw repliesClosed();
        const email = await this.firstUnread(tx, businessId, t.id, 'CLIENT_TO_FIRM');
        const created = await tx.message.create({
          data: {
            businessId,
            threadId: t.id,
            senderUserId: me.userId,
            direction: 'CLIENT_TO_FIRM',
            body,
          },
          select: { id: true },
        });
        // R11: the client's secure files, by the same rules as the firm's (their own documents).
        const attached = await this.attach(tx, businessId, me.clientId, created.id, documentIds, {
          userId: me.userId,
          household: me.household,
        });
        const row = await tx.message.findUniqueOrThrow({
          where: { id: created.id },
          select: messageSelect,
        });
        await this.audit.logIn(
          tx,
          'message.sent',
          { type: 'message', id: row.id },
          {
            threadId: t.id,
            clientId: me.clientId,
            ...(attached.length ? { documentIds: attached } : {}),
          },
        );
        // MSG-F22: the client wrote again, so an archived conversation is back in the inbox.
        if (t.archivedAt) {
          await tx.messageThread.update({ where: { id: t.id }, data: { archivedAt: null } });
          await this.audit.logIn(
            tx,
            'message_thread.restored',
            { type: 'message_thread', id: t.id },
            { clientId: me.clientId, reason: 'client_message' },
          );
        }
        return {
          message: this.toMine(new Map(), me.userId, row, me.household),
          userId: me.userId,
          threadId: t.id,
          email,
        };
      });
    } catch (error) {
      // The database refuses with 23514 both for closed replies and for a login that is no
      // longer ACTIVE: only the first is REPLIES_CLOSED, so read the thread again to tell.
      if (databaseErrorCode(error) === CHECK_VIOLATION) {
        const thread = await this.database.forBusiness(businessId).messageThread.findFirst({
          where: { businessId, id },
          select: { repliesEnabled: true },
        });
        if (thread && !thread.repliesEnabled) throw repliesClosed();
      }
      throw error;
    }
    await this.notify(businessId, sent.threadId, sent.message.id, sent.userId, 'staff', sent.email);
    return sent.message;
  }

  /**
   * Locks the thread row for a new message. FOR NO KEY UPDATE: the firm can't close replies
   * between a client's check and the insert, and two messages queue instead of deadlocking on the
   * thread row the insert's trigger updates (two FOR SHARE locks would both wait on each other).
   */
  private async lockThread(tx: TxClient, businessId: string, id: string): Promise<void> {
    await tx.$queryRaw`
      SELECT 1 FROM message_threads WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
      FOR NO KEY UPDATE`;
  }

  /**
   * Whether a new message in this direction starts an unread run (the flood rule: one email per
   * run). Read under the thread lock, before the insert, so two messages at once can't both see
   * an empty run.
   */
  private async firstUnread(
    tx: TxClient,
    businessId: string,
    threadId: string,
    direction: 'FIRM_TO_CLIENT' | 'CLIENT_TO_FIRM',
  ): Promise<boolean> {
    // Review 2 (Messaging): a message sent without the email does not start the run.
    const unread = await tx.message.count({
      where: {
        businessId,
        threadId,
        direction,
        readAt: null,
        OR: [{ emailNotice: null }, { emailNotice: true }],
      },
    });
    return unread === 0;
  }

  /** Review 2 (Messaging): the firm's defaults for the client's new-message email. */
  private async firmEmailChoices(tx: TxClient, businessId: string): Promise<MessageEmailChoices> {
    const s = await tx.messageSettings.findUnique({
      where: { businessId },
      select: {
        clientEmailNotice: true,
        clientEmailIncludesBody: true,
        clientEmailIncludesDocuments: true,
        clientEmailAttachesDocuments: true,
      },
    });
    const d = MESSAGE_SETTINGS_DEFAULTS;
    const documents = s?.clientEmailIncludesDocuments ?? d.clientEmailIncludesDocuments;
    return {
      // TR-4 (her Review Two): always sent.
      emailNotice: true,
      emailIncludesBody: s?.clientEmailIncludesBody ?? d.clientEmailIncludesBody,
      emailIncludesDocuments: documents,
      emailAttachesDocuments:
        documents && (s?.clientEmailAttachesDocuments ?? d.clientEmailAttachesDocuments),
    };
  }

  /**
   * Review 2 (Messaging): a firm message's email choices, the send's, else the client's saved
   * preference, else the firm's default; never the text when the platform switch is off.
   * `saveForClient` keeps them as the client's preference, audited in the same transaction.
   * `noEmail`: New Message's Email channel, which sends its own email.
   */
  private async emailChoices(
    tx: TxClient,
    businessId: string,
    clientId: string,
    userId: string,
    delivery: z.output<typeof MessageDelivery> | undefined,
    noEmail = false,
  ): Promise<MessageEmailChoices> {
    if (noEmail) {
      return {
        emailNotice: false,
        emailIncludesBody: false,
        emailIncludesDocuments: false,
        emailAttachesDocuments: false,
      };
    }
    const firm = await this.firmEmailChoices(tx, businessId);
    const saved = await tx.clientMessagePreference.findUnique({
      where: { businessId_clientId: { businessId, clientId } },
      select: {
        emailIncludesBody: true,
        emailIncludesDocuments: true,
        emailAttachesDocuments: true,
      },
    });
    // Review 3 F05: the password locks this send's PDFs only; it is never part of the choices.
    const { saveForClient, documentPassword: _password, ...send } = delivery ?? {};
    const resolved = resolveEmailChoices(firm, saved, send);
    if (!this.notices.bodyAllowed) resolved.emailIncludesBody = false;
    if (saveForClient) {
      await tx.clientMessagePreference.upsert({
        where: { businessId_clientId: { businessId, clientId } },
        create: {
          businessId,
          clientId,
          emailIncludesBody: resolved.emailIncludesBody,
          emailIncludesDocuments: resolved.emailIncludesDocuments,
          emailAttachesDocuments: resolved.emailAttachesDocuments,
          updatedByUserId: userId,
        },
        update: {
          emailNotice: null,
          emailIncludesBody: resolved.emailIncludesBody,
          emailIncludesDocuments: resolved.emailIncludesDocuments,
          emailAttachesDocuments: resolved.emailAttachesDocuments,
          updatedByUserId: userId,
        },
      });
      await this.audit.logIn(
        tx,
        'client.message_preference_saved',
        { type: 'client', id: clientId },
        {
          emailIncludesBody: resolved.emailIncludesBody,
          emailIncludesDocuments: resolved.emailIncludesDocuments,
          emailAttachesDocuments: resolved.emailAttachesDocuments,
          from: 'composer',
        },
      );
    }
    return resolved;
  }

  /** Review 2 (Messaging): the firm's defaults, the client's saved choices and the result. */
  private async preferenceView(
    tx: TxClient,
    businessId: string,
    clientId: string,
  ): Promise<ClientMessagePreference> {
    const firm = await this.firmEmailChoices(tx, businessId);
    const saved = await tx.clientMessagePreference.findUnique({
      where: { businessId_clientId: { businessId, clientId } },
      select: {
        emailIncludesBody: true,
        emailIncludesDocuments: true,
        emailAttachesDocuments: true,
        updatedAt: true,
        updatedByUserId: true,
      },
    });
    const effective = resolveEmailChoices(firm, saved);
    if (!this.notices.bodyAllowed) effective.emailIncludesBody = false;
    const limits = await tx.messageSettings.findUnique({
      where: { businessId },
      select: { attachmentMaxMb: true },
    });
    const people = saved ? await this.people(tx, businessId, [saved.updatedByUserId]) : null;
    const by = saved ? people?.get(saved.updatedByUserId) : undefined;
    return {
      firm,
      saved: saved
        ? {
            emailIncludesBody: saved.emailIncludesBody,
            emailIncludesDocuments: saved.emailIncludesDocuments,
            emailAttachesDocuments: saved.emailAttachesDocuments,
            updatedAt: saved.updatedAt.toISOString(),
            updatedBy: by ? { userId: saved.updatedByUserId, name: by.name } : null,
          }
        : null,
      effective,
      bodyAllowed: this.notices.bodyAllowed,
      attachmentMaxMb: limits?.attachmentMaxMb ?? MESSAGE_SETTINGS_DEFAULTS.attachmentMaxMb,
    };
  }

  /** The client must be one this member reaches (404 otherwise), under a share lock. */
  private async reachClient(tx: TxClient, businessId: string, actor: ClientsActor, id: string) {
    const client = await tx.client.findFirst({
      where: { AND: [{ businessId, id }, this.reach(actor)] },
      select: { id: true },
    });
    if (!client) throw notFound();
  }

  /** GET /business/clients/{id}/message-preference (Review 2, Messaging). */
  preference(
    businessId: string,
    actor: ClientsActor,
    clientId: string,
  ): Promise<ClientMessagePreference> {
    return this.inFirm(businessId, async (tx) => {
      await this.reachClient(tx, businessId, actor, clientId);
      return this.preferenceView(tx, businessId, clientId);
    });
  }

  /**
   * PUT /business/clients/{id}/message-preference: null keeps the firm's default; all null
   * removes the saved preference. Audited with the values (never a message). Review 3 F05: the
   * protected PDFs only with the links (the request refuses otherwise).
   */
  setPreference(
    businessId: string,
    actor: ClientsActor,
    clientId: string,
    body: z.output<typeof SetClientMessagePreferenceRequest>,
  ): Promise<ClientMessagePreference> {
    return this.inFirm(businessId, async (tx) => {
      await this.reachClient(tx, businessId, actor, clientId);
      const where = { businessId_clientId: { businessId, clientId } };
      if (
        body.emailIncludesBody === null &&
        body.emailIncludesDocuments === null &&
        body.emailAttachesDocuments === null
      ) {
        await tx.clientMessagePreference.deleteMany({ where: { businessId, clientId } });
      } else {
        // TR-4: the email is always sent; an older "no email" choice is cleared with this save.
        await tx.clientMessagePreference.upsert({
          where,
          create: { businessId, clientId, ...body, updatedByUserId: actor.userId },
          update: { ...body, emailNotice: null, updatedByUserId: actor.userId },
        });
      }
      await this.audit.logIn(
        tx,
        'client.message_preference_saved',
        { type: 'client', id: clientId },
        { ...body, from: 'preference' },
      );
      return this.preferenceView(tx, businessId, clientId);
    });
  }

  /** The new message's notices, after it committed; they never fail the request. */
  private async notify(
    businessId: string,
    threadId: string,
    messageId: string | undefined,
    senderUserId: string,
    toSide: 'client' | 'staff',
    email: boolean,
    documentPassword?: string,
  ): Promise<void> {
    if (!messageId) return;
    await this.notices.sent({
      businessId,
      threadId,
      messageId,
      senderUserId,
      toSide,
      email,
      ...(documentPassword ? { documentPassword } : {}),
    });
  }

  async myMark(
    businessId: string,
    clientAccountId: string,
    id: string,
    read: boolean,
  ): Promise<MyMessageThread> {
    return this.inFirm(businessId, async (tx) => {
      const me = await this.me(tx, businessId, clientAccountId);
      const t = await this.myThread(tx, businessId, me.clientId, id);
      await this.markSide(tx, businessId, t.id, 'client', read);
      return (await this.myThreads(tx, businessId, me.userId, [t]))[0] as MyMessageThread;
    });
  }

  async myUnreadCount(businessId: string, clientAccountId: string): Promise<UnreadCount> {
    return this.inFirm(businessId, async (tx) => {
      const me = await this.me(tx, businessId, clientAccountId);
      const count = await tx.message.count({
        where: {
          businessId,
          direction: 'FIRM_TO_CLIENT',
          readAt: null,
          thread: { clientId: me.clientId },
        },
      });
      return { count };
    });
  }

  /** Only an ACTIVE login writes (the database agrees); a pending one reads nothing anyway. */
  private async writer(tx: TxClient, businessId: string, clientAccountId: string) {
    const me = await this.me(tx, businessId, clientAccountId);
    if (!me.active) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'This action is not permitted' });
    }
    return me;
  }
}
