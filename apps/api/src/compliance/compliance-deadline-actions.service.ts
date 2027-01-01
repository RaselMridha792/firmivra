import { createHash } from 'node:crypto';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  AddDeadlineDocumentRequest,
  AddDeadlineLinkRequest,
  CreateDeadlineTaskRequest,
  LinkDeadlineTaskRequest,
  BulkDeadlinesRequest,
  BulkDeadlinesResult,
  CompleteComplianceDeadlineRequest,
  ComplianceDeadline,
  ComplianceSettings,
  CreateComplianceDeadlineRequest,
  ExtensionRequest,
  NotApplicableRequest,
  ReassignRequest,
  SaveRemindersRequest,
  UpdateComplianceDeadlineRequest,
  LinkedTaskDateResult,
  LinkedTaskDatesResult,
  UpdateLinkedTaskDatesRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { LIVE_TASK, lockKey } from '../tasks/task-common.js';
import {
  checkAssignee,
  isUniqueViolation,
  lockClient,
  notAMember,
  reachesClient,
  sentFields,
} from '../workspaces/common.js';
import {
  type ComplianceActor,
  findDeadline,
  isManager,
  loadSettings,
  reachWhere,
  reminderRows,
  firmToday,
  toDetail,
  toTime,
} from './compliance.mappers.js';
import {
  CLOSED_STATUSES,
  dayText,
  errors,
  inFirm,
  isoDay,
  mapComplianceDbError,
  OPEN_STATUSES,
  toDay,
  statutoryAfter,
} from './compliance.shared.js';
import { auditChanges } from '../audit/audit-changes.js';

type Create = z.output<typeof CreateComplianceDeadlineRequest>;
type Update = z.output<typeof UpdateComplianceDeadlineRequest>;
type Reminders = z.output<typeof SaveRemindersRequest>['reminders'];

const OPEN: readonly string[] = OPEN_STATUSES;
const CLOSED: readonly string[] = CLOSED_STATUSES;

/**
 * CD-F16 (Octavia, Oct 28): an edit's audit keeps each changed field before and after, for the
 * fields that are not free text (never the name, description or notes).
 */
const CHANGE_FIELDS = [
  'type',
  'source',
  'entityType',
  'taxYear',
  'filingPeriod',
  'relatedForm',
  'agency',
  'jurisdiction',
  'state',
  'dueOn',
  'dueTime',
  'paymentDueOn',
  'priority',
  'status',
  'assignedUserId',
  'clientVisible',
  'engagementId',
] as const;
type Plain = string | number | boolean | null;
const plain = (v: unknown, key: string): Plain => {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return key === 'dueTime' ? v.toISOString().slice(11, 16) : isoDay(v);
  if (typeof v === 'string') return key.endsWith('Id') ? v.toLowerCase() : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  return null;
};
/**
 * Audit Log Review 2, R04a (the lead's DECISIONS.md, "Audit Log" 5): a status action's row holds
 * the status before and after and each value it set or cleared (the filed-on day, who completed
 * it and when, the assignee). The confirmation number is written old to new (R04). Reopen keeps the filed-on day and the confirmation number, and says so (`kept`).
 */
export function statusChange(
  current: {
    status: string;
    confirmationNumber: string | null;
    filedOn: Date | null;
  },
  data: Record<string, unknown>,
): Record<string, unknown> {
  const { status, confirmationNumber, ...rest } = data;
  const { fields, changes } = auditChanges(current, rest, { fields: Object.keys(rest) });
  // Audit Log Review 2, R04 (her words: the actual values changed or cleared): the filing's
  // confirmation number is a reference the firm keeps as evidence, not a secret, so its old and
  // new value are written, null when none.
  const number =
    confirmationNumber === undefined || (confirmationNumber ?? null) === current.confirmationNumber
      ? undefined
      : {
          from: current.confirmationNumber,
          to: typeof confirmationNumber === 'string' ? confirmationNumber : null,
        };
  const all = number ? [...fields, 'confirmationNumber'].sort() : fields;
  const kept = [
    ...(rest['filedOn'] === undefined && current.filedOn ? ['filedOn'] : []),
    ...(confirmationNumber === undefined && current.confirmationNumber
      ? ['confirmationNumber']
      : []),
  ];
  // Compliance Review 3, R06: the reopen entry also writes the filed-on day and the confirmation
  // number it kept.
  const retained =
    status === 'UPCOMING'
      ? {
          ...(kept.includes('filedOn') && current.filedOn
            ? { retainedFiledOn: isoDay(current.filedOn) }
            : {}),
          ...(kept.includes('confirmationNumber') && current.confirmationNumber
            ? { retainedConfirmationNumber: current.confirmationNumber }
            : {}),
        }
      : {};
  return {
    from: current.status,
    ...(typeof status === 'string' ? { to: status } : {}),
    ...(all.length
      ? { fields: all, changes: { ...changes, ...(number ? { confirmationNumber: number } : {}) } }
      : {}),
    ...(status === 'UPCOMING' && kept.length ? { kept, ...retained } : {}),
  };
}

export function changesOf(
  current: Record<string, unknown>,
  body: Partial<Record<string, unknown>>,
): Record<string, { from: Plain; to: Plain }> {
  const out: Record<string, { from: Plain; to: Plain }> = {};
  for (const key of CHANGE_FIELDS) {
    if (body[key] === undefined) continue;
    const from = plain(current[key], key);
    const to = plain(body[key], key);
    if (from !== to) out[key] = { from, to };
  }
  return out;
}

/**
 * The writes of Compliance & Deadlines on one deadline: create and edit, the status actions,
 * reminders, linked tasks, documents and related deadlines, and bulk actions. A deadline is the
 * source of truth for the obligation and its date; a task is the work, and completing a deadline
 * never completes its tasks. Every change is audited (fields and ids, never notes or client
 * data). A moved statutory date keeps the library date (`statutoryDueOn`), needs a reason and
 * Owner or Admin, and is logged. Archived deadlines change no more.
 */
@Injectable()
export class ComplianceDeadlineActionsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  /** The deadline as the screens show it, read again after a change. */
  private async detail(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    id: string,
  ): Promise<ComplianceDeadline> {
    const row = await findDeadline(tx, businessId, actor, id);
    const settings = await loadSettings(tx, businessId);
    const today = await firmToday(tx, businessId);
    return toDetail(tx, businessId, row, settings, today);
  }

  /** The client the caller reaches (404 otherwise), locked until the change commits. */
  private async reachedClient(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    clientId: string,
  ) {
    const client = await lockClient(tx, businessId, clientId);
    if (!client || !reachesClient(actor, client)) throw errors.notFound();
    const live = await tx.client.findFirst({
      where: { businessId, id: clientId, archivedAt: null },
      select: { id: true },
    });
    if (!live) throw errors.notFound();
    return client;
  }

  private async checkEngagement(
    tx: TxClient,
    businessId: string,
    clientId: string,
    engagementId: string | null | undefined,
  ) {
    if (!engagementId) return;
    const found = await tx.engagement.findFirst({
      where: { businessId, id: engagementId, clientId },
      select: { id: true },
    });
    if (!found) throw errors.notThisClients('engagement');
  }

  // ---------- Create and edit ----------

  async create(
    businessId: string,
    actor: ComplianceActor,
    body: Create,
  ): Promise<ComplianceDeadline> {
    try {
      return await inFirm(this.database, businessId, async (tx) => {
        const client = await this.reachedClient(tx, businessId, actor, body.clientId);
        await this.checkEngagement(tx, businessId, body.clientId, body.engagementId);
        if (body.assignedUserId) {
          await checkAssignee(tx, businessId, body.assignedUserId, client);
        }
        const settings = await loadSettings(tx, businessId);
        const statutory = body.statutoryDueOn ?? null;
        const moved = statutory !== null && statutory !== body.dueOn;
        const reason = body.dueOverrideReason ?? null;
        if (moved) {
          if (!isManager(actor)) throw errors.overrideNotAllowed();
          if (!reason) throw errors.overrideReasonRequired();
        } else if (reason) {
          throw errors.invalid('dueOverrideReason', 'Only a moved date has a reason');
        }
        if (body.createTask && body.taskTemplateId) {
          await this.requireTemplate(tx, businessId, body.taskTemplateId);
        }
        const row = await tx.complianceDeadline.create({
          data: {
            businessId,
            clientId: body.clientId,
            engagementId: body.engagementId ?? null,
            name: body.name,
            type: body.type,
            source: body.source,
            description: body.description ?? null,
            internalNotes: body.internalNotes ?? null,
            clientNotes: body.clientNotes ?? null,
            entityType: body.entityType ?? null,
            taxYear: body.taxYear ?? null,
            filingPeriod: body.filingPeriod ?? null,
            relatedForm: body.relatedForm ?? null,
            agency: body.agency ?? null,
            jurisdiction: body.jurisdiction ?? null,
            state: body.state ?? null,
            statutoryDueOn: statutory ? toDay(statutory) : null,
            dueOn: toDay(body.dueOn),
            dueTime: toTime(body.dueTime) ?? null,
            dueOverridden: moved,
            dueOverrideReason: moved ? reason : null,
            paymentDueOn: body.paymentDueOn ? toDay(body.paymentDueOn) : null,
            priority: body.priority,
            status: body.status,
            assignedUserId: body.assignedUserId ?? null,
            clientVisible: body.clientVisible,
            createTask: body.createTask,
            taskTemplateId: body.createTask ? (body.taskTemplateId ?? null) : null,
            // D04: without reminders of its own, it follows the firm's default.
            remindersInherited: body.reminders === undefined,
            createdByUserId: actor.userId,
          },
          select: { id: true },
        });
        await tx.complianceDeadlineReminder.createMany({
          data: reminderRows(businessId, row.id, body.reminders ?? settings.defaultReminders),
        });
        if (moved) {
          await this.logOverride(tx, businessId, actor, row.id, statutory, body.dueOn);
        }
        if (body.createTask) {
          await this.makeTask(tx, businessId, actor, settings, row.id, {
            templateId: body.taskTemplateId,
          });
        }
        await this.audit.logIn(
          tx,
          'compliance.deadline.created',
          { type: 'compliance_deadline', id: row.id },
          {
            clientId: body.clientId,
            type: body.type,
            source: body.source,
            overridden: moved,
            createdTask: body.createTask,
          },
        );
        return this.detail(tx, businessId, actor, row.id);
      });
    } catch (error) {
      return this.rethrow(error);
    }
  }

  async update(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: Update,
  ): Promise<ComplianceDeadline> {
    try {
      return await inFirm(this.database, businessId, async (tx) => {
        const current = await findDeadline(tx, businessId, actor, id);
        if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
        if (body.status !== undefined && CLOSED.includes(current.status)) {
          throw errors.deadlineState('Reopen this deadline before changing its status');
        }
        const client = await this.reachedClient(tx, businessId, actor, current.clientId);
        if (body.engagementId !== undefined) {
          await this.checkEngagement(tx, businessId, current.clientId, body.engagementId);
        }
        if (body.assignedUserId) {
          await checkAssignee(tx, businessId, body.assignedUserId, client);
        }
        const dueOn = body.dueOn ?? isoDay(current.dueOn);
        const dateMoved = dueOn !== isoDay(current.dueOn);
        const source = body.source ?? current.source;
        const statutory = statutoryAfter(current.statutoryDueOn, source, current.dueOn, dueOn);
        const reason = body.dueOverrideReason ?? null;
        let override: Prisma.ComplianceDeadlineUncheckedUpdateInput = {};
        let moved = false;
        if (statutory !== null && dateMoved) {
          if (dueOn === statutory) {
            override = { dueOverridden: false, dueOverrideReason: null };
          } else {
            if (!isManager(actor)) throw errors.overrideNotAllowed();
            if (!reason) throw errors.overrideReasonRequired();
            moved = true;
            override = {
              statutoryDueOn: toDay(statutory),
              dueOverridden: true,
              dueOverrideReason: reason,
            };
          }
        } else if (reason) {
          throw errors.invalid('dueOverrideReason', 'Only a moved government date has a reason');
        }
        if (dateMoved && current.extendedDueOn && toDay(dueOn) > current.extendedDueOn) {
          throw errors.deadlineState('The due date cannot be after the extended filing date');
        }
        const { dueOverrideReason: _reason, ...fields } = body;
        void _reason;
        await tx.complianceDeadline.update({
          where: { businessId_id: { businessId, id } },
          data: {
            ...fields,
            dueOn: fields.dueOn === undefined ? undefined : toDay(fields.dueOn),
            dueTime: toTime(fields.dueTime),
            paymentDueOn:
              fields.paymentDueOn === undefined
                ? undefined
                : fields.paymentDueOn
                  ? toDay(fields.paymentDueOn)
                  : null,
            ...override,
          },
        });
        if (moved) await this.logOverride(tx, businessId, actor, id, statutory, dueOn);
        await this.audit.logIn(
          tx,
          'compliance.deadline.updated',
          { type: 'compliance_deadline', id },
          {
            clientId: current.clientId,
            fields: sentFields(body, Object.keys(body) as (keyof Update & string)[]).filter(
              (k) => k !== 'dueOverrideReason',
            ),
            dateMoved,
            overridden: moved,
            // CD-F16 (Octavia, Oct 28): before and after, for the fields that are not free text.
            changes: changesOf(current, body),
          },
        );
        return this.detail(tx, businessId, actor, id);
      });
    } catch (error) {
      return this.rethrow(error);
    }
  }

  // ---------- Status actions ----------

  /**
   * Moves a deadline to a new state when it is in one of `from`: 404 when the caller does not reach
   * it, 409 DEADLINE_STATE when archived or in another state. Returns the row before the change.
   */
  private async transition(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    id: string,
    from: readonly string[],
    data: Prisma.ComplianceDeadlineUncheckedUpdateManyInput,
    action: string,
    meta: Record<string, unknown> = {},
  ) {
    const current = await tx.complianceDeadline.findFirst({
      where: { AND: [{ businessId, id }, reachWhere(actor)] },
      select: {
        id: true,
        clientId: true,
        status: true,
        archivedAt: true,
        assignedUserId: true,
        completedAt: true,
        completedByUserId: true,
        filedOn: true,
        confirmationNumber: true,
        notApplicableReason: true,
        remindersInherited: true,
      },
    });
    if (!current) throw errors.notFound();
    if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
    if (!from.includes(current.status)) {
      throw errors.deadlineState(
        `A ${current.status.toLowerCase().replace(/_/g, ' ')} deadline cannot do that`,
      );
    }
    const { count } = await tx.complianceDeadline.updateMany({
      where: { businessId, id, status: current.status, archivedAt: null },
      data,
    });
    if (count === 0) throw errors.deadlineState('The deadline changed: try again');
    await this.audit.logIn(
      tx,
      action,
      { type: 'compliance_deadline', id },
      { clientId: current.clientId, ...statusChange(current, data), ...meta },
    );
    return current;
  }

  private run(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    work: (tx: TxClient) => Promise<unknown>,
  ): Promise<ComplianceDeadline> {
    return inFirm(this.database, businessId, async (tx) => {
      try {
        await work(tx);
      } catch (error) {
        return this.rethrow(error);
      }
      return this.detail(tx, businessId, actor, id);
    });
  }

  start(businessId: string, actor: ComplianceActor, id: string) {
    return this.run(businessId, actor, id, (tx) =>
      this.transition(
        tx,
        businessId,
        actor,
        id,
        OPEN,
        { status: 'IN_PROGRESS' },
        'compliance.deadline.started',
      ),
    );
  }

  waitOnClient(businessId: string, actor: ComplianceActor, id: string) {
    return this.run(businessId, actor, id, (tx) =>
      this.transition(
        tx,
        businessId,
        actor,
        id,
        OPEN,
        { status: 'WAITING_ON_CLIENT' },
        'compliance.deadline.waiting-on-client',
      ),
    );
  }

  complete(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof CompleteComplianceDeadlineRequest>,
  ) {
    return this.run(businessId, actor, id, (tx) =>
      this.transition(
        tx,
        businessId,
        actor,
        id,
        OPEN,
        {
          status: 'COMPLETED',
          completedAt: new Date(),
          completedByUserId: actor.userId,
          filedOn: body.filedOn ? toDay(body.filedOn) : null,
          confirmationNumber: body.confirmationNumber ?? null,
        },
        'compliance.deadline.completed',
        { evidence: sentFields(body, ['filedOn', 'confirmationNumber']) },
      ),
    );
  }

  reopen(businessId: string, actor: ComplianceActor, id: string) {
    return this.run(businessId, actor, id, async (tx) => {
      const { remindersInherited } = await this.transition(
        tx,
        businessId,
        actor,
        id,
        CLOSED,
        { status: 'UPCOMING', completedAt: null, completedByUserId: null },
        'compliance.deadline.reopened',
      );
      // D04: open again, it follows the firm's default as it is now.
      if (remindersInherited) {
        const { defaultReminders } = await loadSettings(tx, businessId);
        await this.replaceReminders(tx, businessId, id, defaultReminders);
      }
    });
  }

  notApplicable(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof NotApplicableRequest>,
  ) {
    return this.run(businessId, actor, id, (tx) =>
      this.transition(
        tx,
        businessId,
        actor,
        id,
        OPEN,
        { status: 'NOT_APPLICABLE', notApplicableReason: body.reason },
        'compliance.deadline.not-applicable',
      ),
    );
  }

  archive(businessId: string, actor: ComplianceActor, id: string) {
    return this.run(businessId, actor, id, (tx) =>
      this.transition(
        tx,
        businessId,
        actor,
        id,
        [...OPEN, ...CLOSED],
        { archivedAt: new Date() },
        'compliance.deadline.archived',
      ),
    );
  }

  reassign(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof ReassignRequest>,
  ) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true },
      });
      if (!current) throw errors.notFound();
      if (body.assignedUserId) {
        const client = await this.reachedClient(tx, businessId, actor, current.clientId);
        await checkAssignee(tx, businessId, body.assignedUserId, client);
      }
      await this.transition(
        tx,
        businessId,
        actor,
        id,
        [...OPEN, ...CLOSED],
        { assignedUserId: body.assignedUserId },
        'compliance.deadline.reassigned',
        { unassigned: body.assignedUserId === null },
      );
    });
  }

  fileExtension(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof ExtensionRequest>,
  ) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { dueOn: true },
      });
      if (!current) throw errors.notFound();
      if (toDay(body.extendedDueOn) < current.dueOn) {
        throw errors.invalid('extendedDueOn', 'An extension cannot be before the due date');
      }
      // The payment date stays: an extension to file is not an extension to pay.
      await this.transition(
        tx,
        businessId,
        actor,
        id,
        OPEN,
        { extensionFiledOn: toDay(body.filedOn), extendedDueOn: toDay(body.extendedDueOn) },
        'compliance.deadline.extension-filed',
      );
    });
  }

  saveReminders(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof SaveRemindersRequest>,
  ) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true, archivedAt: true },
      });
      if (!current) throw errors.notFound();
      if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
      await tx.complianceDeadline.update({
        where: { businessId_id: { businessId, id } },
        data: { remindersInherited: false },
      });
      await this.replaceReminders(tx, businessId, id, body.reminders);
      await this.audit.logIn(
        tx,
        'compliance.deadline.reminders-saved',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, count: body.reminders.length },
      );
    });
  }

  /** D04: drops the deadline's own reminders, so it follows the firm's default again. */
  useDefaultReminders(businessId: string, actor: ComplianceActor, id: string) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true, archivedAt: true, status: true, remindersInherited: true },
      });
      if (!current) throw errors.notFound();
      if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
      if (!OPEN.includes(current.status)) throw errors.deadlineState('This deadline is closed');
      if (current.remindersInherited) return;
      await tx.complianceDeadline.update({
        where: { businessId_id: { businessId, id } },
        data: { remindersInherited: true },
      });
      const { defaultReminders } = await loadSettings(tx, businessId);
      await this.replaceReminders(tx, businessId, id, defaultReminders);
      await this.audit.logIn(
        tx,
        'compliance.deadline.reminders-default-restored',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, count: defaultReminders.length },
      );
    });
  }

  private async replaceReminders(
    tx: TxClient,
    businessId: string,
    deadlineId: string,
    reminders: Reminders,
  ) {
    await tx.complianceDeadlineReminder.deleteMany({ where: { businessId, deadlineId } });
    await tx.complianceDeadlineReminder.createMany({
      data: reminderRows(businessId, deadlineId, reminders),
    });
  }

  // ---------- Tasks, documents, related deadlines ----------

  private async requireTemplate(tx: TxClient, businessId: string, templateId: string) {
    const template = await tx.taskTemplate.findFirst({
      where: { businessId, id: templateId, archivedAt: null },
      select: {
        id: true,
        name: true,
        typeId: true,
        serviceId: true,
        priority: true,
        assignedUserId: true,
      },
    });
    if (!template) throw errors.templateNotFound();
    return template;
  }

  /**
   * One task of a deadline, from a template or none (once: CD-F01, Octavia Oct 28). The task gets
   * a fixed key from the deadline and the template (R1's r1_task_deadline_scope), so a double-click,
   * refresh, retry or concurrent request finds the first task, under the key's lock. A task that
   * was unlinked from the deadline gives its key up and a new one is made. The task is the
   * deadline's client's and due on the deadline's date; it never marks the deadline filed.
   */
  private async makeTask(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    settings: ComplianceSettings,
    deadlineId: string,
    opts: { templateId?: string | null | undefined; title?: string | undefined },
  ): Promise<string> {
    const d = await tx.complianceDeadline.findFirstOrThrow({
      where: { businessId, id: deadlineId },
      select: {
        id: true,
        clientId: true,
        engagementId: true,
        name: true,
        type: true,
        dueOn: true,
        priority: true,
        assignedUserId: true,
      },
    });
    const templateId =
      opts.templateId ??
      settings.taskTemplates.find((t) => t.type === d.type)?.taskTemplateId ??
      null;
    const template = templateId ? await this.requireTemplate(tx, businessId, templateId) : null;
    const key = deadlineTaskKey(deadlineId, template?.id ?? null);
    await lockKey(tx, businessId, key);
    const keyed = await tx.task.findFirst({
      where: { businessId, idempotencyKey: key },
      select: { id: true, deadlineId: true },
    });
    if (keyed?.deadlineId === deadlineId) return keyed.id;
    if (keyed)
      await tx.task.update({
        where: { businessId_id: { businessId, id: keyed.id } },
        data: { idempotencyKey: null, idempotencyScope: null },
      });
    // A task made from the template before keys (Oct 29) still counts.
    if (template) {
      const existing = await tx.task.findFirst({
        where: { businessId, deadlineId, templateId: template.id, ...LIVE_TASK },
        select: { id: true },
      });
      if (existing) return existing.id;
    }
    const title = (opts.title ?? (template ? `${template.name}: ${d.name}` : d.name)).slice(0, 200);
    try {
      const task = await tx.task.create({
        data: {
          businessId,
          clientId: d.clientId,
          engagementId: d.engagementId,
          title,
          dueOn: d.dueOn,
          priority: template?.priority ?? d.priority,
          typeId: template?.typeId ?? null,
          serviceId: template?.serviceId ?? null,
          assignedUserId: d.assignedUserId ?? template?.assignedUserId ?? null,
          deadlineId,
          templateId: template?.id ?? null,
          createdByUserId: actor.userId,
          idempotencyKey: key,
          idempotencyScope: deadlineTaskScope(deadlineId),
        },
        select: { id: true },
      });
      await this.audit.logIn(
        tx,
        'compliance.deadline.task-created',
        { type: 'compliance_deadline', id: deadlineId },
        { clientId: d.clientId, taskId: task.id, templateId: template?.id ?? null },
      );
      return task.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        const existing = await tx.task.findFirst({
          where: {
            businessId,
            OR: [
              { idempotencyKey: key },
              ...(template ? [{ deadlineId, templateId: template.id, ...LIVE_TASK }] : []),
            ],
          },
          select: { id: true },
        });
        if (existing) return existing.id;
      }
      throw error;
    }
  }

  addTask(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof CreateDeadlineTaskRequest>,
  ): Promise<ComplianceDeadline> {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true, archivedAt: true },
      });
      if (!current) throw errors.notFound();
      if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
      const settings = await loadSettings(tx, businessId);
      await this.makeTask(tx, businessId, actor, settings, id, {
        templateId: body.templateId,
        title: body.title,
      });
    });
  }

  linkTask(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof LinkDeadlineTaskRequest>,
  ): Promise<ComplianceDeadline> {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true, archivedAt: true },
      });
      if (!current) throw errors.notFound();
      if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
      const task = await tx.task.findFirst({
        where: { businessId, id: body.taskId, ...LIVE_TASK },
        select: { clientId: true, deadlineId: true },
      });
      if (!task || task.clientId !== current.clientId) throw errors.notThisClients('task');
      if (task.deadlineId === id) return;
      if (task.deadlineId) throw errors.duplicate('That task already belongs to a deadline');
      await tx.task.update({
        where: { businessId_id: { businessId, id: body.taskId } },
        data: { deadlineId: id },
      });
      await this.audit.logIn(
        tx,
        'compliance.deadline.task-linked',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, taskId: body.taskId },
      );
    });
  }

  removeTask(businessId: string, actor: ComplianceActor, id: string, taskId: string) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true },
      });
      if (!current) throw errors.notFound();
      const { count } = await tx.task.updateMany({
        where: { businessId, id: taskId, deadlineId: id, ...LIVE_TASK },
        data: { deadlineId: null },
      });
      if (count === 0) throw errors.notFound();
      await this.audit.logIn(
        tx,
        'compliance.deadline.task-unlinked',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, taskId },
      );
    });
  }

  /**
   * Compliance Review 3, R07: moves the chosen linked tasks to a new due date, each in its own
   * transaction, so a task that cannot move never stops the others or undoes the ones that moved.
   * Every task answers with its outcome and, when it failed, why; a task not chosen is not
   * touched, and one of the firm's that is not linked to this deadline (any more) fails on its
   * own. An id that is no task of this firm refuses the whole request first, as a bulk action
   * does, so it never reaches a result or the audit log. A retry sends only the failed tasks: a
   * task is changed in place, never made again.
   */
  async updateLinkedTaskDates(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof UpdateLinkedTaskDatesRequest>,
  ): Promise<LinkedTaskDatesResult> {
    const deadline = await inFirm(this.database, businessId, async (tx) => {
      const row = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { id: true, clientId: true, archivedAt: true },
      });
      if (!row) throw errors.notFound();
      if (row.archivedAt) throw errors.deadlineState('This deadline is archived');
      const known = await tx.task.count({ where: { businessId, id: { in: body.taskIds } } });
      if (known !== body.taskIds.length) throw errors.notFound();
      return row;
    });
    const results: LinkedTaskDateResult[] = [];
    for (const taskId of body.taskIds) {
      // One transaction per task: a failure leaves the others moved and itself unchanged.
      results.push(
        await inFirm(this.database, businessId, (tx) =>
          this.moveLinkedTask(tx, businessId, deadline, taskId, body.dueOn),
        ).catch((): LinkedTaskDateResult => ({
          taskId,
          title: null,
          outcome: 'FAILED',
          previousDueOn: null,
          dueOn: null,
          reason: 'It could not be saved. Its due date stays as it was.',
        })),
      );
    }
    const count = (o: LinkedTaskDateResult['outcome']) =>
      results.filter((r) => r.outcome === o).length;
    const summary = {
      deadlineId: deadline.id,
      dueOn: body.dueOn,
      results,
      updated: count('UPDATED'),
      unchanged: count('UNCHANGED'),
      failed: count('FAILED'),
    };
    await inFirm(this.database, businessId, (tx) =>
      this.audit.logIn(
        tx,
        'compliance.deadline.task-dates-updated',
        { type: 'compliance_deadline', id: deadline.id },
        {
          clientId: deadline.clientId,
          dueOn: body.dueOn,
          updated: results.filter((r) => r.outcome === 'UPDATED').map((r) => r.taskId),
          unchanged: results.filter((r) => r.outcome === 'UNCHANGED').map((r) => r.taskId),
          failed: results
            .filter((r) => r.outcome === 'FAILED')
            .map((r) => ({ taskId: r.taskId, reason: r.reason })),
        },
      ),
    );
    return summary;
  }

  /** R07: moves one linked task, or says why it stays where it is. */
  private async moveLinkedTask(
    tx: TxClient,
    businessId: string,
    deadline: { id: string; clientId: string },
    taskId: string,
    dueOn: string,
  ): Promise<LinkedTaskDateResult> {
    const task = await tx.task.findFirst({
      where: { businessId, id: taskId, deadlineId: deadline.id, ...LIVE_TASK },
      select: {
        id: true,
        title: true,
        status: true,
        dueOn: true,
        startOn: true,
        archivedAt: true,
      },
    });
    const before = task?.dueOn ? isoDay(task.dueOn) : null;
    const failed = (reason: string): LinkedTaskDateResult => ({
      taskId,
      title: task?.title ?? null,
      outcome: 'FAILED',
      previousDueOn: before,
      dueOn: before,
      reason,
    });
    if (!task) return failed('This task is not linked to this deadline.');
    const blocked = linkedTaskBlock(task, dueOn);
    if (blocked) return failed(blocked);
    if (before === dueOn) {
      return {
        taskId: task.id,
        title: task.title,
        outcome: 'UNCHANGED',
        previousDueOn: before,
        dueOn: before,
        reason: null,
      };
    }
    const { count } = await tx.task.updateMany({
      where: { businessId, id: task.id, deadlineId: deadline.id, status: 'OPEN', archivedAt: null },
      data: { dueOn: toDay(dueOn), updatedAt: new Date() },
    });
    if (count === 0) return failed('The task changed meanwhile. Try again.');
    // T-D12, as a task edit: a new due date re-arms its reminders.
    await tx.taskReminder.updateMany({
      where: { businessId, taskId: task.id },
      data: { lastFiredFor: null },
    });
    await this.audit.logIn(
      tx,
      'task.updated',
      { type: 'task', id: task.id },
      {
        clientId: deadline.clientId,
        fields: ['dueOn'],
        changes: { dueOn: { from: before, to: dueOn } },
        deadlineId: deadline.id,
      },
    );
    return {
      taskId: task.id,
      title: task.title,
      outcome: 'UPDATED',
      previousDueOn: before,
      dueOn,
      reason: null,
    };
  }

  addDocument(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof AddDeadlineDocumentRequest>,
  ) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true, archivedAt: true },
      });
      if (!current) throw errors.notFound();
      if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
      const document = await tx.document.findFirst({
        where: { businessId, id: body.documentId, clientId: current.clientId },
        select: { id: true },
      });
      if (!document) throw errors.notThisClients('document');
      const exists = await tx.complianceDeadlineDocument.findFirst({
        where: { businessId, deadlineId: id, documentId: body.documentId },
        select: { id: true },
      });
      if (exists) return;
      await tx.complianceDeadlineDocument.create({
        data: {
          businessId,
          deadlineId: id,
          documentId: body.documentId,
          addedByUserId: actor.userId,
        },
      });
      await this.audit.logIn(
        tx,
        'compliance.deadline.document-added',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, documentId: body.documentId },
      );
    });
  }

  removeDocument(businessId: string, actor: ComplianceActor, id: string, documentId: string) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true },
      });
      if (!current) throw errors.notFound();
      const { count } = await tx.complianceDeadlineDocument.deleteMany({
        where: { businessId, deadlineId: id, documentId },
      });
      if (count === 0) throw errors.notFound();
      await this.audit.logIn(
        tx,
        'compliance.deadline.document-removed',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, documentId },
      );
    });
  }

  addLink(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof AddDeadlineLinkRequest>,
  ) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true, archivedAt: true },
      });
      if (!current) throw errors.notFound();
      if (current.archivedAt) throw errors.deadlineState('This deadline is archived');
      if (body.relatedDeadlineId === id) {
        throw errors.invalid('relatedDeadlineId', 'A deadline cannot be related to itself');
      }
      const related = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id: body.relatedDeadlineId }, reachWhere(actor)] },
        select: { clientId: true },
      });
      if (!related) throw errors.notFound();
      if (related.clientId !== current.clientId) throw errors.notThisClients('deadline');
      const exists = await tx.complianceDeadlineLink.findFirst({
        where: {
          businessId,
          OR: [
            { deadlineId: id, relatedDeadlineId: body.relatedDeadlineId },
            { deadlineId: body.relatedDeadlineId, relatedDeadlineId: id },
          ],
        },
        select: { deadlineId: true },
      });
      if (exists) return;
      await tx.complianceDeadlineLink.create({
        data: { businessId, deadlineId: id, relatedDeadlineId: body.relatedDeadlineId },
      });
      await this.audit.logIn(
        tx,
        'compliance.deadline.link-added',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, relatedDeadlineId: body.relatedDeadlineId },
      );
    });
  }

  removeLink(businessId: string, actor: ComplianceActor, id: string, relatedId: string) {
    return this.run(businessId, actor, id, async (tx) => {
      const current = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: { clientId: true },
      });
      if (!current) throw errors.notFound();
      const { count } = await tx.complianceDeadlineLink.deleteMany({
        where: {
          businessId,
          OR: [
            { deadlineId: id, relatedDeadlineId: relatedId },
            { deadlineId: relatedId, relatedDeadlineId: id },
          ],
        },
      });
      if (count === 0) throw errors.notFound();
      await this.audit.logIn(
        tx,
        'compliance.deadline.link-removed',
        { type: 'compliance_deadline', id },
        { clientId: current.clientId, relatedDeadlineId: relatedId },
      );
    });
  }

  // ---------- Bulk ----------

  /** Each deadline is changed in its own transaction; one that cannot be is skipped with the reason. */
  async bulk(
    businessId: string,
    actor: ComplianceActor,
    body: z.output<typeof BulkDeadlinesRequest>,
  ): Promise<BulkDeadlinesResult> {
    const ids = [...new Set(body.ids)];
    // A deadline the caller cannot reach (or that is not in the firm) refuses the whole request.
    const reached = await this.tenantReach(businessId, actor, ids);
    if (reached !== ids.length) throw errors.notFound();
    // An assignee who is not a member of this firm refuses the whole request, as a single change does.
    if (body.action === 'REASSIGN' && body.assignedUserId) {
      await inFirm(this.database, businessId, async (tx) => {
        const member = await tx.membership.findFirst({
          where: { businessId, userId: body.assignedUserId as string, status: 'ACTIVE' },
          select: { userId: true },
        });
        if (!member) throw notAMember();
      });
    }
    const updated: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const id of ids) {
      try {
        await inFirm(this.database, businessId, async (tx) => {
          if (body.action === 'ARCHIVE') {
            await this.transition(
              tx,
              businessId,
              actor,
              id,
              [...OPEN, ...CLOSED],
              { archivedAt: new Date() },
              'compliance.deadline.archived',
              { bulk: true },
            );
          } else if (body.action === 'REASSIGN') {
            const current = await tx.complianceDeadline.findFirst({
              where: { AND: [{ businessId, id }, reachWhere(actor)] },
              select: { clientId: true },
            });
            if (!current) throw errors.notFound();
            if (body.assignedUserId) {
              const client = await this.reachedClient(tx, businessId, actor, current.clientId);
              await checkAssignee(tx, businessId, body.assignedUserId, client);
            }
            await this.transition(
              tx,
              businessId,
              actor,
              id,
              [...OPEN, ...CLOSED],
              { assignedUserId: body.assignedUserId ?? null },
              'compliance.deadline.reassigned',
              { bulk: true },
            );
          } else if (body.status === 'COMPLETED') {
            await this.transition(
              tx,
              businessId,
              actor,
              id,
              OPEN,
              { status: 'COMPLETED', completedAt: new Date(), completedByUserId: actor.userId },
              'compliance.deadline.completed',
              { bulk: true },
            );
          } else if (body.status === 'NOT_APPLICABLE') {
            await this.transition(
              tx,
              businessId,
              actor,
              id,
              OPEN,
              { status: 'NOT_APPLICABLE', notApplicableReason: body.reason ?? null },
              'compliance.deadline.not-applicable',
              { bulk: true },
            );
          } else {
            await this.transition(
              tx,
              businessId,
              actor,
              id,
              OPEN,
              { status: body.status as 'UPCOMING' },
              'compliance.deadline.status-changed',
              { bulk: true, to: body.status },
            );
          }
        });
        updated.push(id);
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        const response = error.getResponse() as { message?: string };
        skipped.push({ id, reason: response.message ?? 'Not changed' });
      }
    }
    await this.audit.log(
      'compliance.deadlines.bulk',
      { type: 'compliance' },
      { action: body.action, updated: updated.length, skipped: skipped.length },
    );
    return { updated, skipped };
  }

  /**
   * A deadline a rule or a recurring definition makes for a client (generation, or a confirmed
   * suggestion), inside the caller's transaction. It records why it applies and the library entry
   * or definition behind it; the database holds one per client, entry and date.
   */
  async makeFromRule(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    settings: ComplianceSettings,
    input: {
      client: { id: string; assignedUserId: string | null };
      name: string;
      type: Create['type'];
      source: Create['source'];
      description: string | null;
      relatedForm: string | null;
      agency: string | null;
      jurisdiction: Create['jurisdiction'] | null;
      state: string | null;
      statutoryDueOn: Date;
      dueOn: Date;
      calendarEntryId: string | null;
      recurrenceId: string | null;
      applicabilityReason: string;
      priority?: Create['priority'];
      assignedUserId?: string | null;
      clientVisible?: boolean;
      reminders: Reminders;
      /** D04: the firm's default reminders, which it then follows; not a definition's own. */
      remindersInherited: boolean;
      createTask: boolean;
      taskTemplateId: string | null;
    },
  ): Promise<string> {
    let assignee: string | null = null;
    if (input.assignedUserId) {
      try {
        await checkAssignee(tx, businessId, input.assignedUserId, input.client);
        assignee = input.assignedUserId;
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
      }
    }
    const row = await tx.complianceDeadline.create({
      data: {
        businessId,
        clientId: input.client.id,
        name: input.name,
        type: input.type,
        source: input.source,
        description: input.description,
        relatedForm: input.relatedForm,
        agency: input.agency,
        jurisdiction: input.jurisdiction,
        state: input.state,
        statutoryDueOn: input.statutoryDueOn,
        dueOn: input.dueOn,
        priority: input.priority ?? 'MEDIUM',
        assignedUserId: assignee,
        clientVisible: input.clientVisible ?? false,
        createTask: input.createTask,
        taskTemplateId: input.createTask ? input.taskTemplateId : null,
        calendarEntryId: input.calendarEntryId,
        recurrenceId: input.recurrenceId,
        applicabilityReason: input.applicabilityReason.slice(0, 500),
        remindersInherited: input.remindersInherited,
        createdByUserId: actor.userId,
      },
      select: { id: true },
    });
    await tx.complianceDeadlineReminder.createMany({
      data: reminderRows(businessId, row.id, input.reminders),
    });
    if (input.createTask) {
      await this.makeTask(tx, businessId, actor, settings, row.id, {
        templateId: input.taskTemplateId,
      });
    }
    await this.audit.logIn(
      tx,
      'compliance.deadline.created',
      { type: 'compliance_deadline', id: row.id },
      {
        clientId: input.client.id,
        type: input.type,
        source: input.source,
        generated: true,
        createdTask: input.createTask,
      },
    );
    return row.id;
  }

  /** The deadline as the screens show it (for the services that make one). */
  detailIn(tx: TxClient, businessId: string, actor: ComplianceActor, id: string) {
    return this.detail(tx, businessId, actor, id);
  }

  private tenantReach(businessId: string, actor: ComplianceActor, ids: string[]): Promise<number> {
    return inFirm(this.database, businessId, (tx) =>
      tx.complianceDeadline.count({
        where: { AND: [{ businessId, id: { in: ids } }, reachWhere(actor)] },
      }),
    );
  }

  // ---------- Shared ----------

  private async logOverride(
    tx: TxClient,
    businessId: string,
    actor: ComplianceActor,
    deadlineId: string,
    statutory: string | null,
    dueOn: string,
  ) {
    const days =
      statutory === null
        ? 0
        : Math.round((toDay(dueOn).getTime() - toDay(statutory).getTime()) / 86_400_000);
    await tx.complianceLog.create({
      data: {
        businessId,
        kind: 'OVERRIDE',
        outcome: 'SUCCESS',
        deadlineId,
        message: 'A government or imported due date was moved',
        // CD-F16: the dates before and after (no reason: it is the firm's own words).
        details: { daysMoved: days, from: statutory, to: dueOn },
        actorUserId: actor.userId,
      },
    });
  }

  private rethrow(error: unknown): never {
    if (isUniqueViolation(error)) {
      throw errors.duplicate('A deadline with the same details already exists');
    }
    return mapComplianceDbError(error);
  }
}

/**
 * Compliance Review 3, R07: why a linked task cannot move to `dueOn`, in the firm's words, or null
 * when it can. A finished or archived task keeps its date, and a task never ends before it starts
 * (the database's start-before-due rule), so the reason says what to change on the task first.
 */
export function linkedTaskBlock(
  task: { status: string; startOn: Date | null; archivedAt: Date | null },
  dueOn: string,
): string | null {
  if (task.archivedAt) return 'This task is archived. Restore it on the task, then retry.';
  if (task.status !== 'OPEN') return 'This task is closed. A finished task keeps its due date.';
  if (task.startOn && isoDay(task.startOn) > dueOn) {
    return `Its start date (${dayText(isoDay(task.startOn))}) is after the new due date. Change the start date on the task, then retry.`;
  }
  return null;
}

/**
 * CD-F01: the fixed key of a deadline's task from a template (or none): a name-based uuid of the
 * two, the same on every request (R1's r1_task_deadline_scope).
 */
export function deadlineTaskKey(deadlineId: string, templateId: string | null): string {
  const h = createHash('sha256')
    .update(`deadline-task:${deadlineId.toLowerCase()}:${templateId?.toLowerCase() ?? 'none'}`)
    .digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The scope kept beside that key: the deadline in the URL, as ids are stored. */
export const deadlineTaskScope = (deadlineId: string) => `deadline:${deadlineId.toLowerCase()}`;
