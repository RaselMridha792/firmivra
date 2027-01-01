import { BadRequestException } from '@nestjs/common';
import type { Prisma, TxClient } from '@firmivra/db';
import {
  checkIntakeAnswers,
  hiddenSlotUploads,
  type IntakeFormDefinition,
  intakeUploadCounts,
  type ScanStatus,
} from '@firmivra/types';
import type { FieldEncryption } from '../field-encryption/field-encryption.service.js';
import { maskStoredNumbers, sealIntakeNumbers } from './intake-numbers.js';
import { signingRefusal } from './intake-signing.js';
import { feedScheduleFromIntake } from '../compliance/schedule-from-intake.js';
import type { AuditService } from '../audit/audit.service.js';
import { endClientLink } from '../intake-link/client-link.js';

type Values = Record<string, unknown>;

/** A file in one of the form's upload slots, as submit counts and detaches it. */
export interface SlotFile {
  id: string;
  slot: string;
  status: ScanStatus;
}

/**
 * Checks the whole form for submit, before any transaction (sealing may call KMS). Returns the
 * answers to lock (cleaned, hidden ones left out, numbers kept sealed) and the files in slots the
 * answers hide, which leave the form before it is marked submitted (R0's rule: a file leaves an
 * intake only while it is open). 400 VALIDATION_FAILED with `details.issues` otherwise.
 */
export async function prepareSubmit(
  fe: FieldEncryption,
  where: { businessId: string; intakeId: string },
  definition: IntakeFormDefinition,
  stored: Readonly<Values>,
  files: readonly SlotFile[],
): Promise<{ answers: Values; hidden: SlotFile[] }> {
  const masked = await maskStoredNumbers(definition, stored);
  const hidden = hiddenSlotUploads(definition, masked, files);
  const kept = files.filter((f) => !hidden.includes(f));
  const checked = checkIntakeAnswers(definition, masked, {
    mode: 'submit',
    uploads: intakeUploadCounts(kept),
  });
  if (checked.issues.length > 0) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Some answers need attention',
      details: { issues: checked.issues },
    });
  }
  const answers = await sealIntakeNumbers(fe, where, definition, checked.answers, stored);
  return { answers, hidden };
}

/** The signature evidence the version carries, as R14's sign() stored it (same transaction). */
export interface SignedBy {
  name: string;
  signedAt: Date;
  ip: string | null;
  userAgent: string | null;
}

/**
 * Locks the draft version in the caller's transaction, which holds the intake row and checked
 * that the draft is still the open one. The order is the database's (R14's rules): the final
 * answers first (signing freezes them), then `sign` (its intake_signatures row, in this
 * transaction; the database's SIGNATURE_MISMATCH check answers 400), then the version submitted
 * with the same evidence and the intake SUBMITTED, its correction note cleared with the status
 * change.
 */
export async function lockVersion(
  tx: TxClient,
  audit: Pick<AuditService, 'logIn'>,
  ids: { businessId: string; intakeId: string; submissionId: string },
  answers: Values,
  submittedByUserId: string | null,
  // Intake Forms Review 3 (R3/Appt-R10): null when the form is submitted without a signature.
  sign: (() => Promise<SignedBy>) | null,
): Promise<void> {
  await tx.intakeSubmission.update({
    where: { id: ids.submissionId },
    data: { answers: answers as Prisma.InputJsonValue },
  });
  const signed = sign
    ? await sign().catch((error: unknown) => {
        throw signingRefusal(error) ?? error;
      })
    : null;
  await tx.intakeSubmission.update({
    where: { id: ids.submissionId },
    data: {
      // The database sets its own time; the column only has to be set.
      submittedAt: new Date(),
      submittedByUserId,
      signerName: signed?.name ?? null,
      signedAt: signed?.signedAt ?? null,
      signerIp: signed?.ip ?? null,
      signerUserAgent: signed?.userAgent ?? null,
    },
  });
  await tx.intake.update({
    where: { id: ids.intakeId },
    data: { status: 'SUBMITTED', correctionNote: null },
  });
  // R2-19b/21: a client's secure link ends with the submit (portal or link); a reopened form
  // gets a new one with its next email.
  await endClientLink(tx, ids.businessId, ids.intakeId);
  // Compliance Review 3 (D01): the answer to the schedule question becomes the client's schedule.
  await feedScheduleFromIntake(tx, audit, ids);
}
