import { Inject, Injectable } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { DATABASE } from '../../database/database.module.js';
import type { EmailEvent } from './email-event.js';

/** What one event did to its outbox row. IGNORED: no such sent email (or already past it). */
export type EmailEventOutcome = 'DELIVERED' | 'BOUNCED' | 'IGNORED';

/**
 * Clients Review 3 R01: puts one SES event on its outbox row, inside the firm the event's tag
 * names (RLS). The row must match both the tagged id and the stored provider message id, and be
 * an email: a tag alone never moves a row. SENT becomes DELIVERED; SENT or DELIVERED becomes
 * BOUNCED with the bounce code in `last_error`. A repeat, a late delivery after a bounce, or an
 * event for any other status changes nothing. Nothing else is written: no address, no text.
 */
@Injectable()
export class EmailEventRecorder {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async apply(event: EmailEvent): Promise<EmailEventOutcome> {
    const { businessId, deliveryId, messageId } = event;
    const db = this.database.forBusiness(businessId);
    const row = {
      businessId,
      id: deliveryId,
      channel: 'EMAIL' as const,
      providerMessageId: messageId,
    };
    if (event.kind === 'DELIVERY') {
      const done = await db.notificationDelivery.updateMany({
        where: { ...row, status: 'SENT' },
        data: { status: 'DELIVERED', deliveredAt: event.at },
      });
      return done.count === 1 ? 'DELIVERED' : 'IGNORED';
    }
    const done = await db.notificationDelivery.updateMany({
      where: { ...row, status: { in: ['SENT', 'DELIVERED'] } },
      data: { status: 'BOUNCED', bouncedAt: event.at, lastError: event.code },
    });
    return done.count === 1 ? 'BOUNCED' : 'IGNORED';
  }
}
