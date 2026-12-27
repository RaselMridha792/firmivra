import { Inject, Injectable } from '@nestjs/common';
import type { EsignDeliveryReport, EsignRecipientDelivery } from '@firmivra/types';
import type { Database } from '@firmivra/db';
import { isOpen, TURN } from '../requests/actions.js';
import { InjectDatabase } from '../requests/esign-prisma.js';
import { type EsignActor, EsignRequestsService } from '../requests/requests.service.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * FS-014 / FS-N10 (lead's Dec 20 answer on #71): each recipient's delivery from the records Firm
 * Sign already keeps, no new table: the email outbox (esign_emails: what each email was for,
 * QUEUED, SENT or FAILED, attempts) and the request's events (the first DELIVERED or AUTH_PASSED,
 * when their link was opened and got them in, and the first VIEWED, when they saw the document). Firm Sign sends no text messages,
 * so there is no SMS channel to show. Readable by whoever may read the request; never an address,
 * a link, a token or an error's text (the outbox keeps none).
 */
@Injectable()
export class EsignDeliveryService {
  constructor(
    @InjectDatabase() private readonly database: Database,
    @Inject(EsignRequestsService) private readonly requests: EsignRequestsService,
  ) {}

  async report(businessId: string, actor: EsignActor, id: string): Promise<EsignDeliveryReport> {
    const reached = await this.requests.reach(businessId, actor, id, 'read');
    const db = this.database.forBusiness(businessId);
    const [recipients, emails, events] = await Promise.all([
      db.esignRecipient.findMany({
        where: { requestId: id },
        select: { id: true, name: true, delivery: true, status: true, kind: true },
        orderBy: [{ routingOrder: 'asc' }, { id: 'asc' }],
      }),
      db.esignEmail.findMany({
        where: { requestId: id, recipientId: { not: null } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.esignEvent.findMany({
        where: {
          requestId: id,
          type: { in: ['DELIVERED', 'AUTH_PASSED', 'VIEWED'] },
          recipientId: { not: null },
        },
        orderBy: { createdAt: 'asc' },
        select: { type: true, recipientId: true, createdAt: true },
      }),
    ]);
    const first = (recipientId: string, ...types: string[]) =>
      events.find((e) => e.recipientId === recipientId && types.includes(e.type))?.createdAt;
    // An approver reaching the request only to decide may look, never act.
    const mayAct = !reached.approverOnly && actor.role !== 'VIEWER';
    const open = isOpen(reached.record.status);
    return {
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
          openedAt: iso(first(r.id, 'DELIVERED', 'AUTH_PASSED')),
          viewedAt: iso(first(r.id, 'VIEWED')),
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
