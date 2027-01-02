import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  CLASSIFICATION_LABEL,
  ComplianceFormulaRule,
  type FederalClassification,
  LLC_CLASSIFICATIONS,
  TAXED_AS,
  classificationOf,
} from '@firmivra/types';
import type {
  ComplianceApplicabilityRule,
  ComplianceApplicabilityRulePage,
  ComplianceApplicabilityRulesQuery,
  ComplianceClientRef,
  ComplianceDeadline,
  ComplianceOk,
  ComplianceRuleEvaluation,
  ComplianceSettings,
  ComplianceSuggestion,
  ComplianceSuggestionPage,
  ComplianceSuggestionsQuery,
  ConfirmSuggestionRequest,
  CreateApplicabilityRuleRequest,
  DismissSuggestionRequest,
  GenerateSuggestionsRequest,
  GenerateSuggestionsResult,
  UpdateApplicabilityRuleRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE, TenantPrisma } from '../database/database.module.js';
import { checkAssignee, isUniqueViolation, memberNames } from '../workspaces/common.js';
import { ComplianceDeadlineActionsService } from './compliance-deadline-actions.service.js';
import { words } from './compliance-explain.js';
import {
  type ComplianceActor,
  clientReach,
  clientRefSelect,
  firmToday,
  loadSettings,
  memberRefOf,
  remindersOf,
  toClientRef,
  txOf,
} from './compliance.mappers.js';
import {
  adjustForHoliday,
  day,
  dayText,
  errors,
  inFirm,
  isoDay,
  mapComplianceDbError,
  occurrences,
  toDay,
} from './compliance.shared.js';
import { type LibraryEntry, publishedEntry } from './compliance-published-entry.js';
import { auditChanges } from '../audit/audit-changes.js';
import {
  fiscalBasisOf,
  fiscalDueDate,
  fiscalReason,
  LIABILITY_YEAR_KEY,
  liabilityYearIssue,
  requiredLiabilityYear,
} from './compliance-fiscal.js';

const ruleInclude = {
  calendarEntry: { select: { id: true, name: true } },
  recurrence: { select: { id: true, name: true } },
} satisfies Prisma.ComplianceApplicabilityRuleInclude;
type RuleRow = Prisma.ComplianceApplicabilityRuleGetPayload<{ include: typeof ruleInclude }>;

/** Clients a generation looks at, and how long its transaction may run. */
const GENERATE_CLIENTS = 2_000;
const GENERATE_LIMITS = { timeout: 30_000 } as const;
const EVALUATE_CLIENTS = 5_000;

function toRule(r: RuleRow): ComplianceApplicabilityRule {
  const target = r.calendarEntry
    ? { kind: 'CALENDAR_ENTRY' as const, ...r.calendarEntry }
    : { kind: 'RECURRENCE' as const, ...(r.recurrence as { id: string; name: string }) };
  return {
    id: r.id,
    name: r.name,
    target,
    outcome: r.outcome,
    entityTypes: r.entityTypes,
    states: r.states,
    services: r.services,
    excludeStatuses: r.excludeStatuses,
    priorYearLiabilityOverCents: r.priorYearLiabilityOverCents,
    criteria: (r.criteria ?? {}) as Record<string, unknown>,
    active: r.active,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

interface ClientFacts {
  id: string;
  displayName: string;
  clientNumber: number;
  accountType: string;
  status: string;
  profile: { entityType: string | null; state: string | null } | null;
  complianceFacts?: {
    fiscalYearEndMonth: number | null;
    fiscalYearEndDay: number | null;
    priorYearTaxLiabilityCents: number | null;
    priorYearTaxYear: number | null;
  } | null;
  engagements: { service: { kind: string } }[];
}

type Decision =
  | { kind: 'MATCH'; reason: string }
  | { kind: 'REVIEW'; reason: string }
  | { kind: 'NO_MATCH' | 'EXCLUDED' };

/**
 * What a rule decides for a client, from the client's record. A rule never guesses: when the
 * client has no data for something the rule asks about (entity type, state, prior-year liability)
 * or the rule has conditions this firm's records cannot check (`criteria`), the client needs
 * review and nothing is generated silently.
 */
export function decide(
  rule: Pick<
    RuleRow,
    | 'name'
    | 'version'
    | 'entityTypes'
    | 'states'
    | 'services'
    | 'excludeStatuses'
    | 'priorYearLiabilityOverCents'
    | 'criteria'
  >,
  client: ClientFacts,
): Decision {
  const lower = (list: readonly string[]) => list.map((x) => x.toLowerCase());
  if (lower(rule.excludeStatuses).includes(client.status.toLowerCase())) {
    return { kind: 'EXCLUDED' };
  }
  // Every definite mismatch is a NO_MATCH; what the client's record cannot answer goes to staff
  // (the first such reason), and only after nothing else rules the client out.
  const parts: string[] = [];
  const unknown: string[] = [];
  if (rule.entityTypes.length > 0) {
    // CD-F14 (Octavia, Oct 28): classifications on both sides; an LLC is taxed by its election.
    const wanted = rule.entityTypes
      .map(classificationOf)
      .filter((x): x is FederalClassification => !!x && x !== 'LLC');
    const fits = (c: FederalClassification) => wanted.includes(c) || wanted.includes(TAXED_AS[c]);
    const raw = client.profile?.entityType ?? null;
    const has = classificationOf(raw);
    if (!raw) unknown.push("the client's entity type is not recorded");
    else if (has === null) {
      unknown.push(`the client's entity type "${raw.slice(0, 40)}" is not a tax classification`);
    } else if (has === 'LLC') {
      if (!LLC_CLASSIFICATIONS.some(fits)) return { kind: 'NO_MATCH' };
      unknown.push(
        'the client is an LLC without its tax classification (single-member, multi-member, S or C election)',
      );
    } else {
      if (!fits(has)) return { kind: 'NO_MATCH' };
      const taxed = TAXED_AS[has];
      parts.push(
        `entity ${CLASSIFICATION_LABEL[has]}${taxed !== has ? ` (taxed as ${CLASSIFICATION_LABEL[taxed]})` : ''}`,
      );
    }
  }
  const state = client.profile?.state ?? null;
  if (rule.states.length > 0) {
    if (!state) unknown.push("the client's state is not recorded");
    else if (!rule.states.includes(state.toUpperCase())) return { kind: 'NO_MATCH' };
    else parts.push(`state ${state.toUpperCase()}`);
  }
  if (rule.services.length > 0) {
    const kinds = client.engagements.map((e) => e.service.kind);
    const hit = rule.services.find((s) => kinds.includes(s));
    if (!hit) return { kind: 'NO_MATCH' };
    parts.push(`service ${words(hit)}`);
  }
  const criteriaObj = (rule.criteria ?? {}) as Record<string, unknown>;
  // Compliance Review 3, R09: an amount for another year than the one the rule needs is never
  // compared with the threshold: the client needs review.
  const yearIssue =
    rule.priorYearLiabilityOverCents !== null
      ? liabilityYearIssue(
          requiredLiabilityYear(criteriaObj),
          client.complianceFacts?.priorYearTaxYear,
        )
      : null;
  if (yearIssue) {
    unknown.push(yearIssue);
  } else if (rule.priorYearLiabilityOverCents !== null) {
    const cents = client.complianceFacts?.priorYearTaxLiabilityCents;
    if (cents === null || cents === undefined) {
      unknown.push("the client's prior-year tax liability is not recorded");
    } else if (cents <= rule.priorYearLiabilityOverCents) {
      return { kind: 'NO_MATCH' };
    } else {
      const year = requiredLiabilityYear(criteriaObj);
      parts.push(
        `prior-year liability over $${(rule.priorYearLiabilityOverCents / 100).toLocaleString('en-US')}${year ? ` (${year} liability)` : ''}`,
      );
    }
  }
  const criteria = Object.keys(criteriaObj);
  const ruleFiscalMonth = criteriaObj['fiscalYearEndMonth'] ?? criteriaObj['fiscalYear'];
  if (ruleFiscalMonth !== undefined) {
    const clientFiscalMonth = client.complianceFacts?.fiscalYearEndMonth;
    if (clientFiscalMonth === null || clientFiscalMonth === undefined) {
      unknown.push("the client's fiscal year end is not recorded");
    } else if (Number(ruleFiscalMonth) !== clientFiscalMonth) {
      return { kind: 'NO_MATCH' };
    } else {
      parts.push(`fiscal year end month ${clientFiscalMonth}`);
    }
  }
  const otherCriteria = criteria.filter(
    (c) => c !== 'fiscalYearEndMonth' && c !== 'fiscalYear' && c !== LIABILITY_YEAR_KEY,
  );
  if (otherCriteria.length > 0)
    unknown.push(`staff must check ${otherCriteria.slice(0, 5).join(', ')}`);
  if (unknown.length > 0) return { kind: 'REVIEW', reason: `${tag(rule)}: ${unknown[0]}` };
  return {
    kind: 'MATCH',
    reason: `${tag(rule)} applies${parts.length ? `: ${parts.join(', ')}` : ''}`,
  };
}

/** A record an earlier run of the rule left for a client. */
type EarlierRecord = Pick<
  Prisma.ComplianceApplicabilityRecordGetPayload<object>,
  'id' | 'clientId' | 'dueOn' | 'decision' | 'reason' | 'decidedByUserId'
>;

/**
 * Whether a run decides this record again: it still needs review. A run by the fiscal year-end
 * takes only the ones whose date it calculated; a date staff gave stays theirs.
 */
const isOpenReview = (r: EarlierRecord, byFiscal: boolean) =>
  r.decision === 'NEEDS_REVIEW' && (!byFiscal || fiscalBasisOf(r.reason) !== null);

/** Closed by a later run of the rule, not dismissed by a person. */
const closedByRule = (r: EarlierRecord) => r.decision === 'DISMISSED' && r.decidedByUserId === null;

/**
 * R08: whether a suggestion holds the calendar-year date used while the client's fiscal year-end
 * was unknown, and the year-end saved since then gives another date. Confirming it would make the
 * deadline on the wrong day.
 */
function isOutdated(
  record: {
    dueOn: Date;
    decision: string;
    reason: string;
    rule: { calendarEntry: { rule: unknown; calendar: { effectiveYear: number } } | null };
  },
  client: {
    accountType: string;
    complianceFacts: { fiscalYearEndMonth: number | null; fiscalYearEndDay: number | null } | null;
  },
): boolean {
  const entry = record.rule.calendarEntry;
  if (record.decision !== 'NEEDS_REVIEW' || fiscalBasisOf(record.reason) !== 'UNKNOWN')
    return false;
  const formula = ComplianceFormulaRule.safeParse(entry?.rule).data;
  if (!entry || !formula) return false;
  const now = fiscalDueDate(
    formula,
    entry.calendar.effectiveYear,
    client.complianceFacts,
    client.accountType,
  );
  return now.basis === 'FISCAL_YEAR' && now.dueOn !== isoDay(record.dueOn);
}

const tag = (rule: { name: string; version: number }) =>
  `Rule "${rule.name.slice(0, 80)}" v${rule.version}`;

/**
 * Applicability rules (Frame 3) and the suggestions queue: which clients get, or are only
 * suggested, a library entry's or a recurring definition's deadline. Government dates are never
 * assigned to everyone: a rule suggests (or, as APPLY, makes the deadline) only for clients it
 * matches, and flags the rest for review. Staff read the queue and confirm or dismiss for the
 * clients they reach; Owner and Admin manage the rules.
 */
@Injectable()
export class ComplianceRulesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly tenantPrisma: TenantPrisma,
    private readonly audit: AuditService,
    private readonly deadlines: ComplianceDeadlineActionsService,
  ) {}

  // ---------- Rules ----------

  async list(
    businessId: string,
    q: z.output<typeof ComplianceApplicabilityRulesQuery>,
  ): Promise<ComplianceApplicabilityRulePage> {
    const db = this.tenantPrisma.db;
    const where: Prisma.ComplianceApplicabilityRuleWhereInput = {
      businessId,
      ...(q.active !== undefined ? { active: q.active } : {}),
      ...(q.calendarEntryId ? { calendarEntryId: q.calendarEntryId } : {}),
      ...(q.recurrenceId ? { recurrenceId: q.recurrenceId } : {}),
      ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      db.complianceApplicabilityRule.findMany({
        where,
        include: ruleInclude,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.complianceApplicabilityRule.count({ where }),
    ]);
    return { items: rows.map(toRule), total, page: q.page, pageSize: q.pageSize };
  }

  async get(businessId: string, id: string): Promise<ComplianceApplicabilityRule> {
    const row = await this.tenantPrisma.db.complianceApplicabilityRule.findFirst({
      where: { businessId, id },
      include: ruleInclude,
    });
    if (!row) throw errors.notFound();
    return toRule(row);
  }

  private async checkTarget(
    tx: TxClient,
    businessId: string,
    target: { calendarEntryId?: string | undefined; recurrenceId?: string | undefined },
  ) {
    if (target.calendarEntryId) {
      const entry = await tx.complianceCalendarEntry.findFirst({
        where: { businessId, id: target.calendarEntryId },
        select: { id: true },
      });
      if (!entry) throw errors.notFound();
    }
    if (target.recurrenceId) {
      const rec = await tx.complianceRecurrence.findFirst({
        where: { businessId, id: target.recurrenceId },
        select: { isTemplate: true },
      });
      if (!rec) throw errors.notFound();
      if (rec.isTemplate) throw errors.recurrenceState('A template makes no deadlines');
    }
  }

  async create(
    businessId: string,
    actor: ComplianceActor,
    body: z.output<typeof CreateApplicabilityRuleRequest>,
  ): Promise<ComplianceApplicabilityRule> {
    try {
      const row = await inFirm(this.database, businessId, async (tx) => {
        const target =
          body.target.kind === 'CALENDAR_ENTRY'
            ? { calendarEntryId: body.target.id }
            : { recurrenceId: body.target.id };
        await this.checkTarget(tx, businessId, target);
        const created = await tx.complianceApplicabilityRule.create({
          data: {
            businessId,
            name: body.name,
            calendarEntryId: target.calendarEntryId ?? null,
            recurrenceId: target.recurrenceId ?? null,
            outcome: body.outcome,
            entityTypes: body.entityTypes,
            states: body.states,
            services: body.services,
            excludeStatuses: body.excludeStatuses,
            priorYearLiabilityOverCents: body.priorYearLiabilityOverCents ?? null,
            criteria: body.criteria as Prisma.InputJsonValue,
            active: body.active,
            createdByUserId: actor.userId,
          },
          include: ruleInclude,
        });
        await this.audit.logIn(
          tx,
          'compliance.rule.created',
          { type: 'compliance_rule', id: created.id },
          { outcome: body.outcome },
        );
        return created;
      });
      return toRule(row);
    } catch (error) {
      return mapComplianceDbError(error);
    }
  }

  async update(
    businessId: string,
    id: string,
    body: z.output<typeof UpdateApplicabilityRuleRequest>,
  ): Promise<ComplianceApplicabilityRule> {
    try {
      const row = await inFirm(this.database, businessId, async (tx) => {
        const found = await tx.complianceApplicabilityRule.findFirst({ where: { businessId, id } });
        if (!found) throw errors.notFound();
        // The database raises the rule's version when anything that decides a match changes.
        const updated = await tx.complianceApplicabilityRule.update({
          where: { businessId_id: { businessId, id } },
          data: {
            ...body,
            criteria:
              body.criteria === undefined ? undefined : (body.criteria as Prisma.InputJsonValue),
          },
          include: ruleInclude,
        });
        await this.audit.logIn(
          tx,
          'compliance.rule.updated',
          { type: 'compliance_rule', id },
          // R03b: each changed field's old and new value, and the rule's version.
          {
            ...auditChanges(found, updated, {
              fields: Object.keys(body),
              quote: ['description'],
            }),
            version: updated.version,
          },
        );
        return updated;
      });
      return toRule(row);
    } catch (error) {
      return mapComplianceDbError(error);
    }
  }

  private clientsOf(tx: TxClient, businessId: string, actor: ComplianceActor, take: number) {
    return tx.client.findMany({
      where: { businessId, archivedAt: null, ...clientReach(actor) },
      select: {
        ...clientRefSelect,
        status: true,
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
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take,
    });
  }

  /** Which of the caller's clients the rule matches. Writes nothing. */
  async evaluate(
    businessId: string,
    actor: ComplianceActor,
    id: string,
  ): Promise<ComplianceRuleEvaluation> {
    const db = this.tenantPrisma.db;
    const rule = await db.complianceApplicabilityRule.findFirst({
      where: { businessId, id },
      include: ruleInclude,
    });
    if (!rule) throw errors.notFound();
    const clients = await this.clientsOf(txOf(db), businessId, actor, EVALUATE_CLIENTS);
    const matching: ComplianceClientRef[] = [];
    const review: { client: ComplianceClientRef; reason: string }[] = [];
    let matchingCount = 0;
    let reviewCount = 0;
    let excluded = 0;
    for (const c of clients) {
      const d = decide(rule, c);
      if (d.kind === 'MATCH') {
        matchingCount += 1;
        if (matching.length < 100) matching.push(toClientRef(c));
      } else if (d.kind === 'REVIEW') {
        reviewCount += 1;
        if (review.length < 100) review.push({ client: toClientRef(c), reason: d.reason });
      } else if (d.kind === 'EXCLUDED') excluded += 1;
    }
    await this.audit.log(
      'compliance.rule.evaluated',
      { type: 'compliance_rule', id },
      { matching: matchingCount, needsReview: reviewCount },
    );
    return {
      ruleId: id,
      ruleVersion: rule.version,
      matchingCount,
      matching,
      needsReviewCount: reviewCount,
      needsReview: review,
      excludedCount: excluded,
    };
  }

  // ---------- Suggestions ----------

  private suggestionOf(
    r: Prisma.ComplianceApplicabilityRecordGetPayload<{ include: typeof recordInclude }>,
    names: Map<string, string>,
  ): ComplianceSuggestion {
    return {
      id: r.id,
      client: toClientRef(r.client),
      rule: { id: r.rule.id, name: r.rule.name, version: r.ruleVersion },
      name: r.rule.calendarEntry?.name ?? r.rule.recurrence?.name ?? r.rule.name,
      dueOn: day(r.dueOn) as string,
      decision: r.decision,
      reason: r.reason,
      deadlineId: r.deadlineId,
      decidedBy: memberRefOf(names, r.decidedByUserId),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async suggestions(
    businessId: string,
    actor: ComplianceActor,
    q: z.output<typeof ComplianceSuggestionsQuery>,
  ): Promise<ComplianceSuggestionPage> {
    const db = this.tenantPrisma.db;
    const where: Prisma.ComplianceApplicabilityRecordWhereInput = {
      businessId,
      client: { archivedAt: null, ...clientReach(actor) },
      decision: q.decision === 'OPEN' ? { in: ['SUGGESTED', 'NEEDS_REVIEW'] } : q.decision,
      ...(q.clientId ? { clientId: q.clientId } : {}),
      ...(q.ruleId ? { ruleId: q.ruleId } : {}),
    };
    const [rows, total] = await Promise.all([
      db.complianceApplicabilityRecord.findMany({
        where,
        include: recordInclude,
        orderBy: [{ dueOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.complianceApplicabilityRecord.count({ where }),
    ]);
    const names = await memberNames(
      txOf(db),
      businessId,
      rows.map((r) => r.decidedByUserId),
    );
    await this.audit.log(
      'compliance.suggestions.listed',
      { type: 'compliance' },
      { count: rows.length },
    );
    return {
      items: rows.map((r) => this.suggestionOf(r, names)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  /**
   * Runs a rule for one due date over the caller's clients: each match is suggested (or, for an
   * APPLY rule, gets its deadline at once) and each client needing review is flagged. A client
   * with a suggested, confirmed or dismissed record for the rule and date is left alone, so
   * running it again adds nothing. One still needing review is decided again from the client's
   * record as it is now (R08, R09): a fact saved since then gives the right date and decision.
   */
  async generate(
    businessId: string,
    actor: ComplianceActor,
    body: z.output<typeof GenerateSuggestionsRequest>,
  ): Promise<GenerateSuggestionsResult> {
    try {
      return await this.database.withScope(
        { kind: 'business', businessId },
        async (tx) => {
          const rule = await tx.complianceApplicabilityRule.findFirst({
            where: { businessId, id: body.ruleId },
            include: {
              calendarEntry: { include: { calendar: true } },
              recurrence: true,
            },
          });
          if (!rule) throw errors.notFound();
          if (!rule.active) throw errors.ruleInactive();
          // Compliance Review 3, R08: a formula entry (the 15th day of the 3rd month after the
          // year-end) asked for with no date counts from each client's saved fiscal year-end.
          const live = await this.published(tx, rule.calendarEntry);
          const entry = live?.entry ?? null;
          const formula =
            entry?.ruleKind === 'FORMULA' && !body.dueOn
              ? ComplianceFormulaRule.safeParse(entry.rule).data
              : undefined;
          const byFiscal = entry && formula ? { entry, formula } : null;
          const fixed = byFiscal
            ? null
            : await this.target(tx, { ...rule, calendarEntry: entry }, body.dueOn);
          // The rule names an earlier version of its calendar: what that version's date suggested
          // is decided again on the published one's.
          const moved = entry !== null && entry.id !== rule.calendarEntryId;
          const onLibraryDate = moved && entry.dueOn !== null;
          const settings = await loadSettings(tx, businessId);
          const clients = await this.clientsOf(tx, businessId, actor, GENERATE_CLIENTS);
          // A client that already has this deadline for this date needs no record. For a
          // formula, any deadline of the entry (or record of the rule) counts, so a changed
          // fiscal year-end never makes a second one: the historical date stays as it was.
          const sameDate = fixed
            ? {
                OR: [
                  { statutoryDueOn: fixed.statutoryOn },
                  { statutoryDueOn: null, dueOn: fixed.statutoryOn },
                ],
              }
            : {};
          const have = new Set(
            (
              await tx.complianceDeadline.findMany({
                where: {
                  businessId,
                  ...(entry
                    ? {
                        OR: [
                          { calendarEntryId: entry.id, ...sameDate },
                          {
                            calendarEntryId: { in: live?.earlierIds ?? [] },
                            ...(onLibraryDate ? {} : sameDate),
                          },
                        ],
                      }
                    : { recurrenceId: rule.recurrenceId, ...sameDate }),
                },
                select: { clientId: true },
              })
            ).map((r) => r.clientId),
          );
          const records = new Map<string, EarlierRecord[]>();
          for (const r of await tx.complianceApplicabilityRecord.findMany({
            where: {
              businessId,
              ruleId: rule.id,
              ...(fixed && !onLibraryDate ? { dueOn: fixed.statutoryOn } : {}),
            },
            select: {
              id: true,
              clientId: true,
              dueOn: true,
              decision: true,
              reason: true,
              decidedByUserId: true,
            },
          })) {
            records.set(r.clientId, [...(records.get(r.clientId) ?? []), r]);
          }
          let closed = 0;
          // The database keeps a record's date, so a review whose date moved, or whose rule no
          // longer matches, is closed with why (by nobody: a person's dismissal is never undone).
          const close = async (list: EarlierRecord[], why: string) => {
            for (const r of list) {
              await tx.complianceApplicabilityRecord.update({
                where: { id: r.id },
                data: {
                  decision: 'DISMISSED',
                  reason: why.slice(0, 500),
                  decidedByUserId: null,
                  decidedAt: new Date(),
                },
              });
              closed += 1;
            }
          };
          const result = { suggested: 0, needsReview: 0, applied: 0, alreadyDecided: 0 };
          const items: GenerateSuggestionsResult['items'] = [];
          for (const c of clients) {
            const d = decide(rule, c);
            const earlier = records.get(c.id) ?? [];
            const open = earlier.filter(
              (r) =>
                isOpenReview(r, byFiscal !== null) ||
                (r.decision === 'SUGGESTED' &&
                  (byFiscal ? moved && fiscalBasisOf(r.reason) !== null : onLibraryDate)),
            );
            const settled =
              have.has(c.id) || earlier.some((r) => !open.includes(r) && !closedByRule(r));
            if (d.kind !== 'MATCH' && d.kind !== 'REVIEW') {
              if (!settled) await close(open, `${tag(rule)}: it no longer applies to the client`);
              continue;
            }
            if (settled) {
              result.alreadyDecided += 1;
              continue;
            }
            const fiscal = byFiscal
              ? fiscalDueDate(
                  byFiscal.formula,
                  byFiscal.entry.calendar.effectiveYear,
                  c.complianceFacts ?? null,
                  c.accountType,
                )
              : null;
            const at =
              byFiscal && fiscal ? this.entryTarget(byFiscal.entry, toDay(fiscal.dueOn)) : fixed;
            if (!at) throw errors.dueDateRequired();
            // An unknown fiscal year-end is never a firm date: the client needs review.
            const decision = fiscal
              ? {
                  kind: fiscal.basis === 'UNKNOWN' ? ('REVIEW' as const) : d.kind,
                  reason: `${d.reason}; ${fiscalReason(fiscal)}`,
                }
              : d;
            const same = earlier.find((r) => r.dueOn.getTime() === at.statutoryOn.getTime());
            await close(
              open.filter((r) => r !== same),
              `Replaced: the due date is now ${dayText(isoDay(at.statutoryOn))}`,
            );
            if (same?.decision === 'SUGGESTED') {
              result.alreadyDecided += 1;
              continue;
            }
            const reason = decision.reason.slice(0, 500);
            const record = async (
              outcome:
                | { decision: 'NEEDS_REVIEW' | 'SUGGESTED' }
                | { decision: 'CONFIRMED'; deadlineId: string },
            ) => {
              const data = {
                ruleVersion: rule.version,
                reason,
                deadlineId: null,
                ...outcome,
                decidedByUserId: outcome.decision === 'CONFIRMED' ? actor.userId : null,
                decidedAt: outcome.decision === 'CONFIRMED' ? new Date() : null,
              };
              if (same) {
                await tx.complianceApplicabilityRecord.update({ where: { id: same.id }, data });
              } else {
                await tx.complianceApplicabilityRecord.create({
                  data: {
                    businessId,
                    clientId: c.id,
                    ruleId: rule.id,
                    dueOn: at.statutoryOn,
                    ...data,
                  },
                });
              }
            };
            let made: 'SUGGESTED' | 'NEEDS_REVIEW' | 'CONFIRMED';
            if (decision.kind === 'REVIEW') {
              const waiting = same !== undefined && open.includes(same);
              if (!waiting || same.reason !== reason) await record({ decision: 'NEEDS_REVIEW' });
              if (waiting) {
                result.alreadyDecided += 1;
                continue;
              }
              result.needsReview += 1;
              made = 'NEEDS_REVIEW';
            } else if (rule.outcome === 'APPLY') {
              const client = await tx.client.findFirstOrThrow({
                where: { businessId, id: c.id },
                select: { id: true, assignedUserId: true },
              });
              const deadlineId = await this.deadlines.makeFromRule(
                tx,
                businessId,
                actor,
                settings,
                { client, ...at.deadline(settings), applicabilityReason: decision.reason },
              );
              await record({ decision: 'CONFIRMED', deadlineId });
              result.applied += 1;
              made = 'CONFIRMED';
            } else {
              await record({ decision: 'SUGGESTED' });
              result.suggested += 1;
              made = 'SUGGESTED';
            }
            if (items.length < 100) {
              items.push({
                client: toClientRef(c),
                dueOn: isoDay(at.statutoryOn),
                decision: made,
                fiscalYearEnd: fiscal?.yearEnd ?? null,
                basis: fiscal?.basis ?? null,
              });
            }
          }
          await tx.complianceLog.create({
            data: {
              businessId,
              kind: 'GENERATE',
              outcome: 'SUCCESS',
              calendarId: entry?.calendarId ?? null,
              recurrenceId: rule.recurrenceId,
              message: 'A rule was run for a due date',
              // CD-F16: the rule's version then, shown beside its name now.
              details: { ruleId: rule.id, ruleVersion: rule.version, ...result },
              actorUserId: actor.userId,
            },
          });
          await this.audit.logIn(
            tx,
            'compliance.suggestions.generated',
            { type: 'compliance_rule', id: rule.id },
            { ...result, closedReviews: closed },
          );
          return {
            ruleId: rule.id,
            dueOn: fixed ? isoDay(fixed.statutoryOn) : null,
            ...result,
            items,
          };
        },
        GENERATE_LIMITS,
      );
    } catch (error) {
      return mapComplianceDbError(error);
    }
  }

  /** The rule's library entry in its calendar's published version, or 409 CALENDAR_NOT_PUBLISHED. */
  private async published(tx: TxClient, entry: LibraryEntry | null) {
    if (!entry) return null;
    const live = await publishedEntry(tx, entry);
    if (!live) throw errors.calendarNotPublished();
    return live;
  }

  /** The statutory date and the deadline's fields from the rule's entry or recurrence. */
  private async target(
    tx: TxClient,
    rule: Prisma.ComplianceApplicabilityRuleGetPayload<{
      include: { calendarEntry: { include: { calendar: true } }; recurrence: true };
    }>,
    asked: string | undefined,
  ) {
    const entry = rule.calendarEntry;
    const rec = rule.recurrence;
    if (entry) {
      // A fixed date is the library's; any other entry needs the date given (never invented).
      const statutory = entry.dueOn ?? (asked ? toDay(asked) : null);
      if (!statutory) throw errors.dueDateRequired();
      if (entry.dueOn && asked && asked !== day(entry.dueOn)) {
        throw errors.invalid('dueOn', "The library entry's date is fixed: leave the date out");
      }
      return this.entryTarget(entry, statutory);
    }
    return this.recurrenceTarget(rec, asked, await firmToday(tx, rule.businessId));
  }

  /** A library entry's deadline on its statutory date. */
  private entryTarget(
    entry: Prisma.ComplianceCalendarEntryGetPayload<{ include: { calendar: true } }>,
    statutory: Date,
  ) {
    const cal = entry.calendar;
    return {
      statutoryOn: statutory,
      deadline: (settings: ComplianceSettings) => ({
        name: entry.name,
        type: entry.type,
        source: cal.family === 'FIRM_INTERNAL' ? ('FIRM' as const) : ('GOVERNMENT' as const),
        description: entry.description,
        relatedForm: entry.form,
        agency: cal.authority,
        jurisdiction: cal.jurisdiction,
        state: cal.state,
        statutoryDueOn: statutory,
        dueOn: statutory,
        calendarEntryId: entry.id,
        recurrenceId: null,
        reminders: settings.defaultReminders,
        remindersInherited: true,
        createTask: false,
        taskTemplateId: null,
      }),
    };
  }

  /** A recurring definition's deadline on the date asked, or its next occurrence. */
  private recurrenceTarget(
    rec: Prisma.ComplianceApplicabilityRuleGetPayload<{
      include: { recurrence: true };
    }>['recurrence'],
    asked: string | undefined,
    today: Date,
  ) {
    const r = rec as NonNullable<typeof rec>;
    if (r.isTemplate) throw errors.recurrenceState('A template makes no deadlines');
    let statutory = asked ? toDay(asked) : null;
    if (!statutory && r.startOn && r.frequency !== 'AUTHORITY_DEFINED') {
      statutory =
        occurrences(
          {
            frequency: r.frequency,
            interval: r.interval,
            repeatRule: r.repeatRule as never,
            startOn: r.startOn,
            endMode: r.endMode,
            endAfterCount: r.endAfterCount,
            endOn: r.endOn,
            holidayRule: r.holidayRule,
          },
          { count: 1, notBefore: today },
        )[0]?.statutoryOn ?? null;
    }
    if (!statutory) throw errors.dueDateRequired();
    return {
      statutoryOn: statutory,
      deadline: () => ({
        name: r.name,
        type: r.type,
        source: 'FIRM' as const,
        description: r.description,
        relatedForm: r.relatedForm,
        agency: r.agency,
        jurisdiction: r.jurisdiction,
        state: r.state,
        statutoryDueOn: statutory,
        dueOn: adjustForHoliday(statutory, r.holidayRule),
        calendarEntryId: null,
        recurrenceId: r.id,
        assignedUserId: r.assignedUserId,
        clientVisible: r.clientVisible,
        reminders: remindersOf(r.reminders),
        remindersInherited: false,
        createTask: r.createTask,
        taskTemplateId: r.taskTemplateId,
      }),
    };
  }

  /** A suggestion the caller reaches and that still waits for a decision. */
  private async open(tx: TxClient, businessId: string, actor: ComplianceActor, id: string) {
    const record = await tx.complianceApplicabilityRecord.findFirst({
      where: { businessId, id, client: { archivedAt: null, ...clientReach(actor) } },
      include: {
        rule: {
          include: {
            calendarEntry: { include: { calendar: true } },
            recurrence: true,
          },
        },
      },
    });
    if (!record) throw errors.notFound();
    if (record.decision === 'CONFIRMED' || record.decision === 'DISMISSED') {
      throw errors.suggestionState('This suggestion has already been decided');
    }
    return record;
  }

  async confirm(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof ConfirmSuggestionRequest>,
  ): Promise<ComplianceDeadline> {
    try {
      return await inFirm(this.database, businessId, async (tx) => {
        const record = await this.open(tx, businessId, actor, id);
        const settings = await loadSettings(tx, businessId);
        const dueOn = day(record.dueOn) as string;
        const entry = (await this.published(tx, record.rule.calendarEntry))?.entry ?? null;
        // The published version has another date: the suggestion is from the one it replaced.
        if (entry?.dueOn && day(entry.dueOn) !== dueOn) throw errors.calendarNotPublished();
        const rule = { ...record.rule, calendarEntry: entry };
        const target = await this.target(tx, rule, dueOn);
        const client = await tx.client.findFirstOrThrow({
          where: { businessId, id: record.clientId },
          select: {
            id: true,
            assignedUserId: true,
            accountType: true,
            complianceFacts: { select: { fiscalYearEndMonth: true, fiscalYearEndDay: true } },
          },
        });
        if (isOutdated({ ...record, rule }, client)) throw errors.suggestionOutdated();
        // A person named here must be assignable (a rule's own default is only used when it is).
        if (body.assignedUserId) {
          await checkAssignee(tx, businessId, body.assignedUserId, client);
        }
        const made = target.deadline(settings);
        const deadlineId = await this.deadlines.makeFromRule(tx, businessId, actor, settings, {
          client,
          ...made,
          ...(body.assignedUserId !== undefined ? { assignedUserId: body.assignedUserId } : {}),
          ...(body.priority ? { priority: body.priority } : {}),
          ...(body.clientVisible !== undefined ? { clientVisible: body.clientVisible } : {}),
          applicabilityReason: record.reason,
        });
        await tx.complianceApplicabilityRecord.update({
          where: { id },
          data: {
            decision: 'CONFIRMED',
            deadlineId,
            decidedByUserId: actor.userId,
            decidedAt: new Date(),
          },
        });
        await this.audit.logIn(
          tx,
          'compliance.suggestion.confirmed',
          { type: 'compliance_suggestion', id },
          { clientId: record.clientId, deadlineId },
        );
        return this.deadlines.detailIn(tx, businessId, actor, deadlineId);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw errors.duplicate('This client already has that deadline for that date');
      }
      return mapComplianceDbError(error);
    }
  }

  async dismiss(
    businessId: string,
    actor: ComplianceActor,
    id: string,
    body: z.output<typeof DismissSuggestionRequest>,
  ): Promise<ComplianceOk> {
    await inFirm(this.database, businessId, async (tx) => {
      const record = await this.open(tx, businessId, actor, id);
      await tx.complianceApplicabilityRecord.update({
        where: { id },
        data: {
          decision: 'DISMISSED',
          reason: `Dismissed: ${body.reason}`.slice(0, 500),
          decidedByUserId: actor.userId,
          decidedAt: new Date(),
        },
      });
      await this.audit.logIn(
        tx,
        'compliance.suggestion.dismissed',
        { type: 'compliance_suggestion', id },
        { clientId: record.clientId },
      );
    });
    return { ok: true };
  }
}

const recordInclude = {
  client: { select: clientRefSelect },
  rule: {
    select: {
      id: true,
      name: true,
      calendarEntry: { select: { name: true } },
      recurrence: { select: { name: true } },
    },
  },
} satisfies Prisma.ComplianceApplicabilityRecordInclude;
