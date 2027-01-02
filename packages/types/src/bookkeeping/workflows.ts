import { z } from 'zod';
import type { BookkeepingStructure } from '../templates/schemas.js';
import { text } from '../clients/text.js';
import type { CloseChecklistItem } from './schemas.js';

// Templates Review 3 M11: a client's onboarding, monthly or quarterly close and cleanup start
// from an active Bookkeeping template, on the client's own Bookkeeping page. Staff review the
// steps first; nothing is sent to the client, and the template itself is never changed.

export const BookkeepingWorkflow = z.enum([
  'ONBOARDING',
  'MONTHLY_CLOSE',
  'QUARTERLY_CLOSE',
  'CLEANUP',
]);
export type BookkeepingWorkflow = z.infer<typeof BookkeepingWorkflow>;

/** A close opens a reporting period; onboarding and cleanup make a task with a checklist. */
export const isCloseWorkflow = (w: BookkeepingWorkflow): boolean =>
  w === 'MONTHLY_CLOSE' || w === 'QUARTERLY_CLOSE';

/** The most steps a workflow starts with (a task's and a close checklist's limit). */
export const WORKFLOW_STEPS_MAX = 50;
/** The longest step a close checklist stores. */
export const WORKFLOW_STEP_LENGTH = 200;

const base = {
  /** An ACTIVE Bookkeeping template the caller may see (409 TEMPLATE_NOT_ALLOWED otherwise). */
  templateId: z.uuid(),
  /** The steps as reviewed on the screen; the template keeps its own. */
  steps: z
    .array(text(WORKFLOW_STEP_LENGTH))
    .min(1, 'Add at least one step')
    .max(WORKFLOW_STEPS_MAX, `Use up to ${WORKFLOW_STEPS_MAX} steps`),
};

/**
 * POST /business/bookkeeping/clients/{id}/workflows. A close takes the first day of its month or
 * quarter, and the period ends with it; one that exists already is 409 DUPLICATE. Onboarding and
 * cleanup make an internal task on the client's bookkeeping, not visible to the client;
 * `idempotencyKey` makes a retry return the first task.
 */
export const StartBookkeepingWorkflowRequest = z.discriminatedUnion('workflow', [
  z
    .strictObject({ workflow: z.literal('MONTHLY_CLOSE'), ...base, periodStart: z.iso.date() })
    .refine((b) => b.periodStart.endsWith('-01'), {
      message: 'Choose the first day of the month',
      path: ['periodStart'],
    }),
  z
    .strictObject({ workflow: z.literal('QUARTERLY_CLOSE'), ...base, periodStart: z.iso.date() })
    .refine((b) => /-(01|04|07|10)-01$/.test(b.periodStart), {
      message: 'Choose the first day of the quarter',
      path: ['periodStart'],
    }),
  z.strictObject({
    workflow: z.enum(['ONBOARDING', 'CLEANUP']),
    ...base,
    dueOn: z.iso.date().optional(),
    idempotencyKey: z.uuid().optional(),
  }),
]);
export type StartBookkeepingWorkflowRequest = z.input<typeof StartBookkeepingWorkflowRequest>;

/** What was started: a reporting period (a close) or a task (onboarding, cleanup). */
export const BookkeepingWorkflowStarted = z.object({
  workflow: BookkeepingWorkflow,
  kind: z.enum(['PERIOD', 'TASK']),
  id: z.uuid(),
});
export type BookkeepingWorkflowStarted = z.infer<typeof BookkeepingWorkflowStarted>;

/** The last day of the month or quarter that starts on `periodStart`. */
export function workflowPeriodEnd(
  workflow: 'MONTHLY_CLOSE' | 'QUARTERLY_CLOSE',
  periodStart: string,
): string {
  const [y = 0, m = 1] = periodStart.split('-').map(Number);
  const months = workflow === 'MONTHLY_CLOSE' ? 1 : 3;
  return new Date(Date.UTC(y, m - 1 + months, 0)).toISOString().slice(0, 10);
}

/**
 * The steps a template offers a workflow, for staff to review: its checklist, and for onboarding
 * and cleanup the documents it asks the client for first.
 */
export function workflowSteps(
  structure: BookkeepingStructure | null,
  workflow: BookkeepingWorkflow,
): string[] {
  if (!structure) return [];
  const documents = isCloseWorkflow(workflow)
    ? []
    : structure.documentRequests.map((d) => `Get from the client: ${d.title}`);
  return [...documents, ...structure.closeChecklist];
}

/**
 * A close checklist from reviewed steps. A step named as one the firm (or the standard list)
 * already has keeps that step's key and whether it is required; any other is required.
 */
export function closeItemsFromSteps(
  steps: readonly string[],
  known: readonly CloseChecklistItem[],
): CloseChecklistItem[] {
  const byLabel = new Map(known.map((k) => [k.label.trim().toLowerCase(), k]));
  const taken = new Set<string>();
  const reserved = new Set(known.map((k) => k.key));
  let n = 0;
  const nextKey = () => {
    let key: string;
    do key = `step_${(n += 1)}`;
    while (reserved.has(key));
    return key;
  };
  return steps.map((label) => {
    const match = byLabel.get(label.trim().toLowerCase());
    const reuse = match && !taken.has(match.key);
    const key = reuse ? match.key : nextKey();
    taken.add(key);
    return { key, label, required: reuse ? match.required : true };
  });
}
