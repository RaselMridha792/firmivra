import type { TxClient } from '@firmivra/db';
import type {
  InvoiceTimeline,
  InvoiceTimelineEvent,
  InvoiceTimelineItem,
  InvoiceTimelineOutcome,
} from '@firmivra/types';

// Invoices Review 3 R07: the invoice's activity timeline. One place for every time the invoice,
// a reminder or a receipt went to the client: who did it, when, where it went and what became of
// it. It is read from what already records those facts: the client's notices (one per recipient,
// written by the Notifier) with their email copy in the outbox (queued, sent, failed or skipped),
// and the invoice's own events (who sent or resent it, who sent a receipt). Nothing here says
// "delivered": the mail service does not confirm delivery to us (decided Dec 24).

/** The stored notice types the timeline shows, by what they are about. */
const FAMILY: Record<string, 'SEND' | 'REMINDER' | 'OVERDUE' | 'RECEIPT'> = {
  'invoice.sent': 'SEND',
  'invoice.reminder': 'REMINDER',
  'invoice.overdue': 'OVERDUE',
  'payment.received': 'RECEIPT',
};
const EVENT_FAMILY: Record<string, 'SEND' | 'RECEIPT'> = {
  SENT: 'SEND',
  RESENT: 'SEND',
  RECEIPT_SENT: 'RECEIPT',
};
/** The invoice events that are a send to the client (kept out of the History card's notes). */
export const SEND_EVENT_TYPES = ['SENT', 'RESENT'] as const;

const OUTCOME: Record<string, InvoiceTimelineOutcome> = {
  QUEUED: 'QUEUED',
  SENT: 'SENT',
  FAILED: 'FAILED',
  // The preference is off, or there is no address: no email was made.
  SKIPPED: 'NOT_EMAILED',
};
/** What became of an email copy, from its outbox row's status. Never "delivered". */
export const emailOutcome = (status: string): InvoiceTimelineOutcome =>
  OUTCOME[status] ?? 'NOT_EMAILED';

/** `j•••@example.test`: enough to know which address, never the whole of it. */
export function maskAddress(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  return `${email[0]}•••${email.slice(at)}`;
}

const MAX_ITEMS = 200;

export async function invoiceTimeline(
  tx: TxClient,
  businessId: string,
  invoice: { id: string; clientId: string; emailClient: boolean },
): Promise<InvoiceTimeline> {
  // The client's logins: only their notices are sends to the client (the firm's own bell items
  // about a payment are not).
  const accounts = await tx.clientAccount.findMany({
    where: { businessId, clientId: invoice.clientId },
    select: { userId: true, email: true, status: true, portalRole: true },
  });
  const emailOf = new Map(accounts.map((a) => [a.userId, a.email]));
  const [notices, events] = await Promise.all([
    emailOf.size === 0
      ? Promise.resolve([])
      : tx.notification.findMany({
          where: {
            businessId,
            entityType: 'invoice',
            entityId: invoice.id,
            type: { in: Object.keys(FAMILY) },
            recipientUserId: { in: [...emailOf.keys()] },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: MAX_ITEMS,
          select: {
            id: true,
            type: true,
            recipientUserId: true,
            createdAt: true,
            deliveries: { where: { channel: 'EMAIL' }, select: { status: true } },
          },
        }),
    tx.invoiceEvent.findMany({
      where: {
        businessId,
        invoiceId: invoice.id,
        type: { in: Object.keys(EVENT_FAMILY) as never },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_ITEMS,
      select: {
        id: true,
        type: true,
        actorKind: true,
        createdAt: true,
        actor: { select: { userId: true, user: { select: { name: true } } } },
      },
    }),
  ]);

  // Oldest first: a notice belongs to the latest event of its kind written before it (the event
  // is written when the send is decided, the notices right after).
  const byTime = [...events].reverse();
  const used = new Set<string>();
  const ownerOf = (family: 'SEND' | 'RECEIPT', at: Date) => {
    let owner: (typeof byTime)[number] | undefined;
    for (const e of byTime) {
      if (e.createdAt > at) break;
      if (EVENT_FAMILY[e.type] === family) owner = e;
    }
    return owner;
  };
  const items: InvoiceTimelineItem[] = [];
  let earlierSend = false;
  for (const n of [...notices].reverse()) {
    const family = FAMILY[n.type];
    if (!family) continue;
    const owner =
      family === 'SEND' || family === 'RECEIPT' ? ownerOf(family, n.createdAt) : undefined;
    if (owner) used.add(owner.id);
    let event: InvoiceTimelineEvent;
    if (family === 'SEND') {
      // A send made before the events were kept has none: the first is the send, later ones
      // are resends.
      event = owner
        ? owner.type === 'RESENT'
          ? 'INVOICE_RESENT'
          : 'INVOICE_SENT'
        : earlierSend
          ? 'INVOICE_RESENT'
          : 'INVOICE_SENT';
      earlierSend = true;
    } else {
      event =
        family === 'REMINDER' ? 'REMINDER' : family === 'OVERDUE' ? 'OVERDUE_NOTICE' : 'RECEIPT';
    }
    const copy = n.deliveries[0];
    const email = emailOf.get(n.recipientUserId);
    items.push({
      id: n.id,
      event,
      actor: owner?.actor ? { userId: owner.actor.userId, name: owner.actor.user.name } : null,
      // Reminders and overdue notices always come from the schedule.
      automatic: owner
        ? owner.actorKind === 'SYSTEM'
        : family === 'REMINDER' || family === 'OVERDUE',
      at: n.createdAt.toISOString(),
      channel: copy ? 'EMAIL' : 'PORTAL',
      destination: copy && email ? maskAddress(email) : 'Client portal notice',
      outcome: copy ? emailOutcome(copy.status) : 'NOT_EMAILED',
    });
  }
  // A send that reached nobody (the client has no active login to notify) is still shown.
  for (const e of byTime) {
    if (used.has(e.id)) continue;
    items.push({
      id: e.id,
      event:
        e.type === 'RECEIPT_SENT'
          ? 'RECEIPT'
          : e.type === 'RESENT'
            ? 'INVOICE_RESENT'
            : 'INVOICE_SENT',
      actor: e.actor ? { userId: e.actor.userId, name: e.actor.user.name } : null,
      automatic: e.actorKind === 'SYSTEM',
      at: e.createdAt.toISOString(),
      channel: 'PORTAL',
      destination: 'No active client login to notify',
      outcome: 'NOT_EMAILED',
    });
  }
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1));
  const shown = items.slice(0, MAX_ITEMS);
  return {
    items: shown,
    lastSend: shown.find((i) => i.event === 'INVOICE_SENT' || i.event === 'INVOICE_RESENT') ?? null,
    // As the Notifier chooses them: the client's active primary logins.
    recipients: accounts
      .filter((a) => a.status === 'ACTIVE' && a.portalRole === 'PRIMARY')
      .map((a) => maskAddress(a.email)),
    emailClient: invoice.emailClient,
  };
}
