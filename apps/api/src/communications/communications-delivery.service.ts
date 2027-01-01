import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import { AnnouncementPlace } from '@firmivra/types';
import { inJobSlot } from '../common/job-slots.js';
import { AuditService } from '../audit/audit.service.js';
import { announcementSettingsIn } from '../client-portal/announcement-policy.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { liveAnnouncement, Notifier } from '../notifications/notifier.js';
import { fill } from '../templates/merge-fields.js';
import {
  CommunicationAudienceService,
  e164,
  FAILURE_CODE,
  keyOf,
  type Person,
} from './communications-audience.service.js';
import {
  type CommunicationProvider,
  CommunicationProviders,
  type DeliveryMessage,
  DeliveryError,
} from './communications-provider.js';
import { BOUNCED_SOFT, bounceCode, INTERRUPTED, MISSING_VALUE } from './communications.common.js';
import { CommunicationsService } from './communications.service.js';
import { FIRMIVRA_MAIL, HELD_ON_DEV } from './firmivra-mail.js';
import { announcementEmailHtml, announcementUnsubscribeUrl } from './announcement-email.js';
import { campaignEmailHtml, campaignFirm, withFirmText } from './campaign-email.js';
import { scanOf, type StoredAttachment, storedAttachments } from './communication-attachments.js';
import type { EmailEvent } from '../notifications/email-events/email-event.js';
import type { EmailEventOutcome } from '../notifications/email-events/email-events.service.js';
import type { OutgoingAttachment } from '../notify/transports.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../storage/document-storage.js';
import { readBudget } from '../storage/read-budget.js';
import { campaignUnsubscribeToken } from '../templates/campaign-unsubscribe.js';
import {
  hashUnsubscribeToken,
  makeUnsubscribeToken,
  UNSUBSCRIBE_TOKEN_DAYS,
} from '../templates/template-links.service.js';

/** The job's advisory lock key: fixed, in a range no other module uses ("R5" = 0x5235). */
export const COMMUNICATION_LOCK_KEY = 0x5235_0100;
export const COMMUNICATION_JOB_INTERVAL_MS = 60_000;
const BATCH = 50;
const CAMPAIGNS_PER_FIRM = 10;
const BUDGET_MS = 20_000;
/** CP-3d: an announcement's notice goes out within a day of it going live, never later. */
const NOTICE_WINDOW_MS = 24 * 3_600_000;
/** CP-3d: notices per firm per run (the next run sends the rest; each goes once). */
const NOTICES_PER_FIRM = 100;
/** CP-3d: one notice per announcement and client (the Notifier's dedupe key). */
export const announcementNoticeKey = (communicationId: string, clientId: string) =>
  `announcement.published:${communicationId}:${clientId}`;
/** A message that keeps being refused for a retryable reason is given up on after this long. */
const GIVE_UP_MS = 2 * 3_600_000;
/** A send taken this long ago with no result stopped half way (a restart). */
const STALE_MS = 10 * 60_000;

/**
 * COMMUNICATION_JOBS=on|off: run the job in this API task. Default on, off under NODE_ENV=test
 * (tests call `run()` themselves). Any other value is refused at boot.
 */
export function communicationJobsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.COMMUNICATION_JOBS;
  if (value === undefined || value === '') return env.NODE_ENV !== 'test';
  if (value === 'on' || value === 'off') return value === 'on';
  throw new Error('COMMUNICATION_JOBS must be "on" or "off"');
}

export interface DeliveryRunOptions {
  now?: Date;
  /** Only these firms (tests); otherwise every ACTIVE firm. */
  businessIds?: string[];
}
export type DeliveryRunResult =
  | { skipped: true }
  | {
      skipped: false;
      started: number;
      sent: number;
      failed: number;
      /** CP-3d: announcement notices sent (one per client and announcement). */
      notices: number;
      /** R3-R05: announcement emails sent to clients without a portal login. */
      announcementEmails: number;
    };

/** A normalized provider event (the webhook routes of a provider adapter produce these). */
export interface ProviderEvent {
  communicationId: string;
  recipientId?: string;
  providerMessageId?: string;
  type: 'DELIVERED' | 'OPENED' | 'CLICKED' | 'BOUNCED' | 'COMPLAINED' | 'UNSUBSCRIBED' | 'FAILED';
  /** The provider's own id for the event: the same one twice is applied once. */
  providerEventId: string;
  occurredAt: Date;
  detailCode?: string;
}

/** A campaign event's type for each SES event we act on. */
const EVENT_TYPE = {
  DELIVERY: 'DELIVERED',
  BOUNCE: 'BOUNCED',
  COMPLAINT: 'COMPLAINED',
} as const;

/** The client or lead behind one recipient row, as they are now. */
const personOf = (r: {
  clientId: string | null;
  leadId: string | null;
  client: { displayName: string; email: string | null; phone: string | null } | null;
  lead?: {
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  } | null;
}): Person =>
  r.clientId
    ? {
        kind: 'CLIENT',
        id: r.clientId,
        name: r.client?.displayName ?? '',
        email: r.client?.email ?? null,
        phone: r.client?.phone ?? null,
      }
    : {
        kind: 'LEAD',
        id: r.leadId as string,
        name: `${r.lead?.firstName ?? ''} ${r.lead?.lastName ?? ''}`.trim(),
        email: r.lead?.email ?? null,
        phone: r.lead?.phone ?? null,
      };

/** What became of one message: accepted, held on a test site, refused for good, or try later. */
type Outcome =
  | { kind: 'sent'; messageId: string }
  | { kind: 'held' }
  | { kind: 'later' }
  | { kind: 'failed'; code: string };

const CODE = /^[a-z][a-z0-9_]{0,59}$/;
const safeCode = (c: string, fallback = 'provider_error') => (CODE.test(c) ? c : fallback);

/**
 * Delivery: starts scheduled campaigns when their time comes, hands each queued recipient's message
 * to the connected provider's adapter, and folds the provider's events back into the results. In
 * process like the other jobs; one Postgres advisory lock so only one API task runs it at a time.
 */
@Injectable()
export class CommunicationDelivery implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('CommunicationDelivery');
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly campaigns: CommunicationsService,
    private readonly audiences: CommunicationAudienceService,
    private readonly providers: CommunicationProviders,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    @Inject(ENV) private readonly env: Env,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
  ) {}

  onApplicationBootstrap(): void {
    if (communicationJobsOn()) this.start();
  }

  onModuleDestroy(): void {
    this.stop();
  }

  start(intervalMs = COMMUNICATION_JOB_INTERVAL_MS): void {
    if (this.timers.length > 0) return;
    this.timers = [
      setTimeout(() => void this.tick(), 30_000),
      setInterval(() => void this.tick(), intervalMs),
    ];
    for (const timer of this.timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await inJobSlot(() => this.run());
    } catch (error) {
      this.logger.error(`tick failed (${error instanceof Error ? error.name : 'Error'})`);
    } finally {
      this.running = false;
    }
  }

  /** One run under the lock; `{ skipped: true }` when another task holds it. */
  async run(options: DeliveryRunOptions = {}): Promise<DeliveryRunResult> {
    const total = { started: 0, sent: 0, failed: 0, notices: 0, announcementEmails: 0 };
    try {
      return await this.database.withScope(
        { kind: 'platform' },
        async (tx) => {
          const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(${COMMUNICATION_LOCK_KEY}::bigint) AS locked`;
          if (!row?.locked) return { skipped: true } as const;
          const now = options.now ?? new Date();
          const deadline = Date.now() + BUDGET_MS;
          const firms = await this.database.forPlatform().business.findMany({
            where: {
              status: 'ACTIVE',
              ...(options.businessIds ? { id: { in: options.businessIds } } : {}),
            },
            select: { id: true },
            orderBy: { id: 'asc' },
          });
          for (const { id } of firms) {
            if (Date.now() > deadline) break;
            const r = await this.firm(id, now, deadline).catch((error: unknown) => {
              this.logger.warn(
                `firm ${id} failed (${error instanceof Error ? error.name : 'Error'})`,
              );
              return { started: 0, sent: 0, failed: 0, notices: 0, announcementEmails: 0 };
            });
            total.started += r.started;
            total.sent += r.sent;
            total.failed += r.failed;
            total.notices += r.notices;
            total.announcementEmails += r.announcementEmails;
          }
          return { skipped: false, ...total } as const;
        },
        { timeout: 30_000 },
      );
    } catch (error) {
      this.logger.warn(`run failed (${error instanceof Error ? error.name : 'Error'})`);
      return { skipped: false, ...total };
    }
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  private async firm(businessId: string, now: Date, deadline: number) {
    // A send that stopped half way may have gone out: it is never sent again on its own.
    await this.inFirm(businessId, (tx) =>
      tx.communicationRecipient.updateMany({
        where: {
          businessId,
          status: 'QUEUED',
          sentAt: { lt: new Date(now.getTime() - STALE_MS) },
        },
        data: { status: 'FAILED', failureCode: INTERRUPTED },
      }),
    );
    const due = await this.inFirm(businessId, (tx) =>
      tx.communication.findMany({
        where: { businessId, status: 'SCHEDULED', scheduledFor: { lte: now } },
        select: { id: true },
        orderBy: [{ scheduledFor: 'asc' }, { id: 'asc' }],
        take: CAMPAIGNS_PER_FIRM,
      }),
    );
    let started = 0;
    for (const { id } of due) {
      const done = await this.inFirm(businessId, (tx) =>
        this.campaigns.startDue(tx, businessId, id, now),
      ).catch((error: unknown) => {
        this.logger.warn(`start ${id} failed (${error instanceof Error ? error.name : 'Error'})`);
        return null;
      });
      if (done === 'started') started++;
    }
    const going = await this.inFirm(businessId, (tx) =>
      tx.communication.findMany({
        where: {
          businessId,
          status: 'SENDING',
          channel: { in: ['EMAIL', 'SMS'] },
          recipients: { some: { status: 'QUEUED', sentAt: null } },
        },
        select: { id: true },
        orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
        take: CAMPAIGNS_PER_FIRM,
      }),
    );
    let sent = 0;
    let failed = 0;
    for (const { id } of going) {
      if (Date.now() > deadline) break;
      const r = await this.deliver(businessId, id, now, deadline).catch((error: unknown) => {
        this.logger.warn(`deliver ${id} failed (${error instanceof Error ? error.name : 'Error'})`);
        return { sent: 0, failed: 0 };
      });
      sent += r.sent;
      failed += r.failed;
    }
    // A campaign with nothing left to send is finished.
    const open = await this.inFirm(businessId, (tx) =>
      tx.communication.findMany({
        where: {
          businessId,
          status: 'SENDING',
          channel: { in: ['EMAIL', 'SMS'] },
          recipients: { none: { status: 'QUEUED' } },
        },
        select: { id: true },
        take: CAMPAIGNS_PER_FIRM,
      }),
    );
    for (const { id } of open) await this.finish(businessId, id);
    const notices = await this.announcementNotices(businessId, now).catch((error: unknown) => {
      this.logger.warn(`notices failed (${error instanceof Error ? error.name : 'Error'})`);
      return 0;
    });
    const announcementEmails = await this.announcementEmails(businessId, now, deadline).catch(
      (error: unknown) => {
        this.logger.warn(
          `announcement emails failed (${error instanceof Error ? error.name : 'Error'})`,
        );
        return 0;
      },
    );
    return { started, sent, failed, notices, announcementEmails };
  }

  /**
   * CP-3d (the lead's decision 3a): each announcement that went live in the last day (published,
   * or its window opened) sends a short notice to each client it was published to who has an
   * ACTIVE PRIMARY login and no notice for it yet. The Notifier writes the bell item and the email
   * and text copies; NotifyService applies the firm's channel policy and the client's choice.
   * None while the firm's announcements are off, nor for one the portal hides (a dashboard one
   * while the firm keeps them off the dashboard). The key makes each notice go once.
   */
  private async announcementNotices(businessId: string, now: Date): Promise<number> {
    const since = new Date(now.getTime() - NOTICE_WINDOW_MS);
    const plan = await this.inFirm(businessId, async (tx) => {
      const policy = await announcementSettingsIn(tx, businessId);
      if (!policy.enabled) return null;
      const live = await tx.communication.findMany({
        where: {
          businessId,
          ...liveAnnouncement(now),
          OR: [{ sentAt: { gt: since } }, { publishStartsAt: { gt: since } }],
        },
        select: { id: true, visibility: true },
        orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
        take: CAMPAIGNS_PER_FIRM,
      });
      const shown = live.filter(
        (a) =>
          policy.onDashboard ||
          (AnnouncementPlace.safeParse(a.visibility).data ?? 'dashboard') !== 'dashboard',
      );
      const due: { communicationId: string; clientId: string }[] = [];
      for (const a of shown) {
        if (due.length >= NOTICES_PER_FIRM) break;
        const recipients = await tx.communicationRecipient.findMany({
          where: {
            businessId,
            communicationId: a.id,
            clientId: { not: null },
            status: { not: 'NOT_SENT' },
          },
          select: { clientId: true },
        });
        const clientIds = recipients.flatMap((r) => (r.clientId ? [r.clientId] : []));
        if (clientIds.length === 0) continue;
        const logins = await tx.clientAccount.findMany({
          where: {
            businessId,
            clientId: { in: clientIds },
            portalRole: 'PRIMARY',
            status: 'ACTIVE',
          },
          select: { clientId: true },
        });
        const reached = [...new Set(logins.flatMap((l) => (l.clientId ? [l.clientId] : [])))];
        const sent = new Set(
          (
            await tx.notification.findMany({
              where: {
                businessId,
                eventKey: { in: reached.map((c) => announcementNoticeKey(a.id, c)) },
              },
              select: { eventKey: true },
            })
          ).map((n) => n.eventKey),
        );
        for (const clientId of reached) {
          if (due.length >= NOTICES_PER_FIRM) break;
          if (!sent.has(announcementNoticeKey(a.id, clientId)))
            due.push({ communicationId: a.id, clientId });
        }
      }
      return { policy, due };
    });
    if (!plan) return 0;
    let notices = 0;
    for (const { communicationId, clientId } of plan.due) {
      const result = await this.notifier.notify({
        businessId,
        event: 'announcement.published',
        recordId: communicationId,
        clientId,
        eventKey: announcementNoticeKey(communicationId, clientId),
        // NotifyService checks each copy against the policy and the client's choice again.
        channels: {
          inApp: true,
          email: plan.policy.emailPolicy !== 'OFF',
          sms: plan.policy.smsPolicy !== 'OFF',
        },
      });
      notices += result.written;
    }
    return notices;
  }

  /**
   * R3-R05: a live announcement's clients without a portal login get it by email, through
   * Firmivra Mail (held on a test site like any campaign email). Each email carries a new no-login
   * unsubscribe link (only its hash is stored, 30 days); it stops announcement emails only. None
   * while the firm's announcements are off; they wait, queued, until it turns them on again. As
   * they can wait, each client's opt-outs and address are checked again right before the send.
   */
  private async announcementEmails(
    businessId: string,
    now: Date,
    deadline: number,
  ): Promise<number> {
    if (Date.now() > deadline) return 0;
    const adapter = this.providers.get(FIRMIVRA_MAIL);
    const prepared = await this.inFirm(businessId, async (tx) => {
      const policy = await announcementSettingsIn(tx, businessId);
      if (!policy.enabled) return null;
      const waiting = await tx.communicationRecipient.findMany({
        where: {
          businessId,
          status: 'QUEUED',
          sentAt: null,
          clientId: { not: null },
          communication: liveAnnouncement(now),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: BATCH,
        include: {
          client: { select: { displayName: true, email: true, phone: true } },
          communication: {
            select: { subject: true, body: true, fromName: true, replyTo: true },
          },
        },
      });
      const { reasons } = await this.audiences.announcementReach(
        { tx, businessId },
        waiting.map(personOf),
      );
      const queued: ((typeof waiting)[number] & { person: Person })[] = [];
      for (const r of waiting) {
        const person = personOf(r);
        const reason = reasons.get(keyOf(person));
        if (!reason) queued.push({ ...r, person });
        else
          await tx.communicationRecipient.updateMany({
            where: { businessId, id: r.id, status: 'QUEUED' },
            data: { status: 'NOT_SENT', failureCode: FAILURE_CODE[reason] },
          });
      }
      if (!queued.length) return null;
      const [firm, custom] = await Promise.all([
        campaignFirm(tx, businessId, this.env.PORTAL_BASE_URL),
        tx.customMergeField.findMany({
          where: { businessId },
          select: { key: true, label: true, fallback: true },
        }),
      ]);
      const expiresAt = new Date(now.getTime() + UNSUBSCRIBE_TOKEN_DAYS * 24 * 3_600_000);
      const tokens = new Map<string, string>();
      for (const r of queued) {
        const token = makeUnsubscribeToken(businessId);
        await tx.announcementUnsubscribeToken.create({
          data: {
            businessId,
            tokenHash: hashUnsubscribeToken(token),
            recipientId: r.clientId as string,
            expiresAt,
          },
        });
        tokens.set(r.id, token);
      }
      return { queued, firm, custom, tokens };
    });
    if (!prepared) return 0;
    const { queued, firm, custom, tokens } = prepared;
    let sent = 0;
    for (const r of queued) {
      if (Date.now() > deadline) break;
      const to = r.person.email;
      if (!adapter || !to) {
        await this.settle(businessId, r, now, {
          kind: 'failed',
          code: adapter ? 'missing_address' : 'provider_error',
        });
        continue;
      }
      const values = this.campaigns.valuesFor(r.person, firm, custom);
      const c = r.communication;
      const link = announcementUnsubscribeUrl(
        this.env.PORTAL_BASE_URL,
        firm.slug,
        tokens.get(r.id) as string,
      );
      const message: DeliveryMessage = {
        channel: 'EMAIL',
        connectionId: FIRMIVRA_MAIL,
        businessId,
        to,
        fromName: c.fromName ?? firm.fromName,
        replyTo: c.replyTo ?? firm.replyTo,
        subject: c.subject ? fill(c.subject, values, 'text').text : firm.name,
        body: announcementEmailHtml(
          withFirmText(fill(c.body, values, 'html').text, firm),
          firm.name,
          link,
          firm.postalAddress ?? '',
        ),
        unsubscribeUrl: link,
        reference: r.id,
      };
      if (!(await this.claim(businessId, r.id, now, liveAnnouncement(now)))) continue;
      const age = now.getTime() - r.createdAt.getTime();
      const outcome = await this.handOver(adapter, message, age);
      await this.settle(businessId, r, now, outcome);
      if (outcome.kind === 'sent') sent++;
    }
    return sent;
  }

  /** Takes one waiting recipient right before its send, so no other pass can send it as well. */
  private async claim(
    businessId: string,
    id: string,
    now: Date,
    communication: Prisma.CommunicationWhereInput,
  ): Promise<boolean> {
    const taken = await this.inFirm(businessId, (tx) =>
      tx.communicationRecipient.updateMany({
        where: { businessId, id, status: 'QUEUED', sentAt: null, communication },
        data: { sentAt: now },
      }),
    );
    return taken.count === 1;
  }

  private async handOver(
    adapter: CommunicationProvider,
    message: DeliveryMessage,
    age: number,
  ): Promise<Outcome> {
    try {
      const out = await adapter.send(message);
      return { kind: 'sent', messageId: out.messageId.slice(0, 200) };
    } catch (error) {
      if (!(error instanceof DeliveryError)) return { kind: 'failed', code: 'provider_error' };
      if (error.retry && age <= GIVE_UP_MS) return { kind: 'later' };
      if (error.code === HELD_ON_DEV) return { kind: 'held' };
      return { kind: 'failed', code: safeCode(error.code) };
    }
  }

  /** Saves what became of one recipient, at once, in its own short write. */
  private async settle(
    businessId: string,
    r: { id: string; communicationId: string },
    now: Date,
    outcome: Outcome,
  ): Promise<void> {
    await this.inFirm(businessId, async (tx) => {
      const changed = await tx.communicationRecipient.updateMany({
        where: { businessId, id: r.id, status: 'QUEUED' },
        data:
          outcome.kind === 'sent'
            ? { status: 'SENT', sentAt: now, providerMessageId: outcome.messageId }
            : outcome.kind === 'later'
              ? { sentAt: null }
              : outcome.kind === 'held'
                ? { status: 'NOT_SENT', sentAt: null, failureCode: HELD_ON_DEV }
                : { status: 'FAILED', sentAt: null, failureCode: outcome.code },
      });
      // A held message is not an event: nothing was tried.
      if (changed.count === 0 || outcome.kind === 'later' || outcome.kind === 'held') return;
      // A campaign cancelled meanwhile takes no more events.
      const c = await tx.communication.findFirst({
        where: { businessId, id: r.communicationId },
        select: { status: true },
      });
      if (!c || c.status === 'CANCELLED') return;
      await tx.communicationEvent.create({
        data: {
          businessId,
          communicationId: r.communicationId,
          recipientId: r.id,
          type: outcome.kind === 'sent' ? 'SENT' : 'FAILED',
          occurredAt: now,
          detailCode: outcome.kind === 'sent' ? null : outcome.code,
        },
      });
    });
  }

  /** A campaign's files, read once for a batch; null when one cannot be read now. */
  private async filesOf(files: StoredAttachment[]): Promise<OutgoingAttachment[] | null> {
    const out: OutgoingAttachment[] = [];
    for (const f of files) {
      if (scanOf(f) !== 'CLEAN') return null;
      const content = await this.storage.read(f.s3Key).catch(() => null);
      if (!content) return null;
      out.push({ fileName: f.fileName, contentType: f.contentType, content });
    }
    return out;
  }

  /**
   * One batch of a campaign. Each recipient is taken, sent and saved on its own, so a restart
   * never sends the batch twice; consent and the address are checked again for each batch.
   */
  private async deliver(businessId: string, id: string, now: Date, deadline: number) {
    const total = { sent: 0, failed: 0 };
    const prepared = await this.inFirm(businessId, async (tx) => {
      const c = await tx.communication.findFirst({ where: { businessId, id, status: 'SENDING' } });
      if (!c || (c.channel !== 'EMAIL' && c.channel !== 'SMS')) return null;
      const conn = c.connectionId
        ? await tx.integrationConnection.findFirst({ where: { businessId, id: c.connectionId } })
        : null;
      const waiting = (
        await tx.communicationRecipient.findMany({
          where: { businessId, communicationId: id, status: 'QUEUED', sentAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: BATCH,
          include: {
            client: { select: { displayName: true, email: true, phone: true } },
            lead: { select: { firstName: true, lastName: true, email: true, phone: true } },
          },
        })
      ).map((r) => ({
        id: r.id,
        communicationId: id,
        person: personOf(r),
      }));
      const reasons = await this.audiences.reasons(
        { tx, businessId },
        c.channel,
        waiting.map((r) => r.person),
      );
      for (const r of waiting) {
        const reason = reasons.get(keyOf(r.person));
        if (reason)
          await tx.communicationRecipient.updateMany({
            where: { businessId, id: r.id, status: 'QUEUED', sentAt: null },
            data: { status: 'NOT_SENT', failureCode: FAILURE_CODE[reason] },
          });
      }
      const [firm, custom] = await Promise.all([
        this.campaigns.firmFor({ tx, businessId }, c),
        tx.customMergeField.findMany({
          where: { businessId },
          select: { key: true, label: true, fallback: true },
        }),
      ]);
      const queued = waiting.filter((r) => !reasons.has(keyOf(r.person)));
      return { c, conn, queued, firm, custom };
    });
    if (!prepared || !prepared.queued.length) return total;
    const { c, conn, queued, firm, custom } = prepared;
    const adapter = conn ? this.providers.get(conn.provider) : undefined;
    const channel = c.channel as 'EMAIL' | 'SMS';
    const healthy =
      !!conn &&
      (conn.status === 'CONNECTED' || conn.status === 'SYNCING') &&
      // No email leaves without the firm's postal address.
      (channel === 'SMS' || !!firm.postalAddress);
    const age = now.getTime() - (c.startedAt ?? c.createdAt).getTime();
    const stored = channel === 'EMAIL' ? storedAttachments(c.attachments) : [];
    // Each send holds the files and their encoded copy.
    const release = readBudget.tryTake(stored.reduce((n, f) => n + f.sizeBytes, 0) * 3);
    try {
      const files = release && healthy && adapter ? await this.filesOf(stored) : null;
      for (const r of queued) {
        if (Date.now() > deadline) break;
        const fail = async (code: string) => {
          await this.settle(businessId, r, now, { kind: 'failed', code });
          total.failed++;
        };
        if (!adapter) {
          await fail('provider_error');
          continue;
        }
        if (!healthy || !files) {
          // The connection, the firm's address or a file needs attention: wait for it, and give up
          // if it takes too long.
          if (age > GIVE_UP_MS) await fail('timed_out');
          continue;
        }
        const to = channel === 'EMAIL' ? r.person.email : e164(r.person.phone);
        if (!to) {
          await fail('missing_address');
          continue;
        }
        const values = this.campaigns.valuesFor(r.person, firm, custom);
        const subject = fill(c.subject ?? '', values, 'text');
        const preview = fill(c.previewText ?? '', values, 'text');
        const body = fill(c.body, values, channel === 'SMS' ? 'text' : 'html');
        // Nobody gets a raw [Field Name].
        if ([subject, preview, body].some((t) => t.unresolved.length)) {
          await fail(MISSING_VALUE);
          continue;
        }
        const link = announcementUnsubscribeUrl(
          this.env.PORTAL_BASE_URL,
          firm.slug,
          campaignUnsubscribeToken(this.env, businessId, r.id),
        );
        const message: DeliveryMessage = {
          channel,
          connectionId: conn.id,
          businessId,
          to,
          fromName: conn.provider === FIRMIVRA_MAIL ? firm.fromName : c.fromName,
          replyTo: c.replyTo ?? (channel === 'EMAIL' ? firm.replyTo : null),
          subject: c.subject ? subject.text : null,
          body: channel === 'EMAIL' ? campaignEmailHtml(body.text, firm, link) : body.text,
          ...(channel === 'EMAIL'
            ? { previewText: preview.text, unsubscribeUrl: link, attachments: files }
            : {}),
          reference: r.id,
        };
        if (!(await this.claim(businessId, r.id, now, { status: 'SENDING' }))) continue;
        const outcome = await this.handOver(adapter, message, age);
        await this.settle(businessId, r, now, outcome);
        if (outcome.kind === 'sent') total.sent++;
        else if (outcome.kind === 'failed') total.failed++;
      }
    } finally {
      release?.();
    }
    return total;
  }

  /** Nothing is queued any more: the campaign is SENT, or FAILED when not one message went out. */
  private async finish(businessId: string, id: string): Promise<void> {
    await this.inFirm(businessId, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM communications WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const c = await tx.communication.findFirst({ where: { businessId, id, status: 'SENDING' } });
      if (!c) return;
      const queued = await tx.communicationRecipient.count({
        where: { businessId, communicationId: id, status: 'QUEUED' },
      });
      if (queued > 0) return;
      const total = await tx.communicationRecipient.count({
        where: { businessId, communicationId: id, status: { not: 'NOT_SENT' } },
      });
      const failed = await tx.communicationRecipient.count({
        where: { businessId, communicationId: id, status: { in: ['FAILED', 'BOUNCED'] } },
      });
      const status = total > 0 && failed === total ? 'FAILED' : 'SENT';
      await tx.communication.update({
        where: { id },
        data: { status, ...(status === 'SENT' ? { sentAt: new Date() } : {}) },
      });
      await this.audit.logIn(
        tx,
        status === 'SENT' ? 'communication.finished' : 'communication.failed',
        { type: 'communication', id },
        { communicationId: id, recipients: total, failed, actor: 'job' },
        { businessId },
      );
    });
  }

  // ---------- Provider events ----------

  /**
   * SES's delivered, bounced or spam event of one campaign email, matched by the recipient's row and the
   * provider's message id. A send whose result was never saved takes the event's id as its own.
   */
  async applyEmailEvent(e: EmailEvent): Promise<EmailEventOutcome> {
    const { businessId, deliveryId: id, messageId } = e;
    const row = await this.inFirm(businessId, async (tx) => {
      await tx.communicationRecipient.updateMany({
        where: {
          businessId,
          id,
          providerMessageId: null,
          sentAt: { not: null },
          OR: [{ status: 'QUEUED' }, { status: 'FAILED', failureCode: INTERRUPTED }],
        },
        data: { status: 'SENT', failureCode: null, providerMessageId: messageId },
      });
      return tx.communicationRecipient.findFirst({
        where: { businessId, id, providerMessageId: messageId },
        select: { communicationId: true },
      });
    });
    if (!row) return 'IGNORED';
    const type = EVENT_TYPE[e.kind];
    const done = await this.applyEvent(businessId, {
      communicationId: row.communicationId,
      recipientId: id,
      type,
      providerEventId: `${messageId}:${type}`,
      occurredAt: e.at,
      ...(e.code ? { detailCode: e.code.toLowerCase() } : {}),
    });
    return done === 'applied' ? type : 'IGNORED';
  }

  /**
   * Folds one normalized provider event into the recipient and the campaign's events. The same
   * `providerEventId` twice is applied once. An unsubscribe, a complaint or a bounce also updates
   * the person's consent, so the next send leaves them out. Returns whether it was new.
   */
  async applyEvent(
    businessId: string,
    e: ProviderEvent,
  ): Promise<'applied' | 'duplicate' | 'ignored'> {
    return this.inFirm(businessId, async (tx) => {
      const c = await tx.communication.findFirst({
        where: { businessId, id: e.communicationId },
        select: { id: true, channel: true, status: true },
      });
      if (!c || !['SENDING', 'PAUSED', 'SENT', 'FAILED'].includes(c.status)) return 'ignored';
      const recipient = await tx.communicationRecipient.findFirst({
        where: {
          businessId,
          communicationId: c.id,
          ...(e.recipientId
            ? { id: e.recipientId }
            : { providerMessageId: e.providerMessageId ?? '' }),
        },
      });
      if (!recipient) return 'ignored';
      const made = await tx.communicationEvent.createMany({
        data: [
          {
            businessId,
            communicationId: c.id,
            recipientId: recipient.id,
            type: e.type,
            occurredAt: e.occurredAt,
            providerEventId: e.providerEventId.slice(0, 200),
            detailCode: e.detailCode ? safeCode(e.detailCode, 'provider_event') : null,
          },
        ],
        skipDuplicates: true,
      });
      if (made.count === 0) return 'duplicate';
      const at = e.occurredAt;
      const data: Prisma.CommunicationRecipientUncheckedUpdateInput = {};
      const progressed = ['QUEUED', 'SENT', 'DELIVERED'].includes(recipient.status);
      let consent: 'OPTED_OUT' | 'BOUNCED' | 'COMPLAINED' | null = null;
      let source = 'provider';
      switch (e.type) {
        case 'DELIVERED':
          if (['QUEUED', 'SENT'].includes(recipient.status)) {
            data.status = 'DELIVERED';
            data.deliveredAt = at;
          }
          break;
        case 'OPENED':
          data.openCount = { increment: 1 };
          if (!recipient.firstOpenedAt) data.firstOpenedAt = at;
          if (progressed) data.status = 'OPENED';
          if (!recipient.deliveredAt) data.deliveredAt = at;
          break;
        case 'CLICKED':
          data.clickCount = { increment: 1 };
          if (!recipient.firstClickedAt) data.firstClickedAt = at;
          if (!recipient.firstOpenedAt) {
            data.firstOpenedAt = at;
            data.openCount = { increment: 1 };
          }
          if (progressed || recipient.status === 'OPENED') data.status = 'CLICKED';
          if (!recipient.deliveredAt) data.deliveredAt = at;
          break;
        case 'BOUNCED': {
          // R09: a temporary bounce leaves the address usable; a permanent one marks it bounced.
          const kind = bounceCode(e.detailCode);
          data.status = 'BOUNCED';
          data.failureCode = kind;
          if (kind !== BOUNCED_SOFT) consent = 'BOUNCED';
          break;
        }
        case 'FAILED':
          data.status = 'FAILED';
          data.failureCode = e.detailCode ? safeCode(e.detailCode) : 'provider_error';
          break;
        case 'COMPLAINED':
          data.status = 'UNSUBSCRIBED';
          data.unsubscribedAt = at;
          consent = 'COMPLAINED';
          break;
        case 'UNSUBSCRIBED':
          data.status = 'UNSUBSCRIBED';
          data.unsubscribedAt = at;
          consent = 'OPTED_OUT';
          source = 'unsubscribe_link';
          break;
      }
      if (Object.keys(data).length)
        await tx.communicationRecipient.update({ where: { id: recipient.id }, data });
      const channel = c.channel === 'SMS' ? 'SMS' : 'EMAIL';
      if (consent) {
        const who = recipient.clientId
          ? { clientId: recipient.clientId }
          : { leadId: recipient.leadId as string };
        const existing = await tx.communicationConsent.findFirst({
          where: { businessId, channel, ...who },
        });
        const row = { status: consent, source, sourceCommunicationId: c.id, changedByUserId: null };
        // A bounce never replaces an opt-out or a complaint.
        const stopped = existing?.status === 'OPTED_OUT' || existing?.status === 'COMPLAINED';
        if (existing) {
          if (!stopped || consent !== 'BOUNCED')
            await tx.communicationConsent.update({ where: { id: existing.id }, data: row });
        } else
          await tx.communicationConsent.create({
            data: { businessId, channel, ...who, ...row },
          });
      }
      return 'applied';
    });
  }
}
