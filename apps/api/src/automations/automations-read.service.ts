import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  AutomationCheck,
  AutomationMatches,
  AutomationPreview,
  AutomationRuleDetail,
  AutomationRuleRow,
  AutomationRunRow,
} from '@firmivra/types';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { legacyFirmRole, type TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { day, memberNames, memberRef, notFound } from '../workspaces/common.js';
import { actionOf, eventOf, RESOURCE_PAGES } from './catalog.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { type Perms, autoErrors, hhmm, iso, mayAct, permsOf } from './automations.common.js';
import { type BusinessCalendar, businessCalendarLookbackStart, hoursOf } from './business-days.js';
import {
  actionSummary,
  actionsSummary,
  appliesTo,
  type Def,
  defOf,
  loopProblems,
  matches,
  missingSettings,
  templatesOf,
  triggerSummary,
  viewOf,
} from './logic.js';
import { loadCandidates } from './matching.js';
import { templateProblem } from './template-words.js';

export interface AutoCtx {
  tx: TxClient;
  businessId: string;
  tenant: TenantContext;
  timezone: string;
  today: string;
  actor: { userId: string; role: 'OWNER' | 'ADMIN' | 'STAFF' };
  perms: Perms;
  settings: {
    quietHours: { start: string; end: string } | null;
    defaultDedupeDays: number;
    maxDepth: number;
    safetyThreshold: number;
    failureAlertUserIds: string[];
    minutesSavedPerAction: number;
    logRetentionDays: number;
    /** AU-F29: off unless an Owner or Admin turned it on. */
    manualConfirmationEnabled: boolean;
    missedRunPolicy: 'RUN_ONCE' | 'SKIP' | 'REPLAY_WINDOW';
    missedRunWindowDays: number;
    conflictPolicy: 'PRIORITY_THEN_OLDEST' | 'SKIP_BOTH';
    pausedAt: Date | null;
    pausedByUserId: string | null;
    updatedAt: Date | null;
  };
}

export const ruleInclude = {
  currentVersion: true,
  owner: { select: { userId: true, user: { select: { name: true } } } },
} satisfies Prisma.AutomationRuleInclude;
export type RuleShape = Prisma.AutomationRuleGetPayload<{ include: typeof ruleInclude }>;

const todayIn = (timezone: string, now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

/** Reads and checks for Automations: one shape for every list, detail and dry run. */

/**
 * Automations Review Two R02: matching records, each once. A record changed twice is two events
 * (two runs at most, one per occurrence), but one record in a count or a sample.
 */
const distinct = <T extends { recordKind: string; recordId: string }>(hits: T[]): T[] => {
  const seen = new Set<string>();
  return hits.filter((h) => {
    const key = `${h.recordKind}:${h.recordId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** A record id (a tag, a person, an appointment type) as a condition value. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Automations Review 3 R03: the firm's day a preview counts on (the rule's own day when ahead). */
const dayFor = (def: Def, today: string) =>
  def.trigger.onDate && def.trigger.onDate > today ? def.trigger.onDate : today;

/** Templates M15: the kinds the actions take, as a rule's check names them. */
const KIND_WORDS: Record<string, string> = {
  EMAIL: 'an Email',
  SMS: 'a Text Message',
  PORTAL_MESSAGE: 'a Portal Message',
  DOCUMENT_REQUEST: 'a Document Request',
  TASK: 'a Task',
};

@Injectable()
export class AutomationsReadService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly grants: PermissionGrantsService,
  ) {}

  /** The firm's office hours and holidays, shared by runtime scans and every read-only preview. */
  async businessCalendar(
    tx: TxClient,
    businessId: string,
    timezone: string,
    from: Date,
  ): Promise<BusinessCalendar> {
    const office = await tx.firmOffice.findFirst({
      where: { businessId, archivedAt: null },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    const hours = office
      ? await tx.firmOfficeHours.findMany({
          where: { businessId, officeId: office.id },
          select: { weekday: true, opensAt: true, closesAt: true },
        })
      : [];
    // Newest first, so with over 500 firm-wide blocks in the window the current and future
    // holidays always load and only the oldest fall off. isBusinessDay reads the list as a
    // set, so the order itself does not matter.
    const closed = await tx.blockedTime.findMany({
      where: { businessId, userId: null, endsAt: { gte: from } },
      select: { startsAt: true, endsAt: true },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return { timezone, hours: hoursOf(hours), closed };
  }

  inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  async ctx(
    tx: TxClient,
    businessId: string,
    tenant: TenantContext,
    userId: string,
  ): Promise<AutoCtx> {
    const role = tenant.kind === 'staff' ? legacyFirmRole(tenant.role) : 'STAFF';
    const [timezone, s, perms] = await Promise.all([
      firmTimeZone(tx, businessId),
      tx.automationSettings.findUnique({ where: { businessId } }),
      permsOf(this.grants, tenant, userId),
    ]);
    return {
      tx,
      businessId,
      tenant,
      timezone,
      today: todayIn(timezone),
      actor: { userId, role },
      perms,
      settings: {
        quietHours:
          s?.quietStart && s.quietEnd
            ? { start: hhmm(s.quietStart) as string, end: hhmm(s.quietEnd) as string }
            : null,
        defaultDedupeDays: s?.defaultDedupeDays ?? 7,
        maxDepth: s?.maxDepth ?? 3,
        safetyThreshold: s?.safetyThreshold ?? 500,
        failureAlertUserIds: s?.failureAlertUserIds ?? [],
        minutesSavedPerAction: s?.minutesSavedPerAction ?? 5,
        logRetentionDays: s?.logRetentionDays ?? 365,
        manualConfirmationEnabled: s?.manualConfirmationEnabled ?? false,
        missedRunPolicy: s?.missedRunPolicy ?? 'RUN_ONCE',
        missedRunWindowDays: s?.missedRunWindowDays ?? 7,
        conflictPolicy: s?.conflictPolicy ?? 'PRIORITY_THEN_OLDEST',
        pausedAt: s?.pausedAt ?? null,
        pausedByUserId: s?.pausedByUserId ?? null,
        updatedAt: s?.updatedAt ?? null,
      },
    };
  }

  async load(ctx: AutoCtx, id: string): Promise<RuleShape> {
    const r = await ctx.tx.automationRule.findFirst({
      where: { businessId: ctx.businessId, id },
      include: ruleInclude,
    });
    if (!r) throw notFound();
    return r;
  }

  // ---------- Checks and dry runs ----------

  /** Every person named is an active member of the firm (409 NOT_A_MEMBER otherwise). */
  async requireMembers(ctx: AutoCtx, ids: string[]): Promise<void> {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return;
    const found = await ctx.tx.membership.findMany({
      where: {
        businessId: ctx.businessId,
        userId: { in: wanted },
        status: 'ACTIVE',
        joinedAt: { not: null },
      },
      select: { userId: true },
    });
    if (found.length !== wanted.length) throw autoErrors.notAMember();
  }

  /** The member who acts for a rule: its owner, else the firm's first Owner. */
  async actingMember(tx: TxClient, businessId: string, ownerUserId: string | null) {
    const m = await tx.membership.findFirst({
      where: ownerUserId
        ? { businessId, userId: ownerUserId, status: 'ACTIVE', joinedAt: { not: null } }
        : { businessId, role: 'OWNER', status: 'ACTIVE', joinedAt: { not: null } },
      orderBy: { createdAt: 'asc' },
      select: { userId: true, role: true },
    });
    return m;
  }

  /** What stops a definition being active (BLOCK) or deserves a look (WARN), apart from the sample. */
  async checks(
    ctx: AutoCtx,
    def: Def,
    rule: { id: string | null; name: string; ownerUserId: string | null; expiresOn: Date | null },
  ): Promise<AutomationCheck[]> {
    const { tx, businessId } = ctx;
    const out: AutomationCheck[] = [];
    for (const p of missingSettings(def))
      out.push({
        code: 'INVALID_ACTION_CONFIG',
        severity: 'BLOCK',
        message: p.message,
        path: p.path,
      });
    if (rule.expiresOn && day(rule.expiresOn)! < ctx.today)
      out.push({
        code: 'EXPIRED',
        severity: 'BLOCK',
        message: 'The rule’s end date has passed',
        path: null,
      });

    // The firm's records an action names: its template, the person it assigns to, its tags.
    for (const [i, a] of def.actions.entries()) {
      for (const named of templatesOf(a)) {
        const t = await tx.messageTemplate.findFirst({
          where: { businessId, id: named.id },
          select: {
            kind: true,
            status: true,
            includeInAutomations: true,
            subject: true,
            body: true,
            taskTemplateId: true,
          },
        });
        const path = `actions.${i}.config.${named.key}`;
        if (!t)
          out.push({
            code: 'MISSING_TEMPLATE',
            severity: 'BLOCK',
            message: 'The message template was not found',
            path,
          });
        // Templates M15: an action takes only its own kind of template, as the catalog says.
        else if (named.kind && t.kind !== named.kind)
          out.push({
            code: 'MISSING_TEMPLATE',
            severity: 'BLOCK',
            message: `This action takes ${KIND_WORDS[named.kind] ?? 'another kind of'} template`,
            path,
          });
        else if (t.status !== 'ACTIVE' || !t.includeInAutomations)
          out.push({
            code: 'MISSING_TEMPLATE',
            severity: 'WARN',
            message: 'The message template is not active or not offered to Automations',
            path,
          });
        else {
          // Templates M15: one the step could never use, whoever the client is.
          const problem = await templateProblem(
            tx,
            businessId,
            a,
            t,
            eventOf(def.trigger.event)?.recordKind,
          );
          if (problem)
            out.push({ code: 'MISSING_TEMPLATE', severity: 'WARN', message: problem, path });
        }
      }
      const tagIds = a.config.tagIds;
      if (Array.isArray(tagIds) && tagIds.length > 0) {
        const live = await tx.tag.count({
          where: { businessId, archivedAt: null, id: { in: tagIds } },
        });
        if (live < new Set(tagIds).size)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'A chosen tag is not one of the firm’s live tags',
            path: `actions.${i}.config.tagIds`,
          });
      }
      // Send intake form's form: one of this firm's, not archived, with a published version.
      const formId = a.config.formId;
      if (typeof formId === 'string') {
        const live = await tx.intakeTemplate.count({
          where: {
            businessId,
            id: formId,
            archivedAt: null,
            forms: { some: { status: 'PUBLISHED' } },
          },
        });
        if (live === 0)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The intake form is not one of the firm’s published forms',
            path: `actions.${i}.config.formId`,
          });
      }
      // Request documents' category: a live category of this firm (another firm's never).
      const categoryId = a.config.categoryId;
      if (typeof categoryId === 'string') {
        const live = await tx.documentCategory.count({
          where: { businessId, id: categoryId, archivedAt: null },
        });
        if (live === 0)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The category is not one of the firm’s live document categories',
            path: `actions.${i}.config.categoryId`,
          });
      }
      // Notify staff's recipients: active members of this firm only (another firm's person never).
      const memberIds = a.config.memberUserIds;
      if (Array.isArray(memberIds) && memberIds.length > 0) {
        const active = await tx.membership.count({
          where: { businessId, status: 'ACTIVE', userId: { in: memberIds } },
        });
        if (active < new Set(memberIds).size)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'A person to notify is not an active member of the firm',
            path: `actions.${i}.config.memberUserIds`,
          });
      }
      // Create task's template and Add service's service: live ones of this firm (never another's).
      const taskTemplateId = a.config.taskTemplateId;
      if (typeof taskTemplateId === 'string') {
        const live = await tx.taskTemplate.count({
          where: { businessId, id: taskTemplateId, archivedAt: null },
        });
        if (live === 0)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The task template is not one of the firm’s live templates',
            path: `actions.${i}.config.taskTemplateId`,
          });
      }
      const serviceId = a.config.serviceId;
      if (typeof serviceId === 'string') {
        const live = await tx.service.count({
          where: { businessId, id: serviceId, archivedAt: null },
        });
        if (live === 0)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The service is not one of the firm’s live services',
            path: `actions.${i}.config.serviceId`,
          });
      }
      // Send resource's resource: a published portal resource (on one of the portal's resource
      // pages) or link of this firm, never another firm's or a draft.
      const resourceId = a.config.resourceId;
      if (typeof resourceId === 'string') {
        const live = await tx.contentItem.count({
          where: {
            businessId,
            id: resourceId,
            publishedAt: { not: null },
            OR: [{ kind: 'EXTERNAL_LINK' }, { kind: 'RESOURCE', category: { in: RESOURCE_PAGES } }],
          },
        });
        if (live === 0)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The resource is not one of the firm’s published portal resources',
            path: `actions.${i}.config.resourceId`,
          });
      }
      // Request approval's reviewer: an active member of this firm, and never the rule's owner,
      // who asks for it (nobody approves their own request).
      const reviewer = a.config.reviewerUserId;
      if (typeof reviewer === 'string') {
        const m = await this.actingMember(tx, businessId, reviewer);
        const path = `actions.${i}.config.reviewerUserId`;
        if (!m)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The reviewer is not an active member of the firm',
            path,
          });
        else if (reviewer === rule.ownerUserId)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The reviewer can’t be the rule’s owner, who asks for the approval',
            path,
          });
      }
      const assignee = a.config.assigneeUserId;
      if (typeof assignee === 'string') {
        const m = await this.actingMember(tx, businessId, assignee);
        if (!m)
          out.push({
            code: 'INVALID_ACTION_CONFIG',
            severity: 'BLOCK',
            message: 'The person to assign to is not an active member of the firm',
            path: `actions.${i}.config.assigneeUserId`,
          });
      }
    }

    // The person it acts as may do what the actions do (their own module permissions).
    const acting = await this.actingMember(tx, businessId, rule.ownerUserId);
    if (!acting)
      out.push({
        code: 'MISSING_PERMISSION',
        severity: 'BLOCK',
        message: 'The rule’s owner is not an active member of the firm',
        path: null,
      });
    else
      for (const [i, a] of def.actions.entries()) {
        const info = actionOf(a.type);
        if (info && !mayAct(acting.role, info.module))
          out.push({
            code: 'MISSING_PERMISSION',
            severity: 'BLOCK',
            message: `The owner may not act in ${info.module} (${info.label})`,
            path: `actions.${i}`,
          });
        // Clients lets only an Owner or Admin reassign a client.
        else if (a.type === 'ASSIGN_CLIENT' && legacyFirmRole(acting.role) === 'STAFF')
          out.push({
            code: 'MISSING_PERMISSION',
            severity: 'BLOCK',
            message: 'The owner may not reassign a client (Owners and Admins only)',
            path: `actions.${i}`,
          });
      }

    // Loops among the firm's active rules.
    const others = await tx.automationRule.findMany({
      where: { businessId, status: 'ACTIVE', ...(rule.id ? { id: { not: rule.id } } : {}) },
      select: {
        id: true,
        name: true,
        currentVersion: { select: { triggerEvent: true, actions: true } },
      },
    });
    const node = (id: string, name: string, event: string, actions: unknown) => ({
      id,
      name,
      event,
      actions: (Array.isArray(actions) ? actions : []).map((a) => ({
        type: (a as { type: string }).type,
        config: ((a as { config?: Record<string, unknown> }).config ?? {}) as Record<
          string,
          unknown
        >,
      })),
    });
    const problems = loopProblems(
      node(rule.id ?? 'new', rule.name, def.trigger.event, def.actions),
      others
        .filter((o) => o.currentVersion)
        .map((o) => node(o.id, o.name, o.currentVersion!.triggerEvent, o.currentVersion!.actions)),
      ctx.settings.maxDepth,
    );
    for (const p of problems)
      out.push({ code: p.code, severity: 'BLOCK', message: p.message, path: null });
    return out;
  }

  /** AU-F21: the records a trigger and its conditions match now, and a sample of them. */
  async matchSample(
    ctx: AutoCtx,
    def: Def,
    sample: number,
    since: Date,
  ): Promise<AutomationMatches> {
    const { tx, businessId } = ctx;
    const now = new Date();
    const calendar =
      def.trigger.offsetUnit === 'BUSINESS_DAY'
        ? await this.businessCalendar(
            tx,
            businessId,
            ctx.timezone,
            businessCalendarLookbackStart(now, ctx.timezone),
          )
        : undefined;
    const found = await loadCandidates(
      tx,
      def.trigger.event,
      {
        timing: def.trigger.timing,
        offsetValue: def.trigger.offsetValue ?? null,
        offsetUnit: def.trigger.offsetUnit ?? null,
      },
      {
        businessId,
        now,
        // Automations Review 3 R03: a day still ahead is previewed as of that day.
        today: dayFor(def, ctx.today),
        timezone: ctx.timezone,
        since,
        ...(calendar ? { calendar } : {}),
        ...(def.trigger.onDate ? { onDate: def.trigger.onDate } : {}),
        ...(def.trigger.source ? { source: def.trigger.source } : {}),
      },
    );
    const hit = distinct(
      found.filter((c) => matches(c.fields, def.matchMode, def.conditions, ctx.today)),
    );
    const clientIds = [
      ...new Set(
        hit
          .slice(0, sample)
          .map((c) => c.clientId)
          .filter((x): x is string => !!x),
      ),
    ];
    const clients = await tx.client.findMany({
      where: { businessId, id: { in: clientIds } },
      select: { id: true, displayName: true },
    });
    const byId = new Map(clients.map((c) => [c.id, c.displayName]));
    return {
      matchCount: hit.length,
      sample: hit.slice(0, sample).map((c) => ({
        recordKind: c.recordKind,
        recordId: c.recordId,
        label: c.label,
        client: c.clientId ? { id: c.clientId, name: byId.get(c.clientId) ?? '' } : null,
      })),
    };
  }

  /** A dry run: the matching count and sample, the planned actions, and the checks. Nothing is created or sent. */
  async preview(
    ctx: AutoCtx,
    def: Def,
    rule: { id: string | null; name: string; ownerUserId: string | null; expiresOn: Date | null },
    sample: number,
    since: Date,
  ): Promise<AutomationPreview> {
    const { tx, businessId } = ctx;
    const event = eventOf(def.trigger.event);
    const now = new Date();
    const calendar =
      def.trigger.offsetUnit === 'BUSINESS_DAY'
        ? await this.businessCalendar(
            tx,
            businessId,
            ctx.timezone,
            businessCalendarLookbackStart(now, ctx.timezone),
          )
        : undefined;
    const found = await loadCandidates(
      tx,
      def.trigger.event,
      {
        timing: def.trigger.timing,
        offsetValue: def.trigger.offsetValue ?? null,
        offsetUnit: def.trigger.offsetUnit ?? null,
      },
      {
        businessId,
        now,
        // Automations Review 3 R03: a day still ahead is previewed as of that day.
        today: dayFor(def, ctx.today),
        timezone: ctx.timezone,
        since,
        ...(calendar ? { calendar } : {}),
        ...(def.trigger.onDate ? { onDate: def.trigger.onDate } : {}),
        // R02: the trigger's source too, as the count and the runtime use it.
        ...(def.trigger.source ? { source: def.trigger.source } : {}),
      },
    );
    const hit = distinct(
      found.filter((c) => matches(c.fields, def.matchMode, def.conditions, ctx.today)),
    );
    const clientIds = [
      ...new Set(
        hit
          .slice(0, Math.max(sample, 25))
          .map((c) => c.clientId)
          .filter((x): x is string => !!x),
      ),
    ];
    const clients = await tx.client.findMany({
      where: { businessId, id: { in: clientIds } },
      select: { id: true, displayName: true, email: true },
    });
    const byId = new Map(clients.map((c) => [c.id, c]));
    const checks = await this.checks(ctx, def, rule);
    if (hit.length === 0)
      checks.push({
        code: 'NO_MATCHES',
        severity: 'WARN',
        message: 'No record matches right now',
        path: null,
      });
    const threshold = def.settings.safetyThreshold ?? ctx.settings.safetyThreshold;
    if (hit.length > threshold)
      checks.push({
        code: 'HIGH_VOLUME',
        severity: 'WARN',
        message: `${hit.length} records match; a run stops at ${threshold}`,
        path: 'settings.safetyThreshold',
      });
    if (
      def.actions.some((a) => actionOf(a.type)?.contactsClient) &&
      hit
        .slice(0, 200)
        .some((c) => c.clientId && !byId.get(c.clientId)?.email && clientIds.includes(c.clientId))
    )
      checks.push({
        code: 'BAD_CONTACT_DATA',
        severity: 'WARN',
        message: 'Some matching clients have no email address; their messages will fail',
        path: null,
      });
    const templateIds = def.actions.flatMap((a) => templatesOf(a).map((t) => t.id));
    const templates = templateIds.length
      ? await tx.messageTemplate.findMany({
          where: { businessId, id: { in: templateIds } },
          select: { id: true, name: true, kind: true, status: true },
        })
      : [];
    return {
      triggerPreview: `${triggerSummary({
        event: def.trigger.event,
        timing: def.trigger.timing,
        offsetValue: def.trigger.offsetValue ?? null,
        offsetUnit: def.trigger.offsetUnit ?? null,
      })}${event ? `: ${event.example}` : ''}`,
      matchCount: hit.length,
      sample: hit.slice(0, sample).map((c) => ({
        recordKind: c.recordKind,
        recordId: c.recordId,
        label: c.label,
        client: c.clientId
          ? { id: c.clientId, name: byId.get(c.clientId)?.displayName ?? '' }
          : null,
      })),
      plannedActions: def.actions.map((a) => ({
        id: a.id,
        type: a.type,
        label: actionOf(a.type)?.label ?? a.type,
        delayMinutes: a.delayMinutes,
        summary: actionSummary(a),
      })),
      templates: templates.map((t) => ({
        id: t.id,
        name: t.name,
        kind: t.kind,
        active: t.status === 'ACTIVE',
      })),
      integrations: [],
      checks,
      canActivate: !checks.some((c) => c.severity === 'BLOCK'),
    };
  }

  // ---------- Rules ----------

  async attention(ctx: AutoCtx, rules: RuleShape[]): Promise<Map<string, boolean>> {
    const { tx, businessId } = ctx;
    const out = new Map<string, boolean>();
    const live = rules.filter((r) => r.status === 'ACTIVE' || r.status === 'PAUSED');
    const ids = new Set<string>();
    const members = new Set<string>();
    for (const r of live) {
      for (const a of (Array.isArray(r.currentVersion?.actions)
        ? r.currentVersion.actions
        : []) as { type?: string; config?: Record<string, unknown> }[])
        for (const t of templatesOf(a)) ids.add(t.id);
      if (r.ownerUserId) members.add(r.ownerUserId);
    }
    const [templates, active] = await Promise.all([
      ids.size
        ? tx.messageTemplate.findMany({
            where: { businessId, id: { in: [...ids] } },
            select: { id: true, status: true, includeInAutomations: true },
          })
        : [],
      members.size
        ? tx.membership.findMany({
            where: { businessId, userId: { in: [...members] }, status: 'ACTIVE' },
            select: { userId: true },
          })
        : [],
    ]);
    const okTemplate = new Set(
      templates.filter((t) => t.status === 'ACTIVE' && t.includeInAutomations).map((t) => t.id),
    );
    const okMember = new Set(active.map((m) => m.userId));
    for (const r of rules) {
      let bad = false;
      if (r.status === 'ACTIVE') {
        for (const a of (Array.isArray(r.currentVersion?.actions)
          ? r.currentVersion.actions
          : []) as { type?: string; config?: Record<string, unknown> }[])
          if (templatesOf(a).some((t) => !okTemplate.has(t.id))) bad = true;
        if (r.ownerUserId && !okMember.has(r.ownerUserId)) bad = true;
        if (r.expiresOn && day(r.expiresOn)! < ctx.today) bad = true;
      }
      out.set(r.id, bad);
    }
    return out;
  }

  /**
   * Automations Review Two R05: the names of the records the rules' conditions name (tags, archived
   * ones too, so a renamed tag reads as its new name; people; appointment types), by id, in this
   * firm only. "Applies To" shows them instead of ids.
   */
  private async conditionLabels(ctx: AutoCtx, rules: RuleShape[]): Promise<Map<string, string>> {
    const ids = new Set<string>();
    for (const r of rules) {
      const v = r.currentVersion;
      if (!v) continue;
      for (const c of defOf(viewOf(v)).conditions)
        for (const value of Array.isArray(c.value) ? c.value : [c.value])
          if (typeof value === 'string' && ID.test(value)) ids.add(value);
    }
    if (ids.size === 0) return new Map();
    const list = [...ids];
    const { tx, businessId } = ctx;
    const [tags, types, people] = await Promise.all([
      tx.tag.findMany({
        where: { businessId, id: { in: list } },
        select: { id: true, name: true },
      }),
      tx.appointmentType.findMany({
        where: { businessId, id: { in: list } },
        select: { id: true, name: true },
      }),
      memberNames(tx, businessId, list),
    ]);
    return new Map<string, string>([
      ...tags.map((t): [string, string] => [t.id, t.name]),
      ...types.map((t): [string, string] => [t.id, t.name]),
      ...people,
    ]);
  }

  async rows(ctx: AutoCtx, rules: RuleShape[]): Promise<AutomationRuleRow[]> {
    if (rules.length === 0) return [];
    const [attention, last] = await Promise.all([
      this.attention(ctx, rules),
      ctx.tx.automationRun.findMany({
        where: {
          businessId: ctx.businessId,
          ruleId: { in: rules.map((r) => r.id) },
          dryRun: false,
        },
        orderBy: [{ ruleId: 'asc' }, { createdAt: 'desc' }],
        distinct: ['ruleId'],
        select: { ruleId: true, status: true },
      }),
    ]);
    const lastStatus = new Map(last.map((l) => [l.ruleId, l.status]));
    const labels = await this.conditionLabels(ctx, rules);
    return rules.map((r) => {
      const v = r.currentVersion;
      const def = v ? viewOf(v) : null;
      return {
        id: r.id,
        name: r.name,
        description: r.description,
        category: r.category,
        priority: r.priority,
        status: r.status,
        owner: r.owner ? { userId: r.owner.userId, name: r.owner.user.name } : null,
        triggerSummary: def ? triggerSummary(def.trigger) : 'Not set up yet',
        appliesTo: def
          ? appliesTo(def.trigger.event, defOf(def).conditions, def.matchMode, labels)
          : 'All records',
        actionsSummary: def ? actionsSummary(def.actions) : 'None yet',
        currentVersion: v?.version ?? null,
        lastRunAt: iso(r.lastRunAt),
        lastRunStatus: lastStatus.get(r.id) ?? null,
        expiresOn: day(r.expiresOn),
        needsAttention: attention.get(r.id) ?? false,
        archived: r.archivedAt !== null,
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }

  async detail(ctx: AutoCtx, rule: RuleShape): Promise<AutomationRuleDetail> {
    const { tx, businessId } = ctx;
    const [[row], versions, byVersion, byStatus] = await Promise.all([
      this.rows(ctx, [rule]),
      tx.automationRuleVersion.findMany({
        where: { businessId, ruleId: rule.id },
        orderBy: { version: 'desc' },
      }),
      tx.automationRun.groupBy({
        by: ['ruleVersionId'],
        where: { businessId, ruleId: rule.id, dryRun: false },
        _count: { _all: true },
      }),
      tx.automationRun.groupBy({
        by: ['status'],
        where: { businessId, ruleId: rule.id, dryRun: false },
        _count: { _all: true },
      }),
    ]);
    const names = await memberNames(
      tx,
      businessId,
      versions.map((v) => v.createdByUserId),
    );
    const counts = new Map(byVersion.map((b) => [b.ruleVersionId, b._count._all]));
    const n = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    const def = rule.currentVersion ? viewOf(rule.currentVersion) : null;
    const blockers = def
      ? (
          await this.checks(ctx, defOf(def), {
            id: rule.id,
            name: rule.name,
            ownerUserId: rule.ownerUserId,
            expiresOn: rule.expiresOn,
          })
        )
          .filter((c) => c.severity === 'BLOCK')
          .map((c) => c.message)
      : ['The rule has no definition yet'];
    return {
      ...(row as AutomationRuleRow),
      definition: def,
      versions: versions.map((v) => ({
        version: v.version,
        createdBy: memberRef(names, v.createdByUserId),
        createdAt: v.createdAt.toISOString(),
        runCount: counts.get(v.id) ?? 0,
      })),
      stats: {
        runs: byStatus.reduce((s, b) => s + b._count._all, 0),
        // R06: a partly failed run counts as failed, never as succeeded.
        succeeded: n('SUCCESS'),
        failed: n('FAILED') + n('PARTIAL_SUCCESS'),
        skipped: n('SKIPPED'),
      },
      activationBlockers: blockers,
      createdAt: rule.createdAt.toISOString(),
      // Tasks A4: a task automation is the Owner's and Admins' to change.
      canEdit:
        ctx.perms.write &&
        rule.archivedAt === null &&
        (rule.category !== 'TASKS' || ctx.perms.admin),
      canActivate:
        ctx.perms.activate &&
        rule.archivedAt === null &&
        (rule.category !== 'TASKS' || ctx.perms.admin),
      etag: rule.updatedAt.toISOString(),
    };
  }

  async runRows(
    ctx: AutoCtx,
    runs: Prisma.AutomationRunGetPayload<{
      include: {
        rule: { select: { id: true; name: true } };
        ruleVersion: {
          select: {
            version: true;
            triggerEvent: true;
            timing: true;
            offsetValue: true;
            offsetUnit: true;
          };
        };
        client: { select: { id: true; displayName: true } };
        executions: { select: { status: true } };
      };
    }>[],
  ): Promise<AutomationRunRow[]> {
    return runs.map((r) => ({
      id: r.id,
      rule: { id: r.rule.id, name: r.rule.name },
      ruleVersion: r.ruleVersion.version,
      trigger: triggerSummary({
        event: r.ruleVersion.triggerEvent,
        timing: r.ruleVersion.timing,
        offsetValue: r.ruleVersion.offsetValue,
        offsetUnit: r.ruleVersion.offsetUnit,
      }),
      triggerModule: r.sourceModule,
      client: r.client ? { id: r.client.id, name: r.client.displayName } : null,
      recordKind: r.recordKind,
      recordId: r.recordId,
      status: r.status,
      dryRun: r.dryRun,
      actionCount: r.executions.length,
      actionsSucceeded: r.executions.filter((e) => e.status === 'SUCCESS').length,
      actionsFailed: r.executions.filter((e) => e.status === 'FAILED').length,
      durationMs: r.durationMs,
      startedAt: iso(r.startedAt),
      createdAt: r.createdAt.toISOString(),
    }));
  }
}

export const runInclude = {
  rule: { select: { id: true, name: true } },
  ruleVersion: {
    select: {
      version: true,
      triggerEvent: true,
      timing: true,
      offsetValue: true,
      offsetUnit: true,
    },
  },
  client: { select: { id: true, displayName: true } },
  executions: { select: { status: true } },
} satisfies Prisma.AutomationRunInclude;
