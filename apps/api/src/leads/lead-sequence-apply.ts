import type { TxClient } from '@firmivra/db';
import type { ApplyLeadSequenceRequest } from '@firmivra/types';
import type { z } from 'zod';
import type { AuditService } from '../audit/audit.service.js';
import { syncNextAction } from './lead-follow-ups.js';
import { notFound } from './leads.service.js';

type Apply = z.output<typeof ApplyLeadSequenceRequest>;

/**
 * Leads R2 19: makes a template's steps, as the member previewed and edited them, the lead's
 * follow-up steps under one run, in the caller's transaction, and audits it with ids and counts
 * (never a note). Used by Apply Sequence on the lead and by Add New Lead, so a lead is never saved
 * without the steps it was saved with. Nothing is sent. 404 for a template or an owner who is not
 * an active member of the firm.
 */
export async function applySequence(
  tx: TxClient,
  audit: AuditService,
  businessId: string,
  actorUserId: string,
  leadId: string,
  body: Apply,
): Promise<void> {
  const template = await tx.leadSequenceTemplate.findFirst({
    where: { businessId, id: body.templateId, archivedAt: null },
    select: { id: true },
  });
  if (!template) throw notFound();
  const owners = [
    ...new Set(body.steps.flatMap((s) => (s.assignedUserId ? [s.assignedUserId] : []))),
  ];
  const active = await tx.membership.count({
    where: { businessId, status: 'ACTIVE', userId: { in: owners } },
  });
  if (active !== owners.length) throw notFound();
  const run = await tx.leadSequenceRun.create({
    data: { businessId, leadId, templateId: template.id, appliedByUserId: actorUserId },
    select: { id: true },
  });
  await tx.leadFollowUp.createMany({
    data: body.steps.map((s) => ({
      businessId,
      leadId,
      actionType: s.actionType,
      dueAt: new Date(s.dueAt),
      note: s.note ?? null,
      mode: s.mode,
      assignedUserId: s.assignedUserId,
      sequenceRunId: run.id,
      createdByUserId: actorUserId,
    })),
  });
  await syncNextAction(tx, businessId, leadId, actorUserId);
  await audit.logIn(
    tx,
    'lead.sequence_applied',
    { type: 'lead', id: leadId },
    { templateId: template.id, runId: run.id, steps: body.steps.length },
  );
}
