import type {
  BookkeepingAgreementDelivery,
  BookkeepingServiceAgreement,
  ServiceAgreementSignature,
} from '@firmivra/types';

type Tone = 'success' | 'warning' | 'info' | 'neutral' | 'danger';

/** Where the client signed: Begin Online (as a lead) or the client portal. */
export const SIGNED_VIA: Record<ServiceAgreementSignature['via'], string> = {
  BEGIN_ONLINE: 'Begin Online',
  PORTAL: 'Client portal',
};

/**
 * Review 3 (Flow-N5): the client's signature of one Services & Pricing agreement, in words. A
 * signature of an older version is not the agreement in force, so it says which one is current.
 */
export function signatureState(a: BookkeepingServiceAgreement): { label: string; tone: Tone } {
  if (!a.signed) return { label: 'Not signed', tone: 'warning' };
  if (a.signed.version < a.currentVersion)
    return {
      label: `Signed version ${a.signed.version}; version ${a.currentVersion} is current`,
      tone: 'warning',
    };
  return { label: 'Signed', tone: 'success' };
}

export interface DeliveryStep {
  key: 'prepared' | 'sent' | 'viewed' | 'signed';
  title: string;
  done: boolean;
  /** When it happened, when known. */
  at: string | null;
}

const OPENED = ['VIEWED', 'PARTIALLY_SIGNED', 'COMPLETED'];
const NOT_OUT = ['DRAFT', 'NEEDS_APPROVAL'];
const PROBLEM: Record<string, string> = {
  DECLINED: 'The client declined the e-signature request.',
  EXPIRED: 'The e-signature request expired before the client signed.',
  VOIDED: 'The e-signature request was voided.',
};

/**
 * Review 3 (Flow-N6): how the Terms' agreement reached the client. Prepared, Sent, Viewed (only
 * with an e-signature request, which tracks it) and Signed (the signed copy or the completed
 * request). `problem` names a declined, expired or voided request.
 */
export function deliverySteps(d: BookkeepingAgreementDelivery): {
  steps: DeliveryStep[];
  problem: string | null;
} {
  const esign = d.documents.esignRequest;
  const signed = !!d.documents.signedAt || esign?.status === 'COMPLETED';
  const sent =
    signed ||
    !!d.sentAt ||
    d.termsStatus !== 'DRAFT' ||
    (!!esign && !NOT_OUT.includes(esign.status));
  const steps: DeliveryStep[] = [
    { key: 'prepared', title: 'Prepared', done: true, at: null },
    { key: 'sent', title: 'Sent to the client', done: sent, at: d.sentAt },
  ];
  if (esign)
    steps.push({
      key: 'viewed',
      title: 'Viewed by the client',
      done: signed || OPENED.includes(esign.status),
      at: null,
    });
  steps.push({ key: 'signed', title: 'Signed', done: signed, at: d.documents.signedAt });
  return { steps, problem: esign ? (PROBLEM[esign.status] ?? null) : null };
}
