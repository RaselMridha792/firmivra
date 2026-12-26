import { z } from 'zod';
import { ComplianceDay } from './schemas.js';

// Compliance & Deadlines Review 3 (firmivra-team #91, part 1): the contracts its rows added.

const Int = z.number().int();

// ---------- R07: linked task date update results ----------

/**
 * POST /business/compliance/deadlines/{id}/tasks/due-dates: moves the chosen linked tasks to a
 * new due date, each on its own, so one that cannot move never stops the others. A retry sends
 * only the tasks that failed; a task is changed in place, never made again.
 */
export const UpdateLinkedTaskDatesRequest = z.strictObject({
  dueOn: ComplianceDay,
  taskIds: z
    .array(z.uuid())
    .min(1)
    .max(50)
    .refine((ids) => new Set(ids.map((x) => x.toLowerCase())).size === ids.length, {
      message: 'List each task once',
    }),
});
export type UpdateLinkedTaskDatesRequest = z.input<typeof UpdateLinkedTaskDatesRequest>;

/** UPDATED: moved to the new date. UNCHANGED: it was already due then. FAILED: kept, with why. */
export const LinkedTaskDateOutcome = z.enum(['UPDATED', 'UNCHANGED', 'FAILED']);
export type LinkedTaskDateOutcome = z.infer<typeof LinkedTaskDateOutcome>;

export const LinkedTaskDateResult = z.object({
  taskId: z.uuid(),
  /** Null when the id is not one of this deadline's tasks. */
  title: z.string().nullable(),
  outcome: LinkedTaskDateOutcome,
  /** The task's due date before this request. */
  previousDueOn: ComplianceDay.nullable(),
  /** The task's due date now (the previous one when it failed). */
  dueOn: ComplianceDay.nullable(),
  /** Why it failed, in the firm's words; null otherwise. */
  reason: z.string().nullable(),
});
export type LinkedTaskDateResult = z.infer<typeof LinkedTaskDateResult>;

export const LinkedTaskDatesResult = z.object({
  deadlineId: z.uuid(),
  dueOn: ComplianceDay,
  results: z.array(LinkedTaskDateResult).max(50),
  updated: Int,
  unchanged: Int,
  failed: Int,
});
export type LinkedTaskDatesResult = z.infer<typeof LinkedTaskDatesResult>;
