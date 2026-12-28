import { BadRequestException, ConflictException } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import { INTAKE_SIGNING_ERRORS } from '@firmivra/types';

/** Contract B's code and words for a firm with nothing to sign yet. */
export const NO_INTAKE_AGREEMENT = 'NO_INTAKE_AGREEMENT';

const noAgreement = () =>
  new ConflictException({
    code: NO_INTAKE_AGREEMENT,
    message: INTAKE_SIGNING_ERRORS.NO_INTAKE_AGREEMENT,
  });

/** A submit that must be signed and came without a signature (Intake Forms Review 3). */
export const signatureMissing = () =>
  new BadRequestException({
    code: 'SIGNATURE_REQUIRED',
    message: 'Sign the agreement to submit this form.',
  });

/**
 * A Begin Online or lead's-link submit without the signature it needs: 400 VALIDATION_FAILED on
 * `signature`, as the request schema answered while a signature was always required there.
 */
export const signatureInvalid = () =>
  new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'The request is not valid',
    details: [{ path: 'signature', message: 'Sign the agreement to submit this form.' }],
  });

/**
 * Appointments Review 4 (R10): staff turned the service's client agreement off
 * (services.agreement_off), so its intakes are submitted without signing: portal intakes, secure
 * links (a client's or a lead's) and Begin Online, whatever the firm's Require Signature says. A
 * signature that is sent anyway is still checked in full, as with "No agreement for this form".
 * The database agrees (intake_submissions_rules, appointments_r10_service_agreement_off). Reads in
 * the caller's tenant-scoped transaction; no service (or none found): false.
 */
export async function serviceAgreementOff(
  tx: TxClient,
  serviceId: string | null | undefined,
): Promise<boolean> {
  if (!serviceId) return false;
  const service = await tx.service.findFirst({
    where: { id: serviceId },
    select: { agreementOff: true },
  });
  return service?.agreementOff === true;
}

/**
 * Before signing a submit (portal intake or Begin Online): the firm must have a published
 * firm-wide intake agreement, that is an unarchived `firm_agreements` row with scope ALL_INTAKES
 * and at least one `firm_agreement_versions` row (r0_intake_agreements). Without one the database
 * would refuse the submit; this answers 409 NO_INTAKE_AGREEMENT first. Reads in the caller's
 * tenant-scoped transaction and writes nothing.
 */
export async function requireFirmWideAgreement(tx: TxClient, businessId: string): Promise<void> {
  const agreement = await tx.firmAgreement.findFirst({
    where: { businessId, scope: 'ALL_INTAKES', archivedAt: null, versions: { some: {} } },
    select: { id: true },
  });
  if (!agreement) throw noAgreement();
}

/** The form's "No agreement for this form" switch, from its stored definition. */
export const noAgreementForm = (definition: unknown): boolean =>
  (definition as { formSettings?: { noAgreement?: unknown } } | null)?.formSettings?.noAgreement ===
  true;

/**
 * Intake Forms Review 3 (R3/Appt-R10): whether a portal intake's submit is signed.
 * - Appointments Review 4 (R10): the service's client agreement off: never signed, even with the
 *   firm's Require Signature on (`serviceAgreementOff`).
 * - The firm's Require Signature setting on (or no intake settings row, as the database reads
 *   it): always signed; with no published firm-wide agreement the submit answers
 *   409 NO_INTAKE_AGREEMENT, and the review step says so instead of showing empty signature
 *   fields.
 * - Otherwise "No agreement for this form" on: never signed.
 * - Otherwise signed exactly when a published agreement applies (`ready`: the firm-wide one,
 *   with the service's own); with none published the client submits without signing, rather
 *   than being asked to sign nothing.
 * The database agrees: with the setting off, a version may be submitted without a signature
 * (r55_db_batch, Intake 1), and a signature that is given is always checked in full.
 */
export async function portalSignatureRequired(
  tx: TxClient,
  businessId: string,
  ready: boolean,
  definition: unknown,
  serviceId: string,
): Promise<boolean> {
  if (await serviceAgreementOff(tx, serviceId)) return false;
  const settings = await tx.intakeSettings.findUnique({
    where: { businessId },
    select: { requireSignature: true },
  });
  if (settings?.requireSignature ?? true) return true;
  if (noAgreementForm(definition)) return false;
  return ready;
}
