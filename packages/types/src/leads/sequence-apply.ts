import { z } from 'zod';
import { clearable, text } from '../clients/text.js';
import { LeadActionType, LeadStepMode } from '../db-enums.js';

/**
 * POST /business/leads/{id}/sequences: the template's steps as the member previewed and edited
 * them. 409 SEQUENCE_ALREADY_APPLIED while the lead has an open run of it, LEAD_CLOSED for a closed
 * lead; 404 for a template or member not the firm's. Also Add New Lead's `sequence` (Leads R2 19),
 * where a step with no owner goes to the lead's owner once the lead is saved and routed.
 *
 * In its own file so `CreateLeadRequest` (pipeline.ts) can use it without importing sequences.ts,
 * which imports pipeline.ts.
 */
export const ApplyLeadSequenceRequest = z.strictObject({
  templateId: z.uuid(),
  steps: z
    .array(
      z.strictObject({
        actionType: LeadActionType,
        dueAt: z.iso.datetime({ offset: true }),
        mode: LeadStepMode,
        assignedUserId: z.uuid().nullable(),
        note: clearable(text(500, 'many')),
      }),
    )
    .min(1, 'Keep at least one step')
    .max(20),
});
export type ApplyLeadSequenceRequest = z.input<typeof ApplyLeadSequenceRequest>;
