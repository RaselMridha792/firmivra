import type {
  EsignDeliveryEmail,
  EsignDeliveryReport,
  EsignEvent,
  EsignRecipient,
  EsignRequestDetail,
} from '@firmivra/types';

/**
 * FS-014: the mock's bounced mailbox. The invitation to this address fails, as the outbox would
 * mark an email it gave up on; a reminder (Retry) to it then goes out.
 */
export const MOCK_BOUNCED_EMAIL = 'maria.lopez@example.test';

const OPEN: readonly EsignRequestDetail['status'][] = [
  'SENT',
  'DELIVERED',
  'VIEWED',
  'PARTIALLY_SIGNED',
];
const TURN: readonly EsignRecipient['status'][] = ['SENT', 'DELIVERED', 'VIEWED'];

/**
 * A request's per-recipient delivery, as GET requests/:id/delivery answers it, built from the
 * mock's recipients and events: the invitation when it was sent, one reminder per REMINDER_SENT,
 * the first DELIVERED or AUTH_PASSED (or, as the fixtures keep none, their viewing) as the link
 * opened, and the first EMAIL_OPENED (only while `readReceipts`, the Messages setting, is On).
 * `mayAct`: the caller may change the request (not a Viewer, not only its approver).
 */
export function esignDeliveryReport(
  r: EsignRequestDetail,
  events: readonly EsignEvent[],
  mayAct: boolean,
  readReceipts: boolean,
): EsignDeliveryReport {
  const mine = (x: EsignRecipient) => events.filter((e) => e.recipient?.id === x.id);
  return {
    readReceipts,
    recipients: r.recipients.map((x) => {
      const emails: EsignDeliveryEmail[] = [];
      if (x.delivery === 'EMAIL' && x.sentAt) {
        const bounced = x.email === MOCK_BOUNCED_EMAIL;
        emails.push({
          id: x.id,
          purpose: x.kind === 'APPROVER' ? 'esign.approval-requested' : 'esign.request',
          status: bounced ? 'FAILED' : 'SENT',
          attempts: bounced ? 5 : 1,
          createdAt: x.sentAt,
          sentAt: bounced ? null : x.sentAt,
        });
      }
      for (const e of mine(x).filter((k) => k.type === 'REMINDER_SENT')) {
        emails.push({
          id: e.id,
          purpose: 'esign.reminder',
          status: 'SENT',
          attempts: 1,
          createdAt: e.createdAt,
          sentAt: e.createdAt,
        });
      }
      emails.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const opened = mine(x)
        .filter((e) => e.type === 'DELIVERED' || e.type === 'AUTH_PASSED')
        .map((e) => e.createdAt)
        .sort()[0];
      const emailOpened = mine(x)
        .filter((e) => e.type === 'EMAIL_OPENED')
        .map((e) => e.createdAt)
        .sort()[0];
      return {
        recipientId: x.id,
        name: x.name,
        delivery: x.delivery,
        emails,
        emailOpenedAt: readReceipts ? (emailOpened ?? null) : null,
        openedAt: opened ?? x.viewedAt,
        viewedAt: x.viewedAt,
        canRetry:
          mayAct &&
          OPEN.includes(r.status) &&
          x.kind === 'SIGNER' &&
          x.delivery === 'EMAIL' &&
          TURN.includes(x.status) &&
          emails[0]?.status === 'FAILED',
      };
    }),
  };
}
