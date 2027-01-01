import type { AssignedFormRecord } from '@firmivra/types';

export interface NudgeNotice {
  message: string;
  tone: 'success' | 'error';
}

/** Clients Review 3 R01: where it went: "by email to m***@example.test" or the client portal. */
function whereText(d: NonNullable<AssignedFormRecord['delivery']>): string {
  if (d.channel === 'EMAIL' && d.to) return ` Sent by email to ${d.to}.`;
  if (d.channel === 'PORTAL') return ' Sent to the client portal.';
  return '';
}

/**
 * Intake Forms Review Two 19b: the true result of a Resend or Remind, in the member's words. SENT
 * says `done` and where it went (R01); RETRYING, SKIPPED and FAILED say why (the API's `reason`),
 * SKIPPED and FAILED as an error: no email went out. History keeps the same result.
 */
export function nudgeNotice(
  record: Pick<AssignedFormRecord, 'delivery'>,
  done: string,
): NudgeNotice {
  const d = record.delivery;
  if (!d || d.status === 'SENT') {
    const where = d ? whereText(d) : '';
    const ref = d?.providerRef ? ` Mail service reference: ${d.providerRef}.` : '';
    return {
      message: d?.acceptedAt
        ? `${done}${where} Accepted by the mail service; not confirmed delivered.${ref}`
        : `${done}${where}`,
      tone: 'success',
    };
  }
  if (d.status === 'RETRYING') {
    return { message: d.reason ?? `${done} The email is being tried again.`, tone: 'success' };
  }
  if (d.status === 'SKIPPED') {
    return {
      message: d.reason ?? 'No email was sent. The portal notice is there.',
      tone: 'error',
    };
  }
  return { message: d.reason ?? 'Nothing reached the recipient. Please try again.', tone: 'error' };
}
