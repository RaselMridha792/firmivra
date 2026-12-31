import type { TxClient } from '@firmivra/db';
import type { AuditService } from '../audit/audit.service.js';
import { recordTemplateUse } from '../templates/template-use.js';
import { visibleTo } from '../templates/templates.common.js';
import type { FirmActor } from './calendar-data.js';
import { errors } from './errors.js';

/**
 * Templates M03: an Appointment template the member chose for a client notice (a cancel, a
 * no-show, a change). It must be this firm's, active, of the Appointment kind and one the member
 * may use (Templates' own rule), else 404 and nothing changes.
 */
export async function checkAppointmentTemplate(
  tx: TxClient,
  businessId: string,
  actor: FirmActor,
  templateId: string,
): Promise<void> {
  const t = await tx.messageTemplate.findFirst({
    where: {
      AND: [
        { businessId, id: templateId, status: 'ACTIVE', kind: 'APPOINTMENT' },
        visibleTo(actor),
      ],
    },
    select: { id: true },
  });
  if (!t) throw errors.notFound();
}

/** Templates M03: the template's use, on the appointment whose notice carried its words. */
export function recordAppointmentTemplate(
  tx: TxClient,
  businessId: string,
  actor: FirmActor,
  templateId: string,
  appointmentId: string,
  audit: Pick<AuditService, 'logIn'>,
): Promise<void> {
  return recordTemplateUse(
    tx,
    {
      businessId,
      templateId,
      purpose: 'MESSAGE',
      entityType: 'appointment',
      entityId: appointmentId,
      usedByUserId: actor.userId,
    },
    audit,
  );
}
