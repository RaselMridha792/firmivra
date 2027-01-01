import { Inject, Injectable } from '@nestjs/common';
import type { EsignDeliveryReport, EsignRecipientDelivery } from '@firmivra/types';
import type { Database } from '@firmivra/db';
import { isOpen, TURN } from '../requests/actions.js';
import { EsignOpenPixels } from '../opens/open-pixels.service.js';
import { InjectDatabase } from '../requests/esign-prisma.js';
import { type EsignActor, EsignRequestsService } from '../requests/requests.service.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * FS-014 / FS-N10 (lead's Dec 20 and Dec 27 answers on #71): each recipient's delivery from the
 * records Firm Sign already keeps: the email outbox (esign_emails: what each email was for,
 * QUEUED, SENT or FAILED, attempts) and the request's events: the first DELIVERED or AUTH_PASSED
 * (their link was opened and got them in), their viewed time (they saw the document) and the first
 * EMAIL_OPENED (an email's open pixel loaded; only while Read receipts is On, never counted as a
 * view); after a correction only what came later counts. Firm Sign sends no text messages, so
 * there is no SMS channel to show. Readable by whoever may read the request; never an address, a
 * link, a token or an error's text.
 */
@Injectable()
export class EsignDeliveryService {
  constructor(
    @InjectDatabase() private readonly database: Database,
    @Inject(EsignRequestsService) private readonly requests: EsignRequestsService,
    @Inject(EsignOpenPixels) private readonly opens: Pick<EsignOpenPixels, 'enabled'>,
  ) {}

  async report(businessId: string, actor: EsignActor, id: string): Promise<EsignDeliveryReport> {
    const reached = await this.requests.reach(businessId, actor, id, 'read');
    const db = this.database.forBusiness(businessId);
    const [readReceipts, recipients, emails, events] = await Promise.all([
      this.opens.enabled(businessId),
      db.esignRecipient.findMany({
        where: { requestId: id },
        select: {
          ...{ id: true, name: true, delivery: true, status: true, kind: true },
          viewedAt: true,
        },
        orderBy: [{ routingOrder: 'asc' }, { id: 'asc' }],
      }),
      db.esignEmail.findMany({
        where: { requestId: id, recipientId: { not: null } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.esignEvent.findMany({
        where: {
          requestId: id,
          type: { in: ['DELIVERED', 'AUTH_PASSED', 'EMAIL_OPENED', 'CORRECTED'] },
          recipientId: { not: null },
        },
        orderBy: { createdAt: 'asc' },
        select: { type: true, recipientId: true, createdAt: true },
      }),
    ]);
    const first = (r: { id: string; viewedAt: Date | null }, ...types: string[]) => {
      const mine = events.filter((e) => e.recipientId === r.id);
      // Since the last correction that started them over, which clears when they viewed it: one
      // that changed only the phone number keeps what they did.
      const startedOver = mine.findLastIndex(
        (e) => e.type === 'CORRECTED' && !(r.viewedAt && r.viewedAt <= e.createdAt),
      );
      return mine.slice(startedOver + 1).find((e) => types.includes(e.type))?.createdAt;
    };
    // An approver reaching the request only to decide may look, never act.
    const mayAct = !reached.approverOnly && actor.role !== 'VIEWER';
    const open = isOpen(reached.record.status);
    return {
      readReceipts,
      recipients: recipients.map((r): EsignRecipientDelivery => {
        const mine = emails.filter((e) => e.recipientId === r.id);
        return {
          recipientId: r.id,
          name: r.name,
          delivery: r.delivery,
          emails: mine.map((e) => ({
            id: e.id,
            purpose: e.template,
            status: e.status,
            attempts: e.attempts,
            createdAt: e.createdAt.toISOString(),
            sentAt: iso(e.sentAt),
          })),
          emailOpenedAt: iso(first(r, 'EMAIL_OPENED')),
          openedAt: iso(first(r, 'DELIVERED', 'AUTH_PASSED')),
          viewedAt: iso(r.viewedAt),
          canRetry:
            mayAct &&
            open &&
            r.kind === 'SIGNER' &&
            r.delivery === 'EMAIL' &&
            TURN.includes(r.status) &&
            mine[0]?.status === 'FAILED',
        };
      }),
    };
  }
}
