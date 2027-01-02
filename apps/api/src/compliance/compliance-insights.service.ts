import { Injectable } from '@nestjs/common';
import type {
  ComplianceDeadlineOverview,
  ComplianceSuggestionExplanation,
  ComplianceWorkQueue,
  ComplianceWorkQueueItem,
  ComplianceWorkQueueQuery,
  DeadlineChangePreview,
  DeadlineChangePreviewRequest,
} from '@firmivra/types';
import { ComplianceFormulaRule } from '@firmivra/types';
import type { z } from 'zod';
import { LIVE_TASK } from '../tasks/task-common.js';
import { AuditService } from '../audit/audit.service.js';
import { TenantPrisma } from '../database/database.module.js';
import {
  clientReach,
  effectiveReminders,
  firmToday,
  type ComplianceActor,
  loadSettings,
  reachWhere,
  rowSelect,
  toRow,
  txOf,
} from './compliance.mappers.js';
import { fiscalBasisOf } from './compliance-fiscal.js';
import { manualChecksOf, ruleInputsOf } from './compliance-explain.js';
import { changePreviewOf, headerOf, nextActionOf, riskReasonsOf } from './compliance-overview.js';
import { publishedEntry } from './compliance-published-entry.js';
import { deadlineSchedules, scheduleSelect } from './compliance-schedule-lookup.js';
import { firmNow, loadLeadTimes, targetSelect, targetsOf } from './compliance-targets.js';
import { addDays, day, errors, isoDay, OPEN_STATUSES, parseDay } from './compliance.shared.js';

/**
 * Compliance Review 3 (firmivra-team #91, part 2): what Compliance works out beyond the stored
 * fields. Reads go through the firm's request-scoped client, with the records' own reach (Staff
 * only the deadlines and suggestions of clients assigned to them: 404 otherwise).
 */
@Injectable()
export class ComplianceInsightsService {
  constructor(
    private readonly tenantPrisma: TenantPrisma,
    private readonly audit: AuditService,
  ) {}

  /** The firm's calendar day now, in its time zone (business settings). */
  private async firmDay(businessId: string): Promise<string> {
    return isoDay(await firmToday(txOf(this.tenantPrisma.db), businessId));
  }

  /**
   * D05, P18 and Red-N1: the deadline header (the official due date, the firm's targets, the
   * next action and the next reminder) and its original, weekend/holiday-adjusted, extended filing
   * and payment dates.
   */
  async overview(
    businessId: string,
    actor: ComplianceActor,
    id: string,
  ): Promise<ComplianceDeadlineOverview> {
    const d = await this.tenantPrisma.db.complianceDeadline.findFirst({
      where: { AND: [{ businessId, id }, reachWhere(actor)] },
      select: {
        ...scheduleSelect,
        source: true,
        ...targetSelect,
        dueOn: true,
        extendedDueOn: true,
        status: true,
        assignedUserId: true,
        archivedAt: true,
        remindersInherited: true,
        reminders: { select: { daysBefore: true, inApp: true, channels: true } },
      },
    });
    if (!d) throw errors.notFound();
    await this.audit.log(
      'compliance.deadline.overview-viewed',
      { type: 'compliance_deadline', id },
      { clientId: d.clientId },
    );
    const db = txOf(this.tenantPrisma.db);
    const [now, lead, settings, schedules] = await Promise.all([
      firmNow(db, businessId),
      loadLeadTimes(db, businessId),
      loadSettings(db, businessId),
      deadlineSchedules(db, businessId, [d]),
    ]);
    const reminders = effectiveReminders(d, settings);
    return {
      id: d.id,
      ...targetsOf(d, lead, now, schedules.get(d.id)),
      ...headerOf({ ...d, reminders }, now.today),
    };
  }

  /**
   * Red-N2: the at-risk deadlines (see riskReasonsOf), soonest first, each with why, who owns it
   * and the next step; filtered to the unassigned, overdue or blocked ones, with every filter's
   * count. Staff see only their clients' deadlines.
   */
  async workQueue(
    businessId: string,
    actor: ComplianceActor,
    q: z.output<typeof ComplianceWorkQueueQuery>,
  ): Promise<ComplianceWorkQueue> {
    const db = this.tenantPrisma.db;
    const [today, settings] = await Promise.all([
      this.firmDay(businessId),
      loadSettings(txOf(db), businessId),
    ]);
    const last = addDays(parseDay(today), settings.atRiskDays);
    const rows = await db.complianceDeadline.findMany({
      where: {
        AND: [
          { businessId, archivedAt: null, status: { in: [...OPEN_STATUSES] } },
          // Due within the window (by the extended date when there is one), or already past it.
          { OR: [{ extendedDueOn: null, dueOn: { lte: last } }, { extendedDueOn: { lte: last } }] },
          reachWhere(actor),
        ],
      },
      select: {
        ...rowSelect,
        ...targetSelect,
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    const at = parseDay(today);
    const all: ComplianceWorkQueueItem[] = rows
      .map((r) => {
        const deadline = toRow(r, at, settings.dueSoonDays);
        return {
          deadline,
          reasons: riskReasonsOf(deadline, settings.atRiskDays),
          nextAction: nextActionOf(
            {
              status: deadline.status,
              assignedUserId: deadline.assignedTo?.userId ?? null,
              effectiveDue: deadline.effectiveDueOn,
            },
            today,
          ),
        };
      })
      .filter((x) => x.reasons.length > 0)
      .sort(
        (a, b) =>
          a.deadline.daysUntilDue - b.deadline.daysUntilDue ||
          a.deadline.name.localeCompare(b.deadline.name),
      );
    const having = (reason: 'UNASSIGNED' | 'OVERDUE' | 'BLOCKED') =>
      all.filter((x) => x.reasons.includes(reason));
    const shown = q.filter === 'ALL' ? all : having(q.filter);
    await this.audit.log(
      'compliance.work-queue.viewed',
      { type: 'compliance' },
      { filter: q.filter, count: shown.length },
    );
    return {
      items: shown.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
      counts: {
        all: all.length,
        unassigned: having('UNASSIGNED').length,
        overdue: having('OVERDUE').length,
        blocked: having('BLOCKED').length,
      },
      atRiskDays: settings.atRiskDays,
      total: shown.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  /**
   * Red-N3: why a deadline was suggested for a client: the rule that decided (and its version
   * then and now), each client field it reads with the client's value and where to update it, the
   * conditions staff check by hand, and where the date came from. Staff reach only suggestions for
   * their clients (404 otherwise).
   */
  async explainSuggestion(
    businessId: string,
    actor: ComplianceActor,
    id: string,
  ): Promise<ComplianceSuggestionExplanation> {
    const r = await this.tenantPrisma.db.complianceApplicabilityRecord.findFirst({
      where: { businessId, id, client: { archivedAt: null, ...clientReach(actor) } },
      select: {
        id: true,
        decision: true,
        reason: true,
        ruleVersion: true,
        dueOn: true,
        client: {
          select: {
            id: true,
            status: true,
            accountType: true,
            profile: { select: { entityType: true, state: true } },
            complianceFacts: {
              select: {
                fiscalYearEndMonth: true,
                fiscalYearEndDay: true,
                priorYearTaxLiabilityCents: true,
                priorYearTaxYear: true,
              },
            },
            engagements: {
              where: { status: 'ACTIVE' },
              select: { service: { select: { kind: true } } },
            },
          },
        },
        rule: {
          include: {
            calendarEntry: { include: { calendar: true } },
            recurrence: { select: { name: true } },
          },
        },
      },
    });
    if (!r) throw errors.notFound();
    const { rule, client } = r;
    const criteria = (rule.criteria ?? {}) as Record<string, unknown>;
    const facts = client.complianceFacts;
    const dueOn = isoDay(r.dueOn);
    // The rule's own entry, or the published version's once that is where the date came from.
    const own = rule.calendarEntry;
    const entry =
      own && day(own.dueOn) !== dueOn
        ? ((await publishedEntry(txOf(this.tenantPrisma.db), own))?.entry ?? own)
        : own;
    // Dismissing replaces the reason, and with it how the date was found.
    const basis = fiscalBasisOf(r.reason);
    const formula = basis ? ComplianceFormulaRule.safeParse(entry?.rule).data : undefined;
    await this.audit.log(
      'compliance.suggestion.explained',
      { type: 'compliance_applicability_record', id },
      { clientId: client.id, ruleId: rule.id },
    );
    return {
      id: r.id,
      decision: r.decision,
      reason: r.reason,
      rule: { id: rule.id, name: rule.name, version: r.ruleVersion, currentVersion: rule.version },
      inputs: ruleInputsOf(
        {
          excludeStatuses: rule.excludeStatuses,
          entityTypes: rule.entityTypes,
          states: rule.states,
          services: rule.services,
          priorYearLiabilityOverCents: rule.priorYearLiabilityOverCents,
          criteria,
          countsFrom: formula ?? null,
        },
        {
          id: client.id,
          status: client.status,
          accountType: client.accountType,
          entityType: client.profile?.entityType ?? null,
          state: client.profile?.state ?? null,
          services: [...new Set(client.engagements.map((e) => e.service.kind))],
          priorYearTaxLiabilityCents: facts?.priorYearTaxLiabilityCents ?? null,
          priorYearTaxYear: facts?.priorYearTaxYear ?? null,
          fiscalYearEndMonth: facts?.fiscalYearEndMonth ?? null,
          fiscalYearEndDay: facts?.fiscalYearEndDay ?? null,
        },
      ),
      manualChecks: manualChecksOf(criteria),
      dateSource: entry
        ? {
            kind: 'LIBRARY_ENTRY',
            name: entry.name,
            dueOn,
            fixed: day(entry.dueOn) === dueOn,
            basis,
            calendar: {
              name: entry.calendar.name,
              authority: entry.calendar.authority,
              effectiveYear: entry.calendar.effectiveYear,
              version: entry.calendar.version,
              sourceUrl: entry.calendar.sourceUrl,
              verifiedAt: entry.calendar.verifiedAt?.toISOString() ?? null,
            },
          }
        : {
            kind: 'RECURRENCE',
            name: rule.recurrence?.name ?? rule.name,
            dueOn,
            fixed: false,
            basis: null,
            calendar: null,
          },
    };
  }

  /**
   * Red-N4: what saving the edited dates and reminders would change on one deadline, before it is
   * saved (see changePreviewOf). Same reach as the deadline. Writes nothing but the audit row.
   */
  async changePreview(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof DeadlineChangePreviewRequest>,
  ): Promise<DeadlineChangePreview> {
    const d = await this.tenantPrisma.db.complianceDeadline.findFirst({
      where: { AND: [{ businessId, id }, reachWhere(actor)] },
      select: {
        clientId: true,
        source: true,
        dueOn: true,
        extendedDueOn: true,
        statutoryDueOn: true,
        paymentDueOn: true,
        status: true,
        archivedAt: true,
        remindersInherited: true,
        reminders: { select: { daysBefore: true, inApp: true, channels: true } },
        tasks: {
          where: { ...LIVE_TASK, status: 'OPEN' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, title: true, dueOn: true },
          take: 100,
        },
        recurrence: { select: { id: true, name: true } },
      },
    });
    if (!d) throw errors.notFound();
    await this.audit.log(
      'compliance.deadline.change-previewed',
      { type: 'compliance_deadline', id },
      { clientId: d.clientId },
    );
    const settings = await loadSettings(txOf(this.tenantPrisma.db), businessId);
    return changePreviewOf({ ...d, reminders: effectiveReminders(d, settings) }, body);
  }
}
