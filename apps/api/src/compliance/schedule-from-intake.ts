import type { TxClient } from '@firmivra/db';
import { SERVICE_SCHEDULE_FIELD, serviceScheduleOfAnswer } from '@firmivra/types';
import type { AuditService } from '../audit/audit.service.js';
import { saveClientSchedule } from './compliance-schedules.service.js';

/**
 * Compliance Review 3, D01: the intake's answer to the fixed schedule question becomes the client's
 * schedule for the form's service. Called in the transaction that submits an intake, and when a
 * lead's intake joins a client's engagement; an intake with no client yet, or a form without the
 * question, changes nothing. A corrected form with the answer cleared takes back only the schedule
 * this same intake gave.
 */
export async function feedScheduleFromIntake(
  tx: TxClient,
  audit: Pick<AuditService, 'logIn'>,
  ids: { businessId: string; intakeId: string },
): Promise<void> {
  const { businessId, intakeId } = ids;
  const intake = await tx.intake.findFirst({
    where: { businessId, id: intakeId },
    select: {
      form: { select: { serviceId: true } },
      engagement: { select: { clientId: true } },
    },
  });
  if (!intake?.engagement) return;
  const submission = await tx.intakeSubmission.findFirst({
    where: { businessId, intakeId, submittedAt: { not: null } },
    orderBy: { version: 'desc' },
    select: { id: true, answers: true },
  });
  if (!submission) return;
  const answers = (submission.answers ?? {}) as Record<string, unknown>;
  const schedule = serviceScheduleOfAnswer(answers[SERVICE_SCHEDULE_FIELD]);
  const { clientId } = intake.engagement;
  const { serviceId } = intake.form;
  const before = await tx.clientServiceSchedule.findUnique({
    where: {
      businessId_clientId_serviceId_source: { businessId, clientId, serviceId, source: 'INTAKE' },
    },
    include: { intakeSubmission: { select: { intakeId: true } } },
  });
  if (!schedule && before?.intakeSubmission?.intakeId !== intakeId) return;
  await saveClientSchedule(tx, { businessId, clientId, serviceId }, schedule, {
    source: 'INTAKE',
    updatedByUserId: null,
    intakeSubmissionId: schedule ? submission.id : null,
  });
  await audit.logIn(
    tx,
    schedule ? 'client.service-schedule.saved' : 'client.service-schedule.removed',
    { type: 'client', id: clientId },
    {
      clientId,
      serviceId,
      intakeId,
      via: 'INTAKE',
      changes: {
        schedule: {
          from: before ? `${before.cadence}_${before.dayOfPeriod}` : null,
          to: schedule ? `${schedule.cadence}_${schedule.dayOfMonth}` : null,
        },
      },
    },
  );
}
