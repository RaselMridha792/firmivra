import type { OutboundChannel, OutboundExclusion } from '@firmivra/types';

/** Why this client cannot get a message sent this way, and what to do about it. */
export function cannotReceive(reason: OutboundExclusion, channel: OutboundChannel): string {
  switch (reason) {
    case 'NO_PORTAL_ACCESS':
      return 'This client has no portal login yet. Invite them first.';
    case 'NO_CONTACT':
      return 'This client has no email address. Add one first.';
    case 'NO_CONSENT':
      return 'This client chose not to get emails. Send it by client portal.';
    case 'SUPPRESSED':
      return 'Emails to this client’s address do not arrive. Check the address, or send it by client portal.';
    case 'PROVIDER_UNAVAILABLE':
      return `${channel === 'EMAIL' ? 'Email is' : 'Portal messages are'} turned off in Messages Settings.`;
    case 'NOT_PERMITTED':
      return 'This client is archived. Restore the client first.';
    default:
      return 'This client cannot receive it this way.';
  }
}

/** The fields of a template's subject that still stand in it as [Field]. */
export const unfilledIn = (subject: string, fields: readonly string[]): string[] =>
  fields.filter((f) => subject.toLowerCase().includes(`[${f.toLowerCase()}]`));

/** A send's refusals, in this screen's words. */
export const INVOICE_MESSAGE_ERRORS: Record<string, string> = {
  NO_RECIPIENTS:
    'This client cannot receive it this way now. Check their email and portal login first.',
  UNRESOLVED_FIELDS: 'A [Field] in the message has no value. Replace it, then send.',
  NOT_EDITABLE: 'This message was already sent or canceled.',
  STALE_VERSION: 'This message was changed in Messages. Finish it there.',
};
