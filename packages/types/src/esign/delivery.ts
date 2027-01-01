import { z } from 'zod';
import { EsignDelivery, EsignEmailStatus } from '../db-enums.js';

// FS-014 / FS-N10 (lead's Dec 20 answer on #71): per-recipient delivery diagnostics from the
// delivery records Firm Sign already keeps (its email outbox and its request events), with no new
// table. Staff only. Never an address, a link, a token or an error's text: the outbox keeps none.

const DateTime = z.iso.datetime({ offset: true });

/** What an email was for, in the screen's words. */
export const ESIGN_EMAIL_PURPOSES: Record<string, string> = {
  'esign.request': 'Signing invitation',
  'esign.reminder': 'Reminder',
  'esign.expiring': 'Expiry warning',
  'esign.approval-requested': 'Approval request',
  'esign.completed': 'Signed copy',
  'esign.declined': 'Declined notice',
  'esign.voided': 'Voided notice',
  'esign.code': 'Verification code',
};

/** One email in the outbox: what it was for and how it went. */
export const EsignDeliveryEmail = z.object({
  id: z.uuid(),
  /** The template key (ESIGN_EMAIL_PURPOSES has the words). */
  purpose: z.string(),
  status: EsignEmailStatus,
  attempts: z.number().int().min(0),
  createdAt: DateTime,
  sentAt: DateTime.nullable(),
});
export type EsignDeliveryEmail = z.infer<typeof EsignDeliveryEmail>;

/** One recipient's delivery: each channel's state, and whether a failed invitation can be retried. */
export const EsignRecipientDelivery = z.object({
  recipientId: z.uuid(),
  name: z.string(),
  delivery: EsignDelivery,
  /** Their emails, newest first. */
  emails: z.array(EsignDeliveryEmail),
  /**
   * First time one of their emails was opened (its open pixel loaded), only while the firm's Read
   * receipts setting is On. Never the same as viewedAt; some email apps block it, so null never
   * means the email was not read.
   */
  emailOpenedAt: DateTime.nullable(),
  /** First time their signing link was opened (email or portal). */
  openedAt: DateTime.nullable(),
  /** First time they viewed the document. */
  viewedAt: DateTime.nullable(),
  /**
   * Their latest email failed while it is their turn: Retry sends the invitation again (the
   * Remind action for this recipient).
   */
  canRetry: z.boolean(),
});
export type EsignRecipientDelivery = z.infer<typeof EsignRecipientDelivery>;

/** GET /esign/requests/{id}/delivery. */
export const EsignDeliveryReport = z.object({
  /** The firm's Read receipts setting (Messages): Off, no email open is tracked or recorded. */
  readReceipts: z.boolean(),
  recipients: z.array(EsignRecipientDelivery),
});
export type EsignDeliveryReport = z.infer<typeof EsignDeliveryReport>;
