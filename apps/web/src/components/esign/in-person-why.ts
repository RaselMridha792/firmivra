import type { EsignRecipient, EsignRequestDetail } from '@firmivra/types';

/** Why an in-person signer can't start now, or null when they can. */
export function blocked(x: EsignRecipient): string | null {
  if (['SENT', 'DELIVERED', 'VIEWED'].includes(x.status)) return null;
  if (x.status === 'SIGNED') return 'signed';
  if (x.status === 'DECLINED') return 'declined';
  return 'not their turn';
}

const CLOSED: Partial<Record<EsignRequestDetail['status'], string>> = {
  COMPLETED: 'Everyone has signed this request.',
  DECLINED: 'A signer declined, so this request is closed.',
  VOIDED: 'This request was voided.',
  EXPIRED: 'This request expired.',
};

/**
 * FS-C06 / FS-D01: why in-person signing can't start on this request now, in staff words, or null
 * when it can (or no one on it signs in person: then there is nothing to start).
 */
export function inPersonWhy(r: EsignRequestDetail): string | null {
  const signers = r.recipients.filter((x) => x.kind === 'SIGNER' && x.delivery === 'IN_PERSON');
  if (signers.length === 0) return null;
  const ready = signers.filter((x) => blocked(x) === null);
  if (r.allowedActions.includes('START_IN_PERSON') && ready.length > 0) return null;
  if (r.status === 'DRAFT')
    return 'Send this request first. In-person signing starts once it is sent.';
  if (r.status === 'NEEDS_APPROVAL') {
    return 'This request needs approval first. In-person signing starts once it is approved and sent.';
  }
  const closed = CLOSED[r.status];
  if (closed) return closed;
  if (!r.allowedActions.includes('START_IN_PERSON')) {
    return 'Only staff who can change this request can start in-person signing.';
  }
  if (signers.every((x) => x.status === 'SIGNED' || x.status === 'DECLINED')) {
    return 'Everyone signing in person has finished.';
  }
  const waiting = signers.map((x) => x.name).join(' and ');
  const verb = signers.length > 1 ? 'sign' : 'signs';
  return `${waiting} ${verb} in person after the earlier signers finish.`;
}
