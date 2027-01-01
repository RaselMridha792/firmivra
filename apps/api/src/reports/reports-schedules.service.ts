import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  OkResponse,
  ReportRecipient,
  ReportRecipientList,
  ReportRunHistory,
  ReportRunStatusView,
  ReportScheduleDetail,
  ReportSchedulePage,
} from '@firmivra/types';
import { reportRunOutcome, reportRunReason } from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { isUniqueViolation, memberNames, notFound } from '../workspaces/common.js';
import {
  canWrite,
  isAdmin,
  reportErrors,
  requireCustom,
  requireWrite,
  systemReport,
} from './reports.common.js';
import type {
  CancelRunBody,
  CreateScheduleBody,
  HistoryQuery,
  SchedulesQuery,
  UpdateScheduleBody,
} from './reports-input.js';
import { ReportsExportService, runFiles } from './reports-export.service.js';
import { ReportsSavedService } from './reports-saved.service.js';
import { ReportsService } from './reports.service.js';
import {
  nextFree,
  reportNameOf,
  type ScheduleShape,
  scheduleInclude,
  toScheduleRows,
} from './schedule-rows.js';
import { asDate, describeSchedule, fieldsOf, nextRun, ruleOf } from './schedule-math.js';
import { sourceOf } from './sources.js';
import { auditChanges } from '../audit/audit-changes.js';
import { builtIn, fieldsIn } from '../templates/merge-fields.js';
import { recordTemplateUse, requireEmailTemplate } from '../templates/template-use.js';

type Query = z.output<typeof SchedulesQuery>;
type Create = z.output<typeof CreateScheduleBody>;
type Update = z.output<typeof UpdateScheduleBody>;
type History = z.output<typeof HistoryQuery>;
type Cancel = z.output<typeof CancelRunBody>;

const ENTITY = 'report_schedule';
const asTime = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

/** Why a member may not receive a report; null when they may. One rule for the picker and saving. */
export const recipientProblem = (
  m: { role: string; status: string },
  restricted: boolean,
): ReportRecipient['reason'] =>
  m.status !== 'ACTIVE'
    ? 'NOT_ACTIVE'
    : restricted && m.role !== 'OWNER' && m.role !== 'ADMIN'
      ? 'DATA_NOT_ALLOWED'
      : null;

/**
 * Scheduled reports: a saved or built-in report, its frequency and run time in the firm's time
 * zone, a rolling date range and its recipients. A schedule only reaches firm members who may see
 * the report's data (an outside address is refused: there is no approved-recipient list yet), and
 * delivery never widens access. Delete Schedule stops future runs and keeps the schedule for the
 * runs that point at it. `nextRunAt` is what the scheduler job reads (`report-schedule.job.ts`).
 * Audited with ids.
 */
@Injectable()
export class ReportsSchedulesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly reports: ReportsService,
    private readonly saved: ReportsSavedService,
    private readonly exports: ReportsExportService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  /**
   * Templates Review 3 M17: the delivery message to keep (null: the standard email). It goes out
   * as written on every run, so a merge field still in it is refused, as is a template that is not
   * this firm's active Email template (404).
   */
  private async messageOk(
    tx: TxClient,
    businessId: string,
    message: string,
    templateId: string | undefined,
  ): Promise<string | null> {
    if (templateId) await requireEmailTemplate(tx, businessId, templateId);
    const used = fieldsIn(message);
    if (used.length > 0) {
      const own = await tx.customMergeField.findMany({
        where: { businessId },
        select: { key: true },
      });
      const keys = new Set(own.map((c) => c.key.toLowerCase()));
      const open = used.filter((f) => builtIn(f) || keys.has(f.toLowerCase()));
      if (open.length > 0)
        throw reportErrors.invalid(
          'deliveryMessage',
          `Replace ${open.map((f) => `[${f}]`).join(', ')} in the email message`,
        );
    }
    return message || null;
  }

  /** M17: the template whose words the schedule's message took. */
  private messageFrom(
    tx: TxClient,
    businessId: string,
    userId: string,
    id: string,
    templateId: string | undefined,
  ): Promise<void> | undefined {
    if (!templateId) return undefined;
    return recordTemplateUse(
      tx,
      {
        businessId,
        templateId,
        purpose: 'MESSAGE',
        entityType: ENTITY,
        entityId: id,
        usedByUserId: userId,
      },
      this.audit,
    );
  }

  // ---------- Reads ----------

  list(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    q: Query,
  ): Promise<ReportSchedulePage> {
    return this.inFirm(businessId, async (tx) => {
      const ctx = await this.reports.ctx(tx, businessId, tenant, userId);
      const where: Prisma.ReportScheduleWhereInput = {
        businessId,
        deletedAt: null,
        ...(q.status === 'active'
          ? { active: true }
          : q.status === 'paused'
            ? { active: false }
            : {}),
        ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
        ...(isAdmin(tenant) ? {} : { ownerUserId: ctx.actor.userId }),
      };
      const [total, rows] = await Promise.all([
        tx.reportSchedule.count({ where }),
        tx.reportSchedule.findMany({
          where,
          orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          include: scheduleInclude,
        }),
      ]);
      return {
        items: await toScheduleRows(tx, businessId, rows),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  get(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<ReportScheduleDetail> {
    return this.inFirm(businessId, (tx) => this.detailIn(tx, businessId, tenant, userId, id));
  }

  private async load(
    tx: TxClient,
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<ScheduleShape> {
    const r = await tx.reportSchedule.findFirst({
      where: {
        businessId,
        id,
        deletedAt: null,
        ...(isAdmin(tenant) ? {} : { ownerUserId: userId }),
      },
      include: scheduleInclude,
    });
    if (!r) throw notFound();
    return r;
  }

  private async detailIn(
    tx: TxClient,
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<ReportScheduleDetail> {
    const r = await this.load(tx, businessId, tenant, userId, id);
    const [row] = await toScheduleRows(tx, businessId, [r]);
    const names = await memberNames(
      tx,
      businessId,
      r.recipients.flatMap((x) => (x.userId ? [x.userId] : [])),
    );
    return {
      ...row!,
      target: r.definitionId
        ? { kind: 'SAVED', id: r.definitionId }
        : { kind: 'SYSTEM', key: r.systemKey! },
      dataSource:
        r.definition?.dataSource ?? systemReport(r.systemKey ?? '')?.dataSource ?? 'clients',
      weekday: r.weekday,
      dayOfMonth: r.dayOfMonth,
      monthOfYear: r.monthOfYear,
      intervalCount: r.intervalCount,
      intervalUnit: r.intervalUnit,
      startsOn: r.startsOn?.toISOString().slice(0, 10) ?? null,
      runTime: hhmm(r.runTime),
      timezone: r.timezone,
      datePreset: r.datePreset as ReportScheduleDetail['datePreset'],
      recipientUsers: r.recipients.flatMap((x) =>
        x.userId && names.get(x.userId) ? [{ userId: x.userId, name: names.get(x.userId)! }] : [],
      ),
      recipientEmails: r.recipients.flatMap((x) => (x.email ? [x.email] : [])),
      deliverEmail: r.deliverEmail,
      deliverInApp: r.deliverInApp,
      deliveryMessage: r.deliveryMessage,
      consecutiveFailures: r.consecutiveFailures,
      createdAt: r.createdAt.toISOString(),
    };
  }

  // ---------- Writes ----------

  async create(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: Create,
  ): Promise<ReportScheduleDetail> {
    requireWrite(tenant);
    requireCustom(tenant, body.frequency);
    this.formats(body.formats);
    // The target is checked and, for Save & Schedule, the report saved first: nothing is scheduled if that fails.
    let target: { definitionId: string | null; systemKey: string | null };
    let dataSource: string;
    if (body.target.kind === 'NEW') {
      const preflight = await this.inFirm(businessId, (tx) =>
        this.recipientsOk(
          tx,
          businessId,
          sourceOf(body.target.kind === 'NEW' ? body.target.report.definition.dataSource : '')
            ?.restricted ?? false,
          body.recipientUserIds,
          body.recipientEmails,
        ),
      );
      void preflight;
      const saved = await this.saved.save(businessId, tenant, userId, body.target.report);
      target = { definitionId: saved.id, systemKey: null };
      dataSource = saved.dataSource;
    } else if (body.target.kind === 'SAVED') {
      const t = body.target;
      const row = await this.inFirm(businessId, async (tx) => {
        const ctx = await this.reports.ctx(tx, businessId, tenant, userId);
        const found = await tx.reportDefinition.findFirst({
          where: { AND: [{ businessId, id: t.id, archivedAt: null }, this.reports.visible(ctx)] },
          select: { id: true, dataSource: true },
        });
        if (!found) throw notFound();
        return found;
      });
      target = { definitionId: row.id, systemKey: null };
      dataSource = row.dataSource;
    } else {
      const sys = systemReport(body.target.key);
      if (!sys) throw notFound();
      target = { definitionId: null, systemKey: sys.key };
      dataSource = sys.dataSource;
    }
    const id = await this.inFirm(businessId, async (tx) => {
      const ctx = await this.reports.ctx(tx, businessId, tenant, userId);
      const source = sourceOf(dataSource);
      if (source?.restricted && !ctx.restricted) throw reportErrors.fieldNotAllowed([source.key]);
      const recipientIds = await this.recipientsOk(
        tx,
        businessId,
        source?.restricted ?? false,
        body.recipientUserIds,
        body.recipientEmails,
      );
      const fields = fieldsOf({
        ...body,
        weekday: body.weekday ?? null,
        dayOfMonth: body.dayOfMonth ?? null,
        monthOfYear: body.monthOfYear ?? null,
      });
      const next = nextRun(
        { ...fields, frequency: body.frequency, runTime: body.runTime },
        ctx.timezone,
      );
      const deliveryMessage = await this.messageOk(
        tx,
        businessId,
        body.deliveryMessage ?? '',
        body.deliveryTemplateId,
      );
      const row = await tx.reportSchedule.create({
        data: {
          businessId,
          ...target,
          name: body.name.replace(/<[^>]*>/g, '').trim(),
          frequency: body.frequency,
          ...fields,
          startsOn: asDate(fields.startsOn),
          runTime: asTime(body.runTime),
          timezone: ctx.timezone,
          datePreset: body.datePreset,
          formats: body.formats,
          deliverEmail: body.deliverEmail,
          deliverInApp: body.deliverInApp,
          deliveryMessage,
          active: body.active,
          nextRunAt: body.active ? next : null,
          ownerUserId: userId,
        },
        select: { id: true },
      });
      await this.setRecipients(tx, businessId, row.id, recipientIds, []);
      if (deliveryMessage)
        await this.messageFrom(tx, businessId, userId, row.id, body.deliveryTemplateId);
      await this.audit.logIn(
        tx,
        'report_schedule.created',
        { type: ENTITY, id: row.id },
        {
          frequency: body.frequency,
          // M17: that it has its own message, never the text.
          ...(deliveryMessage ? { ownMessage: true } : {}),
          ...(deliveryMessage && body.deliveryTemplateId
            ? { templateId: body.deliveryTemplateId }
            : {}),
        },
        { businessId, actorUserId: userId },
      );
      return row.id;
    });
    return this.get(businessId, tenant, userId, id);
  }

  async update(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Update,
  ): Promise<ReportScheduleDetail> {
    requireWrite(tenant);
    if (body.formats) this.formats(body.formats);
    await this.inFirm(businessId, async (tx) => {
      const cur = await this.load(tx, businessId, tenant, userId, id);
      const frequency = body.frequency ?? cur.frequency;
      requireCustom(tenant, frequency, cur.frequency);
      const old = ruleOf(cur);
      const rule = {
        frequency,
        weekday: body.weekday !== undefined ? body.weekday : old.weekday,
        dayOfMonth: body.dayOfMonth !== undefined ? body.dayOfMonth : old.dayOfMonth,
        monthOfYear: body.monthOfYear !== undefined ? body.monthOfYear : old.monthOfYear,
        intervalCount: body.intervalCount !== undefined ? body.intervalCount : old.intervalCount,
        intervalUnit: body.intervalUnit !== undefined ? body.intervalUnit : old.intervalUnit,
        startsOn: body.startsOn !== undefined ? body.startsOn : old.startsOn,
        runTime: body.runTime ?? old.runTime,
      };
      // The day fields each frequency needs, and no others (the database insists).
      if (frequency === 'WEEKLY' && rule.weekday == null)
        throw reportErrors.invalid('weekday', 'Choose the weekday');
      if (['MONTHLY', 'QUARTERLY', 'ANNUAL'].includes(frequency) && rule.dayOfMonth == null)
        throw reportErrors.invalid('dayOfMonth', 'Choose the day of the month');
      if (frequency === 'ANNUAL' && rule.monthOfYear == null)
        throw reportErrors.invalid('monthOfYear', 'Choose the month');
      if (frequency === 'CUSTOM') {
        if (rule.intervalCount == null)
          throw reportErrors.invalid('intervalCount', 'Choose how many, from 1 to 52');
        if (rule.intervalUnit == null)
          throw reportErrors.invalid('intervalUnit', 'Choose days, weeks or months');
        if (rule.startsOn == null) throw reportErrors.invalid('startsOn', 'Choose the first date');
      }
      const clean = fieldsOf(rule);
      const deliverEmail = body.deliverEmail ?? cur.deliverEmail;
      const deliverInApp = body.deliverInApp ?? cur.deliverInApp;
      if (!deliverEmail && !deliverInApp)
        throw reportErrors.invalid('deliverEmail', 'Choose how it is delivered');
      if (body.recipientUserIds !== undefined || body.recipientEmails !== undefined) {
        const userIds =
          body.recipientUserIds ?? cur.recipients.flatMap((x) => (x.userId ? [x.userId] : []));
        const emails =
          body.recipientEmails ?? cur.recipients.flatMap((x) => (x.email ? [x.email] : []));
        if (userIds.length + emails.length === 0)
          throw reportErrors.invalid('recipientUserIds', 'Add a recipient');
        const source = await this.sourceOfSchedule(tx, businessId, cur);
        const recipientIds = await this.recipientsOk(
          tx,
          businessId,
          source?.restricted ?? false,
          userIds,
          emails,
        );
        await tx.reportScheduleRecipient.deleteMany({ where: { businessId, scheduleId: id } });
        await this.setRecipients(tx, businessId, id, recipientIds, []);
      }
      const message =
        body.deliveryMessage === undefined
          ? undefined
          : await this.messageOk(
              tx,
              businessId,
              body.deliveryMessage ?? '',
              body.deliveryTemplateId,
            );
      const data = {
        ...(body.name ? { name: body.name.replace(/<[^>]*>/g, '').trim() } : {}),
        frequency,
        ...clean,
        startsOn: asDate(clean.startsOn),
        runTime: asTime(rule.runTime),
        ...(body.datePreset ? { datePreset: body.datePreset } : {}),
        ...(body.formats ? { formats: body.formats } : {}),
        deliverEmail,
        deliverInApp,
        ...(message !== undefined ? { deliveryMessage: message } : {}),
        nextRunAt: cur.active ? await nextFree(tx, cur, { ...rule, ...clean }) : null,
      };
      await tx.reportSchedule.update({ where: { id }, data });
      const fromTemplate = message ? body.deliveryTemplateId : undefined;
      await this.messageFrom(tx, businessId, userId, id, fromTemplate);
      // Audit Log Review 2, R03: each changed field's old and new value; recipients by name only.
      const recipients = body.recipientUserIds !== undefined || body.recipientEmails !== undefined;
      await this.audit.logIn(
        tx,
        'report_schedule.updated',
        { type: ENTITY, id },
        {
          ...auditChanges(cur, data, {
            fields: Object.keys(data),
            skip: ['nextRunAt'],
            text: ['deliveryMessage'],
          }),
          ...(fromTemplate ? { templateId: fromTemplate } : {}),
          ...(recipients ? { listsChanged: ['recipients'] } : {}),
        },
        { businessId, actorUserId: userId },
      );
    });
    return this.get(businessId, tenant, userId, id);
  }

  async setActive(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    active: boolean,
  ): Promise<ReportScheduleDetail> {
    requireWrite(tenant);
    await this.inFirm(businessId, async (tx) => {
      const cur = await this.load(tx, businessId, tenant, userId, id);
      requireCustom(tenant, cur.frequency);
      if (cur.active === active) return;
      await tx.reportSchedule.update({
        where: { id },
        data: {
          active,
          consecutiveFailures: active ? 0 : cur.consecutiveFailures,
          nextRunAt: active ? await nextFree(tx, cur, ruleOf(cur)) : null,
        },
      });
      await this.audit.logIn(
        tx,
        active ? 'report_schedule.resumed' : 'report_schedule.paused',
        { type: ENTITY, id },
        {},
        { businessId, actorUserId: userId },
      );
    });
    return this.get(businessId, tenant, userId, id);
  }

  async duplicate(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<ReportScheduleDetail> {
    requireWrite(tenant);
    const newId = await this.inFirm(businessId, async (tx) => {
      const cur = await this.load(tx, businessId, tenant, userId, id);
      requireCustom(tenant, cur.frequency);
      const row = await tx.reportSchedule.create({
        data: {
          businessId,
          definitionId: cur.definitionId,
          systemKey: cur.systemKey,
          name: `${cur.name.replace(/ \(Copy\)$/, '').slice(0, 190)} (Copy)`,
          frequency: cur.frequency,
          weekday: cur.weekday,
          dayOfMonth: cur.dayOfMonth,
          monthOfYear: cur.monthOfYear,
          intervalCount: cur.intervalCount,
          intervalUnit: cur.intervalUnit,
          startsOn: cur.startsOn,
          runTime: cur.runTime,
          timezone: cur.timezone,
          datePreset: cur.datePreset,
          formats: cur.formats,
          deliverEmail: cur.deliverEmail,
          deliverInApp: cur.deliverInApp,
          deliveryMessage: cur.deliveryMessage,
          // A copy is paused until its owner turns it on.
          active: false,
          ownerUserId: userId,
        },
        select: { id: true },
      });
      await this.setRecipients(
        tx,
        businessId,
        row.id,
        cur.recipients.flatMap((x) => (x.userId ? [x.userId] : [])),
        cur.recipients.flatMap((x) => (x.email ? [x.email] : [])),
      );
      await this.audit.logIn(
        tx,
        'report_schedule.duplicated',
        { type: ENTITY, id: row.id },
        { sourceId: id },
        { businessId, actorUserId: userId },
      );
      return row.id;
    });
    return this.get(businessId, tenant, userId, newId);
  }

  /** Delete Schedule: stops future runs; the row stays for the runs that point at it. */
  async remove(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<OkResponse> {
    requireWrite(tenant);
    await this.inFirm(businessId, async (tx) => {
      const cur = await this.load(tx, businessId, tenant, userId, id);
      requireCustom(tenant, cur.frequency);
      await tx.reportSchedule.update({
        where: { id },
        data: { deletedAt: new Date(), active: false, nextRunAt: null },
      });
      await this.audit.logIn(
        tx,
        'report_schedule.deleted',
        { type: ENTITY, id },
        {},
        { businessId, actorUserId: userId },
      );
    });
    return { ok: true };
  }

  /**
   * Run history (Reports Review 3 row 02): the next run while the schedule is on, then every
   * earlier one, newest first, with what became of each delivery.
   */
  async history(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    q: History,
  ): Promise<ReportRunHistory> {
    return this.inFirm(businessId, async (tx) => {
      const s = await this.load(tx, businessId, tenant, userId, id);
      const where = { businessId, scheduleId: id };
      const [total, runs] = await Promise.all([
        tx.reportRun.count({ where }),
        tx.reportRun.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          include: { deliveries: { orderBy: { createdAt: 'asc' } } },
        }),
      ]);
      const names = await memberNames(
        tx,
        businessId,
        runs.flatMap((r) => [r.canceledByUserId, ...r.deliveries.map((d) => d.recipientUserId)]),
      );
      const person = (userId: string) => ({ userId, name: names.get(userId) ?? 'Former member' });
      const items: ReportRunHistory['items'] = runs.map((r) => ({
        runId: r.id,
        scheduledFor: r.scheduledFor?.toISOString() ?? null,
        status: r.status,
        outcome: reportRunOutcome(
          r.status,
          r.deliveries.map((d) => d.status),
        ),
        createdAt: r.createdAt.toISOString(),
        finishedAt: r.finishedAt?.toISOString() ?? null,
        reason: reportRunReason(r.errorCode),
        canceledBy: r.canceledByUserId ? person(r.canceledByUserId) : null,
        formats: r.status === 'SUCCEEDED' ? runFiles(r).map((f) => f.format) : [],
        deliveries: r.deliveries.map((d) => ({
          recipient: person(d.recipientUserId),
          channel: d.channel,
          status: d.status,
          at: (
            d.deliveredAt ??
            d.failedAt ??
            d.canceledAt ??
            d.sentAt ??
            d.createdAt
          ).toISOString(),
          reason: d.status === 'FAILED' ? reportRunReason(d.errorCode) : null,
        })),
        canCancel: false,
      }));
      if (q.page === 1 && s.active && s.nextRunAt)
        items.unshift({
          runId: null,
          scheduledFor: s.nextRunAt.toISOString(),
          status: 'QUEUED',
          outcome: 'QUEUED',
          createdAt: null,
          finishedAt: null,
          reason: null,
          canceledBy: null,
          formats: [],
          deliveries: [],
          canCancel: canWrite(tenant),
        });
      return { items, total, page: q.page, pageSize: q.pageSize };
    });
  }

  /**
   * Cancel one run that has not started (Reports Review 3 row 03): it is kept in the history as
   * canceled, and the schedule goes on with the run after it. The schedule row is changed only
   * while that time is still its next one, so a run the job just took is never canceled.
   */
  async cancelRun(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Cancel,
  ): Promise<ReportScheduleDetail> {
    requireWrite(tenant);
    await this.inFirm(businessId, async (tx) => {
      const s = await this.load(tx, businessId, tenant, userId, id);
      const at = new Date(body.scheduledFor);
      const now = new Date();
      if (!s.active || s.nextRunAt?.getTime() !== at.getTime()) throw reportErrors.runNotPending();
      const next = await nextFree(tx, s, ruleOf(s), at > now ? at : now);
      const { count } = await tx.reportSchedule.updateMany({
        where: { businessId, id, active: true, deletedAt: null, nextRunAt: at },
        data: { nextRunAt: next },
      });
      if (count !== 1) throw reportErrors.runNotPending();
      const run = await tx.reportRun.create({
        data: {
          businessId,
          definitionId: s.definitionId,
          systemKey: s.systemKey,
          scheduleId: id,
          kind: 'SCHEDULED',
          status: 'CANCELED',
          scheduledFor: at,
          requestedByUserId: s.ownerUserId,
          format: s.formats[0] ?? null,
          definitionSnapshot: { title: reportNameOf(s) },
          sensitive: true,
          finishedAt: now,
          canceledAt: now,
          canceledByUserId: userId,
        },
        select: { id: true },
      });
      await this.audit.logIn(
        tx,
        'report_schedule.run_canceled',
        { type: ENTITY, id },
        { runId: run.id, scheduledFor: at.toISOString() },
        { businessId, actorUserId: userId },
      );
    });
    return this.get(businessId, tenant, userId, id);
  }

  /** Run Now: a new snapshot with the current definition and data; the schedule's own timing is unchanged. */
  async runNow(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<ReportRunStatusView> {
    requireWrite(tenant);
    const cur = await this.inFirm(businessId, (tx) =>
      this.load(tx, businessId, tenant, userId, id),
    );
    const target = cur.definitionId
      ? ({ kind: 'SAVED', id: cur.definitionId } as const)
      : ({ kind: 'SYSTEM', key: cur.systemKey! } as const);
    const run = await this.exports.generate(
      businessId,
      tenant,
      userId,
      { target, date: { rule: 'ROLLING', preset: cur.datePreset as never } } as never,
      undefined,
      // Every format of the schedule (IP-F23: CSV, Excel and PDF are all made now).
      {
        kind: 'SCHEDULED',
        scheduleId: id,
        format: cur.formats[0] ?? 'CSV',
        moreFormats: cur.formats.slice(1),
      },
    );
    await this.inFirm(businessId, (tx) =>
      tx.reportSchedule.update({
        where: { id },
        data: { lastRunAt: new Date(), lastStatus: 'SUCCEEDED', consecutiveFailures: 0 },
      }),
    );
    return run;
  }

  // ---------- Helpers ----------

  /** IP-F23: CSV, Excel (XLSX) and PDF are all made; the contract already limits the values. */
  private formats(formats: string[]) {
    if (formats.length === 0) throw reportErrors.invalid('formats', 'Choose at least one format');
  }

  private async sourceOfSchedule(tx: TxClient, businessId: string, s: ScheduleShape) {
    if (s.systemKey) return sourceOf(systemReport(s.systemKey)?.dataSource ?? '');
    const d = s.definitionId
      ? await tx.reportDefinition.findFirst({
          where: { businessId, id: s.definitionId },
          select: { dataSource: true },
        })
      : null;
    return d ? sourceOf(d.dataSource) : undefined;
  }

  /**
   * Who may receive a report on this source, by the rule `recipientsOk` applies on save (Reports
   * Review 3 row 05): the picker disables the others with the reason. Members who joined only, so
   * an open invite's person is never named.
   */
  async recipients(
    businessId: string,
    tenant: TenantContext,
    dataSource: string,
  ): Promise<ReportRecipientList> {
    requireWrite(tenant);
    const source = sourceOf(dataSource);
    if (!source) throw notFound();
    const restricted = source.restricted ?? false;
    const members = await this.inFirm(businessId, (tx) =>
      tx.membership.findMany({
        where: { businessId, joinedAt: { not: null } },
        select: { userId: true, role: true, status: true, user: { select: { name: true } } },
      }),
    );
    return {
      restricted,
      items: members
        .map((m) => ({
          userId: m.userId,
          name: m.user.name,
          reason: recipientProblem(m, restricted),
        }))
        .sort(
          (a, b) =>
            Number(a.reason !== null) - Number(b.reason !== null) || a.name.localeCompare(b.name),
        ),
    };
  }

  /**
   * Recipients must be active members of the firm and allowed to see the report's data: a
   * restricted source (money, team data) goes only to an Owner or Admin. A typed address counts
   * only as the member who signs in with it, under the same rule; any other is refused: there is
   * no approved-recipient list, so a schedule cannot disclose client data outside the firm.
   * Answers the members' ids.
   */
  private async recipientsOk(
    tx: TxClient,
    businessId: string,
    restricted: boolean,
    userIds: string[],
    emails: string[],
  ): Promise<string[]> {
    const ids = new Set(userIds);
    const typed = new Set(emails.map((e) => e.toLowerCase()));
    if (typed.size > 0) {
      const found = await tx.membership.findMany({
        where: {
          businessId,
          joinedAt: { not: null },
          user: { email: { in: [...typed], mode: 'insensitive' } },
        },
        select: { userId: true, user: { select: { email: true } } },
      });
      for (const m of found) {
        ids.add(m.userId);
        typed.delete(m.user.email.toLowerCase());
      }
      if (typed.size > 0)
        throw reportErrors.recipientNotAllowed('Reports go only to people in your firm.');
    }
    if (ids.size === 0) return [];
    const members = await tx.membership.findMany({
      where: { businessId, userId: { in: [...ids] }, joinedAt: { not: null } },
      select: { userId: true, role: true, status: true },
    });
    if (members.length !== ids.size) throw reportErrors.notAMember();
    const problems = members.map((m) => recipientProblem(m, restricted));
    if (problems.includes('NOT_ACTIVE'))
      throw reportErrors.recipientNotAllowed('That person’s account is not active.');
    if (problems.includes('DATA_NOT_ALLOWED'))
      throw reportErrors.recipientNotAllowed('That person may not see this report’s data.');
    return [...ids];
  }

  private async setRecipients(
    tx: TxClient,
    businessId: string,
    scheduleId: string,
    userIds: string[],
    emails: string[],
  ) {
    const ids = [...new Set(userIds)];
    if (ids.length)
      await tx.reportScheduleRecipient.createMany({
        data: ids.map((userId) => ({ businessId, scheduleId, userId })),
      });
    const es = [...new Set(emails.map((e) => e.toLowerCase()))];
    if (es.length)
      await tx.reportScheduleRecipient.createMany({
        data: es.map((email) => ({ businessId, scheduleId, email })),
      });
  }

  /** A schedule's one-line words. */
  describe(s: ScheduleShape): string {
    return describeSchedule(ruleOf(s));
  }

  isUnique(e: unknown): boolean {
    return isUniqueViolation(e);
  }
}
