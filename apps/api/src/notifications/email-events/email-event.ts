import { z } from 'zod';
import { EMAIL_TAG } from '../../notify/transports.js';

/**
 * Clients Review 3 R01: one SES event as it arrives on the email events queue (SES's own JSON,
 * raw delivery through SNS). Only what finds the outbox row and its new status is read: the
 * event type, the message id, the account, our two tags, the time and the bounce kind. The
 * recipient's address, the subject and the provider's diagnostic text are never read or kept.
 */

/** The bounce kinds kept in `last_error`: short codes only. */
export type BounceCode = 'BOUNCE_PERMANENT' | 'BOUNCE_TRANSIENT' | 'SUPPRESSED';

export interface EmailEvent {
  /** COMPLAINT: marked as spam (a campaign's results use it, the outbox does not). */
  kind: 'DELIVERY' | 'BOUNCE' | 'COMPLAINT';
  /** SES's message id: the same value the send stored as `provider_message_id`. */
  messageId: string;
  businessId: string;
  /** The outbox row, or the campaign recipient's row when `campaign`. */
  deliveryId: string;
  campaign?: true;
  /** When SES says it was delivered or bounced. */
  at: Date;
  /** BOUNCE only. */
  code: BounceCode | null;
}

/** Why a message is not an event we act on (each one is deleted: a redrive would not help). */
export type EmailEventRejection =
  | 'NOT_JSON'
  | 'NOT_AN_EMAIL_EVENT'
  | 'OTHER_EVENT_TYPE'
  | 'OTHER_ACCOUNT'
  | 'NO_OUTBOX_TAGS'
  | 'BAD_TIME';

export type ParsedEmailEvent =
  { ok: true; event: EmailEvent } | { ok: false; why: EmailEventRejection };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** SES message ids: letters, digits and dashes. */
const MESSAGE_ID = /^[A-Za-z0-9-]{1,100}$/;

const Tag = z.array(z.string()).optional();
const Event = z.object({
  eventType: z.string(),
  mail: z.object({
    messageId: z.string().regex(MESSAGE_ID),
    sendingAccountId: z.string().optional(),
    tags: z.record(z.string(), Tag).optional(),
  }),
  delivery: z.object({ timestamp: z.string() }).optional(),
  complaint: z.object({ timestamp: z.string() }).optional(),
  bounce: z
    .object({
      bounceType: z.string(),
      bounceSubType: z.string().optional(),
      timestamp: z.string(),
    })
    .optional(),
});

/** SES's bounce type and subtype as one of our three codes. */
export function bounceCode(type: string, subType: string | undefined): BounceCode {
  if (type === 'Permanent') {
    return subType === 'Suppressed' || subType === 'OnAccountSuppressionList'
      ? 'SUPPRESSED'
      : 'BOUNCE_PERMANENT';
  }
  // Transient and Undetermined: SES gave up on this email, but the address may work later.
  return 'BOUNCE_TRANSIENT';
}

/**
 * Reads one queue message. `account` is the queue's own account: an event from another sending
 * account is refused. Tags must be one UUID each.
 */
export function parseEmailEvent(body: string, account: string): ParsedEmailEvent {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, why: 'NOT_JSON' };
  }
  const parsed = Event.safeParse(json);
  if (!parsed.success) return { ok: false, why: 'NOT_AN_EMAIL_EVENT' };
  const e = parsed.data;
  const kind =
    e.eventType === 'Delivery' && e.delivery
      ? 'DELIVERY'
      : e.eventType === 'Bounce' && e.bounce
        ? 'BOUNCE'
        : e.eventType === 'Complaint' && e.complaint
          ? 'COMPLAINT'
          : null;
  if (!kind) return { ok: false, why: 'OTHER_EVENT_TYPE' };
  if (e.mail.sendingAccountId !== undefined && e.mail.sendingAccountId !== account) {
    return { ok: false, why: 'OTHER_ACCOUNT' };
  }
  const one = (name: string) => {
    const values = e.mail.tags?.[name];
    return values?.length === 1 && UUID.test(values[0]!) ? values[0]!.toLowerCase() : null;
  };
  const businessId = one(EMAIL_TAG.business);
  const outbox = one(EMAIL_TAG.delivery);
  const deliveryId = outbox ?? one(EMAIL_TAG.campaign);
  if (!businessId || !deliveryId) return { ok: false, why: 'NO_OUTBOX_TAGS' };
  const at = new Date((e.delivery ?? e.bounce ?? e.complaint)!.timestamp);
  if (Number.isNaN(at.getTime())) return { ok: false, why: 'BAD_TIME' };
  return {
    ok: true,
    event: {
      kind,
      messageId: e.mail.messageId,
      businessId,
      deliveryId,
      ...(outbox ? {} : { campaign: true as const }),
      at,
      code: kind === 'BOUNCE' ? bounceCode(e.bounce!.bounceType, e.bounce!.bounceSubType) : null,
    },
  };
}
