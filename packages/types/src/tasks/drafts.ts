import { z } from 'zod';
import { MemberRef } from '../clients/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import { TaskPriority, TaskProgress } from '../db-enums.js';
import { TaskStatus } from './schemas.js';
import {
  ChecklistItem,
  CreateTaskDetailRequest,
  ReminderRuleOut,
  TaskAttachment,
  TaskLink,
  TaskTimeOfDay,
} from './work.js';

// Task drafts (Octavia's Tasks review A2, Rasel Oct 24): Save as Draft, the Drafts tab beside
// Completed Tasks (search, filters, reopen, edit) and Save Task on a draft, which publishes it.
// A draft is a task that is not live yet: no count, list, calendar, reminder, notification,
// automation or client portal sees it, and every task route in ./work.ts and ./schemas.ts answers
// 404 for it. It may have no client: then only its creator sees it, and it has no engagement or
// attachments. A draft with a client follows the tasks' reach rules, whoever made it (Owner and
// Admin: every draft of the firm; Staff: drafts of clients assigned to them, so a draft whose
// client is reassigned or changed leaves a creator who no longer reaches it). Publishing makes it
// an OPEN task with the same id, and that is when "task created" happens (audit, notifications,
// automations), once.
// Firm routes under /api/v1/business/tasks/drafts, `@Access('TASKS')` (GET views, POST creates,
// PATCH edits, DELETE deletes). Responses are plain objects; requests are strict.

const DateTime = z.iso.datetime({ offset: true });
const CalendarDate = z.iso.date();
const QueryBool = z.union([z.boolean(), z.stringbool()]);

export const TaskDraftId = z.uuid();

/**
 * What the draft still lacks for publishing (today only a client). Empty does not promise that
 * publishing succeeds: publishing checks the draft as a new task is checked.
 */
export const TaskDraftMissing = z.enum(['clientId']);
export type TaskDraftMissing = z.infer<typeof TaskDraftMissing>;

/** One row of the Drafts tab. */
export const TaskDraftRow = z.object({
  id: z.uuid(),
  title: z.string(),
  /** Null until a client is chosen. */
  client: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  type: TaskLink.nullable(),
  service: TaskLink.nullable(),
  priority: TaskPriority,
  dueOn: CalendarDate.nullable(),
  assignedTo: MemberRef.nullable(),
  createdBy: MemberRef.nullable(),
  missing: z.array(TaskDraftMissing),
  createdAt: DateTime,
  updatedAt: DateTime,
});
export type TaskDraftRow = z.infer<typeof TaskDraftRow>;

/** GET /business/tasks/drafts/{id}: the draft with everything the Create Task form shows. */
export const TaskDraft = TaskDraftRow.extend({
  status: z.literal('DRAFT'),
  details: z.string().nullable(),
  engagement: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  /** T-C10: Related To's other records and its custom note, as on a task. */
  taxPlan: TaskLink.nullable().default(null),
  deadline: TaskLink.nullable().default(null),
  /** F03 (R56): the exact tax return. */
  taxReturn: TaskLink.nullable().default(null),
  /** Invoices Review 3 R11: the invoice it is about, by its number. */
  invoice: TaskLink.nullable().default(null),
  relatedText: z.string().nullable().default(null),
  progress: TaskProgress,
  startOn: CalendarDate.nullable(),
  dueTime: TaskTimeOfDay.nullable(),
  allDay: z.boolean(),
  clientVisible: z.boolean(),
  internalNotes: z.string().nullable(),
  blockedReason: z.string().nullable(),
  assignedUserId: z.uuid().nullable(),
  additionalAssignees: z.array(MemberRef),
  checklistItems: z.array(ChecklistItem),
  /** As a task's: in the order they fire. */
  reminders: z.array(ReminderRuleOut),
  attachments: z.array(TaskAttachment),
  dependsOn: z.object({ id: z.uuid(), title: z.string(), status: TaskStatus }).nullable(),
  templateId: z.uuid().nullable(),
  /** Send it back on PATCH or publish to guard against a concurrent save (409 SAVE_CONFLICT). */
  version: z.string(),
});
export type TaskDraft = z.infer<typeof TaskDraft>;

export const TaskDraftSort = z.enum(['updated', 'title', 'due', 'priority', 'client']);

/**
 * GET /business/tasks/drafts: the drafts the caller reaches, newest change first by default.
 * `search` matches the title, client name, type and service; `mine`: drafts the caller created.
 * Filters add up.
 */
export const TaskDraftQuery = z.strictObject({
  search: SearchText.optional(),
  clientId: z.uuid().optional(),
  typeId: z.uuid().optional(),
  priority: TaskPriority.optional(),
  assignedUserId: z.uuid().optional(),
  mine: QueryBool.optional(),
  sort: TaskDraftSort.optional().default('updated'),
  direction: z.enum(['asc', 'desc']).optional().default('desc'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(10),
});
export type TaskDraftQuery = z.input<typeof TaskDraftQuery>;

export const TaskDraftPage = z.object({
  items: z.array(TaskDraftRow).max(100),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type TaskDraftPage = z.infer<typeof TaskDraftPage>;

/**
 * Without a client a draft takes no engagement, plan, deadline or attachment (they are the
 * client's); a custom Related To note needs none.
 */
const clientFirst = (o: {
  clientId?: string | null;
  engagementId?: string | null;
  taxPlanId?: string | null;
  deadlineId?: string | null;
  taxReturnId?: string | null;
  invoiceId?: string | null;
  attachments?: unknown[];
}) =>
  o.clientId != null ||
  (o.engagementId == null &&
    o.taxPlanId == null &&
    o.deadlineId == null &&
    o.taxReturnId == null &&
    o.invoiceId == null &&
    !o.attachments?.length);
/** On a draft's change, `clientId: null` (clearing it) is the case without a client. */
const clientKept = (o: Parameters<typeof clientFirst>[0]) =>
  o.clientId !== null || clientFirst({ ...o, clientId: null });
const clientFirstError = {
  message: 'Choose the client first',
  path: ['clientId'],
};

/**
 * POST /business/tasks/drafts: Save as Draft. The fields of CreateTaskDetailRequest, all kept as
 * sent, but only the title is required: the client may come later. Nothing is checked that
 * publishing checks (an assignee's reach, an archived type, reminders without a due date or time,
 * after the due time or at the same moment). Each id sent must still be one the caller may use,
 * with the error a new task gives for it (404 for a client out of the caller's reach; 409
 * ENGAGEMENT_MISMATCH, NOT_A_MEMBER or ATTACHMENT_NOT_ALLOWED; 400 VALIDATION_FAILED naming the
 * field otherwise), and the same reminder twice (or two Custom ones of one length) is 400
 * INVALID_REMINDER. `templateId` fills the fields the request leaves out, as for a new task,
 * except that the draft keeps all the template's reminders: publishing checks them as if sent.
 * `idempotencyKey` (./work.ts IdempotencyKey) makes a retry return the draft the first save made,
 * while it is still a draft: once it is published, or for any other use of the key, 409
 * IDEMPOTENCY_KEY_REUSED.
 */
// T-C10: a draft keeps its Related To (a plan, a deadline or a note); the plan and the deadline
// list only live tasks, so a draft shows on neither until it is published.
export const SaveTaskDraftRequest = CreateTaskDetailRequest.omit({ messageTemplateId: true })
  .extend({ clientId: z.uuid().optional() })
  .refine(clientFirst, clientFirstError);
export type SaveTaskDraftRequest = z.input<typeof SaveTaskDraftRequest>;

/** A draft's changes; never a key (an edit or a publish changes the same row). */
const draftChanges = CreateTaskDetailRequest.omit({
  templateId: true,
  messageTemplateId: true,
  idempotencyKey: true,
})
  .partial()
  .extend({
    /** Setting, changing or clearing the client also clears the engagement, plan, deadline and
     * attachments unless the request sends new ones of the new client. */
    clientId: z.uuid().nullable().optional(),
    engagementId: z.uuid().nullable().optional(),
    taxPlanId: z.uuid().nullable().optional(),
    deadlineId: z.uuid().nullable().optional(),
    /** F03 (R56): the exact tax return, kept with the draft. */
    taxReturnId: z.uuid().nullable().optional(),
    /** Invoices Review 3 R11: the invoice it is about, kept with the draft. */
    invoiceId: z.uuid().nullable().optional(),
    relatedText: clearable(text(200)),
    dueOn: CalendarDate.nullable().optional(),
    assignedUserId: z.uuid().nullable().optional(),
    /** Replaces the attachments. */
    attachments: CreateTaskDetailRequest.shape.attachments,
    version: z.string().min(1).max(100).optional(),
  });

/**
 * PATCH /business/tasks/drafts/{id}: edit a draft; it stays a draft. Only the fields sent change;
 * `null` clears; a list sent replaces the stored one (a checklist item with its `id` keeps its
 * row).
 */
export const UpdateTaskDraftRequest = draftChanges
  .refine(
    (o) => Object.keys(o).filter((k) => k !== 'version').length > 0,
    'Change at least one field',
  )
  .refine(clientKept, clientFirstError);
export type UpdateTaskDraftRequest = z.input<typeof UpdateTaskDraftRequest>;

/**
 * POST /business/tasks/drafts/{id}/publish: Save Task on a draft. Applies the fields sent, as
 * PATCH does, then checks the draft as a new task is checked (a client, the engagement, the
 * assignee's reach, an active type, reminders) and makes it an OPEN task with the same id.
 * Answers the TaskDetail (./work.ts). 400 VALIDATION_FAILED naming `clientId` when it has none;
 * the task errors of a new task otherwise. An empty body publishes the draft as saved. It takes
 * no idempotency key: a publish retried after it went through (its answer lost) answers 200 with
 * the task as it is now, without publishing or auditing again, when the caller published it and
 * still reaches it; anyone else gets 404. That answer applies nothing the request sends (its
 * fields and `version` are not read): the API cannot tell a retry from a second Save Task with
 * other values, from another tab say, which then gets the task as the first publish left it. So
 * after Save Task, show the task the answer returns, never the form's values.
 */
export const PublishTaskDraftRequest = draftChanges.refine(clientKept, clientFirstError);
export type PublishTaskDraftRequest = z.input<typeof PublishTaskDraftRequest>;

/** DELETE /business/tasks/drafts/{id} discards the draft (with its checklist and reminders). */
