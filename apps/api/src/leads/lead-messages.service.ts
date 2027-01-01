import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import type { LeadBulkResult, LeadMessageRequest } from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import type { NotifyConfig } from '../notify/config.js';
import { NOTIFY_CONFIG } from '../notify/notify.module.js';
import { NotifyDeliveryError } from '../notify/notify.service.js';
import { NOTIFY_SERVICE, type NotifyService } from '../notify/notify.types.js';
import { ADDRESS_CHANGED } from '../communications/communications.common.js';
import { LeadEmailService } from './lead-email.service.js';
import { invalid, type PipelineActor, reach, toE164, visibleLead } from './pipeline.shared.js';

type Body = z.output<typeof LeadMessageRequest>;

const BATCH = 10;

/** Communications' own words for the same state (communications.service.ts). */
export const SMS_NOT_READY =
  'Text messages are not available yet: the toll-free number they are sent from is being registered.';

/**
 * Send Email and Send SMS from the Leads page (R57), through NotifyService like every other
 * message. The text goes to the provider and nowhere else: the lead's activity holds an email's
 * subject, never a body, and no log line or audit row holds an address, a number or any text.
 */
@Injectable()
export class LeadMessagesService {
  private readonly logger = new Logger(LeadMessagesService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(NOTIFY_SERVICE) private readonly notify: NotifyService,
    @Inject(NOTIFY_CONFIG) private readonly config: NotifyConfig,
    private readonly audit: AuditService,
    private readonly email: LeadEmailService,
  ) {}

  async send(businessId: string, actor: PipelineActor, body: Body): Promise<LeadBulkResult> {
    const ids = [...new Set(body.ids)];
    const sms = body.channel === 'SMS';
    // Leads Review 3 (Original 9/14): a text leaves only through the registered toll-free number
    // (SMS_MODE=sns with SMS_ORIGINATION_NUMBER). Otherwise it would only reach the API's log, so
    // the send is refused with Communications' reason and nothing is recorded as sent.
    if (sms && this.config.sms.mode !== 'sns') {
      throw invalid(SMS_NOT_READY, 'SMS_UNAVAILABLE');
    }
    const leads = await this.database.forBusiness(businessId).lead.findMany({
      where: {
        AND: [visibleLead(businessId), reach(actor), { id: { in: ids }, archivedAt: null }],
      },
      select: { id: true, firstName: true, email: true, phone: true },
    });
    const stopped = await this.stopped(
      businessId,
      body.channel,
      leads.map((l) => l.id),
    );
    const targets = leads
      .filter((l) => !stopped.has(l.id))
      .map((l) => ({ ...l, to: sms ? toE164(l.phone) : l.email }));
    // A formatted email, cleaned to the composer's rules with this firm's images only (L4).
    const html =
      !sms && body.html !== undefined
        ? await this.email.cleanForSending(businessId, body.html)
        : null;
    if (sms && targets.length > 0 && targets.every((t) => t.to === null)) {
      throw invalid('These leads have no phone number', 'SMS_UNAVAILABLE');
    }
    const sent: string[] = [];
    for (let i = 0; i < targets.length; i += BATCH) {
      await Promise.all(
        targets.slice(i, i + BATCH).map(async (t) => {
          if (t.to === null) return;
          try {
            if (sms) {
              await this.notify.send({
                template: 'lead.message-sms',
                to: t.to,
                businessId,
                data: { body: body.body },
              });
            } else {
              await this.notify.send({
                template: 'lead.message-email',
                to: t.to,
                businessId,
                data: { name: t.firstName, subject: body.subject ?? null, body: body.body, html },
              });
            }
            sent.push(t.id);
          } catch (error) {
            if (!(error instanceof NotifyDeliveryError)) throw error;
            this.logger.warn(`Lead ${t.id}: the ${body.channel} was not sent`); // ids only
          }
        }),
      );
    }
    if (sent.length > 0) {
      await this.database.withScope({ kind: 'business', businessId }, (tx) =>
        tx.leadActivity.createMany({
          data: sent.map((leadId) => ({
            businessId,
            leadId,
            kind: sms ? ('SMS_SENT' as const) : ('EMAIL_SENT' as const),
            actorUserId: actor.userId,
            summary: sms ? null : (body.subject ?? null),
            metadata: { channel: body.channel },
          })),
        }),
      );
    }
    for (const id of sent) {
      await this.audit.log('lead.message_sent', { type: 'lead', id }, { channel: body.channel });
    }
    return {
      changed: sent.length,
      skipped: ids.length - sent.length,
      ...(stopped.size ? { optedOut: stopped.size } : {}),
    };
  }

  /**
   * The leads who asked not to get this channel, marked it as spam, or whose address does not
   * work (unless it has changed since): as a campaign's audience leaves them out.
   */
  private async stopped(
    businessId: string,
    channel: Body['channel'],
    leadIds: string[],
  ): Promise<Set<string>> {
    if (!leadIds.length) return new Set();
    const rows = await this.database.forBusiness(businessId).communicationConsent.findMany({
      where: {
        businessId,
        channel,
        leadId: { in: leadIds },
        OR: [
          { status: { in: ['OPTED_OUT', 'COMPLAINED'] } },
          { status: { in: ['BOUNCED', 'INVALID'] }, source: { not: ADDRESS_CHANGED } },
        ],
      },
      select: { leadId: true },
    });
    return new Set(rows.flatMap((r) => (r.leadId ? [r.leadId] : [])));
  }
}
