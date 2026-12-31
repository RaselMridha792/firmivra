import type { TxClient } from '@firmivra/db';

/** Clients Review 3 R01: what the provider's events said about a send's email. */
export interface EmailEventResult {
  status: 'DELIVERED' | 'BOUNCED';
  /** BOUNCED: BOUNCE_PERMANENT, BOUNCE_TRANSIENT or SUPPRESSED. */
  code: string | null;
}

/** A bounce in the member's words (from the code only: never the provider's text). */
const BOUNCE_WORDS: Record<string, string> = {
  BOUNCE_PERMANENT: 'the address does not accept email',
  BOUNCE_TRANSIENT: 'the mailbox did not take it (it may be full or unavailable)',
  SUPPRESSED: 'the mail service no longer sends to this address after earlier bounces',
};

export const bounceWords = (code: string | null) =>
  (code && BOUNCE_WORDS[code]) ?? 'the email was returned';

/**
 * The delivered or bounced result of each send (`eventKey`, as the send's audit row keeps it),
 * read from its email rows in the outbox. A send without such an event is left out: it stays as
 * its History says (Sent, Retrying, ...). When a send went to more than one login, one bounce is
 * enough to say it bounced.
 */
export async function emailEventsOf(
  tx: TxClient,
  businessId: string,
  eventKeys: readonly string[],
): Promise<Map<string, EmailEventResult>> {
  const out = new Map<string, EmailEventResult>();
  const keys = [...new Set(eventKeys)];
  if (keys.length === 0) return out;
  const rows = await tx.notificationDelivery.findMany({
    where: {
      businessId,
      channel: 'EMAIL',
      status: { in: ['DELIVERED', 'BOUNCED'] },
      notification: { businessId, eventKey: { in: keys } },
    },
    select: { status: true, lastError: true, notification: { select: { eventKey: true } } },
  });
  for (const r of rows) {
    const key = r.notification.eventKey;
    if (!key || out.get(key)?.status === 'BOUNCED') continue;
    out.set(
      key,
      r.status === 'BOUNCED'
        ? { status: 'BOUNCED', code: r.lastError }
        : { status: 'DELIVERED', code: null },
    );
  }
  return out;
}

/** The event key a send's audit row kept (R01), if any. */
export const eventKeyOf = (metadata: unknown): string | null => {
  const key = (metadata as { eventKey?: unknown } | null)?.eventKey;
  return typeof key === 'string' && key.length <= 200 ? key : null;
};
