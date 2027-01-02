import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  type CheckOutboundRequest,
  filesOnlyBody,
  type ListOutboundQuery,
  type OutboundAssigneeList,
  type OutboundCheck,
  type OutboundExclusion,
  type OutboundMessage,
  type OutboundMessageList,
  type OutboundRecipient,
  type OutboundRelated,
  type OutboundRelatedOptions,
  type OutboundReview,
  type OutboundSendResult,
  type SaveOutboundRequest,
  type ScheduleOutboundRequest,
  type UpdateOutboundRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { AuditService } from '../audit/audit.service.js';
import { firmFooter, withFirmFooterText } from '../templates/firm-footer.js';
import { recordTemplateUse } from '../templates/template-use.js';
import type { ClientsActor } from '../clients/clients.service.js';
import { legacyFirmRole } from '../common/request-context.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { reach as leadReach, toE164, visibleLead } from '../leads/pipeline.shared.js';
import { type NotifyConfig, smsReady } from '../notify/config.js';
import { NOTIFY_CONFIG } from '../notify/notify.module.js';
import { NotifyDeliveryError } from '../notify/notify.service.js';
import { NOTIFY_SERVICE, type NotifyService } from '../notify/notify.types.js';
import { fill } from '../templates/merge-fields.js';
import { visibleTo } from '../templates/templates.common.js';
import { TemplateRenderService } from '../templates/template-render.service.js';
import { MessagesService } from './messages.service.js';
import { bodyRequired, NO_TEXT, OutboundFilesService } from './outbound-files.service.js';
import { ADDRESS_CHANGED } from '../communications/communications.common.js';

type Channel = OutboundMessage['channel'];
/** M19: a review's per-channel reach. */
type ChannelReach = NonNullable<OutboundReview['channels']>[number];
type Save = z.output<typeof SaveOutboundRequest>;
type Update = z.output<typeof UpdateOutboundRequest>;
type Check = z.output<typeof CheckOutboundRequest>;
type Schedule = z.output<typeof ScheduleOutboundRequest>;
type ListQuery = z.output<typeof ListOutboundQuery>;
/** M25: a document a message can be about: one the client can see, not trashed or archived. */
const CLIENT_SEES = {
  direction: { not: 'INTERNAL' },
  trashedAt: null,
  archivedAt: null,
} as const;

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const conflict = (code: string, message: string) => new ConflictException({ code, message });
const stale = () =>
  conflict('STALE_VERSION', 'This message changed since you opened it. Reload to see it.');
/** A schedule at least this far ahead. */
const LEAD_TIME_MS = 60_000;
/** A message still sending after this, with nobody sent to since, was cut off by a restart. */
const INTERRUPTED_AFTER_MS = 15 * 60_000;
/** MSG-F16: the timeline entry's kind, title (with no subject) and how it went, by channel. */
const TIMELINE_KIND = { PORTAL: 'MESSAGE', EMAIL: 'EMAIL', SMS: 'SMS' } as const;
const CHANNEL_TITLE = { PORTAL: 'Portal message', EMAIL: 'Email', SMS: 'Text message' } as const;
const CHANNEL_HOW = {
  PORTAL: 'through the client portal',
  EMAIL: 'by email',
  SMS: 'by text',
} as const;
/** M19: a refusal of the request's own fields (400 VALIDATION_FAILED), as the contract's. */
const invalid = (path: string, message: string) =>
  new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'The request is not valid',
    details: [{ path, message }],
  });
const linkOn = (base: string, path: string) => `${base.replace(/\/+$/, '')}${path}`;
/** M22: a message of files only says what was sent (the reply's line), its files by name. */
const filesLine = (files: readonly { fileName: string }[]) =>
  filesOnlyBody(files.map((f) => f.fileName));

const messageSelect = {
  id: true,
  kind: true,
  status: true,
  channel: true,
  subject: true,
  body: true,
  templateId: true,
  scheduledFor: true,
  relatedEntityType: true,
  relatedEntityId: true,
  assignedUserId: true,
  assignedTo: { select: { userId: true, user: { select: { name: true } } } },
  addToTimeline: true,
  createdByUserId: true,
  completedAt: true,
  canceledAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { userId: true, role: true, user: { select: { name: true } } } },
  recipients: {
    select: {
      id: true,
      clientId: true,
      leadId: true,
      channel: true,
      status: true,
      exclusion: true,
      message: { select: { threadId: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.OutboundMessageSelect;
type Row = Prisma.OutboundMessageGetPayload<{ select: typeof messageSelect }>;

/** A person and what the channel needs from them, read once. */
interface Person {
  kind: 'CLIENT' | 'LEAD';
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  archived: boolean;
  portal: boolean;
  /** Consent per channel: the newest record's status, when there is one. */
  consent: { EMAIL?: string; SMS?: string };
}

/**
 * New Message (R60, MSG-F09, F10, F14), on R36's outbound_messages (kind DIRECT): drafts,
 * schedules and sends to chosen clients and leads. Every query runs in the firm's scope with
 * `businessId` from TenantGuard; Staff reach only their own clients and leads (404 otherwise) and
 * only their own drafts. A client's message always goes into their portal conversation through
 * MessagesService; Email adds the `message.received` email to the client's address on record,
 * never the text (Rasel, Oct 28). A lead has no portal: Email and SMS carry the text through the
 * Leads templates. Whoever cannot receive is skipped with the reason; a recipient is never sent
 * twice (the database refuses it). The audit log gets ids and counts, never a subject or a text.
 */
@Injectable()
export class OutboundMessagesService {
  private readonly logger = new Logger('OutboundMessages');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(NOTIFY_SERVICE) private readonly notify: NotifyService,
    @Inject(NOTIFY_CONFIG) private readonly notifyConfig: NotifyConfig,
    @Inject(ENV) private readonly env: Env,
    private readonly messages: MessagesService,
    private readonly render: TemplateRenderService,
    private readonly audit: AuditService,
    private readonly files: OutboundFilesService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  private clientReach(actor: ClientsActor): Prisma.ClientWhereInput {
    return actor.role === 'STAFF' ? { assignedUserId: actor.userId } : {};
  }

  private async settings(tx: TxClient, businessId: string) {
    const s = await tx.messageSettings.findUnique({
      where: { businessId },
      select: { portalEnabled: true, emailEnabled: true, smsEnabled: true },
    });
    return {
      portal: s?.portalEnabled ?? true,
      email: s?.emailEnabled ?? true,
      sms: !!s?.smsEnabled,
    };
  }

  private smsReady(): boolean {
    return smsReady(this.notifyConfig.sms);
  }

  /** The people, all within the actor's reach (404 when any is not). */
  private async people(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    clientIds: string[],
    leadIds: string[],
  ): Promise<Person[]> {
    const cids = [...new Set(clientIds)];
    const lids = [...new Set(leadIds)];
    const [clients, leads, accounts, consents] = await Promise.all([
      cids.length
        ? tx.client.findMany({
            where: { AND: [{ businessId, id: { in: cids } }, this.clientReach(actor)] },
            select: { id: true, displayName: true, email: true, phone: true, archivedAt: true },
          })
        : [],
      lids.length
        ? tx.lead.findMany({
            where: {
              AND: [visibleLead(businessId), leadReach(actor), { id: { in: lids } }],
            },
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              archivedAt: true,
            },
          })
        : [],
      cids.length
        ? tx.clientAccount.findMany({
            where: { businessId, clientId: { in: cids }, status: 'ACTIVE' },
            select: { clientId: true },
          })
        : [],
      tx.communicationConsent.findMany({
        where: {
          businessId,
          OR: [{ clientId: { in: cids } }, { leadId: { in: lids } }],
          channel: { in: ['EMAIL', 'SMS'] },
        },
        select: { clientId: true, leadId: true, channel: true, status: true, source: true },
      }),
    ]);
    if (clients.length !== cids.length || leads.length !== lids.length) throw notFound();
    const portal = new Set(accounts.map((a) => a.clientId));
    // Communications Review 3 R09, follow-up of the lead's Dec 16 review: a bounce on an address
    // that has changed since is cleared here too, as the audience reads it.
    const consentOf = (kind: 'clientId' | 'leadId', id: string) =>
      Object.fromEntries(
        consents
          .filter((c) => c[kind] === id)
          .filter(
            (c) => !(['BOUNCED', 'INVALID'].includes(c.status) && c.source === ADDRESS_CHANGED),
          )
          .map((c) => [c.channel, c.status]),
      ) as Person['consent'];
    return [
      ...cids.map((id) => {
        const c = clients.find((x) => x.id === id)!;
        return {
          kind: 'CLIENT' as const,
          id,
          name: c.displayName,
          email: c.email,
          phone: c.phone,
          archived: c.archivedAt !== null,
          portal: portal.has(id),
          consent: consentOf('clientId', id),
        };
      }),
      ...lids.map((id) => {
        const l = leads.find((x) => x.id === id)!;
        return {
          kind: 'LEAD' as const,
          id,
          name: [l.firstName, l.lastName].filter(Boolean).join(' ') || 'Lead',
          email: l.email,
          phone: l.phone,
          archived: l.archivedAt !== null,
          portal: false,
          consent: consentOf('leadId', id),
        };
      }),
    ];
  }

  /**
   * Why `p` cannot receive on `channel`, or null. Email needs an address and no opt-out (and a
   * client's portal, which the email links to); a lead's text needs a mobile and an opt-in.
   */
  private exclusion(
    p: Person,
    channel: Channel,
    firm: { portal: boolean; email: boolean; sms: boolean },
  ): OutboundExclusion | null {
    if (p.archived) return 'NOT_PERMITTED';
    const optedOut = (s?: string) =>
      s === 'OPTED_OUT' ? 'NO_CONSENT' : s && s !== 'OPTED_IN' ? 'SUPPRESSED' : null;
    if (channel === 'PORTAL') {
      if (!firm.portal) return 'PROVIDER_UNAVAILABLE';
      return p.portal ? null : 'NO_PORTAL_ACCESS';
    }
    if (channel === 'EMAIL') {
      if (!firm.email) return 'PROVIDER_UNAVAILABLE';
      if (!p.email) return 'NO_CONTACT';
      const consent = optedOut(p.consent.EMAIL);
      if (consent) return consent;
      return p.kind === 'CLIENT' && !p.portal ? 'NO_PORTAL_ACCESS' : null;
    }
    // Texts reach leads only; a client's text is not set up.
    if (p.kind === 'CLIENT' || !firm.sms || !this.smsReady()) return 'PROVIDER_UNAVAILABLE';
    if (!toE164(p.phone)) return 'NO_CONTACT';
    if (p.consent.SMS !== 'OPTED_IN') return optedOut(p.consent.SMS) ?? 'NO_CONSENT';
    return null;
  }

  private channels(firm: {
    portal: boolean;
    email: boolean;
    sms: boolean;
  }): OutboundCheck['channels'] {
    return [
      { channel: 'PORTAL', unavailable: firm.portal ? null : 'TURNED_OFF' },
      { channel: 'EMAIL', unavailable: firm.email ? null : 'TURNED_OFF' },
      {
        channel: 'SMS',
        unavailable: !firm.sms ? 'TURNED_OFF' : this.smsReady() ? null : 'NOT_SET_UP',
      },
    ];
  }

  async check(businessId: string, actor: ClientsActor, body: Check): Promise<OutboundCheck> {
    return this.inFirm(businessId, async (tx) => {
      const firm = await this.settings(tx, businessId);
      const people = await this.people(tx, businessId, actor, body.clientIds, body.leadIds);
      return {
        recipients: people.map((p) => {
          const reason = this.exclusion(p, body.channel, firm);
          return {
            kind: p.kind,
            id: p.id,
            name: p.name,
            canReceive: !reason,
            reason,
            status: null,
            threadId: null,
          };
        }),
        channels: this.channels(firm),
      };
    });
  }

  /** The answer: an editable message shows who can receive it now; a finished one, what happened. */
  private async shape(tx: TxClient, businessId: string, row: Row): Promise<OutboundMessage> {
    const editable = row.status === 'DRAFT' || row.status === 'SCHEDULED';
    const actor: ClientsActor = { userId: row.createdByUserId, role: 'OWNER' };
    const firm = await this.settings(tx, businessId);
    const people = await this.people(
      tx,
      businessId,
      actor,
      row.recipients.flatMap((r) => (r.clientId ? [r.clientId] : [])),
      row.recipients.flatMap((r) => (r.leadId ? [r.leadId] : [])),
    ).catch(() => [] as Person[]);
    const recipients: OutboundRecipient[] = row.recipients
      .filter((r) => r.channel === row.channel && r.exclusion !== 'MANUALLY_EXCLUDED')
      .map((r) => {
        const id = (r.clientId ?? r.leadId)!;
        const p = people.find((x) => x.id === id);
        const reason = editable
          ? p
            ? this.exclusion(p, row.channel, firm)
            : 'NOT_PERMITTED'
          : r.exclusion;
        return {
          kind: r.clientId ? ('CLIENT' as const) : ('LEAD' as const),
          id,
          name: p?.name ?? (r.clientId ? 'Client' : 'Lead'),
          canReceive: editable ? !reason : r.status !== 'SKIPPED' && r.status !== 'FAILED',
          reason,
          status: r.status,
          threadId: r.message?.threadId ?? null,
        };
      });
    const can = recipients.filter((r) => r.canReceive).length;
    return {
      id: row.id,
      status: row.status,
      channel: row.channel,
      subject: row.subject,
      body: row.body === NO_TEXT ? '' : row.body,
      templateId: row.templateId,
      related:
        row.relatedEntityType && row.relatedEntityId
          ? await this.relatedOf(tx, businessId, row.relatedEntityType, row.relatedEntityId)
          : null,
      assignedTo: row.assignedTo
        ? { userId: row.assignedTo.userId, name: row.assignedTo.user.name }
        : null,
      addToTimeline: row.addToTimeline,
      scheduledFor: row.status === 'SCHEDULED' ? (row.scheduledFor?.toISOString() ?? null) : null,
      timezone: await firmTimeZone(tx, businessId),
      recipients,
      files: (await this.files.filesOf(tx, businessId, [row.id])).get(row.id) ?? [],
      counts: { total: recipients.length, canReceive: can, cannotReceive: recipients.length - can },
      createdBy: { userId: row.createdBy.userId, name: row.createdBy.user.name },
      editable,
      completedAt: row.completedAt?.toISOString() ?? null,
      canceledAt: row.canceledAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** The message, locked when `forChange`; Staff only their own. */
  private async row(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    forChange = false,
  ): Promise<Row> {
    if (forChange) {
      await tx.$queryRaw`
        SELECT 1 FROM outbound_messages WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
    }
    const row = await tx.outboundMessage.findFirst({
      where: {
        businessId,
        id,
        kind: 'DIRECT',
        ...(actor.role === 'STAFF' ? { createdByUserId: actor.userId } : {}),
      },
      select: messageSelect,
    });
    if (!row) throw notFound();
    return row;
  }

  /**
   * MSG-F13: one of the client's records, in words, or null when it is gone (another firm's or
   * another client's never reaches here: `extras` checks them on save).
   */
  private async relatedOf(
    tx: TxClient,
    businessId: string,
    type: string,
    id: string,
    clientId?: string,
  ): Promise<OutboundRelated | null> {
    const own = { businessId, id, ...(clientId ? { clientId } : {}) };
    const day = (d: Date) =>
      d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
    const of = (label: string | undefined) =>
      label === undefined ? null : { type: type as OutboundRelated['type'], id, label };
    switch (type) {
      case 'appointment': {
        const a = await tx.appointment.findFirst({ where: own, select: { startsAt: true } });
        return of(a ? `Appointment, ${day(a.startsAt)}` : undefined);
      }
      case 'invoice': {
        const i = await tx.invoice.findFirst({ where: own, select: { number: true } });
        return of(i ? `Invoice ${i.number}` : undefined);
      }
      case 'tax_return': {
        const r = await tx.taxReturn.findFirst({ where: own, select: { taxYear: true } });
        return of(r ? `${r.taxYear} Tax Return` : undefined);
      }
      case 'document_request': {
        const d = await tx.documentRequest.findFirst({ where: own, select: { title: true } });
        return of(d?.title);
      }
      case 'document': {
        const d = await tx.document.findFirst({
          where: { ...own, ...CLIENT_SEES },
          select: { fileName: true },
        });
        return of(d?.fileName);
      }
      case 'task': {
        const t = await tx.task.findFirst({ where: own, select: { title: true } });
        return of(t?.title);
      }
      case 'engagement': {
        const e = await tx.engagement.findFirst({ where: own, select: { title: true } });
        return of(e?.title);
      }
      default:
        return null;
    }
  }

  /**
   * MSG-F13 and F16, checked on every save: the related record is the one client's own (404
   * otherwise; 400 RELATED_NEEDS_ONE_CLIENT with another client; leads take no record), and the
   * owner an active member (404
   * otherwise) who reaches everyone chosen (a Staff member: their own clients and leads only, 400
   * ASSIGNEE_CANNOT_REACH).
   */
  private async extras(tx: TxClient, businessId: string, body: Save) {
    const clientIds = [...new Set(body.clientIds)];
    const leadIds = [...new Set(body.leadIds)];
    if (body.related) {
      if (clientIds.length !== 1)
        throw new BadRequestException({
          code: 'RELATED_NEEDS_ONE_CLIENT',
          message: 'Related To is for a message to one client',
        });
      const found = await this.relatedOf(
        tx,
        businessId,
        body.related.type,
        body.related.id,
        clientIds[0],
      );
      if (!found) throw notFound();
    }
    if (body.assignedUserId) {
      const m = await tx.membership.findFirst({
        where: { businessId, userId: body.assignedUserId, status: 'ACTIVE' },
        select: { role: true },
      });
      if (!m) throw notFound();
      if (legacyFirmRole(m.role) === 'STAFF') {
        const [clients, leads] = await Promise.all([
          tx.client.count({
            where: { businessId, id: { in: clientIds }, assignedUserId: body.assignedUserId },
          }),
          tx.lead.count({
            where: { businessId, id: { in: leadIds }, assignedUserId: body.assignedUserId },
          }),
        ]);
        if (clients !== clientIds.length || leads !== leadIds.length)
          throw new BadRequestException({
            code: 'ASSIGNEE_CANNOT_REACH',
            message: 'This staff member does not work with everyone you chose',
          });
      }
    }
    return {
      relatedEntityType: body.related?.type ?? null,
      relatedEntityId: body.related?.id ?? null,
      assignedUserId: body.assignedUserId ?? null,
      addToTimeline: body.addToTimeline ?? false,
    };
  }

  /** MSG-F13: the client's records a message can be about, newest first, 20 of each type. */
  async relatedOptions(
    businessId: string,
    actor: ClientsActor,
    clientId: string,
  ): Promise<OutboundRelatedOptions> {
    return this.inFirm(businessId, async (tx) => {
      const client = await tx.client.findFirst({
        where: { AND: [{ businessId, id: clientId }, this.clientReach(actor)] },
        select: { id: true },
      });
      if (!client) throw notFound();
      const own = { businessId, clientId };
      const take = 20;
      const [appointments, invoices, returns, requests, documents, tasks, services] =
        await Promise.all([
          tx.appointment.findMany({
            where: own,
            orderBy: { startsAt: 'desc' },
            take,
            select: { id: true },
          }),
          tx.invoice.findMany({
            where: { ...own, canceledAt: null },
            orderBy: { createdAt: 'desc' },
            take,
            select: { id: true },
          }),
          tx.taxReturn.findMany({
            where: { ...own, archivedAt: null },
            orderBy: { taxYear: 'desc' },
            take,
            select: { id: true },
          }),
          tx.documentRequest.findMany({
            where: own,
            orderBy: { createdAt: 'desc' },
            take,
            select: { id: true },
          }),
          // M25: the client's documents they can see (an internal one is never a client's subject).
          tx.document.findMany({
            where: { ...own, ...CLIENT_SEES },
            orderBy: { createdAt: 'desc' },
            take,
            select: { id: true },
          }),
          tx.task.findMany({
            where: { ...own, archivedAt: null },
            orderBy: { createdAt: 'desc' },
            take,
            select: { id: true },
          }),
          tx.engagement.findMany({
            where: own,
            orderBy: { createdAt: 'desc' },
            take,
            select: { id: true },
          }),
        ]);
      const items: OutboundRelated[] = [];
      for (const [type, rows] of [
        ['appointment', appointments],
        ['invoice', invoices],
        ['tax_return', returns],
        ['document_request', requests],
        ['document', documents],
        ['task', tasks],
        ['engagement', services],
      ] as const) {
        for (const r of rows) {
          const found = await this.relatedOf(tx, businessId, type, r.id, clientId);
          if (found) items.push(found);
        }
      }
      return { items };
    });
  }

  /** MSG-F16: the firm's active members who can own the conversations. */
  async assignees(businessId: string): Promise<OutboundAssigneeList> {
    return this.inFirm(businessId, async (tx) => {
      const rows = await tx.membership.findMany({
        where: { businessId, status: 'ACTIVE' },
        select: { userId: true, role: true, user: { select: { name: true } } },
        orderBy: { user: { name: 'asc' } },
      });
      return {
        items: rows.map((m) => ({
          userId: m.userId,
          name: m.user.name,
          role: legacyFirmRole(m.role),
        })),
      };
    });
  }

  private async insert(tx: TxClient, businessId: string, actor: ClientsActor, body: Save) {
    await this.people(tx, businessId, actor, body.clientIds, body.leadIds);
    const extras = await this.extras(tx, businessId, body);
    const created = await tx.outboundMessage.create({
      data: {
        businessId,
        kind: 'DIRECT',
        channel: body.channel,
        status: 'DRAFT',
        subject: body.subject ?? null,
        body: body.body ?? NO_TEXT,
        templateId: await this.template(tx, businessId, actor, body.templateId),
        ...extras,
        createdByUserId: actor.userId,
      },
      select: { id: true },
    });
    const people = [
      ...[...new Set(body.clientIds)].map((clientId) => ({ clientId })),
      ...[...new Set(body.leadIds)].map((leadId) => ({ leadId })),
    ];
    await tx.outboundMessageRecipient.createMany({
      data: people.map((p) => ({
        businessId,
        outboundMessageId: created.id,
        channel: body.channel,
        ...p,
      })),
    });
    return created.id;
  }

  async create(businessId: string, actor: ClientsActor, body: Save): Promise<OutboundMessage> {
    const result = await this.inFirm(businessId, async (tx) => {
      const id = await this.insert(tx, businessId, actor, body);
      return this.shape(tx, businessId, await this.row(tx, businessId, actor, id));
    });
    await this.audit.log(
      'outbound_message.drafted',
      { type: 'outbound_message', id: result.id },
      { channel: result.channel, recipients: result.counts.total },
    );
    return result;
  }

  /**
   * Save Draft on a draft or a scheduled message. The same channel and people change it in place
   * (a scheduled one stays scheduled); new people or another channel make a new draft and cancel
   * this one, since a recipient row is never deleted.
   */
  async update(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: Update,
  ): Promise<OutboundMessage> {
    const { version, ...save } = body;
    const result = await this.inFirm(businessId, async (tx) => {
      const row = await this.row(tx, businessId, actor, id, true);
      // The people and the template first: another firm's or out of reach is 404 whatever the
      // version.
      await this.people(tx, businessId, actor, save.clientIds, save.leadIds);
      await this.template(tx, businessId, actor, save.templateId);
      await this.extras(tx, businessId, save);
      if (row.status !== 'DRAFT' && row.status !== 'SCHEDULED')
        throw conflict('NOT_EDITABLE', 'This message was already sent or canceled.');
      if (row.updatedAt.toISOString() !== version) throw stale();
      const key = (cs: string[], ls: string[]) =>
        [...new Set(cs.map((c) => `c${c}`)), ...new Set(ls.map((l) => `l${l}`))].sort().join();
      const current = row.recipients.filter((r) => r.channel === row.channel);
      const same =
        save.channel === row.channel &&
        key(
          current.flatMap((r) => (r.clientId ? [r.clientId] : [])),
          current.flatMap((r) => (r.leadId ? [r.leadId] : [])),
        ) === key(save.clientIds, save.leadIds);
      if (same) {
        if (row.status === 'SCHEDULED' && save.channel === 'EMAIL' && !save.subject?.trim())
          throw new BadRequestException({
            code: 'SUBJECT_REQUIRED',
            message: 'An email needs a subject',
          });
        // M22: a scheduled message keeps a text or a file.
        if (
          row.status === 'SCHEDULED' &&
          save.body === undefined &&
          (await tx.outboundMessageFile.count({ where: { businessId, outboundMessageId: id } })) ===
            0
        )
          throw bodyRequired();
        await tx.outboundMessage.update({
          where: { id },
          data: {
            subject: save.subject ?? null,
            body: save.body ?? NO_TEXT,
            templateId: await this.template(tx, businessId, actor, save.templateId),
            ...(await this.extras(tx, businessId, save)),
          },
        });
        return this.shape(tx, businessId, await this.row(tx, businessId, actor, id));
      }
      const next = await this.insert(tx, businessId, actor, save);
      // Its files go with it (MSG-F12), while it is still a draft.
      await this.files.move(tx, businessId, id, next);
      await tx.outboundMessage.update({
        where: { id },
        data: { status: 'CANCELED', canceledAt: new Date() },
      });
      return this.shape(tx, businessId, await this.row(tx, businessId, actor, next));
    });
    await this.audit.log(
      'outbound_message.saved',
      { type: 'outbound_message', id: result.id },
      { replaced: result.id === id ? null : id, recipients: result.counts.total },
    );
    return result;
  }

  async get(businessId: string, actor: ClientsActor, id: string): Promise<OutboundMessage> {
    return this.inFirm(businessId, async (tx) =>
      this.shape(tx, businessId, await this.row(tx, businessId, actor, id)),
    );
  }

  async list(businessId: string, actor: ClientsActor, q: ListQuery): Promise<OutboundMessageList> {
    return this.inFirm(businessId, async (tx) => {
      if (q.clientId) {
        const client = await tx.client.findFirst({
          where: { AND: [{ businessId, id: q.clientId }, this.clientReach(actor)] },
          select: { id: true },
        });
        if (!client) throw notFound();
      }
      const rows = await tx.outboundMessage.findMany({
        where: {
          businessId,
          kind: 'DIRECT',
          status: q.status ? q.status : { in: ['DRAFT', 'SCHEDULED'] },
          ...(actor.role === 'STAFF' ? { createdByUserId: actor.userId } : {}),
          // M24: the drafts and scheduled messages that go to this client.
          ...(q.clientId ? { recipients: { some: { businessId, clientId: q.clientId } } } : {}),
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 50,
        select: messageSelect,
      });
      const items: OutboundMessage[] = [];
      for (const r of rows) items.push(await this.shape(tx, businessId, r));
      return { items };
    });
  }

  /**
   * An active template of the firm (MSG-F11), or null; another firm's or unknown is 404. R3-R09:
   * only one the author may see (their own, the team's, or one shared with them), as Templates says.
   */
  private async template(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string | null | undefined,
  ) {
    if (!id) return null;
    const t = await tx.messageTemplate.findFirst({
      where: { AND: [{ businessId, id, status: 'ACTIVE' }, visibleTo(actor)] },
      select: { id: true },
    });
    if (!t) throw notFound();
    return t.id;
  }

  /**
   * One person's merge-field values (MSG-F15), from the canonical Templates renderer: the firm,
   * the author, and the client's own record; a lead's name fills the recipient's name fields.
   */
  private async valuesFor(tx: TxClient, businessId: string, author: ClientsActor, p: Person) {
    const values = await this.render.liveValues(
      tx,
      businessId,
      author,
      p.kind === 'CLIENT' ? { clientId: p.id } : {},
    );
    if (p.kind === 'LEAD') {
      const [first = '', ...rest] = p.name.split(' ');
      values.set('client first name', first);
      values.set('client last name', rest.join(' '));
      values.set('client full name', p.name);
      if (p.email) values.set('email address', p.email);
      if (p.phone) values.set('phone number', p.phone);
    }
    return values;
  }

  private filled(values: ReadonlyMap<string, string>, subject: string | null, body: string) {
    const s = subject ? fill(subject, values, 'text') : null;
    const b = fill(body, values, 'text');
    return {
      subject: s?.text ?? null,
      body: b.text,
      unresolved: [...new Set([...(s?.unresolved ?? []), ...b.unresolved])],
    };
  }

  /** The people of a message as the author sees them (the author's reach applies at send). */
  private async peopleOf(tx: TxClient, businessId: string, row: Row, list: OutboundRecipient[]) {
    return this.people(
      tx,
      businessId,
      { userId: row.createdByUserId, role: 'OWNER' },
      list.flatMap((r) => (r.kind === 'CLIENT' ? [r.id] : [])),
      list.flatMap((r) => (r.kind === 'LEAD' ? [r.id] : [])),
    );
  }

  /**
   * M19: `channels`, every channel the review covers (the draft's own when none are named): each
   * one's reach, and the checks for them all. Without it the answer is as before.
   */
  async review(
    businessId: string,
    actor: ClientsActor,
    id: string,
    channels?: readonly Channel[],
  ): Promise<OutboundReview> {
    return this.inFirm(businessId, async (tx) => {
      const row = await this.row(tx, businessId, actor, id);
      const m = await this.shape(tx, businessId, row);
      const list = this.channelsFor(row, channels);
      const multi = list.length > 1;
      const author: ClientsActor = {
        userId: row.createdByUserId,
        role: legacyFirmRole(row.createdBy.role),
      };
      const people = await this.peopleOf(tx, businessId, row, m.recipients);
      const recipients: OutboundReview['recipients'] = [];
      for (const r of m.recipients) {
        const p = people.find((x) => x.id === r.id);
        if (!p) continue;
        const f = this.filled(await this.valuesFor(tx, businessId, author, p), m.subject, m.body);
        recipients.push({
          kind: r.kind,
          id: r.id,
          name: r.name,
          canReceive: r.canReceive,
          reason: r.reason,
          ...f,
          // M22: files with no text go with the files line, never filled.
          body: m.body ? f.body : filesLine(m.files),
        });
      }
      const unresolved = [
        ...new Set(recipients.filter((r) => r.canReceive).flatMap((r) => r.unresolved)),
      ];
      // M19: who each channel reaches, by its own rules (the draft's channel as shaped above).
      const firm = await this.settings(tx, businessId);
      const reach: ChannelReach[] = list.map((channel) => {
        const out =
          channel === m.channel
            ? m.recipients
                .filter((r) => !r.canReceive)
                .map((r) => ({ kind: r.kind, id: r.id, name: r.name, reason: r.reason }))
            : people.flatMap((p) => {
                const reason = this.exclusion(p, channel, firm);
                return reason ? [{ kind: p.kind, id: p.id, name: p.name, reason }] : [];
              });
        const total = channel === m.channel ? m.counts.total : people.length;
        return { channel, total, canReceive: total - out.length, cannotReceive: out };
      });
      const on = (c: Channel) => (multi ? CHANNEL_HOW[c] : 'on this channel');
      const checks: OutboundReview['checks'] = [];
      const nobody = reach.filter((c) => c.canReceive === 0);
      if (nobody.length > 0)
        checks.push({
          code: 'NO_RECIPIENTS',
          severity: 'BLOCK',
          message: `Nobody you chose can receive it ${nobody.map((c) => on(c.channel)).join(' or ')}.`,
        });
      if (list.includes('EMAIL') && !m.subject?.trim())
        checks.push({
          code: 'SUBJECT_REQUIRED',
          severity: 'BLOCK',
          message: 'An email needs a subject.',
        });
      if (!m.body && m.files.length === 0)
        checks.push({
          code: 'BODY_REQUIRED',
          severity: 'BLOCK',
          message: 'Write a message or attach a file.',
        });
      const fanOut = this.fanOutProblem(m.body, m.files.length > 0, list);
      if (fanOut)
        checks.push({ code: fanOut.code, severity: 'BLOCK', message: `${fanOut.message}.` });
      if (unresolved.length > 0)
        checks.push({
          code: 'UNRESOLVED_FIELDS',
          severity: 'WARN',
          message: `Some fields cannot be filled for everyone: ${unresolved.map((u) => `[${u}]`).join(', ')}. They would go as written.`,
        });
      const files = this.fileProblem(m, list);
      if (files)
        checks.push({
          code: files.code === 'FILE_BLOCKED' ? 'FILES_NOT_READY' : files.code,
          severity: 'BLOCK',
          message: `${files.message}.`,
        });
      const some = reach.filter((c) => c.cannotReceive.length > 0);
      if (some.length > 0)
        checks.push({
          code: 'SOME_SKIPPED',
          severity: 'WARN',
          message: `${some.map((c) => `${c.cannotReceive.length} of ${c.total} cannot receive it ${on(c.channel)}`).join('; ')} and will be skipped.`,
        });
      if (!checks.some((c) => c.severity === 'BLOCK'))
        checks.push({ code: 'READY', severity: 'OK', message: 'Ready to send.' });
      return {
        channel: m.channel,
        timing: {
          mode: m.status === 'SCHEDULED' ? ('SCHEDULED' as const) : ('NOW' as const),
          scheduledFor: m.scheduledFor,
          timezone: m.timezone,
        },
        recipients,
        unresolved,
        checks,
        ...(channels ? { channels: reach } : {}),
      };
    });
  }

  /**
   * M19: the channels a Send, Schedule or review covers, the draft's own first: just it when none
   * are named; named, they must include it (400).
   */
  private channelsFor(row: { channel: Channel }, channels: readonly Channel[] | undefined) {
    if (!channels) return [row.channel];
    if (!channels.includes(row.channel))
      throw invalid('channels', 'Include the channel the message is saved on');
    return [row.channel, ...channels.filter((c) => c !== row.channel)];
  }

  /**
   * M19: what the message cannot be on one of the channels: files alone with Email or Text (they
   * carry the words), or a text over 1,600 characters. Null when it fits them all.
   */
  private fanOutProblem(
    body: string,
    hasFiles: boolean,
    list: readonly Channel[],
  ): { code: 'TEXT_REQUIRED' | 'SMS_TOO_LONG'; message: string } | null {
    if (!body && hasFiles && list.some((c) => c !== 'PORTAL'))
      return {
        code: 'TEXT_REQUIRED',
        message:
          'Email and text carry the words: write a message. Only a portal message can go with files alone',
      };
    if (list.includes('SMS') && body.length > 1600)
      return {
        code: 'SMS_TOO_LONG',
        message: 'A text message is at most 1,600 characters. Shorten it, or leave Text out',
      };
    return null;
  }

  /**
   * M19: a copy of the draft for each other channel, in the caller's transaction: the same people
   * (on that channel), text and options; a text has no subject. Files go with the Portal message.
   * Answers every message's id, the draft's first, in the channels' order.
   */
  private async fanOut(
    tx: TxClient,
    businessId: string,
    row: Row,
    list: readonly Channel[],
  ): Promise<string[]> {
    const people = row.recipients.filter(
      (r) => r.channel === row.channel && r.exclusion !== 'MANUALLY_EXCLUDED',
    );
    const ids: string[] = [];
    for (const channel of list) {
      if (channel === row.channel) {
        ids.push(row.id);
        continue;
      }
      const made = await tx.outboundMessage.create({
        data: {
          businessId,
          kind: 'DIRECT',
          channel,
          status: 'DRAFT',
          subject: channel === 'SMS' ? null : row.subject,
          body: row.body,
          templateId: row.templateId,
          relatedEntityType: row.relatedEntityType,
          relatedEntityId: row.relatedEntityId,
          assignedUserId: row.assignedUserId,
          addToTimeline: row.addToTimeline,
          createdByUserId: row.createdByUserId,
        },
        select: { id: true },
      });
      await tx.outboundMessageRecipient.createMany({
        data: people.map((r) => ({
          businessId,
          outboundMessageId: made.id,
          channel,
          ...(r.clientId ? { clientId: r.clientId } : { leadId: r.leadId! }),
        })),
      });
      ids.push(made.id);
    }
    const portal = list.includes('PORTAL') ? ids[list.indexOf('PORTAL')] : undefined;
    if (portal && portal !== row.id) await this.files.move(tx, businessId, row.id, portal);
    return ids;
  }

  /**
   * The messages a Send or Schedule takes, each checked: the draft alone, or (M19) the draft and
   * a copy for each other channel named. A copy is made only from a draft: a scheduled message
   * stays on its channel (409 CHANNELS_FIXED). When any one cannot go, nothing is kept.
   */
  private async takeAll(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    row: Row,
    channels: readonly Channel[] | undefined,
    confirmUnresolved: boolean,
  ): Promise<string[]> {
    const list = this.channelsFor(row, channels);
    const multi = list.length > 1;
    if (multi) {
      if (row.status !== 'DRAFT')
        throw conflict(
          'CHANNELS_FIXED',
          'A scheduled message stays on its channel. Send it as it is, or cancel it and start a new one.',
        );
      const m = await this.shape(tx, businessId, row);
      const problem = this.fanOutProblem(m.body, m.files.length > 0, list);
      if (problem) throw new BadRequestException(problem);
    }
    const ids = multi ? await this.fanOut(tx, businessId, row, list) : [row.id];
    for (const each of ids) {
      const r = each === row.id ? row : await this.row(tx, businessId, actor, each);
      const m = await this.shape(tx, businessId, r);
      this.ready(m, multi);
      await this.confirmFields(tx, businessId, r, m, confirmUnresolved);
    }
    return ids;
  }

  /** M19: each copy made for another channel, audited with ids only. */
  private async auditCopies(fromId: string, ids: readonly string[]) {
    for (const id of ids.filter((x) => x !== fromId))
      await this.audit.log('outbound_message.copied', { type: 'outbound_message', id }, { fromId });
  }

  /** Fields left unfilled for someone who receives it block a send until confirmed (409). */
  private async confirmFields(
    tx: TxClient,
    businessId: string,
    row: Row,
    m: OutboundMessage,
    confirmed: boolean,
  ) {
    if (confirmed) return;
    const author: ClientsActor = {
      userId: row.createdByUserId,
      role: legacyFirmRole(row.createdBy.role),
    };
    const people = await this.peopleOf(
      tx,
      businessId,
      row,
      m.recipients.filter((r) => r.canReceive),
    );
    for (const p of people) {
      const f = this.filled(await this.valuesFor(tx, businessId, author, p), m.subject, m.body);
      if (f.unresolved.length > 0)
        throw conflict(
          'UNRESOLVED_FIELDS',
          'Some merge fields cannot be filled. Review the message, or send them as written.',
        );
    }
  }

  /**
   * Ready to leave: a text or a file (M22), an email has its subject, and someone can receive it.
   * `multi` (M19): one of several channels, so a refusal names its channel.
   */
  private ready(m: OutboundMessage, multi = false): void {
    if (!m.body && m.files.length === 0) throw bodyRequired();
    if (m.channel === 'EMAIL' && !m.subject?.trim())
      throw new BadRequestException({
        code: 'SUBJECT_REQUIRED',
        message: 'An email needs a subject',
      });
    if (m.counts.canReceive === 0)
      throw conflict(
        'NO_RECIPIENTS',
        multi
          ? `Nobody you chose can receive it ${CHANNEL_HOW[m.channel]}. Leave that channel out.`
          : 'Nobody you chose can receive it on this channel.',
      );
    const files = this.fileProblem(m);
    if (files) throw conflict(files.code, files.message);
  }

  /**
   * Why its files (MSG-F12) stop it, or null. Files reach clients only, through their portal: the
   * Portal channel, the only one whose delivery links the client's portal message (R1's
   * outbound_recipients_rules), so a lead or a text never takes them. Every file passed its scan.
   */
  private fileProblem(
    m: OutboundMessage,
    list: readonly Channel[] = [m.channel],
  ): {
    code: 'FILES_NEED_PORTAL' | 'FILES_NOT_READY' | 'FILE_BLOCKED';
    message: string;
  } | null {
    if (m.files.length === 0) return null;
    // M19: with Portal among several channels, the files go with the Portal message.
    if (!list.includes('PORTAL'))
      return {
        code: 'FILES_NEED_PORTAL',
        message: 'Files go to clients through their portal. Choose Portal, or remove the files',
      };
    if (m.files.some((f) => f.status === 'BLOCKED'))
      return { code: 'FILE_BLOCKED', message: 'A file failed its security check. Remove it' };
    if (m.files.some((f) => f.status === 'CHECKING'))
      return {
        code: 'FILES_NOT_READY',
        message: 'A file is still being checked for viruses. Try again in a moment',
      };
    return null;
  }

  async schedule(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: Schedule,
  ): Promise<OutboundSendResult> {
    const at = new Date(body.scheduledFor);
    if (at.getTime() < Date.now() + LEAD_TIME_MS)
      throw new BadRequestException({
        code: 'SCHEDULE_IN_PAST',
        message: 'Choose a time at least a minute from now',
      });
    const results = await this.inFirm(businessId, async (tx) => {
      const row = await this.row(tx, businessId, actor, id, true);
      if (row.status !== 'DRAFT' && row.status !== 'SCHEDULED')
        throw conflict('NOT_EDITABLE', 'This message was already sent or canceled.');
      if (row.updatedAt.toISOString() !== body.version) throw stale();
      // M19: one message per channel named, each scheduled for the same time.
      const ids = await this.takeAll(
        tx,
        businessId,
        actor,
        row,
        body.channels,
        body.confirmUnresolved === true,
      );
      const out: OutboundMessage[] = [];
      for (const each of ids) {
        await tx.outboundMessage.update({
          where: { id: each },
          data: { status: 'SCHEDULED', scheduledFor: at },
        });
        out.push(await this.shape(tx, businessId, await this.row(tx, businessId, actor, each)));
      }
      return out;
    });
    const [result, ...others] = results as [OutboundMessage, ...OutboundMessage[]];
    await this.auditCopies(
      id,
      others.map((o) => o.id),
    );
    for (const m of results)
      await this.audit.log(
        'outbound_message.scheduled',
        { type: 'outbound_message', id: m.id },
        { scheduledFor: m.scheduledFor, recipients: m.counts.canReceive },
      );
    return body.channels ? { ...result, others } : result;
  }

  async cancel(
    businessId: string,
    actor: ClientsActor,
    id: string,
    version: string,
  ): Promise<OutboundMessage> {
    const result = await this.inFirm(businessId, async (tx) => {
      const row = await this.row(tx, businessId, actor, id, true);
      if (row.status === 'CANCELED') return this.shape(tx, businessId, row);
      if (row.status !== 'DRAFT' && row.status !== 'SCHEDULED')
        throw conflict('NOT_EDITABLE', 'This message was already sent.');
      if (row.updatedAt.toISOString() !== version) throw stale();
      await tx.outboundMessage.update({
        where: { id },
        data: { status: 'CANCELED', canceledAt: new Date() },
      });
      return this.shape(tx, businessId, await this.row(tx, businessId, actor, id));
    });
    await this.audit.log('outbound_message.canceled', { type: 'outbound_message', id }, {});
    return result;
  }

  /**
   * Send now. Repeating it (a double click, a retry) answers the message as it is: one send.
   * `version` is checked only while it is still a draft or scheduled.
   */
  async send(
    businessId: string,
    actor: ClientsActor,
    id: string,
    version: string | null,
    confirmUnresolved = false,
    /** Y04/Y09: an automation's send records its template use as the automation's. */
    usePurpose: 'MESSAGE' | 'AUTOMATION' = 'MESSAGE',
    /** M19: every channel it goes on, one message each; left out, the draft's own. */
    channels?: readonly Channel[],
  ): Promise<OutboundSendResult> {
    const started = await this.inFirm(businessId, async (tx) => {
      const row = await this.row(tx, businessId, actor, id, true);
      if (row.status === 'CANCELED') throw conflict('CANCELED', 'This message was canceled.');
      if (row.status !== 'DRAFT' && row.status !== 'SCHEDULED') return [];
      if (version !== null && row.updatedAt.toISOString() !== version) throw stale();
      const ids = await this.takeAll(tx, businessId, actor, row, channels, confirmUnresolved);
      for (const each of ids) {
        await tx.outboundMessage.update({ where: { id: each }, data: { status: 'SENDING' } });
        // Y04/Y09: each message sent records its template's use (M19: each channel's copy too).
        if (row.templateId)
          await recordTemplateUse(tx, {
            businessId,
            templateId: row.templateId,
            purpose: usePurpose,
            entityType: 'outbound_message',
            entityId: each,
            usedByUserId: actor.userId,
          });
      }
      return ids;
    });
    await this.auditCopies(id, started);
    for (const each of started) await this.deliver(businessId, each);
    const own = await this.get(businessId, actor, id);
    if (!channels) return own;
    const others: OutboundMessage[] = [];
    for (const each of started.slice(1)) others.push(await this.get(businessId, actor, each));
    return { ...own, others };
  }

  /** Each queued recipient, once; then the outcome. Also the job's way to send a scheduled one. */
  async deliver(businessId: string, id: string): Promise<void> {
    const plan = await this.inFirm(businessId, async (tx) => {
      const m = await tx.outboundMessage.findFirst({
        where: { businessId, id, status: 'SENDING' },
        select: messageSelect,
      });
      if (!m) return null;
      const author: ClientsActor = {
        userId: m.createdByUserId,
        role: legacyFirmRole(m.createdBy.role),
      };
      const firm = await this.settings(tx, businessId);
      const queued = m.recipients.filter((r) => r.status === 'QUEUED');
      const people = await this.people(
        tx,
        businessId,
        { userId: m.createdByUserId, role: 'OWNER' },
        queued.flatMap((r) => (r.clientId ? [r.clientId] : [])),
        queued.flatMap((r) => (r.leadId ? [r.leadId] : [])),
      ).catch(() => [] as Person[]);
      const slug = (
        await tx.business.findUnique({ where: { id: businessId }, select: { slug: true } })
      )?.slug;
      // M22: files with no text: each portal message says what was sent (the reply's line).
      const filesOnly = m.body === NO_TEXT;
      if (filesOnly)
        m.body = filesLine(
          await tx.outboundMessageFile.findMany({
            where: { businessId, outboundMessageId: id },
            select: { fileName: true },
          }),
        );
      // Y10: an email from a template carries the firm's footer and disclaimer, once.
      const footer =
        m.channel === 'EMAIL' && m.templateId ? await firmFooter(tx, businessId) : null;
      return { m, author, firm, queued, people, slug, filesOnly, footer };
    });
    if (!plan) return;
    const { m, author, firm, people, slug, filesOnly, footer } = plan;
    for (const r of plan.queued) {
      const p = people.find((x) => x.id === (r.clientId ?? r.leadId));
      const where = {
        businessId,
        outboundMessageId: id,
        channel: r.channel,
        ...(r.clientId ? { clientId: r.clientId } : { leadId: r.leadId }),
        status: 'QUEUED' as const,
      };
      // Another channel's rows (from before a change) and people out of reach are skipped.
      const reason: OutboundExclusion | null =
        r.channel !== m.channel
          ? 'MANUALLY_EXCLUDED'
          : p
            ? this.exclusion(p, m.channel, firm)
            : 'NOT_PERMITTED';
      if (reason || !p) {
        await this.inFirm(businessId, (tx) =>
          tx.outboundMessageRecipient.updateMany({
            where,
            data: { status: 'SKIPPED', exclusion: reason ?? 'NOT_PERMITTED' },
          }),
        );
        continue;
      }
      // Each person's own text: the merge fields filled from their record (MSG-F15).
      const text = await this.inFirm(businessId, async (tx) =>
        this.filled(await this.valuesFor(tx, businessId, author, p), m.subject, m.body),
      );
      const body = filesOnly ? m.body : text.body;
      const own = {
        ...m,
        subject: text.subject,
        body: footer ? withFirmFooterText(body, footer) : body,
      };
      const outcome = await this.one(businessId, author, own, p, slug).catch((error: unknown) => {
        this.logger.warn(
          `message ${id}: a recipient failed (${error instanceof Error ? error.name : 'Error'})`,
        );
        return { ok: false as const, code: 'send_failed' };
      });
      // A client's message in their portal conversation (sent as a portal message, or as an
      // email whose notice links to it: Payroll Review 3 F05 labels it by this delivery's
      // channel), or the copy of a lead's email or text in the lead's own thread.
      const messageId = !outcome.ok
        ? undefined
        : m.channel === 'PORTAL' || p.kind === 'CLIENT'
          ? outcome.messageId
          : p.kind === 'LEAD'
            ? await this.inFirm(businessId, (tx) =>
                this.leadCopy(
                  tx,
                  businessId,
                  m.createdByUserId,
                  p.id,
                  own.subject,
                  own.body,
                  m.assignedUserId,
                ),
              ).catch((error: unknown) => {
                this.logger.warn(
                  `message ${id}: a lead's copy was not kept (${error instanceof Error ? error.name : 'Error'})`,
                );
                return undefined;
              })
            : undefined;
      await this.inFirm(businessId, (tx) =>
        tx.outboundMessageRecipient.updateMany({
          where,
          data: outcome.ok
            ? {
                status: 'SENT',
                sentAt: new Date(),
                attempts: { increment: 1 },
                ...(messageId ? { messageId } : {}),
              }
            : { status: 'FAILED', attempts: { increment: 1 }, lastError: outcome.code },
        }),
      );
      // MSG-F16: one entry on the client's own timeline, never the body or file names.
      if (outcome.ok && r.clientId && m.addToTimeline) {
        await this.inFirm(businessId, (tx) =>
          tx.clientTimelineEntry.createMany({
            data: [
              {
                businessId,
                clientId: r.clientId!,
                kind: TIMELINE_KIND[m.channel],
                sourceType: 'outbound_message_recipient',
                sourceId: r.id,
                title: (own.subject?.trim() || CHANNEL_TITLE[m.channel]).slice(0, 200),
                summary: `Sent ${CHANNEL_HOW[m.channel]} by ${m.createdBy.user.name}`.slice(0, 500),
                occurredAt: new Date(),
                createdByUserId: m.createdByUserId,
              },
            ],
            // The same recipient's entry once, also when a send is retried.
            skipDuplicates: true,
          }),
        ).catch((error: unknown) => {
          this.logger.warn(
            `message ${id}: a timeline entry was not kept (${error instanceof Error ? error.name : 'Error'})`,
          );
        });
      }
    }
    const summary = await this.inFirm(businessId, (tx) => this.complete(tx, businessId, id));
    await this.audit.log(
      'outbound_message.sent',
      { type: 'outbound_message', id },
      { channel: m.channel, ...summary },
    );
  }

  /** The message's outcome from its recipients'. */
  private async complete(tx: TxClient, businessId: string, id: string) {
    const rows = await tx.outboundMessageRecipient.findMany({
      where: { businessId, outboundMessageId: id },
      select: { status: true },
    });
    const sent = rows.filter((x) => ['SENT', 'DELIVERED', 'READ'].includes(x.status)).length;
    const failed = rows.filter((x) => x.status === 'FAILED').length;
    const status = sent > 0 && failed > 0 ? 'PARTIAL' : sent > 0 ? 'SENT' : 'FAILED';
    await tx.outboundMessage.update({
      where: { id },
      data: { status, completedAt: new Date() },
    });
    return { status, sent, failed, skipped: rows.length - sent - failed };
  }

  /**
   * Messages a restart cut off while sending: nobody on them was sent to for 15 minutes. Whoever
   * is still queued is marked failed, never sent to again by itself (their copy may have gone).
   */
  async failInterrupted(businessId: string, now: Date): Promise<void> {
    const before = new Date(now.getTime() - INTERRUPTED_AFTER_MS);
    const done = await this.inFirm(businessId, async (tx) => {
      const rows = await tx.outboundMessage.findMany({
        where: {
          businessId,
          status: 'SENDING',
          updatedAt: { lt: before },
          recipients: { none: { updatedAt: { gte: before } } },
        },
        select: { id: true, channel: true },
        take: 20,
      });
      const out: { id: string; metadata: Record<string, unknown> }[] = [];
      for (const r of rows) {
        await tx.outboundMessageRecipient.updateMany({
          where: { businessId, outboundMessageId: r.id, status: 'QUEUED' },
          data: { status: 'FAILED', lastError: 'interrupted' },
        });
        const summary = await this.complete(tx, businessId, r.id);
        out.push({ id: r.id, metadata: { channel: r.channel, ...summary, interrupted: true } });
      }
      return out;
    });
    for (const { id, metadata } of done)
      await this.audit.log('outbound_message.sent', { type: 'outbound_message', id }, metadata, {
        businessId,
      });
  }

  /**
   * A lead's email or text, kept in the lead's own thread (r1_message_thread_lead, the Messages
   * Leads tab): the active thread with this subject, or a new one. The lead is locked first, so
   * two sends at once never open two threads.
   */
  private async leadCopy(
    tx: TxClient,
    businessId: string,
    authorUserId: string,
    leadId: string,
    subject: string | null,
    body: string,
    assignedUserId: string | null = null,
  ): Promise<string> {
    await tx.$queryRaw`
      SELECT 1 FROM leads WHERE business_id = ${businessId}::uuid AND id = ${leadId}::uuid FOR UPDATE`;
    const title = subject?.trim() || 'A message from your firm';
    const thread =
      (await tx.messageThread.findFirst({
        where: { businessId, leadId, subject: title, archivedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      })) ??
      (await tx.messageThread.create({
        data: { businessId, leadId, subject: title, createdByUserId: authorUserId, assignedUserId },
        select: { id: true },
      }));
    const message = await tx.message.create({
      data: {
        businessId,
        threadId: thread.id,
        senderUserId: authorUserId,
        direction: 'FIRM_TO_CLIENT',
        body,
      },
      select: { id: true },
    });
    return message.id;
  }

  /** One person: a client's portal message (and the email notice), or a lead's email or text. */
  private async one(
    businessId: string,
    author: ClientsActor,
    m: Row,
    p: Person,
    slug: string | undefined,
  ): Promise<{ ok: true; messageId?: string } | { ok: false; code: string }> {
    if (p.kind === 'CLIENT') {
      const related =
        m.relatedEntityType && m.relatedEntityId
          ? { type: m.relatedEntityType, id: m.relatedEntityId }
          : undefined;
      const thread = await this.messages.create(
        businessId,
        author,
        p.id,
        {
          subject: m.subject?.trim() || 'A message from your firm',
          body: m.body,
          ...(related ? { related } : {}),
          ...(related?.type === 'engagement' ? { engagementId: related.id } : {}),
        },
        { emailNotice: m.channel !== 'EMAIL', assignedUserId: m.assignedUserId },
      );
      if (m.channel === 'EMAIL' && p.email && slug) {
        try {
          await this.notify.send({
            template: 'message.received',
            to: p.email,
            businessId,
            data: {
              name: p.name,
              // R11: the exact thread, not the Messages list.
              link: linkOn(
                this.env.PORTAL_BASE_URL,
                `/${encodeURIComponent(slug)}/messages?thread=${encodeURIComponent(thread.id)}`,
              ),
            },
          });
        } catch (error) {
          if (!(error instanceof NotifyDeliveryError)) throw error;
          return { ok: false, code: 'email_failed' };
        }
      }
      return { ok: true, messageId: thread.messages[0]?.id };
    }
    try {
      if (m.channel === 'SMS') {
        await this.notify.send({
          template: 'lead.message-sms',
          to: toE164(p.phone)!,
          businessId,
          data: { body: m.body },
        });
      } else {
        await this.notify.send({
          template: 'lead.message-email',
          to: p.email!,
          businessId,
          data: { name: p.name.split(' ')[0] ?? p.name, subject: m.subject, body: m.body },
        });
      }
      return { ok: true };
    } catch (error) {
      if (!(error instanceof NotifyDeliveryError)) throw error;
      return { ok: false, code: m.channel === 'SMS' ? 'sms_failed' : 'email_failed' };
    }
  }

  /** The firm's scheduled messages that are due, moved to SENDING; the job delivers them. */
  async due(businessId: string, now: Date): Promise<{ id: string; authorUserId: string }[]> {
    return this.inFirm(businessId, async (tx) => {
      const rows = await tx.outboundMessage.findMany({
        where: { businessId, kind: 'DIRECT', status: 'SCHEDULED', scheduledFor: { lte: now } },
        select: { id: true, createdByUserId: true, templateId: true },
        take: 20,
      });
      const due: { id: string; authorUserId: string }[] = [];
      for (const r of rows) {
        const moved = await tx.outboundMessage.updateMany({
          where: { businessId, id: r.id, status: 'SCHEDULED' },
          data: { status: 'SENDING' },
        });
        if (moved.count !== 1) continue;
        due.push({ id: r.id, authorUserId: r.createdByUserId });
        if (r.templateId)
          await recordTemplateUse(tx, {
            businessId,
            templateId: r.templateId,
            purpose: 'MESSAGE',
            entityType: 'outbound_message',
            entityId: r.id,
            usedByUserId: r.createdByUserId,
          });
      }
      return due;
    });
  }
}
