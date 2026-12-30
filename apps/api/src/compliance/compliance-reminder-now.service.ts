import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  ReminderBlock,
  ReminderClientBlock,
  ReminderNowPreview,
  ReminderRecipient,
  ReminderSend,
  SendReminderNowRequest,
  SendReminderNowResult,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { storedType } from '../notifications/notification-text.js';
import { Notifier } from '../notifications/notifier.js';
import { lockKey } from '../tasks/task-common.js';
import { memberNames } from '../workspaces/common.js';
import { type ComplianceActor, reachWhere } from './compliance.mappers.js';
import { errors, inFirm, OPEN_STATUSES } from './compliance.shared.js';

/** Every reminder sent by hand goes to the bell and by email. */
const CHANNELS = ['IN_APP', 'EMAIL'] as const;
type Channel = (typeof CHANNELS)[number];
/** Another send of the same deadline within this long is a double click from another window. */
const REPEAT_MS = 60_000;
/** The send waits on the mail provider while it holds the deadline's lock, as the jobs do. */
const SEND_LIMITS = { timeout: 60_000 } as const;
const HISTORY = 20;

const STAFF_EVENT = 'compliance-deadline.reminder' as const;
const CLIENT_EVENT = 'compliance-deadline.client-reminder' as const;

interface Target extends ReminderRecipient {
  to: 'STAFF' | 'CLIENT';
  /** The login the bell item is written for. */
  userId: string;
}
interface Audience {
  clientId: string;
  blocked: ReminderBlock | null;
  staff: Target | null;
  client: Target | null;
  clientBlocked: ReminderClientBlock | null;
}

/** The notification's key for one request: a repeat of the request finds the first one's. */
const eventKey = (deadlineId: string, requestId: string) =>
  `${STAFF_EVENT}:${deadlineId.toLowerCase()}:${requestId.toLowerCase()}`;

/**
 * The record of one try has a fixed id from the request, the recipient, the channel and the try,
 * so recording the same try twice writes one row (a name-based uuid).
 */
export function reminderSendId(
  deadlineId: string,
  requestId: string,
  recipientId: string,
  channel: Channel,
  attempt: number,
): string {
  const h = createHash('sha256')
    .update(
      [eventKey(deadlineId, requestId), recipientId.toLowerCase(), channel, attempt].join(':'),
    )
    .digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The most tries of one email the history looks for. */
const MAX_TRIES = 10;

/**
 * Compliance Review 3, Send Reminder Now: one reminder of a deadline, sent by hand. The sender
 * first sees who gets it and how; it goes to the assigned member and, only when the sender chose
 * it and the client can see the deadline, to the client's main portal login. The deadline's own
 * reminders are neither read nor changed. Each recipient and channel gets a record of its outcome
 * (rows are only added). A request is sent once: a second click finds the first, and a try again
 * after a failed email sends that email only.
 */
@Injectable()
export class ComplianceReminderNowService {
  private readonly logger = new Logger('ComplianceReminderNow');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
  ) {}

  preview(businessId: string, actor: ComplianceActor, id: string): Promise<ReminderNowPreview> {
    return inFirm(this.database, businessId, async (tx) => {
      const who = await this.audience(tx, businessId, actor, id);
      await this.audit.logIn(
        tx,
        'compliance.deadline.reminder-previewed',
        { type: 'compliance_deadline', id },
        { clientId: who.clientId },
      );
      const shown = (t: Target | null): ReminderRecipient | null =>
        t && { id: t.id, name: t.name, email: t.email, channels: t.channels };
      return {
        deadlineId: id,
        blocked: who.blocked,
        staff: shown(who.staff),
        client: shown(who.client),
        clientBlocked: who.clientBlocked,
        history: await this.history(tx, businessId, id),
      };
    });
  }

  send(
    businessId: string,
    actor: ComplianceActor,
    deadlineId: string,
    body: z.output<typeof SendReminderNowRequest>,
  ): Promise<SendReminderNowResult> {
    const id = deadlineId.toLowerCase();
    // The lock is held until the outcome is recorded, so a second click waits and finds it.
    return this.database.withScope(
      { kind: 'business', businessId },
      async (lock) => {
        await lockKey(lock, businessId, `${STAFF_EVENT}:${id}`);
        // What the first click committed is read in new transactions, not in the lock's.
        const targets = await inFirm(this.database, businessId, (tx) =>
          this.checked(tx, businessId, actor, id, body),
        );
        for (const t of targets) await this.reach(businessId, actor, id, body.requestId, t);
        return inFirm(this.database, businessId, (tx) =>
          this.resultOf(tx, businessId, id, body.requestId, targets),
        );
      },
      SEND_LIMITS,
    );
  }

  /** The recipients the request names, when they are still the previewed ones. */
  private async checked(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof SendReminderNowRequest>,
  ): Promise<Target[]> {
    const who = await this.audience(tx, businessId, actor, id);
    if (who.blocked) throw errors.reminderBlocked(who.blocked);
    if (!who.staff || who.staff.id !== body.staffUserId.toLowerCase()) {
      throw errors.recipientChanged();
    }
    const targets = [who.staff];
    if (body.clientAccountId) {
      if (who.client?.id !== body.clientAccountId.toLowerCase()) throw errors.recipientChanged();
      targets.push(who.client);
    }
    // Another request for this deadline moments ago (another window, or another member).
    const key = eventKey(id, body.requestId);
    const last = await tx.notification.findFirst({
      where: {
        businessId,
        entityType: 'compliance_deadline',
        entityId: id,
        type: { in: [storedType(STAFF_EVENT), storedType(CLIENT_EVENT)] },
        eventKey: { startsWith: `${STAFF_EVENT}:`, not: key },
        createdAt: { gt: new Date(Date.now() - REPEAT_MS) },
      },
      select: { id: true },
    });
    if (last) throw errors.reminderJustSent();
    return targets;
  }

  /** Sends one recipient what the request has not reached them with yet, and records each try. */
  private async reach(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    requestId: string,
    target: Target,
  ): Promise<void> {
    const key = eventKey(id, requestId);
    const done = await inFirm(this.database, businessId, (tx) =>
      this.triesOf(tx, businessId, id, requestId, target.id),
    );
    const sent = (channel: Channel) =>
      done.some((r) => r.channel === channel && r.status === 'SENT');
    if (sent('IN_APP') && sent('EMAIL')) return;
    if (!sent('IN_APP')) {
      const staff = target.to === 'STAFF';
      await this.notifier.notify({
        businessId,
        event: staff ? STAFF_EVENT : CLIENT_EVENT,
        recordId: id,
        eventKey: key,
        ...(staff ? { toUserIds: [target.userId] } : {}),
      });
    }
    let item = await this.itemOf(businessId, key, target.userId);
    // Tried before and still not delivered: this is the sender's try again.
    if (item?.delivery && item.delivery.status !== 'SENT' && done.length > 0) {
      await this.notifier.retryDelivery(businessId, item.delivery.id, item.delivery.attempts);
      item = await this.itemOf(businessId, key, target.userId);
    }
    const outcome: Record<Channel, string | null> = {
      IN_APP: item ? null : 'NOT_WRITTEN',
      EMAIL:
        item?.delivery?.status === 'SENT'
          ? null
          : item?.delivery?.status === 'SKIPPED'
            ? 'SKIPPED'
            : 'NOT_DELIVERED',
    };
    const attempt = (channel: Channel) => done.filter((r) => r.channel === channel).length;
    const rows = CHANNELS.filter((c) => !sent(c)).map((channel) => ({
      id: reminderSendId(id, requestId, target.id, channel, attempt(channel)),
      businessId,
      deadlineId: id,
      kind: 'MANUAL' as const,
      channel,
      status: outcome[channel] === null ? ('SENT' as const) : ('FAILED' as const),
      errorCode: outcome[channel],
      sentByUserId: actor.userId,
      ...(target.to === 'STAFF'
        ? { recipientUserId: target.id }
        : { recipientClientAccountId: target.id }),
    }));
    await inFirm(this.database, businessId, async (tx) => {
      const deadline = await tx.complianceDeadline.findFirstOrThrow({
        where: { businessId, id },
        select: { clientId: true },
      });
      await tx.complianceReminderSend.createMany({ data: rows, skipDuplicates: true });
      await this.audit.logIn(
        tx,
        'compliance.deadline.reminder-sent',
        { type: 'compliance_deadline', id },
        {
          clientId: deadline.clientId,
          to: target.to,
          recipientId: target.id,
          outcomes: rows.map((r) => ({ channel: r.channel, status: r.status })),
        },
      );
    });
    if (rows.some((r) => r.status === 'FAILED')) {
      this.logger.warn(`reminder of deadline ${id}: not every copy went out`);
    }
  }

  /** The request's bell item for one login, with its email in the outbox. */
  private async itemOf(businessId: string, key: string, userId: string) {
    const row = await this.database.forBusiness(businessId).notification.findFirst({
      where: { businessId, recipientUserId: userId, eventKey: key },
      select: {
        id: true,
        deliveries: {
          where: { channel: 'EMAIL' },
          select: { id: true, status: true, attempts: true },
        },
      },
    });
    return row && { id: row.id, delivery: row.deliveries[0] ?? null };
  }

  /** The recorded tries of one request for one recipient, oldest first. */
  private async triesOf(
    tx: TxClient,
    businessId: string,
    deadlineId: string,
    requestId: string,
    recipientId: string,
  ) {
    const ids = CHANNELS.flatMap((c) =>
      Array.from({ length: MAX_TRIES }, (_, n) =>
        reminderSendId(deadlineId, requestId, recipientId, c, n),
      ),
    );
    return tx.complianceReminderSend.findMany({
      where: { businessId, deadlineId, id: { in: ids } },
      orderBy: { createdAt: 'asc' },
      select: { channel: true, status: true },
    });
  }

  private async resultOf(
    tx: TxClient,
    businessId: string,
    deadlineId: string,
    requestId: string,
    targets: Target[],
  ): Promise<SendReminderNowResult> {
    const results: SendReminderNowResult['results'] = [];
    for (const t of targets) {
      const tries = await this.triesOf(tx, businessId, deadlineId, requestId, t.id);
      for (const channel of CHANNELS) {
        const sent = tries.some((r) => r.channel === channel && r.status === 'SENT');
        results.push({
          to: t.to,
          recipient: t.name,
          channel,
          status: sent ? 'SENT' : 'FAILED',
        });
      }
    }
    return {
      requestId,
      results,
      failed: results.filter((r) => r.status === 'FAILED').length,
    };
  }

  /** Who a reminder would reach now, or why it cannot go out. 404 outside the caller's reach. */
  private async audience(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    id: string,
  ): Promise<Audience> {
    const d = await tx.complianceDeadline.findFirst({
      where: { AND: [{ businessId, id }, reachWhere(actor)] },
      select: {
        clientId: true,
        status: true,
        archivedAt: true,
        clientVisible: true,
        client: { select: { assignedUserId: true } },
        assignedMember: {
          select: {
            userId: true,
            role: true,
            status: true,
            user: { select: { name: true, email: true } },
          },
        },
      },
    });
    if (!d) throw errors.notFound();
    const m = d.assignedMember;
    // The bell's own rule: an Owner or Admin, or the member the client is assigned to.
    const reachable =
      m?.status === 'ACTIVE' &&
      (m.role === 'OWNER' || m.role === 'ADMIN' || d.client.assignedUserId === m.userId);
    const blocked: ReminderBlock | null = d.archivedAt
      ? 'ARCHIVED'
      : !(OPEN_STATUSES as readonly string[]).includes(d.status)
        ? 'CLOSED'
        : !m
          ? 'NO_ASSIGNEE'
          : !reachable
            ? 'ASSIGNEE_UNAVAILABLE'
            : null;
    const login = d.clientVisible
      ? await tx.clientAccount.findFirst({
          where: { businessId, clientId: d.clientId, portalRole: 'PRIMARY', status: 'ACTIVE' },
          select: { id: true, userId: true, email: true, user: { select: { name: true } } },
        })
      : null;
    return {
      clientId: d.clientId,
      blocked,
      staff:
        m && reachable
          ? {
              to: 'STAFF',
              id: m.userId,
              userId: m.userId,
              name: m.user.name,
              email: m.user.email,
              channels: [...CHANNELS],
            }
          : null,
      client: login && {
        to: 'CLIENT',
        id: login.id,
        userId: login.userId,
        name: login.user.name,
        email: login.email,
        channels: [...CHANNELS],
      },
      clientBlocked: !d.clientVisible ? 'NOT_VISIBLE' : login ? null : 'NO_LOGIN',
    };
  }

  /** The latest tries by hand, with an email the outbox delivered after its try failed. */
  private async history(
    tx: TxClient,
    businessId: string,
    deadlineId: string,
  ): Promise<ReminderSend[]> {
    const rows = await tx.complianceReminderSend.findMany({
      where: { businessId, deadlineId, kind: 'MANUAL' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: HISTORY,
      select: {
        id: true,
        createdAt: true,
        channel: true,
        status: true,
        sentByUserId: true,
        recipientUserId: true,
        recipientClientAccountId: true,
        recipientClientAccount: { select: { user: { select: { name: true } } } },
      },
    });
    const names = await memberNames(
      tx,
      businessId,
      rows.flatMap((r) => [r.sentByUserId, r.recipientUserId]),
    );
    const later = await this.deliveredLater(
      tx,
      businessId,
      deadlineId,
      rows.filter((r) => r.status === 'FAILED' && r.channel === 'EMAIL'),
    );
    return rows.map((r) => ({
      id: r.id,
      sentAt: r.createdAt.toISOString(),
      sentBy: r.sentByUserId ? (names.get(r.sentByUserId) ?? null) : null,
      to: r.recipientUserId ? 'STAFF' : 'CLIENT',
      recipient: r.recipientUserId
        ? (names.get(r.recipientUserId) ?? 'A team member')
        : (r.recipientClientAccount?.user.name ?? 'The client'),
      channel: r.channel,
      status: r.status,
      deliveredLaterAt: later.get(r.id)?.toISOString() ?? null,
    }));
  }

  private async deliveredLater(
    tx: TxClient,
    businessId: string,
    deadlineId: string,
    failed: {
      id: string;
      recipientUserId: string | null;
      recipientClientAccountId: string | null;
    }[],
  ): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    if (failed.length === 0) return out;
    const where: Prisma.NotificationWhereInput = {
      businessId,
      entityType: 'compliance_deadline',
      entityId: deadlineId,
      deliveries: { some: { channel: 'EMAIL', status: 'SENT' } },
    };
    const items = await tx.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        eventKey: true,
        deliveries: { where: { channel: 'EMAIL', status: 'SENT' }, select: { sentAt: true } },
      },
    });
    for (const item of items) {
      const requestId = item.eventKey?.split(':')[2];
      const sentAt = item.deliveries[0]?.sentAt;
      if (!requestId || !sentAt) continue;
      for (const f of failed) {
        const recipient = f.recipientUserId ?? f.recipientClientAccountId ?? '';
        const tries = Array.from({ length: MAX_TRIES }, (_, n) =>
          reminderSendId(deadlineId, requestId, recipient, 'EMAIL', n),
        );
        if (tries.includes(f.id)) out.set(f.id, sentAt);
      }
    }
    return out;
  }
}
