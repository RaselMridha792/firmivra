import { Injectable } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import type { AutomationExplanation } from '@firmivra/types';
import type { TenantContext } from '../common/request-context.js';
import { memberNames, notFound } from '../workspaces/common.js';
import { AutomationsReadService } from './automations-read.service.js';
import { eventOf } from './catalog.js';
import { appliesTo, conditionHolds, defOf, matches, triggerSummary, viewOf } from './logic.js';
import { loadCandidates } from './matching.js';
import { dateChecked, dayOver, duringPause, pausesOf } from './rule-activity.js';
import { businessCalendarLookbackStart } from './business-days.js';

/** A record id (a tag, a person, an appointment type) as a condition value. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Automations Review 3 R28: "Why didn't this rule run for this record?" The answer is the engine's
 * own decision, in its order: a run it already made (and how it ended), the rule or the firm not
 * running, no event for the record since the rule's live version began, the conditions that did
 * not hold, or a match the next check (every 5 minutes) starts. A read: nothing runs or changes.
 */
@Injectable()
export class AutomationExplainService {
  constructor(private readonly read: AutomationsReadService) {}

  explain(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    q: { clientId?: string | undefined; recordId?: string | undefined },
  ): Promise<AutomationExplanation> {
    return this.read.inFirm(businessId, async (tx) => {
      const ctx = await this.read.ctx(tx, businessId, tenant, userId);
      // Another firm's rule is never found here (404), as every rule route.
      const rule = await this.read.load(ctx, id);
      const v = rule.currentVersion;
      const view = v ? viewOf(v) : null;
      const trigger = view ? triggerSummary(view.trigger) : 'No trigger chosen yet';
      const since = v?.createdAt ?? null;
      const now = new Date();
      const calendar =
        view?.trigger.offsetUnit === 'BUSINESS_DAY'
          ? await this.read.businessCalendar(
              tx,
              businessId,
              ctx.timezone,
              businessCalendarLookbackStart(now, ctx.timezone),
            )
          : undefined;
      const when = (d: Date) =>
        new Intl.DateTimeFormat('en-US', {
          timeZone: ctx.timezone,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(d);
      const out = (
        outcome: AutomationExplanation['outcome'],
        message: string,
        extra: Partial<Pick<AutomationExplanation, 'failedConditions' | 'runId'>> = {},
      ): AutomationExplanation => ({
        outcome,
        message,
        failedConditions: extra.failedConditions ?? [],
        runId: extra.runId ?? null,
        trigger,
        since: since?.toISOString() ?? null,
      });

      // The legacy Staff role sees only its own clients' records, as in the logs (404 otherwise).
      const mayClient = async (clientId: string | null) =>
        clientId === null ||
        ctx.actor.role !== 'STAFF' ||
        (await tx.client.count({
          where: { businessId, id: clientId, assignedUserId: ctx.actor.userId },
        })) > 0;
      if (q.clientId) {
        const found = await tx.client.count({ where: { businessId, id: q.clientId } });
        if (found === 0 || !(await mayClient(q.clientId))) throw notFound();
      }

      const record = q.clientId ?? q.recordId;
      // 1. A run the engine already made for it: how it ended.
      const last = !record
        ? null
        : await tx.automationRun.findFirst({
            where: {
              businessId,
              ruleId: rule.id,
              dryRun: false,
              ...(q.recordId ? { recordId: q.recordId } : { clientId: q.clientId! }),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              status: true,
              clientId: true,
              createdAt: true,
              errorCode: true,
              message: true,
            },
          });
      if (last && !(await mayClient(last.clientId))) throw notFound();
      if (last) {
        const at = when(last.createdAt);
        switch (last.status) {
          case 'SUCCESS':
            return out('RAN', `It ran for this record on ${at}. Open the run to see each action.`, {
              runId: last.id,
            });
          case 'FAILED':
          case 'PARTIAL_SUCCESS':
            return out(
              'ACTION_FAILED',
              `It ran on ${at}, but ${last.status === 'FAILED' ? 'it failed' : 'an action failed'}. Open the run to see which action and whether a retry is safe.`,
              { runId: last.id },
            );
          case 'SKIPPED':
            return out(
              'SKIPPED',
              last.errorCode === 'DUPLICATE_WINDOW'
                ? `It was skipped on ${at}: the rule already acted on this record inside its duplicate window, so it doesn't act twice.`
                : `It was skipped on ${at}${last.message ? `: ${last.message.replace(/\.$/, '')}` : ''}.`,
              { runId: last.id },
            );
          default:
            return out(
              'IN_PROGRESS',
              `It started on ${at} and is still running or waiting for a delay.`,
              {
                runId: last.id,
              },
            );
        }
      }

      // 2. The rule or the firm not running.
      if (!v || !view || rule.archivedAt || rule.status !== 'ACTIVE') {
        const state =
          rule.archivedAt || rule.status === 'ARCHIVED'
            ? 'archived'
            : rule.status === 'PAUSED'
              ? 'paused'
              : 'a draft';
        return out(
          'RULE_NOT_ACTIVE',
          `This rule is ${state}. It acts only while it is active${state === 'paused' ? ': resume it to start again' : state === 'a draft' ? ': review and activate it first' : ''}.`,
        );
      }
      if (ctx.settings.pausedAt)
        return out(
          'FIRM_PAUSED',
          `Automations are paused for the firm since ${when(ctx.settings.pausedAt)}. No rule acts until an Owner or Admin resumes them in Settings.`,
        );

      if (!record)
        return out(
          'WAITING_FOR_EVENT',
          `The rule is active and waits for "${trigger}". Choose a client to see why it did or didn't act for them.`,
        );

      // 3. The record's events since the live version began, as the engine's scan reads them.
      const event = view.trigger.event;
      const def = defOf(view);
      const dayEnd = dayOver(view.trigger.onDate, ctx.today, ctx.timezone);
      if (dayEnd !== null && (await dateChecked(tx, businessId, rule.id, v.id)))
        return out(
          'CONDITIONS_NOT_MET',
          `The rule acted on ${view.trigger.onDate} on the clients who matched that day. This one did not, and a later match does not start it.`,
        );
      const clientEvent = eventOf(event)?.recordKind === 'client';
      const found = (
        await loadCandidates(
          tx,
          event,
          {
            timing: view.trigger.timing,
            offsetValue: view.trigger.offsetValue ?? null,
            offsetUnit: view.trigger.offsetUnit ?? null,
          },
          {
            businessId,
            now,
            today: ctx.today,
            timezone: ctx.timezone,
            since: v.createdAt,
            ...(calendar ? { calendar } : {}),
            ...(q.recordId
              ? { recordId: q.recordId }
              : clientEvent && q.clientId
                ? { recordId: q.clientId }
                : {}),
            ...(view.trigger.source ? { source: view.trigger.source } : {}),
            ...(view.trigger.onDate ? { onDate: view.trigger.onDate } : {}),
          },
        )
      ).filter((c) => !q.clientId || c.clientId === q.clientId);
      if (found.length > 0 && !(await mayClient(found[0]!.clientId))) throw notFound();
      if (found.length === 0)
        return out(
          'WAITING_FOR_EVENT',
          `Waiting for the event: there has been no "${trigger}" for this record since the rule was last saved on ${when(v.createdAt)}. Changes before that never start it.`,
        );

      const pauses = (await pausesOf(tx, businessId, [rule.id])).get(rule.id);
      const timing = {
        timing: view.trigger.timing,
        offsetValue: view.trigger.offsetValue ?? null,
        offsetUnit: view.trigger.offsetUnit ?? null,
      };
      const live = found.filter(
        (c) => !duringPause(pauses, event, timing, c, ctx.timezone, calendar),
      );
      if (live.length === 0)
        return out(
          'SKIPPED',
          'It happened while the rule was paused. A resumed rule acts only on what happens after it is resumed.',
        );

      // 4. The conditions, on the latest occurrence.
      const hit = live.find((c) => matches(c.fields, def.matchMode, def.conditions, ctx.today));
      if (!hit) {
        const latest = live[live.length - 1]!;
        const failing = def.conditions.filter((c) => !conditionHolds(latest.fields, c, ctx.today));
        const labels = await this.labels(tx, businessId, failing);
        return out(
          'CONDITIONS_NOT_MET',
          `The event happened, but the rule's conditions didn't match (${def.matchMode === 'ANY' ? 'none of them held' : 'all must hold'}).`,
          {
            failedConditions: failing.map((c) => appliesTo(event, [c], 'ALL', labels)),
          },
        );
      }

      // 5. A match the engine hasn't acted on yet.
      return out(
        'DUE_NEXT_CHECK',
        'It matches. Automations checks every 5 minutes, so the next check starts it.',
      );
    });
  }

  /** The firm's names for the tags, people and appointment types a condition names, by id. */
  private async labels(
    tx: TxClient,
    businessId: string,
    conditions: { value?: unknown }[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        conditions.flatMap((c) =>
          (Array.isArray(c.value) ? c.value : [c.value]).filter(
            (x): x is string => typeof x === 'string' && ID.test(x),
          ),
        ),
      ),
    ];
    if (ids.length === 0) return new Map();
    const [tags, types, people] = await Promise.all([
      tx.tag.findMany({ where: { businessId, id: { in: ids } }, select: { id: true, name: true } }),
      tx.appointmentType.findMany({
        where: { businessId, id: { in: ids } },
        select: { id: true, name: true },
      }),
      memberNames(tx, businessId, ids),
    ]);
    return new Map<string, string>([
      ...tags.map((t): [string, string] => [t.id, t.name]),
      ...types.map((t): [string, string] => [t.id, t.name]),
      ...people,
    ]);
  }
}
