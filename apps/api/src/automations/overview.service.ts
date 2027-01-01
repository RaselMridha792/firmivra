import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type Database } from '@firmivra/db';
import type {
  AutomationCatalog,
  AutomationKpi,
  AutomationCustomFieldDefinition,
  CreateAutomationCustomFieldRequest,
  AutomationOverview,
  AutomationSettingsView,
} from '@firmivra/types';
import { MAX_AUTOMATION_CUSTOM_FIELDS } from '@firmivra/types';
import type { z } from 'zod';
import { zonedInstant } from '../appointments/calendar.js';
import { AuditService } from '../audit/audit.service.js';
import { FIRMIVRA_MAIL } from '../communications/firmivra-mail.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { PROVIDERS } from '../integrations/catalog.js';
import { memberNames, memberRef, notAMember, sentFields } from '../workspaces/common.js';
import { autoErrors } from './automations.common.js';
import { providerName } from './audit-events.js';
import { upcomingClosedDays } from './business-days.js';
import {
  type AutoCtx,
  AutomationsReadService,
  ruleInclude,
  runInclude,
} from './automations-read.service.js';
import type { SettingsBody } from './automations-input.js';
import {
  ACTIONS,
  CLIENT_TAGS_FIELD,
  EVENTS,
  MEMBER_FIELDS,
  MODULES,
  RESOURCE_PAGES,
  TAGS_ADDED_FIELD,
  TAGS_FIELD,
  TAGS_REMOVED_FIELD,
  VARIABLES,
} from './catalog.js';

type Out<S extends z.ZodType> = z.output<S>;
const DAY = 86_400_000;
/** R23: an action this late (three missed 5-minute passes) means the scheduler is behind. */
const BEHIND_MS = 15 * 60_000;
/** Mail and SMS senders do not supply events that can start an automation. */
const EVENT_PROVIDER_CODES = new Set(
  PROVIDERS.filter(
    (provider) =>
      provider.provider !== 'textmagic' &&
      provider.directions.some((direction) => direction === 'IMPORT' || direction === 'TWO_WAY'),
  ).map((provider) => provider.provider),
);
const delta = (now: number, before: number): number | null =>
  before > 0 ? Math.round(((now - before) / before) * 100) : null;
const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);

/** The catalog, the overview and the firm's settings. */
@Injectable()
export class AutomationsOverviewService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly read: AutomationsReadService,
    private readonly audit: AuditService,
  ) {}

  private run<T>(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    fn: (ctx: AutoCtx) => Promise<T>,
  ): Promise<T> {
    return this.read.inFirm(businessId, async (tx) =>
      fn(await this.read.ctx(tx, businessId, tenant, userId)),
    );
  }

  /**
   * The catalog, with the firm's own choices where a field takes them (AU-F22): its live tags and
   * its active members, read in the firm's scope. Never another firm's.
   */
  async catalog(businessId: string): Promise<AutomationCatalog> {
    const {
      tags,
      members,
      types,
      taskTemplates,
      services,
      resources,
      customFields,
      connections,
      connectedProviders,
    } = await this.read.inFirm(businessId, async (tx) => ({
      tags: await tx.tag.findMany({
        where: { businessId, archivedAt: null },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      members: await tx.membership.findMany({
        where: { businessId, status: 'ACTIVE' },
        select: { userId: true, user: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      types: await tx.appointmentType.findMany({
        where: { businessId, archivedAt: null },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      taskTemplates: await tx.taskTemplate.findMany({
        where: { businessId, archivedAt: null },
        select: { id: true, name: true, assignmentRule: true, dueOffsetDays: true },
        orderBy: { name: 'asc' },
      }),
      services: await tx.service.findMany({
        where: { businessId, archivedAt: null },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      resources: await tx.contentItem.findMany({
        where: {
          businessId,
          publishedAt: { not: null },
          OR: [{ kind: 'EXTERNAL_LINK' }, { kind: 'RESOURCE', category: { in: RESOURCE_PAGES } }],
        },
        select: { id: true, title: true },
        orderBy: { title: 'asc' },
      }),
      customFields: await tx.automationCustomField.findMany({
        where: { businessId, archivedAt: null },
        select: { key: true, label: true },
        orderBy: { label: 'asc' },
      }),
      connections: await tx.integrationConnection.findMany({
        where: { businessId, status: 'CONNECTED', provider: { not: FIRMIVRA_MAIL } },
        select: { id: true, provider: true, accountLabel: true },
        orderBy: [{ provider: 'asc' }, { createdAt: 'asc' }],
      }),
      connectedProviders: await tx.integrationConnection.findMany({
        where: {
          businessId,
          provider: { in: [...EVENT_PROVIDER_CODES] },
          status: { in: ['CONNECTED', 'SYNCING'] },
        },
        select: { provider: true },
      }),
    }));
    // A setting naming one of the firm's records offers the firm's own (another firm's never).
    const settingChoices: Record<string, { value: string; label: string }[]> = {
      // Templates Review 3 M15: with who gets the task and when it is due, as the template says.
      TASK_TEMPLATE: taskTemplates.map((t) => ({
        value: t.id,
        label: [
          t.name,
          t.assignmentRule === 'CLIENT_TEAM'
            ? 'client’s team'
            : t.assignmentRule === 'SPECIFIC_USER'
              ? 'a chosen member'
              : null,
          t.dueOffsetDays === null
            ? null
            : t.dueOffsetDays === 0
              ? 'due the same day'
              : `due in ${t.dueOffsetDays} day${t.dueOffsetDays === 1 ? '' : 's'}`,
        ]
          .filter(Boolean)
          .join(' · '),
      })),
      SERVICE: services.map((t) => ({ value: t.id, label: t.name })),
      RESOURCE: resources.map((r) => ({ value: r.id, label: r.title })),
    };
    const people = members.map((m) => ({ value: m.userId, label: m.user.name }));
    const choices: Record<string, { value: string; label: string }[]> = {
      [TAGS_FIELD.field]: tags.map((t) => ({ value: t.id, label: t.name })),
      [CLIENT_TAGS_FIELD.field]: tags.map((t) => ({ value: t.id, label: t.name })),
      [TAGS_ADDED_FIELD.field]: tags.map((t) => ({ value: t.id, label: t.name })),
      [TAGS_REMOVED_FIELD.field]: tags.map((t) => ({ value: t.id, label: t.name })),
      ...Object.fromEntries(MEMBER_FIELDS.map((f) => [f, people])),
      appointmentTypeId: types.map((t) => ({ value: t.id, label: t.name })),
      customFieldKey: customFields.map((f) => ({ value: f.key, label: f.label })),
      integrationConnectionId: connections.map((c) => ({
        value: c.id,
        label: `${providerName(c.provider)}${c.accountLabel ? ` · ${c.accountLabel}` : ''}`,
      })),
    };
    return {
      modules: Object.entries(MODULES).map(([module, m]) => ({
        module: module as AutomationCatalog['modules'][number]['module'],
        label: m.label,
        destination: m.destination,
      })),
      events: EVENTS.map((e) => ({
        ...e,
        conditionFields: e.conditionFields.map((f) =>
          choices[f.field] ? { ...f, options: choices[f.field]! } : f,
        ),
      })),
      actions: ACTIONS.map((a) => ({
        ...a,
        fields: a.fields.map((f) =>
          settingChoices[f.type] ? { ...f, choices: settingChoices[f.type]! } : f,
        ),
      })),
      variables: VARIABLES,
      connectedProviders: [...new Set(connectedProviders.map((c) => c.provider))].sort(),
    };
  }

  async customFields(businessId: string): Promise<AutomationCustomFieldDefinition[]> {
    const rows = await this.read.inFirm(businessId, (tx) =>
      tx.automationCustomField.findMany({
        where: { businessId },
        orderBy: [{ archivedAt: 'asc' }, { label: 'asc' }],
      }),
    );
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      label: row.label,
      valueType: row.valueType,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createCustomField(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: CreateAutomationCustomFieldRequest,
  ): Promise<AutomationCustomFieldDefinition> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      // Serialize field creation per firm so concurrent requests cannot pass the firm-wide cap.
      await ctx.tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "businesses" WHERE "id" = ${businessId}::uuid FOR UPDATE`,
      );
      const count = await ctx.tx.automationCustomField.count({
        where: { businessId, archivedAt: null },
      });
      if (count >= MAX_AUTOMATION_CUSTOM_FIELDS) {
        throw new ConflictException({
          code: 'CUSTOM_FIELD_LIMIT',
          message: `A firm can have up to ${MAX_AUTOMATION_CUSTOM_FIELDS} active custom fields`,
        });
      }
      const label = body.label.trim();
      let row;
      try {
        row = await ctx.tx.automationCustomField.create({
          data: {
            businessId,
            ...body,
            label,
            labelKey: label.normalize('NFKC').toLowerCase(),
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') {
          throw new ConflictException({
            code: 'DUPLICATE_CUSTOM_FIELD',
            message: 'A custom field with this key or label already exists',
          });
        }
        throw error;
      }
      await this.audit.logIn(
        ctx.tx,
        'automation.custom_field_created',
        { type: 'automation_custom_field', id: row.id },
        { fieldKey: row.key, valueType: row.valueType },
        { businessId },
      );
      return {
        id: row.id,
        key: row.key,
        label: row.label,
        valueType: row.valueType,
        archivedAt: null,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }

  overview(businessId: string, tenant: TenantContext, userId: string): Promise<AutomationOverview> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      const { tx } = ctx;
      const now = Date.now();
      const since = (days: number) => new Date(now - days * DAY);
      const done = (
        type: string | null,
        from: Date,
        to: Date,
      ): Prisma.AutomationActionExecutionWhereInput => ({
        businessId,
        status: 'SUCCESS',
        finishedAt: { gte: from, lt: to },
        run: { dryRun: false },
        ...(type ? { actionType: type } : {}),
      });
      const count = (type: string | null) =>
        Promise.all([
          tx.automationActionExecution.count({ where: done(type, since(30), new Date(now + 1)) }),
          tx.automationActionExecution.count({ where: done(type, since(60), since(30)) }),
        ]);
      const kpi = (value: number, before: number): AutomationKpi => ({
        value,
        deltaPercent: delta(value, before),
        comparedTo: before > 0 ? 'vs last month' : null,
      });
      const [tasks, messages, all, activeNow, activeBefore, failed, pending, recent, activeRules] =
        await Promise.all([
          count('CREATE_TASK'),
          count('SEND_CLIENT_MESSAGE'),
          count(null),
          tx.automationRule.count({ where: { businessId, status: 'ACTIVE', archivedAt: null } }),
          tx.automationRule.count({
            where: {
              businessId,
              status: 'ACTIVE',
              archivedAt: null,
              createdAt: { lte: since(30) },
            },
          }),
          tx.automationRun.count({
            where: {
              businessId,
              dryRun: false,
              status: { in: ['FAILED', 'PARTIAL_SUCCESS'] },
              createdAt: { gte: since(1) },
            },
          }),
          tx.automationRun.count({
            where: { businessId, dryRun: false, status: { in: ['PENDING', 'RUNNING'] } },
          }),
          tx.automationRun.findMany({
            where: { businessId, dryRun: false },
            include: runInclude,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 10,
          }),
          tx.automationRule.findMany({
            where: { businessId, status: 'ACTIVE', archivedAt: null },
            include: ruleInclude,
            take: 1_000,
          }),
        ]);
      const attention = [...(await this.read.attention(ctx, activeRules)).values()].filter(
        Boolean,
      ).length;
      const total24 = await tx.automationRun.count({
        where: { businessId, dryRun: false, createdAt: { gte: since(1) } },
      });
      const system = await this.system(ctx, new Date(now));
      return {
        activeRules: kpi(activeNow, activeBefore),
        tasksCreated: kpi(tasks[0], tasks[1]),
        clientNotifications: kpi(messages[0], messages[1]),
        // Automations Review 3 R22: each successful live action (never a test, a failure, a skip
        // or a duplicate; a retried action is one row, so it counts once) at the minutes in force
        // when it finished, so a later change of the setting never rewrites past figures.
        timeSavedMinutes: kpi(
          await this.minutesSaved(ctx, since(30), new Date(now + 1), all[0]),
          await this.minutesSaved(ctx, since(60), since(30), all[1]),
        ),
        health: {
          // Automations Review 3 R23: the scheduler falling behind is urgent whatever the runs say.
          status:
            system.status === 'BEHIND'
              ? 'FAILING'
              : failed === 0 && attention === 0 && system.status === 'OK'
                ? 'HEALTHY'
                : failed > 0 && (failed >= 10 || failed * 2 >= total24)
                  ? 'FAILING'
                  : 'ATTENTION',
          failedRuns24h: failed,
          rulesNeedingAttention: attention,
          pendingRuns: pending,
          system,
          failures: await this.failures(ctx, since(1)),
        },
        recent: await this.read.runRows(ctx, recent),
        canCreate: ctx.perms.write,
        canManage: ctx.perms.manage,
        // Tasks A4: only the Owner and Admins manage task automations.
        canManageTasks: ctx.perms.admin,
      };
    });
  }

  /**
   * Automations Review 3 R22: the minutes saved by the successful live actions that finished in
   * [from, to), each at the "minutes saved per action" in force when it finished. The setting's
   * changes come from its audit rows (`minutesSaved` from and to); actions before the first
   * recorded change use its `from`, and with no change in the window all of them use the current
   * value (`total` is their count already).
   */
  private async minutesSaved(ctx: AutoCtx, from: Date, to: Date, total: number): Promise<number> {
    const { tx, businessId } = ctx;
    const current = ctx.settings.minutesSavedPerAction;
    const changes = (
      await tx.auditLog.findMany({
        where: {
          businessId,
          action: 'automation_settings.updated',
          createdAt: { gte: from },
        },
        select: { createdAt: true, metadata: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 200,
      })
    ).flatMap((r) => {
      const m = (r.metadata as { minutesSaved?: { from?: unknown; to?: unknown } } | null)
        ?.minutesSaved;
      return m && typeof m.from === 'number' && typeof m.to === 'number'
        ? [{ at: r.createdAt, from: m.from, to: m.to }]
        : [];
    });
    if (changes.length === 0 || total === 0) return total * current;
    // The windows between changes, each with the minutes in force in it.
    const bounds = [
      { start: from, minutes: changes[0]!.from },
      ...changes.map((c) => ({ start: c.at, minutes: c.to })),
    ];
    let sum = 0;
    for (const [i, b] of bounds.entries()) {
      const end = bounds[i + 1]?.start ?? to;
      const start = b.start < from ? from : b.start;
      if (start >= to || end <= start) continue;
      const count = await tx.automationActionExecution.count({
        where: {
          businessId,
          status: 'SUCCESS',
          finishedAt: { gte: start, lt: end < to ? end : to },
          run: { dryRun: false },
        },
      });
      sum += count * b.minutes;
    }
    return sum;
  }

  // ---------- Health (Automations Review 3 R23) ----------

  /**
   * The system itself, apart from single runs: the firm's emergency pause, or actions of active
   * rules due over 15 minutes ago still waiting (the job runs every 5 minutes, so it has missed
   * at least two passes: stopped or behind). Each says what is affected and what to do.
   */
  private async system(ctx: AutoCtx, now: Date): Promise<AutomationOverview['health']['system']> {
    if (ctx.settings.pausedAt)
      return {
        status: 'PAUSED',
        affected: 'Every rule: none starts or acts while automations are paused.',
        nextStep: 'An Owner or Admin resumes automations in Settings when it is safe.',
        since: ctx.settings.pausedAt.toISOString(),
      };
    const cutoff = new Date(now.getTime() - BEHIND_MS);
    const waiting = {
      businessId: ctx.businessId,
      status: 'PENDING' as const,
      run: { dryRun: false, rule: { status: 'ACTIVE' as const, archivedAt: null } },
    } satisfies Prisma.AutomationActionExecutionWhereInput;
    const timed = { ...waiting, scheduledFor: { lt: cutoff } };
    const [timedCount, oldestTimed, open] = await Promise.all([
      ctx.tx.automationActionExecution.count({ where: timed }),
      ctx.tx.automationActionExecution.findFirst({
        where: timed,
        orderBy: [{ scheduledFor: 'asc' }, { id: 'asc' }],
        select: { scheduledFor: true },
      }),
      // No set time: it runs when its turn comes, so it is late only when nothing earlier in its
      // run is still to finish (one counted from, or depending on, a delayed action is on time).
      ctx.tx.automationActionExecution.findMany({
        where: { ...waiting, scheduledFor: null, createdAt: { lt: cutoff } },
        select: { runId: true, position: true, createdAt: true },
      }),
    ]);
    const firstOpen = new Map(
      open.length === 0
        ? []
        : (
            await ctx.tx.automationActionExecution.groupBy({
              by: ['runId'],
              where: {
                businessId: ctx.businessId,
                runId: { in: [...new Set(open.map((e) => e.runId))] },
                status: { in: ['PENDING', 'RUNNING'] },
              },
              _min: { position: true },
            })
          ).map((g) => [g.runId, g._min.position]),
    );
    const stuck = open.filter((e) => firstOpen.get(e.runId) === e.position);
    const count = timedCount + stuck.length;
    const times = [
      ...(oldestTimed?.scheduledFor ? [oldestTimed.scheduledFor.getTime()] : []),
      ...stuck.map((e) => e.createdAt.getTime()),
    ];
    if (count === 0 || times.length === 0)
      return { status: 'OK', affected: null, nextStep: null, since: null };
    return {
      status: 'BEHIND',
      affected: `${count} scheduled action${count === 1 ? '' : 's'} of active rules ${count === 1 ? 'has' : 'have'} not run on time.`,
      nextStep:
        'Automations checks every 5 minutes. If this stays, contact Firmivra support. Nothing is lost: each waiting action runs once, when the check catches up.',
      since: new Date(Math.min(...times)).toISOString(),
    };
  }

  /** The latest failed or partial live runs in 24 hours, each with its log (Staff: their own). */
  private async failures(
    ctx: AutoCtx,
    from: Date,
  ): Promise<AutomationOverview['health']['failures']> {
    const rows = await ctx.tx.automationRun.findMany({
      where: {
        businessId: ctx.businessId,
        dryRun: false,
        status: { in: ['FAILED', 'PARTIAL_SUCCESS'] },
        createdAt: { gte: from },
        ...(ctx.actor.role === 'STAFF'
          ? { OR: [{ clientId: null }, { client: { assignedUserId: ctx.actor.userId } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
      select: {
        id: true,
        status: true,
        createdAt: true,
        rule: { select: { name: true } },
        executions: {
          where: { status: 'FAILED' },
          orderBy: { position: 'asc' },
          take: 1,
          select: { actionType: true, retryable: true },
        },
      },
    });
    return rows.map((r) => {
      const failedAction = r.executions[0];
      const label = failedAction
        ? (ACTIONS.find((a) => a.type === failedAction.actionType)?.label ?? 'An action')
        : 'The run';
      return {
        runId: r.id,
        ruleName: r.rule.name,
        status: r.status as 'FAILED' | 'PARTIAL_SUCCESS',
        affected: `${label} failed${r.status === 'PARTIAL_SUCCESS' ? '; the other actions ran' : ''}.`,
        nextStep:
          failedAction && !failedAction.retryable
            ? 'Open the log, fix what it names (a retry alone won’t), then re-run.'
            : 'Open the log and retry the failed action; it is safe to retry.',
        at: r.createdAt.toISOString(),
      };
    });
  }

  // ---------- Settings ----------

  private async settingsView(ctx: AutoCtx): Promise<AutomationSettingsView> {
    const names = await memberNames(ctx.tx, ctx.businessId, [
      ...ctx.settings.failureAlertUserIds,
      ...(ctx.settings.pausedByUserId ? [ctx.settings.pausedByUserId] : []),
    ]);
    // Automations Review 3 R20: the same calendar the engine counts business days on.
    const calendar = await this.read.businessCalendar(
      ctx.tx,
      ctx.businessId,
      ctx.timezone,
      new Date(zonedInstant(ctx.timezone, ctx.today, 0)),
    );
    const clock = (minutes: number) =>
      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    return {
      businessDays: {
        hours: [...calendar.hours]
          .sort(([a], [b]) => a - b)
          .map(([weekday, h]) => ({
            weekday,
            opensAt: clock(h.open),
            closesAt: clock(h.close),
          })),
        closedDays: upcomingClosedDays(calendar, ctx.today),
      },
      quietHours: ctx.settings.quietHours,
      defaultDedupeDays: ctx.settings.defaultDedupeDays,
      maxDepth: ctx.settings.maxDepth,
      safetyThreshold: ctx.settings.safetyThreshold,
      failureAlertUsers: ctx.settings.failureAlertUserIds
        .map((id) => memberRef(names, id))
        .filter((m): m is NonNullable<typeof m> => m !== null),
      minutesSavedPerAction: ctx.settings.minutesSavedPerAction,
      logRetentionDays: ctx.settings.logRetentionDays,
      timezone: ctx.timezone,
      manualConfirmationEnabled: ctx.settings.manualConfirmationEnabled,
      missedRunPolicy: ctx.settings.missedRunPolicy,
      missedRunWindowDays: ctx.settings.missedRunWindowDays,
      conflictPolicy: ctx.settings.conflictPolicy,
      pausedAt: ctx.settings.pausedAt?.toISOString() ?? null,
      pausedBy: ctx.settings.pausedByUserId ? memberRef(names, ctx.settings.pausedByUserId) : null,
      updatedAt: ctx.settings.updatedAt?.toISOString() ?? null,
    };
  }

  settings(
    businessId: string,
    tenant: TenantContext,
    userId: string,
  ): Promise<AutomationSettingsView> {
    return this.run(businessId, tenant, userId, (ctx) => this.settingsView(ctx));
  }

  pauseFirm(
    businessId: string,
    tenant: TenantContext,
    userId: string,
  ): Promise<AutomationSettingsView> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.admin) throw autoErrors.forbidden();
      if (!ctx.settings.pausedAt) {
        const pausedAt = new Date();
        await ctx.tx.automationSettings.upsert({
          where: { businessId },
          create: { businessId, pausedAt, pausedByUserId: userId },
          update: { pausedAt, pausedByUserId: userId },
        });
        await this.audit.logIn(
          ctx.tx,
          'automation_settings.paused',
          { type: 'automation_settings' },
          { pausedAt: pausedAt.toISOString() },
        );
      }
      return this.settingsView(await this.read.ctx(ctx.tx, businessId, tenant, userId));
    });
  }

  resumeFirm(
    businessId: string,
    tenant: TenantContext,
    userId: string,
  ): Promise<AutomationSettingsView> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.admin) throw autoErrors.forbidden();
      if (ctx.settings.pausedAt) {
        await ctx.tx.automationSettings.upsert({
          where: { businessId },
          create: { businessId },
          update: { pausedAt: null, pausedByUserId: null },
        });
        await this.audit.logIn(
          ctx.tx,
          'automation_settings.resumed',
          { type: 'automation_settings' },
          { pausedAt: ctx.settings.pausedAt.toISOString() },
        );
      }
      return this.settingsView(await this.read.ctx(ctx.tx, businessId, tenant, userId));
    });
  }

  saveSettings(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: Out<typeof SettingsBody>,
  ): Promise<AutomationSettingsView> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.manage) throw autoErrors.forbidden();
      // AU-F29: only an Owner or Admin turns Manual Event Confirmation on or off.
      if (body.manualConfirmationEnabled !== undefined && !ctx.perms.admin)
        throw autoErrors.forbidden();
      if (
        (body.missedRunPolicy !== undefined ||
          body.missedRunWindowDays !== undefined ||
          body.conflictPolicy !== undefined) &&
        !ctx.perms.admin
      )
        throw autoErrors.forbidden();
      const { tx } = ctx;
      if (body.failureAlertUserIds?.length) {
        const found = await tx.membership.findMany({
          where: {
            businessId,
            userId: { in: body.failureAlertUserIds },
            status: 'ACTIVE',
            joinedAt: { not: null },
          },
          select: { userId: true },
        });
        if (found.length !== new Set(body.failureAlertUserIds).size) throw notAMember();
      }
      const data = {
        ...(body.quietHours !== undefined
          ? body.quietHours
            ? { quietStart: time(body.quietHours.start), quietEnd: time(body.quietHours.end) }
            : { quietStart: null, quietEnd: null }
          : {}),
        ...(body.defaultDedupeDays !== undefined
          ? { defaultDedupeDays: body.defaultDedupeDays }
          : {}),
        ...(body.maxDepth !== undefined ? { maxDepth: body.maxDepth } : {}),
        ...(body.safetyThreshold !== undefined ? { safetyThreshold: body.safetyThreshold } : {}),
        ...(body.failureAlertUserIds !== undefined
          ? { failureAlertUserIds: [...new Set(body.failureAlertUserIds)] }
          : {}),
        ...(body.minutesSavedPerAction !== undefined
          ? { minutesSavedPerAction: body.minutesSavedPerAction }
          : {}),
        ...(body.logRetentionDays !== undefined ? { logRetentionDays: body.logRetentionDays } : {}),
        ...(body.manualConfirmationEnabled !== undefined
          ? { manualConfirmationEnabled: body.manualConfirmationEnabled }
          : {}),
        ...(body.missedRunPolicy !== undefined ? { missedRunPolicy: body.missedRunPolicy } : {}),
        ...(body.missedRunWindowDays !== undefined
          ? { missedRunWindowDays: body.missedRunWindowDays }
          : {}),
        ...(body.conflictPolicy !== undefined ? { conflictPolicy: body.conflictPolicy } : {}),
      };
      await tx.automationSettings.upsert({
        where: { businessId },
        create: { businessId, ...data },
        update: data,
      });
      await this.audit.logIn(
        tx,
        'automation_settings.updated',
        { type: 'automation_settings' },
        {
          fields: sentFields(body, [
            'quietHours',
            'defaultDedupeDays',
            'maxDepth',
            'safetyThreshold',
            'failureAlertUserIds',
            'minutesSavedPerAction',
            'logRetentionDays',
            'manualConfirmationEnabled',
            'missedRunPolicy',
            'missedRunWindowDays',
            'conflictPolicy',
          ]),
          // Automations Review 3 R22: the old and new minutes, so past Time Saved keeps its own.
          ...(body.minutesSavedPerAction !== undefined &&
          body.minutesSavedPerAction !== ctx.settings.minutesSavedPerAction
            ? {
                minutesSaved: {
                  from: ctx.settings.minutesSavedPerAction,
                  to: body.minutesSavedPerAction,
                },
              }
            : {}),
          ...(body.manualConfirmationEnabled !== undefined &&
          body.manualConfirmationEnabled !== ctx.settings.manualConfirmationEnabled
            ? {
                manualConfirmation: {
                  from: ctx.settings.manualConfirmationEnabled,
                  to: body.manualConfirmationEnabled,
                },
              }
            : {}),
        },
      );
      return this.settingsView(await this.read.ctx(tx, businessId, tenant, userId));
    });
  }
}
