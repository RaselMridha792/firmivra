import type { FirmAgreementSummary } from '@firmivra/types';

/** Where agreements are uploaded or written: Settings > Legal, on its Intake agreements tab. */
export const LEGAL_AGREEMENTS_HREF = '/settings/legal?tab=agreements';

/**
 * What staff see about the service's client agreement (Appointments Review 4, R10), worded as the
 * API decides a submit (portalSignatureRequired, Begin Online and a lead's link):
 * - `off`: the service's intakes are submitted without signing.
 * - `signed`: a firm-wide agreement is published, so clients sign it and the service's own.
 * - `blocked`: the firm's Require Signature is on and no firm-wide agreement is published, so no
 *   intake of the service can be submitted (409 NO_INTAKE_AGREEMENT).
 * - `unsigned`: Require Signature is off and no firm-wide agreement is published: portal intakes
 *   are submitted without signing, but Begin Online and a lead's link (which always sign) can't be.
 * `serviceOnly`: the service has a published agreement of its own, but the firm-wide one is
 * missing (a service agreement is signed only with the firm-wide one).
 */
export type ServiceAgreementState =
  | { kind: 'off' }
  | { kind: 'signed'; agreements: FirmAgreementSummary[] }
  | { kind: 'blocked' | 'unsigned'; serviceOnly: boolean };

export function serviceAgreementState(input: {
  off: boolean;
  /** The firm's Require Signature (Intake Form Settings); on while unknown, as the API reads it. */
  firmRequires: boolean;
  /** The firm's agreements (GET /business/agreements). */
  agreements: FirmAgreementSummary[];
  /** Null for a service not saved yet: only the firm-wide agreement can apply. */
  serviceId: string | null;
}): ServiceAgreementState {
  if (input.off) return { kind: 'off' };
  const applies = input.agreements.filter(
    (a) =>
      !a.archivedAt &&
      a.current !== null &&
      (a.scope === 'ALL_INTAKES' ||
        (input.serviceId !== null && a.service?.id === input.serviceId)),
  );
  const firmWide = applies.some((a) => a.scope === 'ALL_INTAKES');
  if (firmWide) return { kind: 'signed', agreements: applies };
  return { kind: input.firmRequires ? 'blocked' : 'unsigned', serviceOnly: applies.length > 0 };
}

/** The amber warning for `blocked` and `unsigned`, or null. */
export function serviceAgreementWarning(state: ServiceAgreementState): string | null {
  if (state.kind === 'blocked') {
    return state.serviceOnly
      ? "Signing is on, but the firm-wide agreement isn't published, so this service's agreement can't be signed. Clients can't submit until you publish it in Settings > Legal."
      : "Signing is on, but there's no published agreement for this service. Clients can't submit until you publish one in Settings > Legal.";
  }
  if (state.kind === 'unsigned') {
    return state.serviceOnly
      ? "Signing is on, but the firm-wide agreement isn't published, so this service's agreement can't be signed. Until you publish it in Settings > Legal, portal intakes are submitted without signing, and Begin Online forms and links sent to leads can't be submitted."
      : "Signing is on, but there's no published agreement for this service. Until you publish one in Settings > Legal, portal intakes are submitted without signing, and Begin Online forms and links sent to leads can't be submitted.";
  }
  return null;
}
