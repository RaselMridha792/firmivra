import type { Prisma, TxClient } from '@firmivra/db';
import type {
  InvoiceFailedSend,
  InvoiceListItem,
  InvoiceNextAction,
  InvoiceWorkQueue,
  InvoiceWorkQueueItem,
  InvoiceWorkQueueView,
} from '@firmivra/types';
import { maskAddress } from './invoice-timeline.js';
import {
  dispatchTimes,
  firmToday,
  invoiceSelect,
  type InvoiceRow,
  toListItem,
} from './invoice-view.js';

// Invoices Review 3 R10 (ViaPlush, Dec 2026): the billing work queue. Four views of the invoices
// that need someone: drafts not sent yet, invoices scheduled to go out, overdue balances, and
// invoices whose latest email to the client failed. Each row carries the invoice as the list
// shows it (status, balance, due and send days) and its next action. Archived and canceled
// invoices are never work; a Staff member sees their own clients only.

/** At most this many rows per view (the counts are always whole). */
export const WORK_QUEUE_LIMIT = 100;
/** The overdue view reads at most this many open, past-due invoices to count and sort them. */
const MAX_OVERDUE = 2_000;
/** How many failed emails are looked at to find the invoices whose latest send failed. */
const MAX_FAILED = 500;

/** The client emails the queue watches, by what they are. */
const SEND_TYPES: Record<string, InvoiceFailedSend['event']> = {
  'invoice.sent': 'INVOICE',
  'invoice.reminder': 'REMINDER',
  'invoice.overdue': 'OVERDUE_NOTICE',
};

export const NEXT_ACTION: Record<InvoiceWorkQueueView, InvoiceNextAction> = {
  DRAFTS: 'SEND',
  SCHEDULED: 'WAIT_FOR_SEND',
  OVERDUE: 'REMIND_OR_RECORD',
  FAILED_SENDS: 'RESEND',
};

/** A failed send per invoice: the newest email to any one recipient failed and none came since. */
export interface LatestEmail {
  invoiceId: string;
  recipientUserId: string;
  type: string;
  status: string;
  at: Date;
}

/**
 * The invoices whose latest email failed: for each invoice and recipient, the newest email of
 * the watched kinds; the invoice is a failed send when one recipient's newest email failed (its
 * newest failure is the one shown). A later email that was queued or sent to that recipient
 * clears it.
 */
export function failedSends(emails: readonly LatestEmail[]): Map<string, LatestEmail> {
  const newest = new Map<string, LatestEmail>();
  for (const e of emails) {
    const key = `${e.invoiceId}:${e.recipientUserId}`;
    const known = newest.get(key);
    if (!known || e.at > known.at) newest.set(key, e);
  }
  const out = new Map<string, LatestEmail>();
  for (const e of newest.values()) {
    if (e.status !== 'FAILED') continue;
    const known = out.get(e.invoiceId);
    if (!known || e.at > known.at) out.set(e.invoiceId, e);
  }
  return out;
}

export async function invoiceWorkQueue(
  tx: TxClient,
  businessId: string,
  reach: Prisma.ClientWhereInput,
): Promise<InvoiceWorkQueue> {
  const { today } = await firmToday(tx, businessId);
  const live: Prisma.InvoiceWhereInput = { businessId, archivedAt: null, client: reach };
  const [drafts, draftCount, scheduled, scheduledCount, pastDue] = await Promise.all([
    tx.invoice.findMany({
      where: { ...live, status: 'DRAFT' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: WORK_QUEUE_LIMIT,
      select: invoiceSelect,
    }),
    tx.invoice.count({ where: { ...live, status: 'DRAFT' } }),
    tx.invoice.findMany({
      where: { ...live, status: 'SCHEDULED' },
      orderBy: [{ scheduledFor: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: WORK_QUEUE_LIMIT,
      select: invoiceSelect,
    }),
    tx.invoice.count({ where: { ...live, status: 'SCHEDULED' } }),
    tx.invoice.findMany({
      where: { ...live, status: 'OPEN', dueOn: { lt: new Date(`${today}T00:00:00.000Z`) } },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: MAX_OVERDUE,
      select: invoiceSelect,
    }),
  ]);

  // Failed sends: the client emails that failed, then each invoice's newest email per recipient.
  const failed = await tx.notificationDelivery.findMany({
    where: {
      businessId,
      channel: 'EMAIL',
      status: 'FAILED',
      notification: { entityType: 'invoice', type: { in: Object.keys(SEND_TYPES) } },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: MAX_FAILED,
    select: { notification: { select: { entityId: true } } },
  });
  const candidateIds = [...new Set(failed.map((f) => f.notification.entityId))];
  const candidates =
    candidateIds.length === 0
      ? []
      : await tx.invoice.findMany({
          where: { ...live, id: { in: candidateIds }, status: 'OPEN' },
          select: invoiceSelect,
        });
  let failedRows: { row: InvoiceRow; email: LatestEmail; destination: string }[] = [];
  if (candidates.length > 0) {
    const accounts = await tx.clientAccount.findMany({
      where: { businessId, clientId: { in: [...new Set(candidates.map((c) => c.client.id))] } },
      select: { userId: true, clientId: true, email: true },
    });
    const loginOf = new Map(accounts.map((a) => [a.userId, a]));
    const notices = await tx.notification.findMany({
      where: {
        businessId,
        entityType: 'invoice',
        entityId: { in: candidates.map((c) => c.id) },
        type: { in: Object.keys(SEND_TYPES) },
        recipientUserId: { in: accounts.map((a) => a.userId) },
        deliveries: { some: { channel: 'EMAIL' } },
      },
      select: {
        entityId: true,
        recipientUserId: true,
        type: true,
        createdAt: true,
        deliveries: { where: { channel: 'EMAIL' }, select: { status: true, updatedAt: true } },
      },
    });
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const latest = failedSends(
      notices
        // Only the invoice's own client's logins: a send to the client, never a firm notice.
        .filter((n) => loginOf.get(n.recipientUserId)?.clientId === byId.get(n.entityId)?.client.id)
        .map((n) => ({
          invoiceId: n.entityId,
          recipientUserId: n.recipientUserId,
          type: n.type,
          status: n.deliveries[0]?.status ?? 'QUEUED',
          at: n.createdAt,
        })),
    );
    failedRows = [...latest.values()]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .map((email) => ({
        row: byId.get(email.invoiceId)!,
        email,
        destination: maskAddress(loginOf.get(email.recipientUserId)?.email ?? ''),
      }));
  }

  const rows = [...drafts, ...scheduled, ...pastDue, ...failedRows.map((f) => f.row)];
  const sent = await dispatchTimes(tx, businessId, [...new Set(rows.map((r) => r.id))]);
  const item = (row: InvoiceRow) => toListItem(row, today, sent.get(row.id) ?? null);
  const overdue = pastDue
    .map(item)
    .filter((i) => i.dueState === 'OVERDUE' && i.balanceDueCents > 0);
  const entry = (
    view: InvoiceWorkQueueView,
    invoice: InvoiceListItem,
    failedSend: InvoiceFailedSend | null = null,
  ): InvoiceWorkQueueItem => ({ view, invoice, nextAction: NEXT_ACTION[view], failedSend });
  return {
    items: [
      ...drafts.map((r) => entry('DRAFTS', item(r))),
      ...scheduled.map((r) => entry('SCHEDULED', item(r))),
      ...overdue.slice(0, WORK_QUEUE_LIMIT).map((i) => entry('OVERDUE', i)),
      ...failedRows.slice(0, WORK_QUEUE_LIMIT).map((f) =>
        entry('FAILED_SENDS', item(f.row), {
          event: SEND_TYPES[f.email.type] ?? 'INVOICE',
          at: f.email.at.toISOString(),
          destination: f.destination,
        }),
      ),
    ],
    counts: {
      DRAFTS: draftCount,
      SCHEDULED: scheduledCount,
      OVERDUE: overdue.length,
      FAILED_SENDS: failedRows.length,
    },
    today,
  };
}
