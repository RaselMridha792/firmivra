import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { memberNumber } from '../staff-phone/staff-phone.service.js';
import type { Database, TxClient } from '@firmivra/db';
import {
  type DeliveryChannel,
  type MarkAllNotificationsReadResponse,
  type PortalAnnouncementSettings,
  NotificationCategory,
  type NotificationItem,
  type NotificationList,
  type NotificationPreferences,
  type NotificationTargetKind,
  NotificationTargetKind as TargetKind,
  type UpdateNotificationPreferencesRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { announcementSettingsOf } from '../client-portal/announcement-policy.js';
import { DATABASE } from '../database/database.module.js';
import { platformRestriction, settingLocked } from '../settings/setting-precedence.js';
import {
  DEFAULT_CHOICE,
  isLockedCategory,
  PreferenceSource,
  textsStopped,
} from '../notify/preferences.js';
import { decodeTimeCursor, encodeTimeCursor } from '../workspaces/paging.js';
import { notificationText, type Side } from './notification-text.js';

/** Whose notifications: the signed-in person (AuthGuard) in the firm TenantGuard resolved. */
export interface Me {
  businessId: string;
  userId: string;
  side: Side;
  /** The client login (portal side). */
  clientAccountId?: string;
}

type ListQuery = { unreadOnly: boolean; cursor?: string; limit: number };
type UpdateBody = z.output<typeof UpdateNotificationPreferencesRequest>;

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });

const itemSelect = {
  id: true,
  category: true,
  type: true,
  entityType: true,
  entityId: true,
  payload: true,
  readAt: true,
  createdAt: true,
} as const;
type Row = {
  id: string;
  category: NotificationCategory;
  type: string;
  entityType: string;
  entityId: string;
  payload: unknown;
  readAt: Date | null;
  createdAt: Date;
};

type ClientIds = (tx: TxClient, businessId: string, ids: string[]) => Promise<Map<string, string>>;
const byId = (rows: { id: string; clientId: string }[]) =>
  new Map(rows.map((r) => [r.id, r.clientId]));

/**
 * The client each record belongs to, for `target.clientId` on the firm site, read from the record
 * itself (never the payload). Kinds without a client page answer null.
 */
const CLIENT_OF: Partial<Record<NotificationTargetKind, ClientIds>> = {
  document: async (tx, businessId, ids) =>
    byId(
      await tx.document.findMany({
        where: { businessId, id: { in: ids } },
        select: { id: true, clientId: true },
      }),
    ),
  document_request: async (tx, businessId, ids) =>
    byId(
      await tx.documentRequest.findMany({
        where: { businessId, id: { in: ids } },
        select: { id: true, clientId: true },
      }),
    ),
  intake: async (tx, businessId, ids) => {
    const rows = await tx.intake.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, engagement: { select: { clientId: true } } },
    });
    return new Map(rows.flatMap((r) => (r.engagement ? [[r.id, r.engagement.clientId]] : [])));
  },
  engagement: async (tx, businessId, ids) =>
    byId(
      await tx.engagement.findMany({
        where: { businessId, id: { in: ids } },
        select: { id: true, clientId: true },
      }),
    ),
  // BK-CP3: a bookkeeping client, by its engagement's client.
  bookkeeping_client: async (tx, businessId, ids) => {
    const rows = await tx.bookkeepingProfile.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, engagement: { select: { clientId: true } } },
    });
    return new Map(rows.map((r) => [r.id, r.engagement.clientId]));
  },
  tax_return: async (tx, businessId, ids) =>
    byId(
      await tx.taxReturn.findMany({
        where: { businessId, id: { in: ids } },
        select: { id: true, clientId: true },
      }),
    ),
  // A lead's thread (r1_message_thread_lead) has no client: it is left out.
  message_thread: async (tx, businessId, ids) =>
    byId(
      (
        await tx.messageThread.findMany({
          where: { businessId, id: { in: ids } },
          select: { id: true, clientId: true },
        })
      ).flatMap((t) => (t.clientId ? [{ id: t.id, clientId: t.clientId }] : [])),
    ),
  appointment: async (tx, businessId, ids) =>
    byId(
      (
        await tx.appointment.findMany({
          where: { businessId, id: { in: ids } },
          select: { id: true, clientId: true },
        })
      ).flatMap((a) => (a.clientId ? [{ id: a.id, clientId: a.clientId }] : [])),
    ),
  invoice: async (tx, businessId, ids) =>
    byId(
      await tx.invoice.findMany({
        where: { businessId, id: { in: ids } },
        select: { id: true, clientId: true },
      }),
    ),
};

/**
 * The bell, the Notification Center and the preferences of the signed-in person (R6 step 7;
 * docs/api/notifications.yaml). Every query filters by the firm (row-level security and the
 * `businessId` column) and by the person: another person's item is 404, also in the same firm.
 */
@Injectable()
export class NotificationsService {
  private readonly preferences: PreferenceSource;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {
    this.preferences = new PreferenceSource(database);
  }

  private inFirm<T>(me: Me, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId: me.businessId }, fn);
  }

  private mine(me: Me) {
    return { businessId: me.businessId, recipientUserId: me.userId };
  }

  /** Newest first; the cursor is the last item's (createdAt, id), so marking read never shifts a page. */
  async list(me: Me, query: ListQuery): Promise<NotificationList> {
    const after = query.cursor === undefined ? null : decodeTimeCursor(query.cursor);
    return this.inFirm(me, async (tx) => {
      const rows = await tx.notification.findMany({
        where: {
          ...this.mine(me),
          ...(query.unreadOnly ? { readAt: null } : {}),
          ...(after
            ? {
                OR: [
                  { createdAt: { lt: after.at } },
                  { createdAt: after.at, id: { lt: after.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        select: itemSelect,
      });
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: await this.items(tx, me, page),
        nextCursor:
          rows.length > query.limit && last
            ? encodeTimeCursor({ at: last.createdAt, id: last.id })
            : null,
        unreadCount: await tx.notification.count({ where: { ...this.mine(me), readAt: null } }),
      };
    });
  }

  async unreadCount(me: Me): Promise<{ count: number }> {
    const count = await this.database
      .forBusiness(me.businessId)
      .notification.count({ where: { ...this.mine(me), readAt: null } });
    return { count };
  }

  /** Marks one read; a repeat keeps the first readAt. Not the caller's own: 404. */
  async markRead(me: Me, id: string): Promise<NotificationItem> {
    return this.inFirm(me, async (tx) => {
      await tx.notification.updateMany({
        where: { ...this.mine(me), id, readAt: null },
        data: { readAt: new Date() },
      });
      const row = await tx.notification.findFirst({
        where: { ...this.mine(me), id },
        select: itemSelect,
      });
      if (!row) throw notFound();
      const [item] = await this.items(tx, me, [row]);
      if (!item) throw notFound();
      return item;
    });
  }

  /** Every unread item that is not newer than this request. */
  async markAllRead(me: Me): Promise<MarkAllNotificationsReadResponse> {
    const now = new Date();
    const { count } = await this.database.forBusiness(me.businessId).notification.updateMany({
      where: { ...this.mine(me), readAt: null, createdAt: { lte: now } },
      data: { readAt: now },
    });
    return { marked: count };
  }

  async getPreferences(me: Me): Promise<NotificationPreferences> {
    return this.answer(
      me,
      await this.texts(me),
      await this.announcements(me),
      await platformRestriction(this.database, 'notifications.sms'),
    );
  }

  /**
   * CP-3d: the firm's announcement policy, for a client while the firm's announcements are on;
   * null otherwise (the firm's staff never get announcements, so their preferences omit them).
   */
  private async announcements(me: Me): Promise<PortalAnnouncementSettings | null> {
    if (me.side === 'staff') return null;
    const policy = await announcementSettingsOf(this.database, me.businessId);
    return policy.enabled ? policy : null;
  }

  /**
   * Upserts each category given (only the switches given change), in one transaction, and audits
   * the change: the categories and switches only (consent to texts). `sms: true` while SMS is not
   * offered is 400, and so is `email: false`: every notice is about the person's own account or
   * services, so its email is always on (staff: Octavia's review of Oct 18; clients: Client
   * Portal guide 9.2). CP-3d: a client's ANNOUNCEMENTS follow the firm's policy instead: email
   * off only while the firm leaves it to them, a locked channel 400 CHANNEL_LOCKED; staff, or a
   * client while the firm's announcements are off, can't choose them (400).
   */
  async updatePreferences(me: Me, body: UpdateBody): Promise<NotificationPreferences> {
    // CP-3d: a client's announcements follow the firm's policy for each channel.
    const policy = await this.announcements(me);
    const announcement = body.items.find((i) => i.category === 'ANNOUNCEMENTS');
    if (announcement && !policy) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Announcements are not sent to you',
        details: [{ path: 'items', message: 'No announcement notices to choose' }],
      });
    }
    if (
      announcement &&
      policy &&
      ((announcement.email !== undefined && policy.emailPolicy !== 'CLIENT_CHOICE') ||
        (announcement.sms === true && policy.smsPolicy === 'OFF'))
    ) {
      throw new BadRequestException({
        code: 'CHANNEL_LOCKED',
        message: 'Your firm sets how announcements reach you on this channel',
        details: [{ path: 'items', message: 'Set by the firm' }],
      });
    }
    if (body.items.some((i) => i.email === false && i.category !== 'ANNOUNCEMENTS')) {
      throw new BadRequestException({
        code: 'EMAIL_ALWAYS_ON',
        message:
          me.side === 'staff'
            ? "Email notices are always on for the firm's staff"
            : 'Email notices about your account and services are always on',
        details: [{ path: 'items', message: 'Email cannot be switched off' }],
      });
    }
    // SA-SYS-F8: while Firmivra restricts texts for everyone, no one turns them on.
    const smsRestriction = await platformRestriction(this.database, 'notifications.sms');
    if (smsRestriction && body.items.some((i) => i.sms === true))
      throw settingLocked(smsRestriction.reason);
    const texts = await this.texts(me);
    if (!texts.offered && body.items.some((i) => i.sms === true)) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: texts.stopped
          ? 'You stopped text messages from this firm. Ask them to turn texts back on.'
          : 'Text messages are not available for you yet',
        details: [
          {
            path: 'items',
            message: texts.stopped ? 'SMS is stopped' : 'SMS is not offered: add a phone number',
          },
        ],
      });
    }
    await this.inFirm(me, async (tx) => {
      for (const item of body.items) {
        const set = {
          ...(item.email === undefined ? {} : { email: item.email }),
          ...(item.sms === undefined ? {} : { sms: item.sms }),
        };
        await tx.notificationPreference.upsert({
          where: {
            businessId_userId_category: {
              businessId: me.businessId,
              userId: me.userId,
              category: item.category,
            },
          },
          create: {
            businessId: me.businessId,
            userId: me.userId,
            category: item.category,
            ...DEFAULT_CHOICE,
            ...set,
          },
          update: set,
        });
      }
      await this.audit.logIn(
        tx,
        'notification_preferences.updated',
        { type: 'user', id: me.userId },
        { items: body.items.map((i) => ({ category: i.category, email: i.email, sms: i.sms })) },
        { businessId: me.businessId, actorUserId: me.userId },
      );
    });
    return this.answer(me, texts, policy, smsRestriction);
  }

  /**
   * q27 (Rasel, Oct 8): the SMS switch shows for a client with a phone number on their login; it
   * only stores the choice, and no text goes out until SMS is switched on in config. Not while
   * the client's texts are stopped at this firm (a STOP reply, an unsubscribe: Client Portal guide
   * 7.5). The firm's staff need a verified mobile number (Rasel, Oct 24): a code by text on My
   * Settings (staff-phone/), which the database clears when the number changes.
   */
  private async texts(me: Me): Promise<{ offered: boolean; stopped: boolean }> {
    const scope = this.database.forBusiness(me.businessId);
    if (me.side === 'staff') {
      // R2 NEW2: this firm's number for the member when the Owner set one, else their own.
      const number = await memberNumber(this.database, me.businessId, me.userId);
      return { offered: Boolean(number.phone && number.verifiedAt), stopped: false };
    }
    const [user, account] = await Promise.all([
      scope.user.findFirst({ where: { id: me.userId }, select: { phone: true } }),
      scope.clientAccount.findFirst({
        where: { businessId: me.businessId, userId: me.userId },
        select: { clientId: true },
      }),
    ]);
    const stopped = await textsStopped(scope, me.businessId, account?.clientId);
    return { offered: Boolean(user?.phone) && !stopped, stopped };
  }

  private async answer(
    me: Me,
    texts: { offered: boolean; stopped: boolean },
    policy: PortalAnnouncementSettings | null,
    /** SA-SYS-F8: a platform restriction on texts: every SMS switch shows off and locked. */
    smsRestriction: { reason: string } | null = null,
  ): Promise<NotificationPreferences> {
    const restricted = smsRestriction !== null;
    const saved = await this.preferences.choices(me.businessId, me.userId);
    const channels: DeliveryChannel[] = texts.offered ? ['EMAIL', 'SMS'] : ['EMAIL'];
    return {
      channels,
      smsStopped: texts.stopped,
      items: NotificationCategory.options
        // CP-3d: announcements only for a client, while the firm's are on.
        .filter((category) => category !== 'ANNOUNCEMENTS' || policy !== null)
        .map((category) => {
          const locked = isLockedCategory(category);
          const choice = locked ? DEFAULT_CHOICE : (saved.get(category) ?? DEFAULT_CHOICE);
          if (category === 'ANNOUNCEMENTS' && policy) {
            const smsOff = policy.smsPolicy === 'OFF';
            return {
              category,
              email:
                policy.emailPolicy === 'CLIENT_CHOICE'
                  ? choice.email
                  : policy.emailPolicy === 'REQUIRED',
              sms: !restricted && !smsOff && texts.offered && choice.sms,
              locked,
              emailLocked: policy.emailPolicy !== 'CLIENT_CHOICE',
              smsLocked: restricted || smsOff,
            };
          }
          // Email always goes: a row stored off before this rule reads as on.
          return {
            category,
            email: true,
            sms: !restricted && texts.offered && choice.sms,
            locked,
            emailLocked: true,
            smsLocked: restricted,
          };
        }),
    };
  }

  /**
   * Compliance Review 3: a client's reminders of deadlines the firm has since hidden from them (or
   * archived): the item stays, without the deadline's name or date.
   */
  private async hiddenDeadlines(tx: TxClient, me: Me, rows: Row[]): Promise<Set<string>> {
    const about =
      me.side === 'staff' ? [] : rows.filter((r) => r.entityType === 'compliance_deadline');
    if (about.length === 0) return new Set();
    const shown = await tx.complianceDeadline.findMany({
      where: {
        businessId: me.businessId,
        id: { in: about.map((r) => r.entityId) },
        clientVisible: true,
        archivedAt: null,
      },
      select: { id: true },
    });
    const visible = new Set(shown.map((d) => d.id));
    return new Set(about.filter((r) => !visible.has(r.entityId)).map((r) => r.id));
  }

  /** Rows as items: text made per event and side; the firm site's clientId from the record. */
  private async items(tx: TxClient, me: Me, rows: Row[]): Promise<NotificationItem[]> {
    const clients = new Map<string, string>();
    if (me.side === 'staff') {
      const byKind = new Map<NotificationTargetKind, string[]>();
      for (const row of rows) {
        const kind = TargetKind.safeParse(row.entityType);
        if (kind.success) byKind.set(kind.data, [...(byKind.get(kind.data) ?? []), row.entityId]);
      }
      for (const [kind, ids] of byKind) {
        const found = await CLIENT_OF[kind]?.(tx, me.businessId, [...new Set(ids)]);
        for (const [id, clientId] of found ?? []) clients.set(`${kind}:${id}`, clientId);
      }
    }
    const hidden = await this.hiddenDeadlines(tx, me, rows);
    return rows.flatMap((row) => {
      const kind = TargetKind.safeParse(row.entityType);
      if (!kind.success) return [];
      return [
        {
          id: row.id,
          category: row.category,
          ...notificationText(
            row.type,
            row.category,
            hidden.has(row.id) ? {} : row.payload,
            me.side,
          ),
          target: {
            kind: kind.data,
            id: row.entityId,
            clientId: clients.get(`${kind.data}:${row.entityId}`) ?? null,
          },
          readAt: row.readAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        },
      ];
    });
  }
}
