import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { MESSAGE_SETTINGS_DEFAULTS, pickProtectedPdfs } from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { Notifier } from '../notifications/notifier.js';
import {
  NOTIFY_SERVICE,
  type NotifyAttachment,
  type NotifyService,
} from '../notify/notify.types.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../storage/document-storage.js';
import { protectPdf } from './protected-pdf.js';

/** A message that just committed: who it is for follows from its direction. */
export interface SentMessage {
  businessId: string;
  threadId: string;
  messageId: string;
  /** Who wrote it: never notified about their own message. */
  senderUserId: string;
  toSide: 'client' | 'staff';
  /** Whether it starts an unread run on that side, decided under the thread lock. */
  email: boolean;
  /**
   * Review 3 F05: the password the sender typed for this message's protected PDFs. In memory
   * only, for this one email: never stored, audited or logged.
   */
  documentPassword?: string;
}

/** A link on a configured site: the base may carry a path, so no `new URL(path, base)`. */
const linkOn = (base: string, path: string) => `${base.replace(/\/+$/, '')}${path}`;

/** An error's class name for the log (never its message, which may quote values). */
const errorName = (error: unknown) => {
  const name = error instanceof Error ? error.name : '';
  return /^[A-Za-z][\w.]{0,63}$/.test(name) ? name : 'Error';
};

/**
 * The notices for a new message (R20 step 6), after it commits: the bell item
 * (`message.received`, through R6's Notifier) and the `message.received` email with only the
 * recipient's name and a link built from config, never the message text. Recipients as q27: the
 * client's ACTIVE PRIMARY login; on the firm side the client's assigned member and every Owner
 * and Admin (ACTIVE). No second email for a thread while that side still has an earlier unread
 * message in it (the caller decides that inside the message's transaction). A failure is logged
 * with ids only and never fails the request: the message stands; the bell item and the email
 * fail apart.
 */
@Injectable()
export class MessageNotices {
  private readonly logger = new Logger('MessageNotices');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(NOTIFY_SERVICE) private readonly sender: NotifyService,
    @Inject(ENV) private readonly env: Env,
    private readonly notifier: Notifier,
    @Inject(DOCUMENT_STORAGE) private readonly storage: Pick<DocumentStorage, 'read'>,
    private readonly audit: AuditService,
  ) {}

  /** Review 2 (Messaging): whether a message's text may go in an email at all. */
  get bodyAllowed(): boolean {
    return this.env.MESSAGE_EMAIL_BODY === 'on';
  }

  async sent(m: SentMessage): Promise<void> {
    // MSG-F22: a member who muted this conversation gets no bell item and no email for it. The
    // Notifier skips up to 50; more than 50 members muting one conversation is beyond any firm.
    // A failed read of the mutes still sends the notices, to everyone.
    let muted = new Set<string>();
    if (m.toSide === 'staff') {
      try {
        muted = await this.mutedBy(m.businessId, m.threadId);
      } catch (error) {
        this.logger.warn(`mutes for message ${m.messageId} not read (${errorName(error)})`);
      }
    }
    try {
      await this.notifier.notify({
        businessId: m.businessId,
        event: 'message.received',
        recordId: m.threadId,
        audience: m.toSide,
        actorUserId: m.senderUserId,
        eventKey: `message:${m.messageId}`,
        ...(muted.size > 0 ? { excludeUserIds: [...muted].slice(0, 50) } : {}),
      });
    } catch (error) {
      this.logger.warn(`bell item for message ${m.messageId} not sent (${errorName(error)})`);
    }
    if (!m.email) return;
    try {
      await this.email(m, muted);
    } catch (error) {
      this.logger.warn(`email for message ${m.messageId} not sent (${errorName(error)})`);
    }
  }

  /** MSG-F22: the members whose mute of this thread is in force (none expired). */
  private async mutedBy(businessId: string, threadId: string): Promise<Set<string>> {
    const rows = await this.database.forBusiness(businessId).messageThreadMute.findMany({
      where: {
        businessId,
        threadId,
        OR: [{ mutedUntil: null }, { mutedUntil: { gt: new Date() } }],
      },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }

  private async email(m: SentMessage, muted: ReadonlySet<string>): Promise<void> {
    const db = this.database.forBusiness(m.businessId);
    const thread = await db.messageThread.findFirst({
      where: { businessId: m.businessId, id: m.threadId },
      select: { clientId: true, client: { select: { assignedUserId: true } } },
    });
    // A lead's thread (r1_message_thread_lead) has no client to notify.
    if (!thread?.clientId || !thread.client) return;
    const { clientId, client } = thread;
    const recipients: {
      to: string;
      name: string;
      recipient: { userId: string } | { clientAccountId: string };
    }[] = [];
    let link: string;
    // Review 2 (Messaging): the client's email carries the text only when this message was sent
    // with it (and the platform allows it), and the documents as their number with the sign-in
    // link. Review 3 F05: with the protected choice and its password, the PDFs too, locked.
    const extras: {
      includesBody?: true;
      body?: string;
      documents?: number;
      attachedPdfs?: number;
      notAttached?: number;
    } = {};
    let attachments: NotifyAttachment[] = [];
    if (m.toSide === 'client') {
      const message = await db.message.findFirst({
        where: { businessId: m.businessId, id: m.messageId },
        select: {
          body: true,
          emailIncludesBody: true,
          emailIncludesDocuments: true,
          emailAttachesDocuments: true,
          _count: { select: { attachments: true } },
        },
      });
      if (message?.emailIncludesBody && this.bodyAllowed) {
        extras.includesBody = true;
        extras.body = message.body;
      }
      if (message?.emailIncludesDocuments && message._count.attachments > 0) {
        extras.documents = message._count.attachments;
        if (message.emailAttachesDocuments && m.documentPassword) {
          const files = await this.protectedFiles(m, m.documentPassword);
          attachments = files.attachments;
          extras.attachedPdfs = files.attachments.length;
          extras.notAttached = files.linked;
        }
      }
      const business = await db.business.findUnique({
        where: { id: m.businessId },
        select: { slug: true },
      });
      if (!business) return;
      const slug = encodeURIComponent(business.slug);
      // R11: the email opens the exact thread, as the bell notice does.
      const thread = encodeURIComponent(m.threadId);
      link = linkOn(this.env.PORTAL_BASE_URL, `/${slug}/messages?thread=${thread}`);
      const logins = await db.clientAccount.findMany({
        where: { businessId: m.businessId, clientId, portalRole: 'PRIMARY', status: 'ACTIVE' },
        select: { id: true, email: true, user: { select: { name: true } } },
      });
      for (const l of logins) {
        recipients.push({ to: l.email, name: l.user.name, recipient: { clientAccountId: l.id } });
      }
    } else {
      link = linkOn(
        this.env.APP_BASE_URL,
        `/clients/${clientId}/messages?thread=${encodeURIComponent(m.threadId)}`,
      );
      const assigned = client.assignedUserId;
      const members = await db.membership.findMany({
        where: {
          businessId: m.businessId,
          status: 'ACTIVE',
          OR: [{ role: { in: ['OWNER', 'ADMIN'] } }, ...(assigned ? [{ userId: assigned }] : [])],
        },
        select: { userId: true, user: { select: { name: true, email: true } } },
      });
      for (const p of members) {
        if (muted.has(p.userId)) continue;
        recipients.push({ to: p.user.email, name: p.user.name, recipient: { userId: p.userId } });
      }
    }
    for (const r of recipients) {
      if ('userId' in r.recipient && r.recipient.userId === m.senderUserId) continue;
      try {
        await this.sender.send({
          template: 'message.received',
          to: r.to,
          businessId: m.businessId,
          recipient: r.recipient,
          data: { name: r.name, link, ...extras },
          ...(attachments.length && 'clientAccountId' in r.recipient ? { attachments } : {}),
        });
      } catch (error) {
        this.logger.warn(
          `message.received email for message ${m.messageId} not sent (${errorName(error)})`,
        );
      }
    }
  }
  /**
   * Review 3 F05: the message's PDFs, each locked with the sender's password, within the firm's
   * attachment limit and only once the security scan passed. A file that can't go (not a PDF, not
   * clean yet, over the limit, unreadable or not a PDF the library can lock) stays a portal link.
   * Audited with the counts only, never the password or a file's contents.
   */
  private async protectedFiles(
    m: SentMessage,
    password: string,
  ): Promise<{ attachments: NotifyAttachment[]; linked: number }> {
    const db = this.database.forBusiness(m.businessId);
    const [rows, settings] = await Promise.all([
      db.messageAttachment.findMany({
        where: { businessId: m.businessId, messageId: m.messageId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          document: {
            select: {
              fileName: true,
              contentType: true,
              sizeBytes: true,
              scanStatus: true,
              s3Key: true,
            },
          },
        },
      }),
      db.messageSettings.findUnique({
        where: { businessId: m.businessId },
        select: { attachmentMaxMb: true },
      }),
    ]);
    const maxMb = settings?.attachmentMaxMb ?? MESSAGE_SETTINGS_DEFAULTS.attachmentMaxMb;
    const picked = pickProtectedPdfs(
      rows.map((r) => r.document),
      maxMb * 1024 * 1024,
    );
    const attachments: NotifyAttachment[] = [];
    let linked = picked.linked.length;
    for (const file of picked.attach) {
      try {
        const bytes = await this.storage.read(file.s3Key);
        if (!bytes) throw new Error('missing');
        attachments.push({
          fileName: file.fileName,
          contentType: 'application/pdf',
          content: await protectPdf(bytes, password),
        });
      } catch (error) {
        linked += 1;
        this.logger.warn(
          `a protected PDF for message ${m.messageId} went as a link (${errorName(error)})`,
        );
      }
    }
    try {
      await this.audit.log(
        'message.documents_emailed',
        { type: 'message', id: m.messageId },
        { protectedPdfs: attachments.length, linked },
        { businessId: m.businessId, actorUserId: m.senderUserId },
      );
    } catch (error) {
      this.logger.warn(`audit for message ${m.messageId} not written (${errorName(error)})`);
    }
    return { attachments, linked };
  }
}
