import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { DATABASE } from '../../database/database.module.js';
import { Notifier } from '../../notifications/notifier.js';

export type InvoiceNotice =
  | 'invoice.sent'
  | 'payment.received'
  // Q23 (IP-041): a bank payment the bank did not complete, to both sides.
  | 'payment.failed'
  // Q23 (IP-041): a dispute of a Stripe payment opened or closed, to the firm only (bell items).
  | 'payment.disputed'
  | 'payment.dispute-closed'
  // Invoices Review 2 (I-C02, I-N04): before the due date, and overdue.
  | 'invoice.reminder'
  | 'invoice.overdue';

/**
 * Invoice events through R6's Notifier (one helper for every feature): `invoice.sent` to the
 * client when an invoice opens (IP-F04: its email copy only when the invoice's "Send email
 * notification to client" is on; the portal's bell item either way); `payment.received` to the
 * firm when a payment succeeds, and to the client as their receipt (IP-F12, invoice-receipts.ts). The Notifier picks the recipients (the client's ACTIVE PRIMARY login, q27; the firm's
 * side worded for staff), writes the bell items and sends the email copy with names, the invoice
 * number and a link only. Called after the change commits; a failure never fails the change and
 * is logged with ids only.
 */
@Injectable()
export class InvoiceNotices {
  private readonly logger = new Logger('InvoiceNotices');

  constructor(
    private readonly notifier: Notifier,
    @Inject(DATABASE) private readonly database: Database,
  ) {}

  async send(
    event: InvoiceNotice,
    businessId: string,
    invoiceId: string,
    actorUserId: string | null = null,
    /** IP-F12: one side only (the client's receipt, the firm's notice); left out: both. */
    audience?: 'client' | 'staff',
  ): Promise<void> {
    await this.notice(event, businessId, invoiceId, actorUserId, audience);
  }

  /**
   * I-C02, I-N04: a reminder before the due date or an overdue notice, to the client, once per
   * `eventKey` (the invoice, its step and its due date). True when a notice was
   * written: false when the client has no portal login to tell, or was told already.
   */
  async remind(
    event: 'invoice.reminder' | 'invoice.overdue',
    businessId: string,
    invoiceId: string,
    eventKey: string,
  ): Promise<boolean> {
    // Invoices Review 3 R15: paid or canceled after the job picked it, it gets no reminder at all
    // (not even the bell item); the Notifier's own check only stops a late email copy.
    if (!(await this.stillOpen(businessId, invoiceId))) return false;
    return this.notice(event, businessId, invoiceId, null, 'client', eventKey);
  }

  private async notice(
    event: InvoiceNotice,
    businessId: string,
    invoiceId: string,
    actorUserId: string | null,
    audience?: 'client' | 'staff',
    eventKey?: string,
  ): Promise<boolean> {
    try {
      // Invoices Review 3 R07: the send is kept in the invoice's own events first (who, when;
      // the first is the send, a later one a resend), so its timeline shows it even when nobody
      // could be reached. The notices written next are its recipients and outcomes.
      if (event === 'invoice.sent') await this.recordSend(businessId, invoiceId, actorUserId);
      // The invoice's "Send email notification to client" decides its reminders' emails too.
      // A dispute's notices are bell items for the firm only (no email copy either way).
      const email =
        event === 'payment.received' ||
        event === 'payment.failed' ||
        event === 'payment.disputed' ||
        event === 'payment.dispute-closed'
          ? true
          : await this.emailsClient(businessId, invoiceId);
      const result = await this.notifier.notify({
        businessId,
        event,
        recordId: invoiceId,
        actorUserId,
        ...(audience ? { audience } : {}),
        ...(eventKey ? { eventKey } : {}),
        ...(email ? {} : { channels: { inApp: true, email: false, sms: false } }),
      });
      if (result.failed) this.logger.warn(`${event} for invoice ${invoiceId} was not written`);
      return result.written > 0;
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      this.logger.warn(`${event} for invoice ${invoiceId} failed (${name})`);
      return false;
    }
  }

  /** R07: one SENT (the first) or RESENT event per send; a failure here never stops the notice. */
  private async recordSend(
    businessId: string,
    invoiceId: string,
    actorUserId: string | null,
  ): Promise<void> {
    try {
      await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
        const before =
          (await tx.invoiceEvent.findFirst({
            where: { businessId, invoiceId, type: { in: ['SENT', 'RESENT'] } },
            select: { id: true },
          })) ??
          (await tx.notification.findFirst({
            where: { businessId, entityType: 'invoice', entityId: invoiceId, type: 'invoice.sent' },
            select: { id: true },
          }));
        await tx.invoiceEvent.create({
          data: {
            businessId,
            invoiceId,
            type: before ? 'RESENT' : 'SENT',
            actorKind: actorUserId ? 'STAFF' : 'SYSTEM',
            actorUserId,
          },
        });
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      this.logger.warn(`send event for invoice ${invoiceId} was not kept (${name})`);
    }
  }

  /** R15: the invoice is still open with something to pay (a reminder is about that balance). */
  private async stillOpen(businessId: string, invoiceId: string): Promise<boolean> {
    try {
      const row = await this.database.withScope({ kind: 'business', businessId }, (tx) =>
        tx.invoice.findFirst({
          where: { businessId, id: invoiceId, status: 'OPEN' },
          select: { id: true },
        }),
      );
      return row !== null;
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      this.logger.warn(`reminder check for invoice ${invoiceId} failed (${name})`);
      return false;
    }
  }

  /** IP-F04: the invoice's "Send email notification to client". */
  private async emailsClient(businessId: string, invoiceId: string): Promise<boolean> {
    const row = await this.database.withScope({ kind: 'business', businessId }, (tx) =>
      tx.invoice.findFirst({ where: { businessId, id: invoiceId }, select: { emailClient: true } }),
    );
    return row?.emailClient ?? true;
  }
}
