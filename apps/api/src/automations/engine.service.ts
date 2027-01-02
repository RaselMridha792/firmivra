import { createHash, randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import { wallTime, zonedDate, zonedInstant } from '../appointments/calendar.js';
import { canonicalJson } from '../esign/core/evidence.js';
import {
  type BusinessCalendar,
  businessCalendarLookbackStart,
  businessDaysLater,
} from './business-days.js';
import { AuditService } from '../audit/audit.service.js';
import { TemplateRenderService } from '../templates/template-render.service.js';
import { recordTemplateUse } from '../templates/template-use.js';
import { legacyFirmRole, requestContext, type TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { MessagesService } from '../messages/messages.service.js';
import { NotesService } from '../messages/notes.service.js';
import { OutboundMessagesService } from '../messages/outbound.service.js';
import { DocumentRequestsService } from '../storage/document-requests.service.js';
import { IntakeSendService } from '../intake-workspace/intake-send.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { LeadFollowUpsService } from '../leads/lead-follow-ups.js';
import { TaxReturnReviewService } from '../tax-returns/review.service.js';
import { ComplianceDeadlineActionsService } from '../compliance/compliance-deadline-actions.service.js';
import { EngagementsService } from '../engagements/engagements.service.js';
import {
  type AutomationOperator,
  CreateComplianceDeadlineRequest,
  CreateEngagementRequest,
} from '@firmivra/types';
import { Notifier } from '../notifications/notifier.js';
import { TaskWriteService } from '../tasks/task-write.service.js';
import { day, lockClient } from '../workspaces/common.js';
import { reassignClientTasks } from '../workspaces/tasks.service.js';
import {
  actionOf,
  PROVIDER_EVENT,
  RESOURCE_PAGES,
  RULE_CLIENT_PRIORITIES,
  RULE_CLIENT_STATUSES,
} from './catalog.js';
import { mayAct } from './automations.common.js';
import { AutomationsReadService } from './automations-read.service.js';
import { fill, matches, ON_DATE, viewOf } from './logic.js';
import { intakeValues, TEMPLATE_STEPS, templateWords } from './template-words.js';
import {
  type Candidate,
  type Timing,
  loadCandidates,
  loadRecordContext,
  missedSince,
  providerEventFilterOf,
} from './matching.js';
import { DATE_CHECKED, dateChecked, dayOver, duringPause, pausesOf } from './rule-activity.js';

type Action = {
  id: string;
  type: string;
  config: Record<string, unknown>;
  delayMinutes: number;
  /** Automations Review 3 R20, R21 (absent: plain time from the trigger). */
  delayUnit?: string;
  delayFrom?: string;
  dependsOn: string | null;
  onlyIf?: { field: string; operator: AutomationOperator; value?: unknown }[];
};
type Outcome =
  | { ok: true; kind: string | null; id: string | null; detail: string | null }
  | { ok: false; code: string; retryable: boolean; detail: string };

const DAY = 86_400_000;
/** A firm day as an occurrence key ("2026-12-01"). */
const DAY_KEY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** The occurrence a run is for, from its key ("event:record:occurrence"). */
export const occurrenceOf = (sourceEventKey: string) =>
  sourceEventKey.split(':').slice(2).join(':');
/** Why an action was skipped when the one it runs after did not succeed. */
const WAITED_ON_FAILED = 'An earlier action did not succeed';
/** Automations Review 3 R15: events about money still owed on an invoice. */
const UNPAID_INVOICE_EVENTS = new Set(['invoice.overdue', 'invoice.partially_paid']);
const short = (s: string) => s.slice(0, 280);
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** #81 (Dec 29): the code of a run skipped because it came due while its rule was paused. */
const RULE_PAUSED = 'RULE_PAUSED';
/** Automations Review 3 R11: due longer ago than three 5-minute scans is a missed run. */
const MISSED_AFTER_MS = 15 * 60_000;
type MissedPolicy = 'RUN_ONCE' | 'SKIP' | 'REPLAY_WINDOW';
type EngineSkipReason = { kind: 'DUPLICATE_WINDOW' } | { kind: 'MISSED_RUN'; due: number };

/** The same duplicate-window and missed-run gate applies to this rule and to a conflict winner. */
function engineSkipReason(input: {
  event: string;
  timing: Timing;
  candidate: Candidate;
  versionCreatedAt: Date;
  now: Date;
  timezone: string;
  calendar?: BusinessCalendar;
  hasRecentRun: boolean;
  missedPolicy: MissedPolicy;
  missedRunWindowDays: number;
}): EngineSkipReason | null {
  if (input.hasRecentRun) return { kind: 'DUPLICATE_WINDOW' };
  const due = missedSince(
    input.event,
    input.timing,
    input.candidate,
    input.timezone,
    input.calendar,
  );
  if (
    input.missedPolicy !== 'RUN_ONCE' &&
    due !== null &&
    due >= input.versionCreatedAt.getTime() &&
    due < input.now.getTime() - MISSED_AFTER_MS &&
    (input.missedPolicy === 'SKIP' || due < input.now.getTime() - input.missedRunWindowDays * DAY)
  )
    return { kind: 'MISSED_RUN', due };
  return null;
}

/** Automations Review 3 R12: the actions that set one client field, and that field in words. */
const FIELD_ACTIONS = {
  UPDATE_CLIENT_STATUS: 'status',
  ASSIGN_CLIENT: 'assigned staff',
  UPDATE_CLIENT_PRIORITY: 'priority',
} as const;
/** Config equality for conflict checks must ignore object key insertion order. */
export const sameActionConfig = (left: unknown, right: unknown): boolean =>
  canonicalJson(left) === canonicalJson(right);
const TAG_ACTIONS = ['ADD_CLIENT_TAGS', 'REMOVE_CLIENT_TAGS'];
const tagIdsOf = (config: unknown): string[] => {
  const ids = (config as { tagIds?: unknown } | null)?.tagIds;
  return Array.isArray(ids) ? ids.filter((v): v is string => typeof v === 'string') : [];
};
type ActionLike = { type: string; config: unknown };
/**
 * Automations Review 3 R12: two actions that can't both hold for one client. Either they set the
 * same field (status, assigned staff, priority) to different values, or one adds a tag the other
 * removes.
 */
export const actionsConflict = (a: ActionLike, b: ActionLike): boolean => {
  if (a.type in FIELD_ACTIONS) return a.type === b.type && !sameActionConfig(a.config, b.config);
  if (TAG_ACTIONS.includes(a.type) && TAG_ACTIONS.includes(b.type) && a.type !== b.type) {
    const other = new Set(tagIdsOf(b.config));
    return tagIdsOf(a.config).some((id) => other.has(id));
  }
  return false;
};
/**
 * When each action is set to act, counted from the trigger, by action id: plain minutes and
 * business days apart, a delay from the previous action added to that action's own. Two rules'
 * actions conflict only at the same moment: a tag added now and removed in 30 days is a sequence.
 */
export function actionMoments(
  actions: readonly Pick<Action, 'id' | 'delayMinutes' | 'delayUnit' | 'delayFrom'>[],
): Map<string, string> {
  const out = new Map<string, string>();
  let previous = { minutes: 0, businessMinutes: 0 };
  for (const a of actions) {
    const from = a.delayFrom === 'PREVIOUS_ACTION' ? previous : { minutes: 0, businessMinutes: 0 };
    const delay = a.delayMinutes || 0;
    previous =
      a.delayUnit === 'BUSINESS_DAYS'
        ? { ...from, businessMinutes: from.businessMinutes + delay }
        : { ...from, minutes: from.minutes + delay };
    out.set(a.id, `${previous.minutes}:${previous.businessMinutes}`);
  }
  return out;
}
const conflictField = (type: string): string =>
  type in FIELD_ACTIONS ? FIELD_ACTIONS[type as keyof typeof FIELD_ACTIONS] : 'tags';
const RANK: Record<string, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };
/** Higher priority first, then the older rule, then by id: the same order from every rule's scan. */
const byPrecedence = (
  a: { id: string; priority: string; createdAt: Date },
  b: { id: string; priority: string; createdAt: Date },
) =>
  (RANK[b.priority] ?? 0) - (RANK[a.priority] ?? 0) ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  a.id.localeCompare(b.id);
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** When a quiet window that holds `now` ends (in the firm's zone), or null when `now` is outside it. */
export function quietUntil(
  now: Date,
  timezone: string,
  quiet: { start: string; end: string } | null,
): Date | null {
  if (!quiet) return null;
  const date = zonedDate(timezone, now.getTime());
  // Automations Review 3 R32: the wall clock's minutes, not real minutes since midnight, which on
  // a clock-change day are an hour off (06:30 EST on Nov 1 is 390, never 450).
  const local = Math.floor(
    (wallTime(timezone, now.getTime()) - Date.parse(`${date}T00:00:00Z`)) / 60_000,
  );
  const s = minutes(quiet.start);
  const e = minutes(quiet.end);
  const inside = s < e ? local >= s && local < e : local >= s || local < e;
  if (!inside) return null;
  const endDate = s < e || local < e ? date : addDays(date, 1);
  return new Date(zonedInstant(timezone, endDate, e));
}

/** The run engine: starts runs for the matching records, runs the actions in order, keeps every action once. */
@Injectable()
export class AutomationEngine {
  private readonly logger = new Logger(AutomationEngine.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly read: AutomationsReadService,
    private readonly audit: AuditService,
    private readonly tasks: TaskWriteService,
    private readonly messages: MessagesService,
    private readonly notes: NotesService,
    private readonly notifier: Notifier,
    private readonly outbound: OutboundMessagesService,
    private readonly documentRequests: DocumentRequestsService,
    private readonly intakeSend: IntakeSendService,
    private readonly leadFollowUps: LeadFollowUpsService,
    private readonly taxReview: TaxReturnReviewService,
    private readonly deadlines: ComplianceDeadlineActionsService,
    private readonly engagements: EngagementsService,
    private readonly renderer: TemplateRenderService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Work done by the job, not a request: other modules' services (and the audit log) read the firm
   * and the person from the request context, so it is opened here, as the firm and, for an action,
   * as the person the rule acts for.
   */
  private within<T>(businessId: string, userId: string | null, fn: () => Promise<T>): Promise<T> {
    return requestContext.run(
      {
        requestId: randomUUID(),
        tenant: { businessId, role: 'OWNER', kind: 'staff' },
        ...(userId ? { auth: { userId, cognitoSub: userId, pool: 'STAFF' as const } } : {}),
      },
      fn,
    );
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  /**
   * Templates Review 3 M15: what Create task takes from the firm's templates. A checklist template
   * (a Task template of the library, active and offered to Automations) stands for a task template,
   * or gives its own lines as steps, filled as every other step's words are (`refused`: a field of
   * them has no value). `assigns`: that task template's rule names who gets the task, so the
   * client's own assignee is not put in its place. Null: the checklist template is not available
   * any more.
   */
  private async taskTemplates(
    tx: TxClient,
    businessId: string,
    cfg: Record<string, unknown>,
    use: Pick<Parameters<typeof templateWords>[2], 'actor' | 'clientId' | 'record' | 'values'>,
  ) {
    let taskTemplateId = typeof cfg.taskTemplateId === 'string' ? cfg.taskTemplateId : null;
    let steps: { label: string; required: boolean }[] | undefined;
    let used: { id: string; version: number } | undefined;
    if (typeof cfg.checklistTemplateId === 'string') {
      const t = await tx.messageTemplate.findFirst({
        where: {
          businessId,
          id: cfg.checklistTemplateId,
          kind: 'TASK',
          status: 'ACTIVE',
          includeInAutomations: true,
        },
        select: { id: true, version: true, taskTemplateId: true },
      });
      if (!t) return null;
      used = { id: t.id, version: t.version };
      if (t.taskTemplateId && !taskTemplateId) taskTemplateId = t.taskTemplateId;
      else {
        const linked = t.taskTemplateId
          ? await tx.taskTemplate.findFirst({
              where: { businessId, id: t.taskTemplateId },
              select: { checklist: true },
            })
          : null;
        let lines: { label: string; required?: boolean }[];
        if (Array.isArray(linked?.checklist)) lines = linked.checklist as typeof lines;
        else {
          const filled = await templateWords(tx, this.renderer, {
            businessId,
            ...use,
            templateId: t.id,
            kind: 'TASK',
            max: Infinity,
          });
          if (!filled.ok) return { refused: filled };
          lines = filled.body.split('\n').map((label) => ({ label }));
        }
        steps = lines
          .map((l) => ({ label: l.label.trim().slice(0, 300), required: l.required ?? false }))
          .filter((l) => l.label !== '')
          .slice(0, 50);
      }
    }
    const rule = taskTemplateId
      ? await tx.taskTemplate.findFirst({
          where: { businessId, id: taskTemplateId },
          select: { assignmentRule: true },
        })
      : null;
    return {
      refused: undefined,
      taskTemplateId,
      steps,
      used,
      assigns: !!rule && rule.assignmentRule !== 'UNASSIGNED',
    };
  }

  private system(tx: TxClient, businessId: string) {
    return this.read.ctx(
      tx,
      businessId,
      { kind: 'staff', role: 'OWNER', businessId } as TenantContext,
      'system',
    );
  }

  // ---------- Starting runs ----------

  /** Every active rule of the firm: ends the ones past their date, starts runs, runs what is due. */
  scanFirm(businessId: string, now = new Date()) {
    return this.within(businessId, null, () => this.doScanFirm(businessId, now));
  }

  private async doScanFirm(businessId: string, now: Date, runDueActions = true) {
    const totals = { started: 0, duplicates: 0, stopped: 0, expired: 0, executed: 0 };
    const rules = await this.inFirm(businessId, async (tx) => {
      const ctx = await this.system(tx, businessId);
      if (ctx.settings.pausedAt) return [];
      const list = await tx.automationRule.findMany({
        where: { businessId, status: 'ACTIVE', archivedAt: null },
        select: { id: true, expiresOn: true },
        orderBy: { id: 'asc' },
      });
      const live: string[] = [];
      for (const r of list) {
        if (r.expiresOn && day(r.expiresOn)! < ctx.today) {
          await tx.automationRule.update({
            where: { businessId_id: { businessId, id: r.id } },
            data: { status: 'PAUSED' },
          });
          await this.audit.logIn(
            tx,
            'automation_rule.expired',
            { type: 'automation_rule', id: r.id },
            { ruleId: r.id },
          );
          totals.expired += 1;
        } else live.push(r.id);
      }
      return live;
    });
    for (const id of rules) {
      const r = await this.scanRule(businessId, id, now);
      totals.started += r.started;
      totals.duplicates += r.duplicates;
      totals.stopped += r.stopped ? 1 : 0;
    }
    totals.executed += runDueActions
      ? await this.runDue(businessId, now)
      : await this.skipDue(businessId, now);
    return totals;
  }

  /** Resume after the Owner/Admin chooses how to handle actions due during the firm-wide pause. */
  resumeFirm(businessId: string, backlog: 'RUN_NOW' | 'SKIP_DUE', now = new Date()) {
    return backlog === 'RUN_NOW'
      ? this.scanFirm(businessId, now)
      : this.within(businessId, null, () => this.doScanFirm(businessId, now, false));
  }

  scanRule(businessId: string, ruleId: string, now = new Date()) {
    return this.within(businessId, null, () => this.doScanRule(businessId, ruleId, now));
  }

  private async doScanRule(businessId: string, ruleId: string, now: Date) {
    const result = { started: 0, duplicates: 0, stopped: false, skipped: 0 };
    const created = await this.inFirm(businessId, async (tx) => {
      const ctx = await this.system(tx, businessId);
      if (ctx.settings.pausedAt) return [];
      const rule = await tx.automationRule.findFirst({
        where: { businessId, id: ruleId, status: 'ACTIVE', archivedAt: null },
        include: { currentVersion: true },
      });
      const v = rule?.currentVersion;
      if (!rule || !v) return [];
      const view = viewOf(v);
      const calendar =
        v.offsetUnit === 'BUSINESS_DAY'
          ? await this.read.businessCalendar(
              tx,
              businessId,
              ctx.timezone,
              businessCalendarLookbackStart(now, ctx.timezone),
            )
          : undefined;
      const timing = { timing: v.timing, offsetValue: v.offsetValue, offsetUnit: v.offsetUnit };
      // #81 (Dec 29): a date rule acts on who matches on its day. Once a scan has looked at the
      // day, nothing more is found after it; when none did (the scheduler was down), one later
      // scan catches up.
      const dayEnd = dayOver(view.trigger.onDate, ctx.today, ctx.timezone);
      if (dayEnd !== null && (await dateChecked(tx, businessId, ruleId, v.id))) return [];
      const matchDay = dayEnd !== null ? view.trigger.onDate! : ctx.today;
      // #81 (Dec 29): what happened while the rule was paused is never acted on after it.
      const pauses = await pausesOf(tx, businessId, [ruleId]);
      // A page whose matching occurrences all have runs already ends the newest-first read.
      const handledPage = async (page: Candidate[]): Promise<boolean> => {
        const pageKeys = [
          ...new Set(
            page
              .filter((c) =>
                matches(
                  c.fields,
                  v.matchMode,
                  view.conditions.map((condition) => ({
                    ...condition,
                    value: condition.value ?? undefined,
                  })),
                  matchDay,
                ),
              )
              .map((c) => `${v.triggerEvent}:${c.recordId}:${c.occurrence}`),
          ),
        ];
        if (pageKeys.length === 0) return false;
        const existingKeys = new Set(
          (
            await tx.automationRun.findMany({
              where: { businessId, ruleId, dryRun: false, sourceEventKey: { in: pageKeys } },
              select: { sourceEventKey: true },
            })
          ).map((run) => run.sourceEventKey),
        );
        return pageKeys.every((key) => existingKeys.has(key));
      };
      const providerFilter =
        v.triggerEvent === PROVIDER_EVENT
          ? providerEventFilterOf(
              view.conditions.map((condition) => ({
                ...condition,
                value: condition.value ?? undefined,
              })),
              v.matchMode,
            )
          : undefined;
      const found = await loadCandidates(tx, v.triggerEvent, timing, {
        businessId,
        now,
        today: ctx.today,
        timezone: ctx.timezone,
        since: v.createdAt,
        ...(calendar ? { calendar } : {}),
        ...(view.trigger.source ? { source: view.trigger.source } : {}),
        ...(view.trigger.onDate ? { onDate: view.trigger.onDate } : {}),
        stopAuditPageIfHandled: handledPage,
        // Automations Review 3 R03: provider events are read newest first within a hard cap;
        // positive Connection and Event type conditions narrow the read itself.
        ...(v.triggerEvent === PROVIDER_EVENT ? { stopProviderPageIfHandled: handledPage } : {}),
        ...(providerFilter ? { providerEventFilter: providerFilter } : {}),
      });
      const hit = found.filter(
        (c) =>
          !duringPause(pauses.get(ruleId), v.triggerEvent, timing, c, ctx.timezone, calendar) &&
          matches(
            c.fields,
            v.matchMode,
            view.conditions.map((c2) => ({ ...c2, value: c2.value ?? undefined })),
            matchDay,
          ),
      );
      if (hit.length === 0 && !view.trigger.onDate) return [];
      const threshold = view.settings.safetyThreshold ?? ctx.settings.safetyThreshold;
      // A rule that would act on more records than its threshold does nothing and says so.
      const keys = hit.map((c) => `${v.triggerEvent}:${c.recordId}:${c.occurrence}`);
      const existing = new Set(
        (
          await tx.automationRun.findMany({
            where: { businessId, ruleId, dryRun: false, sourceEventKey: { in: keys } },
            select: { sourceEventKey: true },
          })
        ).map((e) => e.sourceEventKey),
      );
      const fresh = hit.filter(
        (c) => !existing.has(`${v.triggerEvent}:${c.recordId}:${c.occurrence}`),
      );
      result.duplicates += hit.length - fresh.length;
      if (fresh.length > threshold) {
        result.stopped = true;
        await this.audit.logIn(
          tx,
          'automation_rule.safety_stop',
          { type: 'automation_rule', id: ruleId },
          { ruleId, matching: fresh.length, threshold },
        );
        return [];
      }
      // Not after a safety stop: that scan acted on nobody.
      if (
        view.trigger.onDate &&
        view.trigger.onDate <= ctx.today &&
        view.trigger.onDate >= zonedDate(ctx.timezone, v.createdAt.getTime()) &&
        !(await dateChecked(tx, businessId, ruleId, v.id))
      )
        await this.audit.logIn(
          tx,
          DATE_CHECKED,
          { type: 'automation_rule', id: ruleId },
          { ruleId, versionId: v.id, day: view.trigger.onDate, matching: fresh.length },
        );
      if (fresh.length === 0) return [];
      const window = view.settings.preventDuplicatesDays;
      const recent = window
        ? new Set(
            (
              await tx.automationRun.findMany({
                where: {
                  businessId,
                  ruleId,
                  dryRun: false,
                  // A skip (below) is not a run that acted: it never extends the window.
                  status: { not: 'SKIPPED' },
                  recordId: { in: fresh.map((c) => c.recordId) },
                  createdAt: { gte: new Date(now.getTime() - window * DAY) },
                },
                select: { recordId: true },
              })
            ).map((r) => r.recordId),
          )
        : new Set<string | null>();
      // Automations Review 3 R11: what to do with an occurrence that came due while the scheduler
      // wasn't running (the rule's own choice, else the firm's).
      const missed = {
        policy: view.settings.missedRunPolicy ?? ctx.settings.missedRunPolicy,
        days: view.settings.missedRunWindowDays ?? ctx.settings.missedRunWindowDays,
      };
      // Automations Review 3 R12: other live rules on the same event and timing that set the same
      // client field to something else (Conflicting rules, in Automation Settings).
      const rivals = await this.rivalsOf(tx, businessId, rule.id, v, view.actions, {
        policy: missed.policy,
        days: missed.days,
      });
      const moments = actionMoments(view.actions as Action[]);
      const rivalIds = [...new Set(rivals.map((r) => r.id))];
      const rivalKeys = [
        ...new Set(fresh.map((c) => `${v.triggerEvent}:${c.recordId}:${c.occurrence}`)),
      ];
      const rivalOccurrenceRuns = rivalIds.length
        ? new Map(
            (
              await tx.automationRun.findMany({
                where: {
                  businessId,
                  ruleId: { in: rivalIds },
                  dryRun: false,
                  sourceEventKey: { in: rivalKeys },
                },
                select: { ruleId: true, sourceEventKey: true, status: true, errorCode: true },
              })
            ).map((run) => [`${run.ruleId}:${run.sourceEventKey}`, run]),
          )
        : new Map();
      const maxRivalWindow = Math.max(0, ...rivals.map((r) => r.preventDuplicatesDays));
      const recentRivalRuns =
        rivalIds.length && maxRivalWindow > 0
          ? await tx.automationRun.findMany({
              where: {
                businessId,
                ruleId: { in: rivalIds },
                dryRun: false,
                status: { not: 'SKIPPED' },
                recordId: { in: [...new Set(fresh.map((c) => c.recordId))] },
                createdAt: { gte: new Date(now.getTime() - maxRivalWindow * DAY) },
              },
              select: { ruleId: true, recordId: true, createdAt: true },
            })
          : [];
      const when = (at: number) =>
        new Intl.DateTimeFormat('en-US', {
          timeZone: ctx.timezone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(at));
      const ids: string[] = [];
      for (const c of fresh) {
        const skip = engineSkipReason({
          event: v.triggerEvent,
          timing,
          candidate: c,
          versionCreatedAt: v.createdAt,
          now,
          timezone: ctx.timezone,
          calendar,
          hasRecentRun: recent.has(c.recordId),
          missedPolicy: missed.policy,
          missedRunWindowDays: missed.days,
        });
        if (skip?.kind === 'DUPLICATE_WINDOW') {
          result.duplicates += 1;
          // Automations Review Two R01: a skip is shown, never silent: a Skipped run for this
          // occurrence (its key keeps it to one), saying why.
          await this.skippedRun(tx, businessId, rule.id, v, c, now, window);
          continue;
        }
        // #81: found after the day was over, and changed since: whether it matched on the day is
        // no longer known, so it is not acted on.
        if (dayEnd !== null && c.changedAt && c.changedAt.getTime() >= dayEnd) {
          result.skipped += 1;
          await this.skipWith(
            tx,
            businessId,
            rule.id,
            v,
            c,
            now,
            'MISSED_RUN',
            `This client changed after ${matchDay}, and automations were not running on that day, so it is not known whether they matched then.`,
          );
          continue;
        }
        // Missed: it came due while this version was live, and more than three scans ago (the
        // first moment a running scheduler would have found it, never a record that only now
        // became due: missedSince).
        if (skip?.kind === 'MISSED_RUN') {
          result.skipped += 1;
          await this.skipWith(
            tx,
            businessId,
            rule.id,
            v,
            c,
            now,
            'MISSED_RUN',
            missed.policy === 'SKIP'
              ? `This came due on ${when(skip.due)} while automations were not running, and Missed runs is set to Skip.`
              : `This came due on ${when(skip.due)}, more than ${missed.days} day${missed.days === 1 ? '' : 's'} before automations ran again, outside the Missed runs replay window.`,
          );
          continue;
        }
        const applicableActions = view.actions.filter((action) =>
          matches(
            c.fields,
            'ALL',
            (action.onlyIf ?? []).map((condition) => ({
              ...condition,
              value: condition.value ?? undefined,
            })),
            ctx.today,
          ),
        );
        const clash = rivals.filter((r) => {
          const matchesRule =
            matches(
              c.fields,
              r.matchMode,
              r.conditions.map((c2) => ({ ...c2, value: c2.value ?? undefined })),
              ctx.today,
            ) &&
            matches(
              c.fields,
              'ALL',
              r.actionConditions.map((c2) => ({ ...c2, value: c2.value ?? undefined })),
              ctx.today,
            ) &&
            applicableActions.some(
              (action) => moments.get(action.id) === r.moment && actionsConflict(action, r),
            );
          if (!matchesRule) return false;
          if (duringPause(r.pauses, v.triggerEvent, timing, c, ctx.timezone, calendar))
            return false;

          const sourceEventKey = `${v.triggerEvent}:${c.recordId}:${c.occurrence}`;
          const previous = rivalOccurrenceRuns.get(`${r.id}:${sourceEventKey}`);
          const previousDidNotRun =
            previous?.status === 'SKIPPED' &&
            ['DUPLICATE_WINDOW', 'MISSED_RUN', 'RULE_CONFLICT', RULE_PAUSED].includes(
              previous.errorCode ?? '',
            );
          // A prior RULE_CONFLICT skip still proves a clash under Skip both: its rival must also
          // skip. Under precedence policies, only a rule that actually ran wins over its rival.
          if (previous) {
            if (
              ctx.settings.conflictPolicy === 'SKIP_BOTH' &&
              previous.status === 'SKIPPED' &&
              previous.errorCode === 'RULE_CONFLICT'
            )
              return true;
            return !previousDidNotRun;
          }

          const hasRecentRun = recentRivalRuns.some(
            (run) =>
              run.ruleId === r.id &&
              run.recordId === c.recordId &&
              run.createdAt.getTime() >= now.getTime() - r.preventDuplicatesDays * DAY,
          );
          return (
            engineSkipReason({
              event: v.triggerEvent,
              timing,
              candidate: c,
              versionCreatedAt: r.versionCreatedAt,
              now,
              timezone: ctx.timezone,
              calendar,
              hasRecentRun,
              missedPolicy: r.missedPolicy,
              missedRunWindowDays: r.missedRunWindowDays,
            }) === null
          );
        });
        if (clash.length > 0) {
          const self = {
            id: rule.id,
            name: rule.name,
            priority: rule.priority,
            createdAt: rule.createdAt,
          };
          const first = [self, ...clash].sort(byPrecedence)[0]!;
          const skipBoth = ctx.settings.conflictPolicy === 'SKIP_BOTH';
          if (skipBoth || first.id !== rule.id) {
            result.skipped += 1;
            const other = clash.find((r) => r.id === first.id) ?? clash[0]!;
            await this.skipWith(
              tx,
              businessId,
              rule.id,
              v,
              c,
              now,
              'RULE_CONFLICT',
              skipBoth
                ? `The rule “${other.name}” also changes this client’s ${other.field} for this event, so neither acted (Conflicting rules: Skip both).`
                : `The rule “${other.name}” also changes this client’s ${other.field} for this event and goes first (higher priority, or older at the same priority).`,
            );
            continue;
          }
        }
        ids.push(
          await this.createRun(
            tx,
            businessId,
            rule.id,
            v.id,
            v.triggerModule,
            v.triggerEvent,
            c,
            view.actions,
            now,
          ),
        );
        // R02: the same record's next occurrence in this scan is inside the window too.
        if (window) recent.add(c.recordId);
        result.started += 1;
      }
      if (ids.length) {
        await tx.automationRule.update({
          where: { businessId_id: { businessId, id: ruleId } },
          data: { lastRunAt: now, updatedAt: rule.updatedAt },
        });
      }
      return ids;
    });
    for (const runId of created) await this.advance(businessId, runId, now);
    return result;
  }

  /**
   * Automations Review 3 R12: the other live rules on this event and timing whose actions set one
   * of the client fields this rule sets, to a different value, or add a tag this rule removes (or
   * remove one it adds), at the same moment (actionMoments).
   */
  private async rivalsOf(
    tx: TxClient,
    businessId: string,
    ruleId: string,
    v: {
      triggerEvent: string;
      timing: string;
      offsetValue: number | null;
      offsetUnit: string | null;
    },
    actions: Action[],
    missedDefaults: { policy: MissedPolicy; days: number },
  ) {
    const mine = actions.filter((a) => a.type in FIELD_ACTIONS || TAG_ACTIONS.includes(a.type));
    if (mine.length === 0) return [];
    const moments = actionMoments(actions);
    const others = await tx.automationRule.findMany({
      where: {
        businessId,
        id: { not: ruleId },
        status: 'ACTIVE',
        archivedAt: null,
        currentVersion: { is: { triggerEvent: v.triggerEvent } },
      },
      include: { currentVersion: true },
    });
    const pauses = await pausesOf(
      tx,
      businessId,
      others.map((o) => o.id),
    );
    return others.flatMap((o) => {
      const ov = o.currentVersion;
      if (
        !ov ||
        ov.timing !== v.timing ||
        ov.offsetValue !== v.offsetValue ||
        ov.offsetUnit !== v.offsetUnit
      )
        return [];
      const view = viewOf(ov);
      const theirs = actionMoments(view.actions as Action[]);
      return view.actions.flatMap((action) => {
        const moment = theirs.get(action.id);
        if (!mine.some((m) => moments.get(m.id) === moment && actionsConflict(m, action)))
          return [];
        return [
          {
            moment,
            id: o.id,
            name: o.name,
            priority: o.priority,
            createdAt: o.createdAt,
            type: action.type,
            config: action.config,
            actionConditions: action.onlyIf ?? [],
            field: conflictField(action.type),
            matchMode: ov.matchMode,
            conditions: view.conditions,
            versionCreatedAt: ov.createdAt,
            pauses: pauses.get(o.id),
            preventDuplicatesDays: view.settings.preventDuplicatesDays,
            missedPolicy: view.settings.missedRunPolicy ?? missedDefaults.policy,
            missedRunWindowDays: view.settings.missedRunWindowDays ?? missedDefaults.days,
          },
        ];
      });
    });
  }

  /**
   * #81 (Dec 29): a paused rule is resumed. Everything it would act on at this moment came due
   * before it, so each is kept as a Skipped run that says why, and the rule acts only on what
   * comes after. A date rule resumed on its own day still acts on that day. In the caller's
   * transaction, before the rule is active again.
   */
  async skipBacklog(tx: TxClient, businessId: string, ruleId: string, now: Date): Promise<number> {
    const ctx = await this.system(tx, businessId);
    const rule = await tx.automationRule.findFirst({
      where: { businessId, id: ruleId },
      select: { currentVersion: true },
    });
    const v = rule?.currentVersion;
    if (!v || v.triggerEvent === ON_DATE) return 0;
    const view = viewOf(v);
    const calendar =
      v.offsetUnit === 'BUSINESS_DAY'
        ? await this.read.businessCalendar(
            tx,
            businessId,
            ctx.timezone,
            businessCalendarLookbackStart(now, ctx.timezone),
          )
        : undefined;
    const found = await loadCandidates(
      tx,
      v.triggerEvent,
      { timing: v.timing, offsetValue: v.offsetValue, offsetUnit: v.offsetUnit },
      {
        businessId,
        now,
        today: ctx.today,
        timezone: ctx.timezone,
        since: v.createdAt,
        ...(calendar ? { calendar } : {}),
        ...(view.trigger.source ? { source: view.trigger.source } : {}),
      },
    );
    const conditions = view.conditions.map((c) => ({ ...c, value: c.value ?? undefined }));
    const { count } = await tx.automationRun.createMany({
      data: found
        .filter((c) => matches(c.fields, v.matchMode, conditions, ctx.today))
        .map((c) => ({
          businessId,
          ruleId,
          ruleVersionId: v.id,
          sourceModule: v.triggerModule,
          sourceEventKey: `${v.triggerEvent}:${c.recordId}:${c.occurrence}`,
          clientId: c.clientId,
          recordKind: c.recordKind,
          recordId: c.recordId,
          correlationId: randomUUID(),
          status: 'SKIPPED' as const,
          finishedAt: now,
          errorCode: RULE_PAUSED,
          message: 'This came due before the rule was resumed, so the rule did not act on it.',
        })),
      // What it already ran for keeps its run.
      skipDuplicates: true,
    });
    return count;
  }

  /** Automations Review 3 R11, R12: a Skipped run for this occurrence, saying why. */
  private async skipWith(
    tx: TxClient,
    businessId: string,
    ruleId: string,
    v: {
      id: string;
      triggerModule: Prisma.AutomationRunUncheckedCreateInput['sourceModule'];
      triggerEvent: string;
    },
    c: Candidate,
    now: Date,
    code: 'MISSED_RUN' | 'RULE_CONFLICT',
    message: string,
  ): Promise<void> {
    await tx.automationRun.create({
      data: {
        businessId,
        ruleId,
        ruleVersionId: v.id,
        sourceModule: v.triggerModule,
        sourceEventKey: `${v.triggerEvent}:${c.recordId}:${c.occurrence}`,
        clientId: c.clientId,
        recordKind: c.recordKind,
        recordId: c.recordId,
        correlationId: randomUUID(),
        status: 'SKIPPED',
        finishedAt: now,
        errorCode: code,
        message,
      },
    });
  }

  /** R01: a run that did not act because the record had one inside the duplicate window. */
  private async skippedRun(
    tx: TxClient,
    businessId: string,
    ruleId: string,
    v: {
      id: string;
      triggerModule: Prisma.AutomationRunUncheckedCreateInput['sourceModule'];
      triggerEvent: string;
    },
    c: Candidate,
    now: Date,
    window: number,
  ): Promise<void> {
    await tx.automationRun.create({
      data: {
        businessId,
        ruleId,
        ruleVersionId: v.id,
        sourceModule: v.triggerModule,
        sourceEventKey: `${v.triggerEvent}:${c.recordId}:${c.occurrence}`,
        clientId: c.clientId,
        recordKind: c.recordKind,
        recordId: c.recordId,
        correlationId: randomUUID(),
        status: 'SKIPPED',
        finishedAt: now,
        errorCode: 'DUPLICATE_WINDOW',
        message: `This record already had a run of this rule in the last ${window} day${window === 1 ? '' : 's'} (Prevent duplicates, in the rule's Settings).`,
      },
    });
  }

  private async createRun(
    tx: TxClient,
    businessId: string,
    ruleId: string,
    versionId: string,
    module: Prisma.AutomationRunUncheckedCreateInput['sourceModule'],
    event: string,
    c: Candidate,
    actions: Action[],
    now: Date,
  ): Promise<string> {
    const run = await tx.automationRun.create({
      data: {
        businessId,
        ruleId,
        ruleVersionId: versionId,
        sourceModule: module,
        sourceEventKey: `${event}:${c.recordId}:${c.occurrence}`,
        clientId: c.clientId,
        recordKind: c.recordKind,
        recordId: c.recordId,
        correlationId: randomUUID(),
      },
      select: { id: true },
    });
    for (const [i, a] of actions.entries()) {
      await tx.automationActionExecution.create({
        data: {
          businessId,
          runId: run.id,
          actionKey: a.id,
          position: i,
          actionType: a.type,
          idempotencyKey: createHash('sha1')
            .update(`${ruleId}|${c.recordId}|${c.occurrence}|${a.id}`)
            .digest('hex'),
          scheduledFor:
            // R20, R21: a delay in business days, or one from the previous action, is worked
            // out when its turn comes (advance); plain time from the trigger is set now.
            a.delayUnit === 'BUSINESS_DAYS' || a.delayFrom === 'PREVIOUS_ACTION'
              ? null
              : a.delayMinutes > 0
                ? new Date(now.getTime() + a.delayMinutes * 60_000)
                : null,
        },
      });
    }
    return run.id;
  }

  // ---------- Running actions ----------

  /** Runs what can run now, in order, then keeps the run's status in step. */
  async advance(businessId: string, runId: string, now = new Date()): Promise<void> {
    const plan = await this.inFirm(businessId, async (tx) => {
      const run = await tx.automationRun.findFirst({
        where: { businessId, id: runId },
        include: {
          ruleVersion: true,
          rule: { select: { ownerUserId: true } },
          executions: { orderBy: { position: 'asc' } },
        },
      });
      if (!run) return null;
      const ctx = await this.system(tx, businessId);
      const view = viewOf(run.ruleVersion);
      return {
        run,
        actions: view.actions as Action[],
        quiet: view.settings.quietHours ?? ctx.settings.quietHours,
        timezone: ctx.timezone,
        today: ctx.today,
      };
    });
    if (!plan) return;
    const { run } = plan;
    const state = new Map(run.executions.map((e) => [e.actionKey, e.status as string]));
    // R21: when each action finished, for a delay that counts from the previous action.
    const doneAt = new Map(run.executions.map((e) => [e.position, e.finishedAt]));
    let calendar: BusinessCalendar | null = null;
    for (const e of run.executions) {
      if (e.status !== 'PENDING') continue;
      const action = plan.actions.find((a) => a.id === e.actionKey);
      if (!action) continue;
      if (e.scheduledFor && e.scheduledFor > now) continue;
      // Automations Review 3 R20, R21: its moment, once (a set time is never worked out again).
      if (
        !e.scheduledFor &&
        (action.delayUnit === 'BUSINESS_DAYS' || action.delayFrom === 'PREVIOUS_ACTION')
      ) {
        let base: Date = run.createdAt;
        if (action.delayFrom === 'PREVIOUS_ACTION' && e.position > 0) {
          const previous = doneAt.get(e.position - 1);
          // The previous action hasn't finished: wait for it.
          if (!previous) continue;
          base = previous;
        }
        if (action.delayUnit === 'BUSINESS_DAYS') calendar ??= await this.calendarOf(businessId);
        const due =
          action.delayUnit === 'BUSINESS_DAYS'
            ? businessDaysLater(base, Math.round(action.delayMinutes / 1_440), calendar!)
            : new Date(base.getTime() + action.delayMinutes * 60_000);
        if (due > now) {
          await this.inFirm(businessId, (tx) =>
            tx.automationActionExecution.update({
              where: { id: e.id },
              data: { scheduledFor: due },
            }),
          );
          continue;
        }
      }
      if (action.dependsOn) {
        const dep = state.get(action.dependsOn);
        if (dep === 'PENDING' || dep === 'RUNNING') continue;
        if (dep !== 'SUCCESS') {
          await this.finish(
            businessId,
            e.id,
            {
              ok: false,
              code: 'DEPENDENCY_FAILED',
              retryable: false,
              detail: WAITED_ON_FAILED,
            },
            'SKIPPED',
          );
          state.set(e.actionKey, 'SKIPPED');
          doneAt.set(e.position, new Date());
          continue;
        }
      }
      // AU-F26 Conditional branch: the action's own conditions, on the record as it is now.
      if (
        action.onlyIf?.length &&
        !(await this.stillHolds(businessId, run, action.onlyIf, plan.today, plan.timezone))
      ) {
        await this.finish(
          businessId,
          e.id,
          {
            ok: false,
            code: 'CONDITION_NOT_MET',
            retryable: false,
            detail: 'Its condition was not met, so it was skipped',
          },
          'SKIPPED',
        );
        state.set(e.actionKey, 'SKIPPED');
        doneAt.set(e.position, new Date());
        continue;
      }
      // Automations Review 3 R15: a message about an unpaid invoice stops once it is paid in full
      // or canceled (a delayed reminder never chases money that is no longer owed).
      const outdated =
        actionOf(action.type)?.contactsClient &&
        run.recordId &&
        UNPAID_INVOICE_EVENTS.has(run.sourceEventKey.split(':')[0] ?? '')
          ? await this.invoiceReminderOutdated(businessId, run.recordId, run.sourceEventKey)
          : null;
      if (outdated) {
        await this.finish(
          businessId,
          e.id,
          outdated === 'SETTLED'
            ? {
                ok: false,
                code: 'INVOICE_SETTLED',
                retryable: false,
                detail: 'The invoice was paid or canceled, so this reminder stopped',
              }
            : {
                ok: false,
                code: 'INVOICE_DUE_DATE_CHANGED',
                retryable: false,
                detail: 'The invoice’s due date was changed, so this reminder stopped',
              },
          'SKIPPED',
        );
        state.set(e.actionKey, 'SKIPPED');
        doneAt.set(e.position, new Date());
        continue;
      }
      // Automations Review 3 R14: a reminder for an appointment that was canceled or moved stops
      // (the new time is a new occurrence, so the scan starts its own run for it).
      if (
        actionOf(action.type)?.contactsClient &&
        run.recordId &&
        run.sourceEventKey.startsWith('appointment.upcoming:') &&
        !(await this.appointmentStillAt(
          businessId,
          run.recordId,
          run.sourceEventKey.split(':').slice(2).join(':'),
        ))
      ) {
        await this.finish(
          businessId,
          e.id,
          {
            ok: false,
            code: 'APPOINTMENT_CHANGED',
            retryable: false,
            detail: 'The appointment was canceled or moved, so this reminder stopped',
          },
          'SKIPPED',
        );
        state.set(e.actionKey, 'SKIPPED');
        doneAt.set(e.position, new Date());
        continue;
      }
      if (actionOf(action.type)?.contactsClient) {
        const until = quietUntil(now, plan.timezone, plan.quiet);
        if (until) {
          await this.inFirm(businessId, (tx) =>
            tx.automationActionExecution.update({
              where: { id: e.id },
              data: { scheduledFor: until },
            }),
          );
          continue;
        }
      }
      const claimed = await this.inFirm(businessId, (tx) =>
        tx.automationActionExecution.updateMany({
          where: { id: e.id, status: 'PENDING' },
          data: { status: 'RUNNING', startedAt: now, attempts: { increment: 1 } },
        }),
      );
      if (claimed.count === 0) continue;
      const outcome = await this.execute(businessId, run, action, plan.today);
      await this.finish(businessId, e.id, outcome);
      state.set(e.actionKey, outcome.ok ? 'SUCCESS' : 'FAILED');
      doneAt.set(e.position, new Date());
    }
    await this.rollup(businessId, runId, now);
  }

  /**
   * Automations Review 3 R20: the firm's business days: its zone, its main office's hours (else
   * Monday to Friday 9:00 to 17:00) and the firm-wide closed time on its calendar.
   */
  private calendarOf(businessId: string): Promise<BusinessCalendar> {
    return this.inFirm(businessId, async (tx) => {
      const ctx = await this.system(tx, businessId);
      const now = new Date();
      return this.read.businessCalendar(
        tx,
        businessId,
        ctx.timezone,
        businessCalendarLookbackStart(now, ctx.timezone),
      );
    });
  }

  private async finish(businessId: string, executionId: string, outcome: Outcome, as?: 'SKIPPED') {
    const now = new Date();
    await this.inFirm(businessId, (tx) =>
      tx.automationActionExecution.update({
        where: { id: executionId },
        data: outcome.ok
          ? {
              status: 'SUCCESS',
              finishedAt: now,
              resultKind: outcome.kind,
              resultId: outcome.id,
              detail: outcome.detail,
              errorCode: null,
            }
          : as === 'SKIPPED'
            ? { status: 'SKIPPED', finishedAt: now, detail: outcome.detail, errorCode: null }
            : {
                status: 'FAILED',
                finishedAt: now,
                errorCode: outcome.code,
                retryable: outcome.retryable,
                detail: outcome.detail,
              },
      }),
    );
  }

  /** The run's status from its actions. */
  async rollup(businessId: string, runId: string, now = new Date()): Promise<void> {
    await this.inFirm(businessId, async (tx) => {
      const run = await tx.automationRun.findFirst({
        where: { businessId, id: runId },
        include: { executions: true },
      });
      if (!run) return;
      const ex = run.executions;
      const count = (s: string) => ex.filter((e) => e.status === s).length;
      const open = count('PENDING') + count('RUNNING');
      const started =
        ex
          .map((e) => e.startedAt)
          .filter((d): d is Date => d !== null)
          .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
      let status: Prisma.AutomationRunUncheckedUpdateInput['status'];
      if (open > 0) status = started || run.startedAt ? 'RUNNING' : 'PENDING';
      else if (count('FAILED') > 0) status = count('SUCCESS') > 0 ? 'PARTIAL_SUCCESS' : 'FAILED';
      else status = count('SUCCESS') > 0 ? 'SUCCESS' : 'SKIPPED';
      const final = !open;
      const failed = ex.find((e) => e.status === 'FAILED');
      const startedAt = run.startedAt ?? started ?? (final && status !== 'SKIPPED' ? now : null);
      await tx.automationRun.update({
        where: { id: runId },
        data: {
          status,
          startedAt,
          finishedAt: final ? (run.finishedAt ?? now) : null,
          durationMs: final && startedAt ? Math.max(0, now.getTime() - startedAt.getTime()) : null,
          errorCode:
            status === 'FAILED' || status === 'PARTIAL_SUCCESS'
              ? (failed?.errorCode ?? 'ACTION_ERROR')
              : status === 'SKIPPED'
                ? (ex.find((e) => e.detail)?.errorCode ?? 'SKIPPED')
                : null,
          message:
            status === 'FAILED' || status === 'PARTIAL_SUCCESS'
              ? short(failed?.detail ?? 'An action failed')
              : status === 'SKIPPED'
                ? 'No action ran'
                : null,
        },
      });
    });
  }

  private async execute(
    businessId: string,
    run: Prisma.AutomationRunGetPayload<{ include: { rule: { select: { ownerUserId: true } } } }>,
    action: Action,
    today: string,
  ): Promise<Outcome> {
    const info = actionOf(action.type);
    if (!info)
      return {
        ok: false,
        code: 'UNKNOWN_ACTION',
        retryable: false,
        detail: 'This action type is no longer offered',
      };
    try {
      const prepared = await this.inFirm(businessId, async (tx) => {
        const member = await this.read.actingMember(tx, businessId, run.rule.ownerUserId);
        if (!member) return { error: 'OWNER_UNAVAILABLE' as const };
        if (!mayAct(member.role, info.module)) return { error: 'NOT_PERMITTED' as const };
        const ctx = run.clientId ? await loadRecordContext(tx, businessId, run.clientId) : null;
        // AU-F18 to F20: only an action that needs no client (Notify staff) runs without one.
        if (info.needsClient && (!run.clientId || !ctx)) return { error: 'NO_CLIENT' as const };
        // An action on the event's own record runs only on that kind of record.
        if (info.recordKind && (run.recordKind !== info.recordKind || !run.recordId))
          return { error: 'WRONG_RECORD' as const };
        const found = run.recordId ? await this.labelOf(tx, businessId, run, today) : '';
        const firm = await tx.business.findFirst({
          where: { id: businessId },
          select: { name: true },
        });
        const client = run.clientId
          ? await tx.client.findFirst({
              where: { businessId, id: run.clientId },
              select: { email: true, archivedAt: true, assignedUserId: true },
            })
          : null;
        return {
          member,
          values: {
            'client.name': ctx?.clientName ?? '',
            'client.firstName': ctx?.clientFirstName ?? '',
            'firm.name': firm?.name ?? '',
            'record.label': found,
            'date.today': today,
            ...(run.recordKind === 'invoice' && run.recordId
              ? await this.invoiceValues(tx, businessId, run.recordId)
              : {}),
          } as Record<string, string>,
          client,
        };
      });
      if (prepared.error) {
        const detail = {
          OWNER_UNAVAILABLE: 'The rule’s owner is no longer an active member',
          NOT_PERMITTED: 'The owner may not do this in the module',
          NO_CLIENT: 'The record has no client to act for',
          WRONG_RECORD: 'This action works on another kind of record',
        }[prepared.error];
        return { ok: false, code: prepared.error, retryable: false, detail };
      }
      const { member, values, client } = prepared;
      if (!member || !values)
        return {
          ok: false,
          code: 'ACTION_ERROR',
          retryable: true,
          detail: 'The action could not start',
        };
      const actor = { userId: member.userId, role: legacyFirmRole(member.role) };
      const cfg = action.config;
      const text = (k: string) =>
        typeof cfg[k] === 'string' ? fill(cfg[k] as string, values) : undefined;
      // Templates Review 3 M15: the approved template's words for this client, or null with none.
      const words = (
        max: number,
        kind: 'PORTAL_MESSAGE' | 'EMAIL' | 'SMS' | 'DOCUMENT_REQUEST' | undefined,
        own: { subject?: string | undefined; body?: string | undefined } = {},
        given: Record<string, string> = {},
      ) => {
        const templateId = cfg.templateId;
        if (typeof templateId !== 'string') return Promise.resolve(null);
        return this.inFirm(businessId, (tx) =>
          templateWords(tx, this.renderer, {
            businessId,
            actor,
            clientId: run.clientId as string,
            record: { kind: run.recordKind ?? '', id: run.recordId },
            templateId,
            ...(kind ? { kind } : {}),
            values,
            given,
            own,
            max,
          }),
        );
      };
      // Written after the action is done (a message is already sent), so a failure here is logged and
      // never fails the step: a retry would send the client the same thing twice.
      const recordUse = (
        used: { id: string; version: number } | undefined,
        entityType: string,
        entityId: string,
      ) =>
        used
          ? this.inFirm(businessId, (tx) =>
              recordTemplateUse(
                tx,
                {
                  businessId,
                  templateId: used.id,
                  version: used.version,
                  purpose: 'AUTOMATION',
                  entityType,
                  entityId,
                  usedByUserId: actor.userId,
                },
                this.audit,
              ),
            ).catch((e: unknown) =>
              this.logger.warn(
                `run ${run.id}: template use not recorded (${e instanceof Error ? e.name : 'unknown'})`,
              ),
            )
          : Promise.resolve();
      return await this.within(businessId, member.userId, async (): Promise<Outcome> => {
        switch (action.type) {
          case 'CREATE_TASK': {
            const dueIn = typeof cfg.dueInDays === 'number' ? cfg.dueInDays : null;
            const checklist = await this.inFirm(businessId, (tx) =>
              this.taskTemplates(tx, businessId, cfg, {
                actor,
                clientId: run.clientId as string,
                record: { kind: run.recordKind ?? '', id: run.recordId },
                values,
              }),
            );
            if (!checklist)
              return {
                ok: false,
                code: 'TEMPLATE_UNAVAILABLE',
                retryable: false,
                detail: 'The checklist template is not active or no longer included in automations',
              };
            if (checklist.refused) return checklist.refused;
            const created = await this.tasks.create(businessId, actor, {
              clientId: run.clientId as string,
              title: (text('title') ?? 'Task').slice(0, 200),
              ...(text('details') ? { details: (text('details') as string).slice(0, 2_000) } : {}),
              ...(typeof cfg.priority === 'string'
                ? { priority: cfg.priority as 'LOW' | 'MEDIUM' | 'HIGH' }
                : {}),
              ...(dueIn !== null ? { dueOn: addDays(today, dueIn) } : {}),
              ...(typeof cfg.assigneeUserId === 'string'
                ? { assignedUserId: cfg.assigneeUserId }
                : client?.assignedUserId && !checklist.assigns
                  ? { assignedUserId: client.assignedUserId }
                  : {}),
              // AU-F26: a template of the firm fills what the rule leaves out; visibility as set.
              ...(checklist.taskTemplateId ? { templateId: checklist.taskTemplateId } : {}),
              ...(checklist.steps ? { checklist: checklist.steps } : {}),
              ...(typeof cfg.clientVisible === 'boolean'
                ? { clientVisible: cfg.clientVisible }
                : {}),
            });
            await recordUse(checklist.used, 'task', created.id);
            return { ok: true, kind: 'task', id: created.id, detail: 'Task created' };
          }
          case 'SEND_CLIENT_MESSAGE': {
            if (client?.archivedAt)
              return {
                ok: false,
                code: 'CLIENT_ARCHIVED',
                retryable: false,
                detail: 'The client is archived',
              };
            if (!client?.email)
              return {
                ok: false,
                code: 'NO_CONTACT',
                retryable: false,
                detail: 'The client has no email address',
              };
            const own = { subject: text('subject'), body: text('body') };
            const from = await words(TEMPLATE_STEPS.SEND_CLIENT_MESSAGE.max, 'PORTAL_MESSAGE', own);
            if (from && !from.ok) return from;
            const subject = from ? from.subject : own.subject;
            const body = from ? from.body : own.body;
            const thread = await this.messages.create(businessId, actor, run.clientId as string, {
              subject: (subject || `A message from ${values['firm.name']}`).slice(0, 200),
              body: (body ?? '').slice(0, 10_000) || 'Hello',
              repliesEnabled: true,
            });
            // Templates Review Two Y04/Y09: the template's use, by the automation.
            await recordUse(from?.used, 'message_thread', thread.id);
            return { ok: true, kind: 'message_thread', id: thread.id, detail: 'Message sent' };
          }
          // AU-F25 Send client email: Messages' own outbound email (OutboundMessagesService), so
          // every Messages rule holds: who can receive it (contact, consent, suppression, Staff
          // reach), the firm's Messages settings and limits, the delivery log and the audit.
          // Automations never sends an email itself.
          case 'SEND_CLIENT_EMAIL': {
            if (client?.archivedAt)
              return {
                ok: false,
                code: 'CLIENT_ARCHIVED',
                retryable: false,
                detail: 'The client is archived',
              };
            const own = { subject: text('subject'), body: text('body') };
            const from = await words(TEMPLATE_STEPS.SEND_CLIENT_EMAIL.max, 'EMAIL', own);
            if (from && !from.ok) return from;
            const subject = from ? from.subject : own.subject;
            const body = from ? from.body : own.body;
            const draft = await this.outbound.create(businessId, actor, {
              channel: 'EMAIL',
              subject: (subject || `A message from ${values['firm.name']}`).slice(0, 200),
              body: (body ?? '').slice(0, 10_000) || 'Hello',
              templateId: from?.used.id ?? null,
              clientIds: [run.clientId as string],
              leadIds: [],
            });
            // Messages says who can't receive it (no email, no consent, suppressed...): nothing
            // is sent, and the draft is canceled rather than left behind.
            if (draft.counts.canReceive === 0) {
              const reason = draft.recipients[0]?.reason ?? 'NO_CONTACT';
              await this.outbound.cancel(businessId, actor, draft.id, draft.updatedAt);
              return {
                ok: false,
                code: reason,
                retryable: false,
                detail: `Messages can't email this client (${reason.toLowerCase().replace(/_/g, ' ')})`,
              };
            }
            // Y04/Y09: Messages records the template's use, as the automation's.
            const sent = await this.outbound.send(
              businessId,
              actor,
              draft.id,
              draft.updatedAt,
              false,
              'AUTOMATION',
            );
            if (sent.status === 'FAILED')
              return {
                ok: false,
                code: 'SEND_FAILED',
                retryable: false,
                detail: 'Messages could not send the email; its delivery log has the reason',
              };
            return {
              ok: true,
              kind: 'outbound_message',
              id: sent.id,
              detail: sent.status === 'SENT' ? 'Email sent' : 'Email queued by Messages',
            };
          }
          // AU-F27 Notify staff: a bell item only, for members of this firm (the Notifier leaves out
          // a Staff member who can't see the client); never an email, a text or the client.
          case 'NOTIFY_STAFF': {
            const chosen = (Array.isArray(cfg.memberUserIds) ? cfg.memberUserIds : []).filter(
              (v): v is string => typeof v === 'string',
            );
            const eventKey = `automation.notice:${run.id}:${action.id}`;
            const sent = await this.notifier.notify({
              businessId,
              event: 'automation.notice',
              recordId: run.id,
              eventKey,
              ...(chosen.length > 0 ? { toUserIds: chosen } : {}),
            });
            if (sent.failed)
              return {
                ok: false,
                code: 'NOTIFY_FAILED',
                retryable: true,
                detail: 'The notice could not be written',
              };
            // A retry after a write that went through finds its own items (the same key).
            const reached =
              sent.written > 0
                ? sent.written
                : await this.inFirm(businessId, (tx) =>
                    tx.notification.count({ where: { businessId, eventKey } }),
                  );
            if (reached === 0)
              return {
                ok: false,
                code: 'NO_RECIPIENT',
                retryable: false,
                detail: 'Nobody in the firm could receive this notice',
              };
            await this.inFirm(businessId, (tx) =>
              this.audit.logIn(
                tx,
                'automation.notice_sent',
                { type: 'automation_run', id: run.id },
                { actionKey: action.id, recipients: reached },
                { businessId, actorUserId: actor.userId },
              ),
            );
            return { ok: true, kind: null, id: null, detail: `${reached} member(s) notified` };
          }
          // AU-F27: the firm's own tags, by id; one archived since the rule was saved fails the step.
          case 'ADD_CLIENT_TAGS':
          case 'REMOVE_CLIENT_TAGS': {
            const wanted = [
              ...new Set(
                (Array.isArray(cfg.tagIds) ? cfg.tagIds : []).filter(
                  (v): v is string => typeof v === 'string',
                ),
              ),
            ];
            const clientId = run.clientId as string;
            const result = await this.inFirm(businessId, async (tx) => {
              const tags = await tx.tag.findMany({
                where: { businessId, archivedAt: null, id: { in: wanted } },
                select: { id: true },
              });
              if (wanted.length === 0 || tags.length < wanted.length) return null;
              const ids = tags.map((t) => t.id);
              // Automations Review 3 R01: the tags this step really adds or removes, by id.
              const had = new Set(
                (
                  await tx.clientTag.findMany({
                    where: { businessId, clientId, tagId: { in: ids } },
                    select: { tagId: true },
                  })
                ).map((t) => t.tagId),
              );
              const changed =
                action.type === 'ADD_CLIENT_TAGS'
                  ? (
                      await tx.clientTag.createMany({
                        data: ids.map((tagId) => ({
                          businessId,
                          clientId,
                          tagId,
                          addedByUserId: actor.userId,
                        })),
                        skipDuplicates: true,
                      })
                    ).count
                  : (
                      await tx.clientTag.deleteMany({
                        where: { businessId, clientId, tagId: { in: ids } },
                      })
                    ).count;
              // As Clients' own tag change records it (so a rule on tag changes sees it). Nothing
              // changed (the client had them, or didn't): no entry, so no tag-change event.
              if (changed > 0)
                await this.audit.logIn(
                  tx,
                  'client.tags_set',
                  { type: 'client', id: clientId },
                  action.type === 'ADD_CLIENT_TAGS'
                    ? {
                        added: changed,
                        removed: 0,
                        addedTagIds: ids.filter((t) => !had.has(t)),
                        removedTagIds: [],
                      }
                    : {
                        added: 0,
                        removed: changed,
                        addedTagIds: [],
                        removedTagIds: ids.filter((t) => had.has(t)),
                      },
                  { businessId, actorUserId: actor.userId },
                );
              return changed;
            });
            if (result === null)
              return {
                ok: false,
                code: 'UNKNOWN_TAG',
                retryable: false,
                detail: 'A chosen tag was archived or is not one of the firm’s tags',
              };
            return {
              ok: true,
              kind: 'client',
              id: clientId,
              detail:
                action.type === 'ADD_CLIENT_TAGS'
                  ? `${result} tag(s) added`
                  : `${result} tag(s) removed`,
            };
          }
          // AU-F26 Send SMS: Messages' outbound text, as Send client email sends an email, so
          // consent, opt-in, the firm's texting setting and the provider all hold. With texting off
          // or not set up, nothing is sent and the step gives Messages' own reason.
          case 'SEND_CLIENT_SMS': {
            if (client?.archivedAt)
              return {
                ok: false,
                code: 'CLIENT_ARCHIVED',
                retryable: false,
                detail: 'The client is archived',
              };
            const from = await words(TEMPLATE_STEPS.SEND_CLIENT_SMS.max, 'SMS', {
              body: text('body'),
            });
            if (from && !from.ok) return from;
            const draft = await this.outbound.create(businessId, actor, {
              channel: 'SMS',
              subject: null,
              body: (from?.body ?? text('body') ?? '').slice(0, 1_600) || 'Hello',
              templateId: from?.used.id ?? null,
              clientIds: [run.clientId as string],
              leadIds: [],
            });
            if (draft.counts.canReceive === 0) {
              const reason = draft.recipients[0]?.reason ?? 'NO_CONTACT';
              await this.outbound.cancel(businessId, actor, draft.id, draft.updatedAt);
              return {
                ok: false,
                code: reason,
                retryable: false,
                detail: `Messages can't text this client (${reason.toLowerCase().replace(/_/g, ' ')})`,
              };
            }
            const sent = await this.outbound.send(
              businessId,
              actor,
              draft.id,
              draft.updatedAt,
              false,
              'AUTOMATION',
            );
            if (sent.status === 'FAILED')
              return {
                ok: false,
                code: 'SEND_FAILED',
                retryable: false,
                detail: 'Messages could not send the text; its delivery log has the reason',
              };
            return {
              ok: true,
              kind: 'outbound_message',
              id: sent.id,
              detail: sent.status === 'SENT' ? 'Text sent' : 'Text queued by Messages',
            };
          }
          // AU-F26 Create deadline: Compliance's own create, for the client. The same deadline
          // (client, name, type and day) is never added twice.
          case 'CREATE_DEADLINE': {
            const clientId = run.clientId as string;
            const name = (text('name') ?? '').slice(0, 200) || 'Deadline';
            const type = typeof cfg.deadlineType === 'string' ? cfg.deadlineType : 'OTHER';
            const days = typeof cfg.dueInDays === 'number' ? cfg.dueInDays : 0;
            const dueOn = addDays(today, days);
            const existing = await this.inFirm(businessId, (tx) =>
              tx.complianceDeadline.findFirst({
                where: {
                  businessId,
                  clientId,
                  name,
                  type: type as never,
                  dueOn: new Date(`${dueOn}T00:00:00.000Z`),
                  archivedAt: null,
                },
                select: { id: true },
              }),
            );
            if (existing)
              return {
                ok: true,
                kind: 'deadline',
                id: existing.id,
                detail: 'The client already has this deadline',
              };
            const created = await this.deadlines.create(
              businessId,
              actor,
              CreateComplianceDeadlineRequest.parse({
                clientId,
                name,
                type,
                dueOn,
                ...(typeof cfg.priority === 'string' ? { priority: cfg.priority } : {}),
                clientVisible: cfg.clientVisible === true,
              }),
            );
            return { ok: true, kind: 'deadline', id: created.id, detail: 'Deadline created' };
          }
          // AU-F26 Add service: Engagements' own create (no billing date, so no billing starts). A
          // client with this service already open (pending or active) gets nothing new.
          case 'ADD_SERVICE': {
            const clientId = run.clientId as string;
            const serviceId = typeof cfg.serviceId === 'string' ? cfg.serviceId : null;
            if (!serviceId)
              return {
                ok: false,
                code: 'SERVICE_REQUIRED',
                retryable: false,
                detail: 'Choose a service',
              };
            const found = await this.inFirm(businessId, async (tx) => ({
              open: await tx.engagement.findFirst({
                where: { businessId, clientId, serviceId, status: { in: ['PENDING', 'ACTIVE'] } },
                select: { id: true },
              }),
              service: await tx.service.findFirst({
                where: { businessId, id: serviceId },
                select: { name: true },
              }),
            }));
            if (found.open)
              return {
                ok: true,
                kind: 'engagement',
                id: found.open.id,
                detail: 'The client already has this service open',
              };
            const added = await this.engagements.create(
              businessId,
              actor,
              clientId,
              CreateEngagementRequest.parse({
                serviceId,
                title: (text('title') || found.service?.name || 'Service').slice(0, 200),
              }),
            );
            return { ok: true, kind: 'engagement', id: added.id, detail: 'Service added' };
          }
          // AU-F27 Request intake: Intake Forms' own send (IntakeSendService.send), so every Intake
          // rule holds (a published form, the client's open service for it, portal or email, the
          // reminders and the audit). Its key is the run's and the action's: a retry replays the
          // first send, never a second form.
          case 'SEND_INTAKE': {
            const formId = typeof cfg.formId === 'string' ? cfg.formId : null;
            if (!formId)
              return {
                ok: false,
                code: 'FORM_REQUIRED',
                retryable: false,
                detail: 'Choose an intake form',
              };
            const days = typeof cfg.dueInDays === 'number' ? cfg.dueInDays : null;
            const from = await words(
              TEMPLATE_STEPS.SEND_INTAKE.max,
              'EMAIL',
              { subject: text('subject'), body: text('message') },
              intakeValues(cfg.channel),
            );
            if (from && !from.ok) return from;
            const hex = createHash('sha1').update(`intake:${run.id}:${action.id}`).digest('hex');
            const idempotencyKey = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
            const sent = await this.intakeSend.send(
              { businessId, role: member.role, kind: 'staff' },
              member.userId,
              {
                idempotencyKey,
                recipient: { kind: 'CLIENT', id: run.clientId as string },
                formId,
                channel: cfg.channel === 'EMAIL' ? 'EMAIL' : 'PORTAL',
                subject: (text('subject') || 'A form from your firm').slice(0, 200),
                message:
                  (from?.body ?? text('message') ?? '').slice(0, 500) ||
                  'Please fill in this form.',
                dueOn: days === null ? null : addDays(today, days),
                allowSaveAndContinue: true,
                sendMeCopy: false,
              },
            );
            await recordUse(from?.used, 'intake', sent.form.id);
            if (sent.delivery.status === 'FAILED')
              return {
                ok: false,
                code: 'DELIVERY_FAILED',
                retryable: false,
                detail: 'Intake Forms assigned the form but could not deliver it; resend it there',
              };
            return { ok: true, kind: 'intake', id: sent.form.id, detail: 'Intake form sent' };
          }
          // AU-F27 Request documents: Documents' own request (DocumentRequestsService.create), so
          // every Documents rule holds (reach, an open service, a live category, the client's bell
          // item and email). The service is the client's oldest ACTIVE one of the chosen kind.
          case 'REQUEST_DOCUMENTS': {
            const clientId = run.clientId as string;
            const kind = typeof cfg.serviceKind === 'string' ? cfg.serviceKind : null;
            const engagement = kind
              ? await this.inFirm(businessId, (tx) =>
                  tx.engagement.findFirst({
                    where: {
                      businessId,
                      clientId,
                      status: 'ACTIVE',
                      service: { kind: kind as never },
                    },
                    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                    select: { id: true },
                  }),
                )
              : null;
            if (!engagement)
              return {
                ok: false,
                code: 'NO_OPEN_SERVICE',
                retryable: false,
                detail: 'The client has no open service of that kind',
              };
            const days = typeof cfg.dueInDays === 'number' ? cfg.dueInDays : null;
            const from = await words(TEMPLATE_STEPS.REQUEST_DOCUMENTS.max, 'DOCUMENT_REQUEST', {
              subject: text('title'),
              body: text('instructions'),
            });
            if (from && !from.ok) return from;
            const request = await this.documentRequests.create(businessId, actor, clientId, {
              serviceId: engagement.id,
              title: (text('title') ?? 'A document').slice(0, 200),
              instructions: (from?.body ?? text('instructions'))?.slice(0, 1000) || null,
              categoryId: typeof cfg.categoryId === 'string' ? cfg.categoryId : null,
              dueOn: days === null ? null : addDays(today, days),
            });
            await recordUse(from?.used, 'document_request', request.id);
            return {
              ok: true,
              kind: 'document_request',
              id: request.id,
              detail: 'Document requested',
            };
          }
          // AU-F27 Assign or reassign work: the client's assigned member, as Clients changes it (the
          // open tasks the previous assignee held move along; `client.updated` names the field).
          // A Staff member may not reassign a client (Clients refuses it too).
          case 'ASSIGN_CLIENT': {
            if (actor.role === 'STAFF')
              return {
                ok: false,
                code: 'NOT_PERMITTED',
                retryable: false,
                detail: 'A Staff member may not reassign a client',
              };
            const to = typeof cfg.assigneeUserId === 'string' ? cfg.assigneeUserId : null;
            const clientId = run.clientId as string;
            const result = await this.inFirm(businessId, async (tx) => {
              const current = await lockClient(tx, businessId, clientId);
              if (!current || client?.archivedAt) return 'CLIENT_UNAVAILABLE' as const;
              const member = to
                ? await tx.membership.findFirst({
                    where: { businessId, userId: to, status: 'ACTIVE' },
                    select: { id: true },
                  })
                : null;
              if (!to || !member) return 'NOT_A_MEMBER' as const;
              // Already theirs: no change and no entry (so no assignment-change event).
              if (current.assignedUserId === to) return 0;
              await tx.client.update({
                where: { businessId_id: { businessId, id: clientId } },
                data: { assignedUserId: to },
              });
              const moved = await reassignClientTasks(
                tx,
                businessId,
                clientId,
                current.assignedUserId,
                to,
              );
              await this.audit.logIn(
                tx,
                'client.updated',
                { type: 'client', id: clientId },
                { fields: ['assignedUserId'], tasksMoved: moved },
                { businessId, actorUserId: actor.userId },
              );
              return 1;
            });
            if (result === 'CLIENT_UNAVAILABLE')
              return {
                ok: false,
                code: 'CLIENT_UNAVAILABLE',
                retryable: false,
                detail: 'The client is archived or no longer exists',
              };
            if (result === 'NOT_A_MEMBER')
              return {
                ok: false,
                code: 'NOT_A_MEMBER',
                retryable: false,
                detail: 'The person to assign to is not an active member of the firm',
              };
            return {
              ok: true,
              kind: 'client',
              id: clientId,
              detail: result === 0 ? 'Already assigned to them' : 'Client reassigned',
            };
          }
          // AU-F27 Update allowed field (the lead, Nov 7): the client's status or priority, from a
          // typed allowlist, written as Clients' update writes a change: the client's row locked, an
          // archived client refused, a Staff owner only on the clients assigned to them. Never
          // Inactive (it stays behind APPROVE). updated_by is the rule's owner, so the database
          // records the status history under them; `client.updated` names the field with its old
          // and new value. No change: no entry (so no status-change event).
          case 'UPDATE_CLIENT_STATUS':
          case 'UPDATE_CLIENT_PRIORITY': {
            const isStatus = action.type === 'UPDATE_CLIENT_STATUS';
            const raw = isStatus ? cfg.status : cfg.priority;
            const allowed: readonly unknown[] = isStatus
              ? RULE_CLIENT_STATUSES
              : RULE_CLIENT_PRIORITIES;
            const to =
              !isStatus && raw === 'NONE'
                ? null
                : allowed.includes(raw)
                  ? (raw as string)
                  : undefined;
            if (to === undefined)
              return {
                ok: false,
                code: 'NOT_ALLOWED',
                retryable: false,
                detail: isStatus
                  ? 'A rule sets only New, Pending documents, In progress, Active or On hold'
                  : 'Choose a priority',
              };
            const field = isStatus ? 'status' : 'priority';
            const clientId = run.clientId as string;
            const result = await this.inFirm(businessId, async (tx) => {
              const [current] = await tx.$queryRaw<
                {
                  status: string;
                  priority: string | null;
                  archived: boolean;
                  assigned_user_id: string | null;
                }[]
              >`
                SELECT status::text AS status, priority::text AS priority,
                       archived_at IS NOT NULL AS archived,
                       assigned_user_id::text AS assigned_user_id
                FROM clients WHERE business_id = ${businessId}::uuid AND id = ${clientId}::uuid
                FOR NO KEY UPDATE`;
              if (!current || current.archived) return 'CLIENT_UNAVAILABLE' as const;
              if (actor.role === 'STAFF' && current.assigned_user_id !== actor.userId)
                return 'NOT_PERMITTED' as const;
              const from = isStatus ? current.status : current.priority;
              if (from === to) return 0;
              await tx.client.update({
                where: { businessId_id: { businessId, id: clientId } },
                data: isStatus
                  ? { status: to as never, updatedByUserId: actor.userId }
                  : { priority: to as never, updatedByUserId: actor.userId },
              });
              await this.audit.logIn(
                tx,
                'client.updated',
                { type: 'client', id: clientId },
                { fields: [field], from, to },
                { businessId, actorUserId: actor.userId },
              );
              return 1;
            });
            if (result === 'CLIENT_UNAVAILABLE')
              return {
                ok: false,
                code: 'CLIENT_UNAVAILABLE',
                retryable: false,
                detail: 'The client is archived or no longer exists',
              };
            if (result === 'NOT_PERMITTED')
              return {
                ok: false,
                code: 'NOT_PERMITTED',
                retryable: false,
                detail: 'A Staff owner changes only the clients assigned to them',
              };
            return {
              ok: true,
              kind: 'client',
              id: clientId,
              detail:
                result === 0
                  ? `The ${field} was already that`
                  : isStatus
                    ? 'Client status updated'
                    : 'Client priority updated',
            };
          }
          // AU-F26 Send resource: a portal message linking one of the firm's published portal
          // resources (its page) or links; never a file outside them. Portal resources are for
          // business clients (Content's rule), so an individual client gets nothing.
          case 'SEND_RESOURCE': {
            const resourceId = typeof cfg.resourceId === 'string' ? cfg.resourceId : null;
            const found = await this.inFirm(businessId, async (tx) => ({
              item: resourceId
                ? await tx.contentItem.findFirst({
                    where: {
                      businessId,
                      id: resourceId,
                      publishedAt: { not: null },
                      kind: { in: ['RESOURCE', 'EXTERNAL_LINK'] },
                    },
                    select: { kind: true, category: true, title: true },
                  })
                : null,
              firm: await tx.business.findFirst({
                where: { id: businessId },
                select: { slug: true },
              }),
              who: await tx.client.findFirst({
                where: { businessId, id: run.clientId as string },
                select: { accountType: true },
              }),
            }));
            const page =
              found.item?.kind === 'EXTERNAL_LINK'
                ? 'external-links'
                : found.item?.category && RESOURCE_PAGES.includes(found.item.category)
                  ? found.item.category
                  : null;
            if (!found.item || !page)
              return {
                ok: false,
                code: 'RESOURCE_UNAVAILABLE',
                retryable: false,
                detail: 'The resource is no longer published',
              };
            if (client?.archivedAt)
              return {
                ok: false,
                code: 'CLIENT_ARCHIVED',
                retryable: false,
                detail: 'The client is archived',
              };
            if (found.who?.accountType !== 'BUSINESS')
              return {
                ok: false,
                code: 'BUSINESS_ONLY',
                retryable: false,
                detail: 'Portal resources are for business clients',
              };
            const link = `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${found.firm?.slug ?? ''}/resources/${page}`;
            const from = await words(TEMPLATE_STEPS.SEND_RESOURCE.max, 'PORTAL_MESSAGE', {
              subject: found.item.title,
              body: text('message'),
            });
            if (from && !from.ok) return from;
            const intro = (from?.body ?? text('message') ?? '').slice(0, 2_000);
            const thread = await this.messages.create(businessId, actor, run.clientId as string, {
              subject: found.item.title.slice(0, 200),
              body: `${intro ? `${intro}\n\n` : ''}${found.item.title}: ${link}`,
              repliesEnabled: true,
            });
            await recordUse(from?.used, 'message_thread', thread.id);
            return { ok: true, kind: 'message_thread', id: thread.id, detail: 'Resource sent' };
          }
          // AU-F27 appointment request: an invitation through Messages, as Send client message
          // sends one, with the link to the client's portal Appointments page. It never books: the
          // client picks a time there, under Appointments' own rules.
          case 'INVITE_TO_BOOK': {
            if (client?.archivedAt)
              return {
                ok: false,
                code: 'CLIENT_ARCHIVED',
                retryable: false,
                detail: 'The client is archived',
              };
            if (!client?.email)
              return {
                ok: false,
                code: 'NO_CONTACT',
                retryable: false,
                detail: 'The client has no email address',
              };
            const firm = await this.inFirm(businessId, (tx) =>
              tx.business.findFirst({ where: { id: businessId }, select: { slug: true } }),
            );
            const link = `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${firm?.slug ?? ''}/appointments`;
            const from = await words(TEMPLATE_STEPS.INVITE_TO_BOOK.max, 'PORTAL_MESSAGE', {
              subject: text('subject') || 'Book a time with us',
              body: text('message'),
            });
            if (from && !from.ok) return from;
            const intro = (from?.body ?? text('message') ?? '').slice(0, 2_000);
            const thread = await this.messages.create(businessId, actor, run.clientId as string, {
              subject: (text('subject') || 'Book a time with us').slice(0, 200),
              body: `${intro ? `${intro}\n\n` : ''}Choose a time that suits you: ${link}`,
              repliesEnabled: true,
            });
            await recordUse(from?.used, 'message_thread', thread.id);
            return {
              ok: true,
              kind: 'message_thread',
              id: thread.id,
              detail: 'Invitation sent; nothing is booked until the client picks a time',
            };
          }
          // AU-F27 follow-up: Leads' own follow-up (an open lead only; Leads audits it).
          case 'SCHEDULE_LEAD_FOLLOW_UP': {
            const types = ['CALL', 'EMAIL', 'SMS', 'APPOINTMENT', 'SEND_DOCUMENTS', 'FOLLOW_UP'];
            const type = (
              types.includes(cfg.followUpType as string) ? cfg.followUpType : 'FOLLOW_UP'
            ) as 'FOLLOW_UP';
            const days = typeof cfg.dueInDays === 'number' ? cfg.dueInDays : 1;
            // L8: one more step, never a change to a step the firm planned.
            await this.leadFollowUps.add(
              businessId,
              { userId: member.userId, role: member.role },
              run.recordId as string,
              {
                type,
                dueAt: new Date(Date.now() + days * 86_400_000).toISOString(),
                notes: text('notes')?.slice(0, 500) || null,
              },
            );
            return {
              ok: true,
              kind: 'lead',
              id: run.recordId,
              detail: 'Follow-up scheduled',
            };
          }
          // AU-F27 approval request: a PENDING step through Tax Returns' own add. Automations never
          // decides it (Tax Returns: its reviewer or an approver). Nobody approves their own: the
          // reviewer is never the rule's owner (checked at activation too) nor the return's
          // preparer. The same pending step for the same reviewer is never added twice.
          case 'REQUEST_APPROVAL': {
            const reviewer = typeof cfg.reviewerUserId === 'string' ? cfg.reviewerUserId : null;
            const step = (text('step') || 'Review').slice(0, 100);
            const returnId = run.recordId as string;
            if (!reviewer)
              return {
                ok: false,
                code: 'REVIEWER_REQUIRED',
                retryable: false,
                detail: 'Choose a reviewer',
              };
            const current = await this.inFirm(businessId, async (tx) => ({
              ret: await tx.taxReturn.findFirst({
                where: { businessId, id: returnId },
                select: { preparerUserId: true },
              }),
              pending: await tx.taxReturnApproval.count({
                where: {
                  businessId,
                  taxReturnId: returnId,
                  status: 'PENDING',
                  step,
                  assignedUserId: reviewer,
                },
              }),
            }));
            if (!current.ret)
              return {
                ok: false,
                code: 'NOT_FOUND',
                retryable: false,
                detail: 'The tax return no longer exists',
              };
            if (reviewer === member.userId || reviewer === current.ret.preparerUserId)
              return {
                ok: false,
                code: 'SELF_APPROVAL',
                retryable: false,
                detail:
                  reviewer === member.userId
                    ? 'The reviewer is the rule’s owner, who asks for the approval'
                    : 'The reviewer prepared this return',
              };
            if (current.pending > 0)
              return {
                ok: true,
                kind: 'tax_return',
                id: returnId,
                detail: 'Already pending with this reviewer',
              };
            await this.taxReview.addApproval(
              { businessId, role: member.role, kind: 'staff' },
              member.userId,
              returnId,
              { step, assignedUserId: reviewer },
            );
            return {
              ok: true,
              kind: 'tax_return',
              id: returnId,
              detail: 'Approval requested (pending)',
            };
          }
          case 'ADD_CLIENT_NOTE': {
            const note = await this.notes.create(businessId, actor, run.clientId as string, {
              body: (text('body') ?? '').slice(0, 10_000),
            });
            return { ok: true, kind: 'note', id: note.id, detail: 'Note added' };
          }
          default:
            return {
              ok: false,
              code: 'UNKNOWN_ACTION',
              retryable: false,
              detail: 'This action type is no longer offered',
            };
        }
      });
    } catch (error) {
      if (error instanceof HttpException) {
        const status = error.getStatus();
        const code = (error.getResponse() as { code?: unknown })?.code;
        return {
          ok: false,
          code:
            status === 404
              ? 'NOT_FOUND'
              : typeof code === 'string'
                ? code.slice(0, 60)
                : 'REJECTED',
          retryable: false,
          detail: 'The module refused the action',
        };
      }
      return {
        ok: false,
        code: 'ACTION_ERROR',
        retryable: true,
        detail: 'The action failed and can be tried again',
      };
    }
  }

  /**
   * AU-F26 Conditional branch: do an action's conditions hold for the run's record now? The
   * record is read by its event's own loader (the run's occurrence of it), so the fields are the
   * ones the rule's conditions test.
   */
  /** Automations Review 3 R14: the appointment is still booked, at the time the run was for. */
  private async appointmentStillAt(
    businessId: string,
    appointmentId: string,
    startsAt: string,
  ): Promise<boolean> {
    const row = await this.inFirm(businessId, (tx) =>
      tx.appointment.findFirst({
        where: { businessId, id: appointmentId },
        select: { status: true, startsAt: true },
      }),
    );
    return !!row && row.status === 'SCHEDULED' && row.startsAt.toISOString() === startsAt;
  }

  /**
   * Automations Review 3 R15: why a reminder about an unpaid invoice is out of date, or null while
   * it still stands. SETTLED: paid in full or canceled. DUE_DATE_CHANGED (an overdue reminder
   * only): the due date it was counted from was moved, so it is no longer late for that date (a
   * new due date that passes starts its own run).
   */
  private async invoiceReminderOutdated(
    businessId: string,
    invoiceId: string,
    sourceEventKey: string,
  ): Promise<'SETTLED' | 'DUE_DATE_CHANGED' | null> {
    return this.inFirm(businessId, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { businessId, id: invoiceId },
        select: { status: true, totalCents: true, dueOn: true },
      });
      if (!invoice || invoice.status !== 'OPEN') return 'SETTLED';
      const [row] = await tx.$queryRaw<{ paid: string }[]>`
        SELECT app_invoice_paid_cents(${invoiceId}::uuid)::text AS paid`;
      if (Number(row?.paid ?? 0) >= invoice.totalCents) return 'SETTLED';
      const [event, , ...occurrence] = sourceEventKey.split(':');
      const countedFrom = occurrence.join(':');
      const dueOn = invoice.dueOn ? invoice.dueOn.toISOString().slice(0, 10) : '';
      return event === 'invoice.overdue' && DAY_KEY.test(countedFrom) && dueOn !== countedFrom
        ? 'DUE_DATE_CHANGED'
        : null;
    });
  }

  /**
   * Automations Review 3 R15: an invoice's merge fields as they are when the action runs: its
   * number, what is still owed (the total less every payment, online and offline), the total and
   * the due date. A follow-up after a part payment so names the remaining balance only.
   */
  private async invoiceValues(
    tx: TxClient,
    businessId: string,
    invoiceId: string,
  ): Promise<Record<string, string>> {
    const invoice = await tx.invoice.findFirst({
      where: { businessId, id: invoiceId },
      select: { number: true, status: true, totalCents: true, dueOn: true },
    });
    if (!invoice) return {};
    const [row] = await tx.$queryRaw<{ paid: string }[]>`
      SELECT app_invoice_paid_cents(${invoiceId}::uuid)::text AS paid`;
    const usd = (cents: number) =>
      `$${(cents / 100).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
    return {
      'invoice.number': invoice.number,
      // Nothing is owed on a canceled invoice, whatever was left to pay.
      'invoice.balanceDue': usd(
        invoice.status === 'CANCELED'
          ? 0
          : Math.max(invoice.totalCents - Number(row?.paid ?? 0), 0),
      ),
      'invoice.total': usd(invoice.totalCents),
      'invoice.dueDate': invoice.dueOn
        ? new Intl.DateTimeFormat('en-US', {
            timeZone: 'UTC',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }).format(invoice.dueOn)
        : '',
    };
  }

  private async stillHolds(
    businessId: string,
    run: { sourceEventKey: string; recordId: string | null },
    onlyIf: { field: string; operator: AutomationOperator; value?: unknown }[],
    today: string,
    timezone: string,
  ): Promise<boolean> {
    if (!run.recordId) return false;
    const event = run.sourceEventKey.split(':')[0];
    const occurrence = occurrenceOf(run.sourceEventKey);
    const rows = await this.inFirm(businessId, (tx) =>
      loadCandidates(
        tx,
        event as string,
        { timing: 'IMMEDIATE', offsetValue: null, offsetUnit: null },
        {
          businessId,
          now: new Date(),
          today,
          timezone,
          since: new Date(0),
          recordId: run.recordId as string,
          occurrence,
          limit: 50,
        },
      ),
    );
    const record = rows.find((c) => c.occurrence === occurrence) ?? rows[0];
    return !!record && matches(record.fields, 'ALL', onlyIf, today);
  }

  private async labelOf(
    tx: TxClient,
    businessId: string,
    run: { sourceEventKey: string; recordId: string | null },
    today: string,
  ): Promise<string> {
    const event = run.sourceEventKey.split(':')[0] as string;
    const rows = await loadCandidates(
      tx,
      event,
      { timing: 'IMMEDIATE', offsetValue: null, offsetUnit: null },
      {
        businessId,
        now: new Date(),
        today,
        since: new Date(0),
        recordId: run.recordId ?? undefined,
        occurrence: occurrenceOf(run.sourceEventKey),
        limit: 1,
      },
    ).catch(() => []);
    return rows[0]?.label ?? '';
  }

  // ---------- Due actions, pausing, retry ----------

  /** Runs the waiting actions whose time has come. */
  runDue(businessId: string, now = new Date()): Promise<number> {
    return this.within(businessId, null, () => this.doRunDue(businessId, now));
  }

  private async doRunDue(businessId: string, now: Date): Promise<number> {
    const ids = await this.inFirm(businessId, async (tx) => {
      const settings = await tx.automationSettings.findUnique({
        where: { businessId },
        select: { pausedAt: true },
      });
      if (settings?.pausedAt) return [];
      const rows = await tx.automationActionExecution.findMany({
        where: {
          businessId,
          status: 'PENDING',
          OR: [{ scheduledFor: { lte: now } }, { scheduledFor: null }],
          // Only an active rule's: a paused rule's waiting actions are held until it is on again,
          // never run and never lost (the lead, Nov 7). A member's re-run is their own act.
          run: {
            dryRun: false,
            status: { in: ['PENDING', 'RUNNING'] },
            rule: { status: 'ACTIVE' },
          },
        },
        select: { runId: true },
        distinct: ['runId'],
        take: 200,
      });
      return rows.map((r) => r.runId);
    });
    for (const id of ids) await this.advance(businessId, id, now);
    return ids.length;
  }

  /** Skip pending actions that are due when resuming with Skip Due. */
  private async skipDue(businessId: string, now: Date): Promise<number> {
    const runIds = await this.inFirm(businessId, async (tx) => {
      const due = await tx.automationActionExecution.findMany({
        where: {
          businessId,
          status: 'PENDING',
          OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
          run: { dryRun: false, status: { in: ['PENDING', 'RUNNING'] } },
        },
        select: { id: true, runId: true },
      });
      for (const action of due) {
        await tx.automationActionExecution.update({
          where: { id: action.id },
          data: {
            status: 'SKIPPED',
            finishedAt: now,
            detail: 'Skipped because it was due during the firm-wide pause',
            errorCode: null,
          },
        });
      }
      return [...new Set(due.map((action) => action.runId))];
    });
    for (const id of runIds) await this.rollup(businessId, id, now);
    return runIds.length;
  }

  /** A paused rule's waiting actions are cancelled (skipped). */
  async cancelWaiting(
    businessId: string,
    ruleId: string,
    reason = 'The rule was paused',
  ): Promise<number> {
    const now = new Date();
    const runs = await this.inFirm(businessId, async (tx) => {
      const waiting = await tx.automationActionExecution.findMany({
        where: { businessId, status: 'PENDING', run: { ruleId } },
        select: { id: true, runId: true },
      });
      for (const w of waiting)
        await tx.automationActionExecution.update({
          where: { id: w.id },
          data: {
            status: 'SKIPPED',
            finishedAt: now,
            detail: reason,
            errorCode: null,
          },
        });
      return [...new Set(waiting.map((w) => w.runId))];
    });
    for (const id of runs) await this.rollup(businessId, id, now);
    return runs.length;
  }

  /**
   * Puts the chosen failed actions back to waiting, with the actions skipped only because they run
   * after one of them (Automations Review 3 R32), notes the re-run on the run, and runs them.
   */
  async retry(
    businessId: string,
    runId: string,
    keys: string[],
    by: { userId: string; reason: string },
  ): Promise<void> {
    const now = new Date();
    await this.inFirm(businessId, async (tx) => {
      for (const key of keys)
        await tx.automationActionExecution.updateMany({
          where: { businessId, runId, actionKey: key, status: 'FAILED', retryable: true },
          data: {
            status: 'PENDING',
            finishedAt: null,
            errorCode: null,
            detail: null,
            scheduledFor: null,
          },
        });
      const run = await tx.automationRun.findFirstOrThrow({
        where: { businessId, id: runId },
        select: { ruleVersion: true },
      });
      // In order, so an action that runs after a skipped one follows it.
      const again = new Set(keys);
      for (const a of viewOf(run.ruleVersion).actions)
        if (a.dependsOn && again.has(a.dependsOn)) again.add(a.id);
      await tx.automationActionExecution.updateMany({
        where: {
          businessId,
          runId,
          actionKey: { in: [...again].filter((k) => !keys.includes(k)) },
          status: 'SKIPPED',
          detail: WAITED_ON_FAILED,
        },
        data: { status: 'PENDING', finishedAt: null, detail: null, scheduledFor: null },
      });
      await tx.automationRun.update({
        where: { id: runId },
        data: {
          rerunCount: { increment: 1 },
          lastRerunAt: now,
          lastRerunByUserId: by.userId,
          lastRerunReason: by.reason,
          status: 'RUNNING',
          finishedAt: null,
          durationMs: null,
          errorCode: null,
          message: null,
        },
      });
    });
    await this.advance(businessId, runId, now);
  }
}
