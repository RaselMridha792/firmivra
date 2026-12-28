import { z } from 'zod';
import { ComplianceDateTime, ComplianceDay } from './schemas.js';

// Compliance & Deadlines Review 3 (firmivra-team #91, part 1): the contracts its rows added.

const Int = z.number().int();

// ---------- R07: linked task date update results ----------

/**
 * POST /business/compliance/deadlines/{id}/tasks/due-dates: moves the chosen linked tasks to a
 * new due date, each on its own, so one that cannot move never stops the others. A retry sends
 * only the tasks that failed; a task is changed in place, never made again. An id that is no task
 * of this firm refuses the whole request with 404 NOT_FOUND, and nothing changes.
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

// ---------- D02: the client's fiscal year-end and prior-year liability tax year ----------

/**
 * The most days each month can have (a fiscal year may end on Feb 29). A month chosen with no
 * day ends on its last day, as the client record saves it.
 */
const FISCAL_MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
export const fiscalMonthDays = (month: number): number => FISCAL_MONTH_DAYS[month - 1] ?? 31;

/**
 * GET /business/clients/{id}/compliance/fiscal-year (Compliance view; Staff reach their assigned
 * clients) and GET /portal/{firmSlug}/me/compliance/fiscal-year (the primary and spouse logins):
 * the two facts the fiscal-year (R08) and liability-year (R09) rules read, from the client's one
 * saved record whoever changed them.
 */
export const ClientFiscalYear = z.object({
  clientId: z.uuid(),
  fiscalYearEndMonth: Int.min(1).max(12).nullable(),
  fiscalYearEndDay: Int.min(1).max(31).nullable(),
  /** The tax year of the prior-year liability on file; null when none is on file. */
  priorYearTaxYear: Int.nullable(),
  /** Whether the firm recorded a prior-year liability amount (the amount itself is not sent). */
  hasPriorYearLiability: z.boolean(),
  updatedAt: ComplianceDateTime.nullable(),
});
export type ClientFiscalYear = z.infer<typeof ClientFiscalYear>;

/**
 * PUT on the same paths: staff with the Compliance edit right (Owners and Admins choose who has
 * it in Users & Roles), or the client's primary login. The whole form: null clears a field. The
 * liability year goes with a liability amount on file: set only when one is, and never cleared
 * while one is (400 on `priorYearTaxYear` otherwise).
 */
export const UpdateClientFiscalYearRequest = z
  .strictObject({
    fiscalYearEndMonth: Int.min(1).max(12).nullable(),
    fiscalYearEndDay: Int.min(1).max(31).nullable(),
    priorYearTaxYear: Int.min(2000).max(2100).nullable(),
  })
  .refine((b) => b.fiscalYearEndMonth !== null || b.fiscalYearEndDay === null, {
    message: 'Choose the month first',
    path: ['fiscalYearEndDay'],
  })
  .refine(
    (b) =>
      b.fiscalYearEndMonth === null ||
      b.fiscalYearEndDay === null ||
      b.fiscalYearEndDay <= fiscalMonthDays(b.fiscalYearEndMonth),
    { message: 'That month has fewer days', path: ['fiscalYearEndDay'] },
  );
export type UpdateClientFiscalYearRequest = z.input<typeof UpdateClientFiscalYearRequest>;
