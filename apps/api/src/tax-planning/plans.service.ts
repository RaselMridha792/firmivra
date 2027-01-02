import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  type PlanClientFile,
  type PlanningGoal,
  type PlanVersionDetail,
  type PlanVersionRow,
  type SavingsEstimate,
  type TaxPlanClientView,
  type TaxPlanDetail,
  type TaxPlanEventList,
  type TaxPlanPage,
  type TaxPlanStatus,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { likeEscape } from '../clients/clients.service.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { MessagesService } from '../messages/messages.service.js';
import { Notifier } from '../notifications/notifier.js';
import {
  checkAssignee,
  checkMember,
  conflict,
  isUniqueViolation,
  lockClient,
  memberNames,
  memberRef,
  notFound,
  sentFields,
  toDay,
} from '../workspaces/common.js';
import { LIVE_DOCUMENT, portalLogin } from '../storage/document-records.js';
import { visible } from '../storage/my-documents.service.js';
import { inputDef } from './catalog.js';
import { freezeLayout, layoutFor } from './plan-layout.js';
import {
  type PlanShape,
  type TaxCtx,
  TaxPlanReadService,
  categoryOf,
  finalBlockersOf,
  planInclude,
} from './plan-read.service.js';
import type {
  AddStrategyBody,
  AttachDocumentBody,
  CreatePlanBody,
  CreatePlanRequestBody,
  DuplicatePlanBody,
  FinalizeBody,
  PlanReasonBody,
  PlanReviewBody,
  StaffApproveBody,
  RecordApprovalBody,
  UpdatePlanRequestBody,
  ReorderBody,
  SaveInputsBody,
  SendBody,
  SetStatusBody,
  ShareDocumentBody,
  TaxPlansListQuery,
  UpdatePlanBody,
  UpdateStrategyBody,
} from './tax-planning-input.js';
import {
  CLOSED_REASON,
  DISCLAIMER,
  estimateView,
  figuresOf,
  frozenReason,
  planTotals,
  todayIn,
  tpErrors,
  versionAwaitingApproval,
} from './tax-planning.common.js';
import { estimateStrategy } from './tax-tables.js';
import { clientRequestMoves } from './workflow.js';

type Out<S extends z.ZodType> = z.output<S>;

/** C09 (Review 2): the statuses a send for the client's review moves to Awaiting Client Review. */
const SENT_MOVES_TO_AWAITING: readonly string[] = [
  'DRAFT',
  'SCHEDULED',
  'IN_PROGRESS',
  'READY_FOR_REVIEW',
  'FINALIZED',
  'UNDER_REVIEW',
];

/** Review 2 workflow: what Send for Internal Review takes to Under Review. */
const REVIEWABLE: readonly string[] = ['IN_PROGRESS', 'FINALIZED', 'READY_FOR_REVIEW'];

/** C08, C27 (Review 2): the statuses finalizing moves to Finalized (not one already sent on). */
const FINALIZE_MOVES: readonly string[] = [
  'DRAFT',
  'SCHEDULED',
  'IN_PROGRESS',
  'UNDER_REVIEW',
  'READY_FOR_REVIEW',
  'FINALIZED',
];

/**
 * C27 (Review 2): from Finalized on, the plan's content (what the client sees and approves) is not
 * edited in place: Revise takes it back to work as a new version. Implementation tracking (a
 * strategy's status and date, documents, discussions, tasks, internal notes, the assignee and the
 * dates) goes on. Needs Review is the client's request: Start Revision opens it to change.
 * The rule and its words are in `frozenReason`. These are the plan fields that are its content.
 */
const CONTENT_FIELDS = [
  'name',
  'planYear',
  'planType',
  'filingStatus',
  'entityType',
  'goals',
  'otherGoal',
  'customGoals',
  'clientNotes',
] as const;
/**
 * Review 3 R13: a plan's custom goals (tax_plans.custom_goals) are the client's own goals. The
 * goal OTHER goes with them (on with any, off with none), and other_goal, kept for now, is the
 * first of them, as the database wants it (other_goal needs OTHER).
 */
const withOther = (goals: readonly PlanningGoal[], custom: readonly string[]): PlanningGoal[] => [
  ...goals.filter((g) => g !== 'OTHER'),
  ...(custom.length > 0 ? (['OTHER'] as const) : []),
];
/** The database's own rule for two goals that are the same: ignoring case and outer spaces. */
const sameGoals = (custom: readonly string[]): boolean =>
  new Set(custom.map((g) => g.trim().toLowerCase())).size !== custom.length;
/** The strategy fields that are content (the status and date are tracking, but not a decline). */
const STRATEGY_CONTENT_FIELDS = [
  'selected',
  'priority',
  'assumptions',
  'overrideSavingsCents',
  'overrideReason',
] as const;

/**
 * A plan's content as a version keeps it, comparable (C27): the snapshot's own content, without
 * the words the code supplies (labels, categories, the disclaimer), in a key order of its own
 * (jsonb reorders keys). What a send and Implemented check against.
 */
function planContent(snapshot: Snapshot): string {
  return JSON.stringify({
    planName: snapshot.planName,
    projectedSavingsCents: snapshot.projectedSavingsCents,
    strategies: snapshot.strategies.map((x) => [
      x.name,
      x.priority,
      x.estimate?.cents ?? null,
      x.assumptions ?? null,
    ]),
    inputs: (snapshot.inputs ?? []).map((i) => [
      i.key,
      i.kind,
      i.taxYear,
      i.amountCents,
      i.textValue ?? null,
      i.source ?? null,
      i.asOf ?? null,
      i.note ?? null,
    ]),
  });
}

/** The note for the client changed since a version was kept (one kept before R01 has none). */
const noteChanged = (kept: Snapshot, now: Snapshot): boolean =>
  kept.clientNotes !== undefined &&
  (kept.clientNotes?.trim() || null) !== (now.clientNotes?.trim() || null);

/** C27 (Review 2): what Revise takes back to In Progress, to be finalized again. */
const REVISABLE: readonly string[] = [
  'FINALIZED',
  'AWAITING_CLIENT',
  'IMPLEMENTED',
  'CLIENT_APPROVED',
];

/**
 * The moves the status route makes (Review 2's approved workflow). The workflow's own steps have
 * their routes: Send for Internal Review (Under Review), Send to Client (Awaiting Client Review),
 * a client's request (Needs Review), Record Client Approval (Client Approved). Implemented only
 * after the client's approval of the version sent (Client Approved).
 */
const NEXT_STATUS: Record<TaxPlanStatus, TaxPlanStatus[]> = {
  DRAFT: ['SCHEDULED', 'IN_PROGRESS', 'CLOSED'],
  SCHEDULED: ['DRAFT', 'IN_PROGRESS', 'CLOSED'],
  IN_PROGRESS: ['DRAFT', 'SCHEDULED', 'CLOSED'],
  UNDER_REVIEW: ['IN_PROGRESS', 'CLOSED'],
  AWAITING_CLIENT: ['IN_PROGRESS', 'READY_FOR_REVIEW', 'CLOSED'],
  READY_FOR_REVIEW: ['IN_PROGRESS', 'CLOSED'],
  // S2 (Review 2 C27): a finalized plan is sent, closed, or revised back to work.
  FINALIZED: ['IN_PROGRESS', 'CLOSED'],
  CLIENT_APPROVED: ['IN_PROGRESS', 'IMPLEMENTED', 'CLOSED'],
  IMPLEMENTED: ['IN_PROGRESS', 'CLOSED'],
  CLOSED: [],
};

const money = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(cents / 100);

/** What a version keeps: the plan as it was, in the shape of PlanVersionDetail. */
export type Snapshot = Omit<
  PlanVersionDetail,
  'version' | 'event' | 'taxYear' | 'sourceDataAsOf' | 'createdBy' | 'createdAt'
> & {
  /**
   * Review 3 (R01): the client's name and the note written for the client, as they were, for the
   * version's PDF. A version kept before R01 has neither.
   */
  clientName?: string | null;
  clientNotes?: string | null;
  /**
   * Review 3 R04: the plan's files shared with the client when the version was kept. A version
   * kept before R04 has none on record.
   */
  sharedDocuments?: PlanClientFile[];
};

/** The plans: list, create, change, figures, strategies, documents, status, versions and delivery. */
@Injectable()
export class TaxPlansService {
  private readonly logger = new Logger(TaxPlansService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly read: TaxPlanReadService,
    private readonly audit: AuditService,
    private readonly messages: MessagesService,
    @Inject(ENV) private readonly env: Env,
    private readonly notifier: Notifier,
  ) {}

  /** P4-8: the plan's page in the client's portal (`{PORTAL_BASE_URL}/{slug}/tax-plans/{id}`). */
  private async portalPlanLink(ctx: TaxCtx, id: string): Promise<string> {
    const firm = await ctx.tx.business.findFirst({
      where: { id: ctx.businessId },
      select: { slug: true },
    });
    return `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${firm?.slug ?? ''}/tax-plans/${id}`;
  }

  private run<T>(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    fn: (ctx: TaxCtx) => Promise<T>,
  ): Promise<T> {
    return this.read.inFirm(businessId, async (tx) =>
      fn(await this.read.ctx(tx, businessId, tenant, userId)),
    );
  }

  /** C27 (Review 2): one entry of the plan's history (tax_plan_events), in the same change. */
  private planEvent(
    ctx: TaxCtx,
    planId: string,
    kind:
      | 'STATUS'
      | 'REOPEN'
      | 'REVISE'
      | 'FINALIZE'
      | 'SEND'
      | 'ARCHIVE'
      | 'RESTORE'
      | 'REVIEW_REQUESTED'
      | 'INFO_REQUESTED'
      | 'CLIENT_REQUEST'
      | 'APPROVED'
      | 'STAFF_APPROVED'
      | 'DELIVERED',
    data: {
      fromStatus?: TaxPlanStatus | null;
      toStatus?: TaxPlanStatus | null;
      version?: number | null;
      reason?: string | null;
    } = {},
  ) {
    return ctx.tx.taxPlanEvent.create({
      data: {
        businessId: ctx.businessId,
        planId,
        kind,
        fromStatus: data.fromStatus ?? null,
        toStatus: data.toStatus ?? null,
        version: data.version ?? null,
        reason: data.reason ?? null,
        actorUserId: ctx.actor.userId,
      },
    });
  }

  /** C27: 409 when the plan's content is frozen in its status (Revise or Start Revision first). */
  private frozen(plan: PlanShape): void {
    const message = frozenReason(plan.status);
    if (message) throw tpErrors.invalidStatus(message);
  }

  /** The plan locked for a change: the caller's own, not archived, not closed. */
  private async editable(ctx: TaxCtx, id: string, etag?: string): Promise<PlanShape> {
    await this.read.load(ctx, id);
    await ctx.tx.$queryRaw`
      SELECT 1 FROM tax_plans WHERE business_id = ${ctx.businessId}::uuid AND id = ${id}::uuid
      FOR UPDATE`;
    const plan = await this.read.load(ctx, id);
    if (plan.archivedAt) throw tpErrors.planArchived();
    if (plan.status === 'CLOSED') throw tpErrors.invalidStatus(CLOSED_REASON);
    if (etag !== undefined && etag !== plan.updatedAt.toISOString()) throw tpErrors.saveConflict();
    return plan;
  }

  /**
   * A change of the plan's content. Review 2 workflow: work begins by itself, so a Draft or
   * Scheduled plan is In Progress from its first change (in its history too).
   */
  async touch(ctx: TaxCtx, id: string) {
    const now = await ctx.tx.taxPlan.findFirst({
      where: { businessId: ctx.businessId, id },
      select: { status: true },
    });
    const begins = now?.status === 'DRAFT' || now?.status === 'SCHEDULED';
    await ctx.tx.taxPlan.update({
      where: { businessId_id: { businessId: ctx.businessId, id } },
      data: { updatedAt: new Date(), ...(begins ? { status: 'IN_PROGRESS' as const } : {}) },
      select: { id: true },
    });
    if (begins)
      await this.planEvent(ctx, id, 'STATUS', { fromStatus: now.status, toStatus: 'IN_PROGRESS' });
  }

  // ---------- Lists and reads ----------

  list(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    q: Out<typeof TaxPlansListQuery>,
  ): Promise<TaxPlanPage> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      const search = q.search ? likeEscape(q.search) : undefined;
      const where: Prisma.TaxPlanWhereInput = {
        businessId,
        client: { ...this.read.clientReach(ctx), ...(q.clientId ? { id: q.clientId } : {}) },
        ...(q.status ? { status: q.status } : {}),
        ...(q.planYear ? { planYear: q.planYear } : {}),
        ...(q.assignedUserId ? { assignedUserId: q.assignedUserId } : {}),
        ...(q.includeArchived ? {} : { archivedAt: null }),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { client: { displayName: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      };
      const [total, rows] = await Promise.all([
        ctx.tx.taxPlan.count({ where }),
        ctx.tx.taxPlan.findMany({
          where,
          include: planInclude,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]);
      // Review 3 R10: the list names the same status conflict the plan itself shows.
      const conflicts = await this.read.statusConflicts(ctx, rows);
      return {
        items: rows.map((r) => this.read.row(r, conflicts.get(r.id) ?? null)),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  async get(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<TaxPlanDetail> {
    const detail = await this.run(businessId, tenant, userId, (ctx) =>
      this.read.detailById(ctx, id),
    );
    await this.audit.log(
      'tax_plan.viewed',
      { type: 'tax_plan', id },
      { clientId: detail.client.id },
    );
    return detail;
  }

  // ---------- Create and change ----------

  create(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: Out<typeof CreatePlanBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.create) throw tpErrors.forbidden();
      const { tx } = ctx;
      const client = await tx.client.findFirst({
        where: { businessId, id: body.clientId, ...this.read.clientReach(ctx) },
        select: { id: true, archivedAt: true },
      });
      if (!client) throw notFound();
      if (client.archivedAt) throw conflict('CLIENT_ARCHIVED', 'Restore the client first');
      const locked = await lockClient(tx, businessId, body.clientId);
      if (!locked) throw notFound();
      if (body.assignedUserId) await checkAssignee(tx, businessId, body.assignedUserId, locked);
      const twin = await tx.taxPlan.findFirst({
        where: {
          businessId,
          clientId: body.clientId,
          planYear: body.planYear,
          name: { equals: body.name, mode: 'insensitive' },
          archivedAt: null,
        },
        select: { id: true },
      });
      if (twin) {
        if (!body.allowDuplicate) throw tpErrors.duplicatePlan();
        if (!ctx.perms.planningAdmin) throw tpErrors.forbidden();
      }
      // R13: the custom goals as sent; the one "Other" goal of before, alone, is the only one.
      const customGoals = body.customGoals ?? (body.otherGoal ? [body.otherGoal] : []);
      if (sameGoals(customGoals))
        throw tpErrors.invalid('customGoals', 'This goal is already on the plan');
      const plan = await tx.taxPlan.create({
        data: {
          businessId,
          clientId: body.clientId,
          name: body.name,
          planYear: body.planYear,
          planType: body.planType,
          filingStatus: body.filingStatus ?? null,
          entityType: body.entityType ?? null,
          goals: body.customGoals !== undefined ? withOther(body.goals, customGoals) : body.goals,
          otherGoal: customGoals[0] ?? null,
          customGoals,
          notes: body.notes ?? null,
          assignedUserId: body.assignedUserId ?? null,
          targetCompletionOn: body.targetCompletionOn ? toDay(body.targetCompletionOn) : null,
          nextDiscussionOn: body.nextDiscussionOn ? toDay(body.nextDiscussionOn) : null,
          createdByUserId: userId,
        },
        select: { id: true },
      });
      await this.audit.logIn(
        tx,
        'tax_plan.created',
        { type: 'tax_plan', id: plan.id },
        { clientId: body.clientId, planYear: body.planYear, status: 'DRAFT' },
      );
      return this.read.detailById(ctx, plan.id);
    });
  }

  update(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof UpdatePlanBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id, body.etag);
      if (CONTENT_FIELDS.some((k) => body[k] !== undefined)) this.frozen(plan);
      // R13: the custom goals sent replace the list and OTHER follows them. Without them, the
      // one "Other" goal of before is the list, and unchecking Other clears it.
      let goals = body.goals ?? plan.goals;
      let customGoals = plan.customGoals;
      if (body.customGoals !== undefined) {
        customGoals = body.customGoals;
        goals = withOther(goals, customGoals);
      } else {
        if (body.otherGoal !== undefined) customGoals = body.otherGoal ? [body.otherGoal] : [];
        if (!goals.includes('OTHER')) {
          if (body.otherGoal) throw tpErrors.invalid('goals', 'Choose Other to describe a goal');
          customGoals = [];
        }
      }
      if (sameGoals(customGoals))
        throw tpErrors.invalid('customGoals', 'This goal is already on the plan');
      const otherGoal = customGoals[0] ?? null;
      if (body.assignedUserId && body.assignedUserId !== plan.assignedUserId) {
        await checkAssignee(tx, businessId, body.assignedUserId, plan.client);
      }
      const name = body.name ?? plan.name;
      const planYear = body.planYear ?? plan.planYear;
      if (body.name !== undefined || body.planYear !== undefined)
        await this.nameIsFree(ctx, plan, name, planYear);
      await tx.taxPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          ...(body.name !== undefined ? { name } : {}),
          ...(body.planYear !== undefined ? { planYear } : {}),
          ...(body.planType !== undefined ? { planType: body.planType } : {}),
          ...(body.filingStatus !== undefined ? { filingStatus: body.filingStatus } : {}),
          ...(body.entityType !== undefined ? { entityType: body.entityType } : {}),
          goals,
          otherGoal,
          customGoals,
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          ...(body.clientNotes !== undefined ? { clientNotes: body.clientNotes } : {}),
          ...(body.assignedUserId !== undefined ? { assignedUserId: body.assignedUserId } : {}),
          ...(body.targetCompletionOn !== undefined
            ? {
                targetCompletionOn: body.targetCompletionOn ? toDay(body.targetCompletionOn) : null,
              }
            : {}),
          ...(body.nextDiscussionOn !== undefined
            ? { nextDiscussionOn: body.nextDiscussionOn ? toDay(body.nextDiscussionOn) : null }
            : {}),
        },
      });
      await this.audit.logIn(
        tx,
        'tax_plan.updated',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          fields: sentFields(body, [
            'name',
            'planYear',
            'planType',
            'filingStatus',
            'entityType',
            'goals',
            'otherGoal',
            'customGoals',
            'notes',
            'clientNotes',
            'assignedUserId',
            'targetCompletionOn',
            'nextDiscussionOn',
          ]),
        },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /** 409 when the client has another plan of this name for the year. */
  private async nameIsFree(ctx: TaxCtx, plan: PlanShape, name: string, planYear: number) {
    const twin = await ctx.tx.taxPlan.findFirst({
      where: {
        businessId: ctx.businessId,
        clientId: plan.clientId,
        planYear,
        name: { equals: name, mode: 'insensitive' },
        archivedAt: null,
        id: { not: plan.id },
      },
      select: { id: true },
    });
    if (twin) throw tpErrors.duplicatePlan();
  }

  /**
   * Review 3 (R02): the plan's own name and note for the client, changed from its document, in the
   * document's save (the caller has locked the plan and checked that its content may change). The
   * same rules and audit as `update`.
   */
  async changeTitleAndNote(
    ctx: TaxCtx,
    plan: PlanShape,
    change: { etag: string; name?: string | undefined; clientNotes?: string | null | undefined },
  ): Promise<void> {
    if (change.etag !== plan.updatedAt.toISOString()) throw tpErrors.saveConflict();
    const fields = sentFields(change, ['name', 'clientNotes']);
    if (fields.length === 0) return;
    if (change.name !== undefined) await this.nameIsFree(ctx, plan, change.name, plan.planYear);
    await ctx.tx.taxPlan.update({
      where: { businessId_id: { businessId: ctx.businessId, id: plan.id } },
      data: {
        ...(change.name !== undefined ? { name: change.name } : {}),
        ...(change.clientNotes !== undefined ? { clientNotes: change.clientNotes } : {}),
      },
    });
    await this.audit.logIn(
      ctx.tx,
      'tax_plan.updated',
      { type: 'tax_plan', id: plan.id },
      { clientId: plan.clientId, fields },
    );
  }

  saveInputs(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SaveInputsBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.viewInputs) throw tpErrors.financialRestricted();
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id, body.etag);
      this.frozen(plan);
      const seen = new Set<string>();
      body.inputs.forEach((input, i) => {
        const at = `inputs.${i}`;
        const def = inputDef(input.key);
        if (!def) throw tpErrors.invalid(`${at}.key`, 'This figure is not one the plan takes');
        if (def.type === 'MONEY' && input.amountCents == null)
          throw tpErrors.invalid(`${at}.amountCents`, 'Enter an amount');
        if (def.type === 'TEXT' && !input.textValue)
          throw tpErrors.invalid(`${at}.textValue`, 'Enter a value');
        if (input.kind === 'HISTORICAL' && input.taxYear >= plan.planYear)
          throw tpErrors.invalid(
            `${at}.taxYear`,
            'A historical figure is of a year before the plan’s',
          );
        if (input.kind === 'PROJECTED' && input.taxYear < plan.planYear)
          throw tpErrors.invalid(
            `${at}.taxYear`,
            'A projected figure is of the plan year or later',
          );
        if (input.kind === 'ADJUSTMENT' && !ctx.perms.override) throw tpErrors.overrideNotAllowed();
        const k = `${input.key}|${input.kind}|${input.taxYear}`;
        if (seen.has(k)) throw tpErrors.invalid(at, 'This figure is sent twice');
        seen.add(k);
      });
      for (const input of body.inputs) {
        const data = {
          amountCents: input.amountCents ?? null,
          textValue: input.textValue ?? null,
          source: input.source,
          asOf: input.asOf ? new Date(input.asOf) : null,
          note: input.note ?? null,
          enteredByUserId: userId,
        };
        await tx.taxPlanInput.upsert({
          where: {
            businessId_planId_key_kind_taxYear: {
              businessId,
              planId: id,
              key: input.key,
              kind: input.kind,
              taxYear: input.taxYear,
            },
          },
          create: {
            businessId,
            planId: id,
            key: input.key,
            kind: input.kind,
            taxYear: input.taxYear,
            ...data,
          },
          update: data,
        });
      }
      await this.touch(ctx, id);
      await this.audit.logIn(
        tx,
        'tax_plan.inputs_saved',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, keys: [...new Set(body.inputs.map((i) => i.key))].sort() },
      );
      return this.read.detailById(ctx, id);
    });
  }

  // ---------- Strategies ----------

  private async figures(ctx: TaxCtx, plan: PlanShape) {
    return figuresOf(await this.read.inputRows(ctx, plan.id), plan.planYear);
  }

  addStrategy(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof AddStrategyBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id);
      this.frozen(plan);
      const position = plan.strategies.reduce((m, s) => Math.max(m, s.position), -1) + 1;
      let created: { id: string };
      try {
        if (body.kind === 'LIBRARY') {
          const lib = await tx.taxPlanningStrategy.findFirst({
            where: { businessId, id: body.strategyId, active: true, archivedAt: null },
          });
          if (!lib) throw notFound();
          if (plan.strategies.some((s) => s.strategyId === lib.id))
            throw tpErrors.duplicateStrategy();
          const est = estimateStrategy({
            requiredInputs: lib.requiredInputs,
            planYear: plan.planYear,
            filingStatus: plan.filingStatus,
            figures: await this.figures(ctx, plan),
          });
          created = await tx.taxPlanStrategy.create({
            data: {
              businessId,
              planId: id,
              strategyId: lib.id,
              displayName: lib.name,
              priority: body.priority ?? lib.defaultPriority,
              estimatedSavingsCents: est.cents,
              estimateDataYear: est.cents === null ? null : est.dataYear,
              estimateCalculatedAt: est.cents === null ? null : new Date(),
              position,
            },
            select: { id: true },
          });
        } else {
          const estimate = body.estimatedSavingsCents ?? null;
          if (estimate !== null && !ctx.perms.override) throw tpErrors.overrideNotAllowed();
          created = await tx.taxPlanStrategy.create({
            data: {
              businessId,
              planId: id,
              customName: body.name,
              customCategory: body.category,
              displayName: body.name,
              priority: body.priority,
              assumptions: body.assumptions ?? null,
              position,
              ...(estimate !== null
                ? {
                    overrideSavingsCents: estimate,
                    overrideReason: 'Entered when the strategy was added',
                    overrideByUserId: userId,
                  }
                : {}),
            },
            select: { id: true },
          });
        }
      } catch (error) {
        if (isUniqueViolation(error)) throw tpErrors.duplicateStrategy();
        throw error;
      }
      await this.touch(ctx, id);
      await this.audit.logIn(
        tx,
        'tax_plan.strategy_added',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          planStrategyId: created.id,
          ...(body.kind === 'LIBRARY' ? { strategyId: body.strategyId } : { custom: true }),
        },
      );
      return this.read.detailById(ctx, id);
    });
  }

  updateStrategy(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    strategyId: string,
    body: Out<typeof UpdateStrategyBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id, body.etag);
      const cur = plan.strategies.find((s) => s.id === strategyId);
      if (!cur) throw notFound();
      const declines =
        body.status !== undefined &&
        body.status !== cur.status &&
        (body.status === 'DECLINED' || cur.status === 'DECLINED');
      if (STRATEGY_CONTENT_FIELDS.some((k) => body[k] !== undefined) || declines) this.frozen(plan);
      const data: Prisma.TaxPlanStrategyUncheckedUpdateInput = {};
      if (body.selected !== undefined) data.selected = body.selected;
      if (body.priority !== undefined) data.priority = body.priority;
      if (body.assumptions !== undefined) data.assumptions = body.assumptions;
      const status = body.status ?? cur.status;
      if (body.implementedOn && status !== 'IMPLEMENTED')
        throw tpErrors.invalid('implementedOn', 'Set the status to Implemented first');
      if (body.status !== undefined) {
        data.status = body.status;
        if (body.status === 'IMPLEMENTED')
          data.implementedOn = toDay(body.implementedOn ?? todayIn(ctx.timezone));
        else data.implementedOn = null;
      } else if (body.implementedOn !== undefined) {
        data.implementedOn = body.implementedOn ? toDay(body.implementedOn) : null;
        if (!body.implementedOn && cur.status === 'IMPLEMENTED')
          throw tpErrors.invalid('implementedOn', 'An implemented strategy has its date');
      }
      if (body.status === 'IMPLEMENTED' && body.implementedOn !== undefined && body.implementedOn)
        data.implementedOn = toDay(body.implementedOn);
      if (body.overrideSavingsCents !== undefined || body.overrideReason !== undefined) {
        if (!ctx.perms.override) throw tpErrors.overrideNotAllowed();
        if (body.overrideSavingsCents === undefined)
          throw tpErrors.invalid('overrideSavingsCents', 'Send the amount with its reason');
        if (body.overrideSavingsCents === null) {
          data.overrideSavingsCents = null;
          data.overrideReason = null;
          data.overrideByUserId = null;
        } else {
          data.overrideSavingsCents = body.overrideSavingsCents;
          data.overrideReason = body.overrideReason as string;
          data.overrideByUserId = userId;
        }
      }
      await tx.taxPlanStrategy.update({
        where: { businessId_id: { businessId, id: strategyId } },
        data,
      });
      await this.touch(ctx, id);
      await this.audit.logIn(
        tx,
        'tax_plan.strategy_updated',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          planStrategyId: strategyId,
          fields: sentFields(body, [
            'selected',
            'priority',
            'status',
            'assumptions',
            'implementedOn',
            'overrideSavingsCents',
          ]),
          overridden:
            body.overrideSavingsCents === undefined
              ? undefined
              : body.overrideSavingsCents !== null,
        },
      );
      return this.read.detailById(ctx, id);
    });
  }

  reorderStrategies(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof ReorderBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id, body.etag);
      this.frozen(plan);
      const have = new Set(plan.strategies.map((s) => s.id));
      if (
        body.ids.length !== have.size ||
        new Set(body.ids).size !== have.size ||
        body.ids.some((x) => !have.has(x))
      )
        throw tpErrors.invalid('ids', 'Send every strategy of the plan once');
      for (const [position, sid] of body.ids.entries()) {
        await tx.taxPlanStrategy.update({
          where: { businessId_id: { businessId, id: sid } },
          data: { position },
        });
      }
      await this.touch(ctx, id);
      await this.audit.logIn(
        tx,
        'tax_plan.strategies_reordered',
        { type: 'tax_plan', id },
        { clientId: plan.clientId },
      );
      return this.read.detailById(ctx, id);
    });
  }

  recalculate(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id);
      this.frozen(plan);
      const figures = await this.figures(ctx, plan);
      let updated = 0;
      for (const s of plan.strategies) {
        if (!s.strategyId) continue;
        const est = estimateStrategy({
          requiredInputs: s.strategy?.requiredInputs ?? [],
          planYear: plan.planYear,
          filingStatus: plan.filingStatus,
          figures,
        });
        await tx.taxPlanStrategy.update({
          where: { businessId_id: { businessId, id: s.id } },
          data: {
            estimatedSavingsCents: est.cents,
            estimateDataYear: est.cents === null ? null : est.dataYear,
            estimateCalculatedAt: est.cents === null ? null : new Date(),
          },
        });
        updated += 1;
      }
      await this.touch(ctx, id);
      await this.audit.logIn(
        tx,
        'tax_plan.recalculated',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, strategies: updated },
      );
      return this.read.detailById(ctx, id);
    });
  }

  // ---------- Documents ----------

  attachDocument(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof AttachDocumentBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id);
      const doc = await tx.document.findFirst({
        where: { businessId, id: body.documentId, clientId: plan.clientId },
        select: { id: true },
      });
      if (!doc) throw tpErrors.documentNotAllowed();
      if (body.planStrategyId && !plan.strategies.some((s) => s.id === body.planStrategyId))
        throw notFound();
      const where = {
        businessId_planId_documentId: { businessId, planId: id, documentId: body.documentId },
      };
      const data = {
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.planStrategyId !== undefined ? { planStrategyId: body.planStrategyId } : {}),
      };
      const oldId = body.replacesDocumentId;
      const old = oldId
        ? await tx.taxPlanDocument.findFirst({
            where: { businessId, planId: id, documentId: oldId },
            select: { category: true, planStrategyId: true },
          })
        : null;
      if (oldId) {
        if (!old) throw notFound();
        const newer = (await this.read.newerVersions(ctx, [oldId])).get(oldId);
        if (newer?.documentId !== body.documentId)
          throw tpErrors.invalid('documentId', 'This is not the newest version of that file');
      }
      await tx.taxPlanDocument.upsert({
        where,
        create: {
          businessId,
          planId: id,
          documentId: body.documentId,
          addedByUserId: userId,
          ...old,
          ...data,
        },
        update: data,
      });
      if (oldId) {
        await tx.taxPlanDocument.deleteMany({
          where: { businessId, planId: id, documentId: oldId },
        });
        await this.audit.logIn(
          tx,
          'tax_plan.document_detached',
          { type: 'tax_plan', id },
          { clientId: plan.clientId, documentId: oldId },
        );
      }
      await this.touch(ctx, id);
      await this.audit.logIn(
        tx,
        'tax_plan.document_attached',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, documentId: body.documentId },
      );
      return this.read.detailById(ctx, id);
    });
  }

  detachDocument(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    documentId: string,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id);
      const { count } = await tx.taxPlanDocument.deleteMany({
        where: { businessId, planId: id, documentId },
      });
      if (count === 0) throw notFound();
      await this.touch(ctx, id);
      await this.audit.logIn(
        tx,
        'tax_plan.document_detached',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, documentId },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /**
   * Review 3 R04: staff decide, file by file, whether the client sees a file attached to the
   * plan. A firm-only (internal) document is never shared. The client gets the shared files with
   * the next version sent; a file no longer shared is gone for them at once.
   */
  shareDocument(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    documentId: string,
    body: Out<typeof ShareDocumentBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.editable(ctx, id);
      const row = await tx.taxPlanDocument.findFirst({
        where: { businessId, planId: id, documentId },
        select: { sharedWithClient: true, document: { select: { direction: true } } },
      });
      if (!row) throw notFound();
      if (body.sharedWithClient && row.document.direction === 'INTERNAL')
        throw tpErrors.documentInternal();
      if (row.sharedWithClient === body.sharedWithClient) return this.read.detailById(ctx, id);
      await tx.taxPlanDocument.update({
        where: { businessId_planId_documentId: { businessId, planId: id, documentId } },
        data: { sharedWithClient: body.sharedWithClient },
      });
      // Who sees a file is not the plan's content: a finalized plan stays finalized after its
      // last change, and the etag others work from stays good.
      await this.audit.logIn(
        tx,
        body.sharedWithClient ? 'tax_plan.document_shared' : 'tax_plan.document_unshared',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, documentId },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /**
   * The plan's shared files that none of the client's portal logins can open any more, because
   * their access to the file was revoked or ended (the rule of My Documents). None for a client
   * with no active login.
   */
  private async accessEnded(
    tx: TxClient,
    businessId: string,
    clientId: string,
    files: readonly PlanClientFile[],
  ): Promise<Set<string>> {
    const ids = files.map((d) => d.documentId);
    if (ids.length === 0) return new Set();
    const accounts = await tx.clientAccount.findMany({
      where: { businessId, clientId, status: 'ACTIVE' },
      select: { id: true, userId: true },
    });
    if (accounts.length === 0) return new Set();
    const logins = await Promise.all(
      accounts.map((a) => portalLogin(tx, { businessId, clientAccountId: a.id, userId: a.userId })),
    );
    const sources = logins
      .flatMap((login) => [visible(login, 'FIRM'), visible(login, 'MINE')])
      .filter((w) => w !== null);
    const open = await tx.document.findMany({
      where: { businessId, id: { in: ids }, OR: sources },
      select: { id: true },
    });
    const opens = new Set(open.map((d) => d.id));
    return new Set(ids.filter((id) => !opens.has(id)));
  }

  /**
   * Review 3 R04: the Client Plan. Exactly what the client is given if the plan is sent as it
   * stands (the content the PDF and the portal show), next to what they have now.
   */
  async clientView(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<TaxPlanClientView> {
    const out = await this.run(businessId, tenant, userId, async (ctx) => {
      const plan = await this.read.load(ctx, id);
      const { snapshot } = await this.snapshotOf(ctx, plan);
      const given = await ctx.tx.taxPlanVersion.findFirst({
        where: { businessId, planId: id, event: { in: ['SENT', 'DELIVERED'] } },
        orderBy: { version: 'desc' },
        select: { version: true, createdAt: true, snapshot: true },
      });
      const inPlan = snapshot.sharedDocuments ?? [];
      const ended = await this.accessEnded(ctx.tx, businessId, plan.clientId, inPlan);
      const documents = inPlan.map((d) =>
        ended.has(d.documentId) ? { ...d, accessEnded: true } : d,
      );
      const sentSnapshot = given ? (given.snapshot as unknown as Snapshot) : null;
      const shared = new Map(documents.map((d) => [d.documentId, d]));
      const sentWith = sentSnapshot?.sharedDocuments ?? [];
      // What the client can open now: the files sent with that version that are still shared and
      // whose access was not ended.
      const sentDocuments = sentWith.flatMap((d) => {
        const file = shared.get(d.documentId);
        return file && !file.accessEnded ? [file] : [];
      });
      const ids = (files: PlanClientFile[]) =>
        files
          .map((d) => d.documentId)
          .sort()
          .join();
      const view = {
        planName: snapshot.planName,
        planYear: plan.planYear,
        clientName: plan.client.displayName,
        clientNotes: snapshot.clientNotes?.trim() || null,
        strategies: snapshot.strategies.map((s) => ({
          name: s.name,
          category: s.category,
          estimatedSavingsCents: s.estimate.cents,
        })),
        projectedSavingsCents: snapshot.projectedSavingsCents,
        disclaimer: snapshot.disclaimer,
        documents,
        sent:
          given && sentSnapshot
            ? {
                version: given.version,
                sentAt: given.createdAt.toISOString(),
                documents: sentDocuments,
                changedSince:
                  planContent(sentSnapshot) !== planContent(snapshot) ||
                  (sentSnapshot.clientNotes?.trim() || null) !==
                    (snapshot.clientNotes?.trim() || null) ||
                  ids(sentWith) !== ids(documents),
              }
            : null,
      } satisfies TaxPlanClientView;
      return { view, clientId: plan.clientId };
    });
    await this.audit.log(
      'tax_plan.client_view_viewed',
      { type: 'tax_plan', id },
      { clientId: out.clientId },
    );
    return out.view;
  }

  // ---------- Status, archive ----------

  setStatus(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SetStatusBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      await this.read.load(ctx, id);
      await tx.$queryRaw`
        SELECT 1 FROM tax_plans WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
      const plan = await this.read.load(ctx, id);
      if (plan.archivedAt) throw tpErrors.planArchived();
      if (body.etag !== plan.updatedAt.toISOString()) throw tpErrors.saveConflict();
      if (plan.status === 'CLOSED')
        throw tpErrors.invalidStatus('A closed plan changes only by Reopen, with its reason');
      if (body.status === plan.status) return this.read.detail(ctx, plan);
      // Review 3 R10: a plan sent before, left in an earlier status, is recorded as sent.
      if (body.status === 'AWAITING_CLIENT') return this.confirmSent(ctx, plan);
      // Review 2 workflow: implementation only after the client's recorded approval.
      if (body.status === 'IMPLEMENTED' && plan.status !== 'CLIENT_APPROVED')
        throw tpErrors.invalidStatus(
          "A plan is implemented only after the client's approval: use Record Client Approval first",
        );
      if (!NEXT_STATUS[plan.status].includes(body.status))
        throw tpErrors.invalidStatus(`A plan cannot go from ${plan.status} to ${body.status}`);
      if (body.status === 'DRAFT' && plan.taxPlanVersions.length > 0)
        throw tpErrors.invalidStatus('A plan that was finalized cannot go back to a draft');
      if (
        body.status === 'IMPLEMENTED' &&
        !plan.strategies.some(
          (s) => s.selected && (s.status === 'IN_PROGRESS' || s.status === 'IMPLEMENTED'),
        )
      )
        throw tpErrors.invalidStatus('A strategy must be in progress or implemented first');
      // C27: implemented is the plan the client approved, unchanged since (its exact version).
      if (body.status === 'IMPLEMENTED') {
        const approval = await tx.taxPlanApproval.findFirst({
          where: { businessId, planId: id },
          orderBy: { version: 'desc' },
          select: { version: true, planVersion: { select: { snapshot: true } } },
        });
        // Client Approved always has its approval; none is refused all the same.
        if (!approval)
          throw tpErrors.invalidStatus(
            "A plan is implemented only after the client's approval: use Record Client Approval first",
          );
        const now = await this.snapshotOf(ctx, plan);
        if (
          planContent(approval.planVersion.snapshot as unknown as Snapshot) !==
          planContent(now.snapshot)
        )
          throw tpErrors.invalidStatus(
            `The plan changed after the client approved version ${approval.version}: use Revise and send it for approval again`,
          );
      }
      await tx.taxPlan.update({
        where: { businessId_id: { businessId, id } },
        data: { status: body.status },
      });
      await this.planEvent(ctx, id, 'STATUS', { fromStatus: plan.status, toStatus: body.status });
      await this.audit.logIn(
        tx,
        'tax_plan.status_changed',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, from: plan.status, to: body.status },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /**
   * Review 3 R10: Awaiting Client Review follows a send. The status route sets it only for a plan
   * whose record already has that send (an older plan the send left where it was), and only while
   * the plan is still what was sent; anything else goes through Send to Client.
   */
  private async confirmSent(ctx: TaxCtx, plan: PlanShape): Promise<TaxPlanDetail> {
    const { tx, businessId } = ctx;
    const conflict = (await this.read.statusConflicts(ctx, [plan])).get(plan.id);
    const sent =
      conflict?.kind === 'SENT_NOT_MOVED'
        ? await tx.taxPlanVersion.findFirst({
            where: { businessId, planId: plan.id, event: 'SENT' },
            orderBy: { version: 'desc' },
            select: { version: true, snapshot: true },
          })
        : null;
    if (!sent)
      throw tpErrors.invalidStatus(
        'A plan is Awaiting Client Review once it is sent: use Send to Client',
      );
    const now = await this.snapshotOf(ctx, plan);
    if (planContent(sent.snapshot as unknown as Snapshot) !== planContent(now.snapshot))
      throw tpErrors.invalidStatus(
        `The plan changed after version ${sent.version} was sent: finalize it and send it again`,
      );
    // As a send does: updated_at stays, so the version sent still matches the plan.
    await tx.$executeRaw`
      UPDATE tax_plans SET status = 'AWAITING_CLIENT'
      WHERE business_id = ${businessId}::uuid AND id = ${plan.id}::uuid`;
    await this.planEvent(ctx, plan.id, 'STATUS', {
      fromStatus: plan.status,
      toStatus: 'AWAITING_CLIENT',
      version: sent.version,
    });
    await this.audit.logIn(
      tx,
      'tax_plan.status_changed',
      { type: 'tax_plan', id: plan.id },
      { clientId: plan.clientId, from: plan.status, to: 'AWAITING_CLIENT', version: sent.version },
    );
    return this.read.detailById(ctx, plan.id);
  }

  archive(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    archive: boolean,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.read.load(ctx, id);
      if (archive !== (plan.archivedAt === null)) return this.read.detail(ctx, plan);
      await tx.taxPlan.update({
        where: { businessId_id: { businessId, id } },
        data: { archivedAt: archive ? new Date() : null },
      });
      await this.planEvent(ctx, id, archive ? 'ARCHIVE' : 'RESTORE');
      await this.audit.logIn(
        tx,
        archive ? 'tax_plan.archived' : 'tax_plan.restored',
        { type: 'tax_plan', id },
        { clientId: plan.clientId },
      );
      return this.read.detailById(ctx, id);
    });
  }

  // ---------- Versions, finalize and send ----------

  /** The plan as it is now, in the shape a version keeps (also what a draft's PDF is drawn from). */
  async snapshotOf(
    ctx: TaxCtx,
    plan: PlanShape,
  ): Promise<{ snapshot: Snapshot; asOf: Date | null }> {
    const rows = await this.read.inputRows(ctx, plan.id);
    const figures = figuresOf(rows, plan.planYear);
    const chosen = plan.strategies.filter((s) => s.selected && s.status !== 'DECLINED');
    const strategies = chosen.map((s) => {
      const model = s.strategyId
        ? estimateStrategy({
            requiredInputs: s.strategy?.requiredInputs ?? [],
            planYear: plan.planYear,
            filingStatus: plan.filingStatus,
            figures,
          })
        : null;
      return {
        name: s.displayName,
        category: categoryOf(s),
        priority: s.priority,
        estimate: estimateView(
          s,
          model?.reason ?? 'No estimate has been entered',
        ) as SavingsEstimate,
        assumptions: s.assumptions,
      };
    });
    const asOf = rows.reduce<Date | null>(
      (m, r) => (r.asOf && (!m || r.asOf > m) ? r.asOf : m),
      null,
    );
    return {
      asOf,
      snapshot: {
        planName: plan.name,
        clientName: plan.client.displayName,
        clientNotes: plan.clientNotes,
        sharedDocuments: await this.sharedDocuments(ctx, plan.id),
        strategies,
        inputs: rows.map((r) => ({
          key: r.key,
          label: inputDef(r.key, r.textValue)?.label ?? r.key,
          kind: r.kind,
          taxYear: r.taxYear,
          amountCents: r.amountCents,
          textValue: r.textValue,
          source: r.source,
          asOf: r.asOf?.toISOString() ?? null,
          note: r.note,
        })),
        projectedSavingsCents: planTotals(
          plan.strategies.map((s) => ({ ...s, category: categoryOf(s) })),
        ).cents,
        disclaimer: DISCLAIMER,
      },
    };
  }

  /**
   * Review 3 R04: the plan's files the client is given: shared by staff, still in Documents (not
   * trashed, archived or replaced) and never a firm-only one. In the order they were attached.
   */
  private async sharedDocuments(ctx: TaxCtx, planId: string): Promise<PlanClientFile[]> {
    const rows = await ctx.tx.taxPlanDocument.findMany({
      where: {
        businessId: ctx.businessId,
        planId,
        sharedWithClient: true,
        document: { ...LIVE_DOCUMENT, direction: { not: 'INTERNAL' } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { documentId: true, category: true, document: { select: { fileName: true } } },
    });
    return rows.map((r) => ({
      documentId: r.documentId,
      fileName: r.document.fileName,
      category: r.category,
    }));
  }

  /** Review 3 (R02): the working copy of the layout is no longer the one kept with `version`. */
  private async layoutChanged(ctx: TaxCtx, id: string, version: number): Promise<boolean> {
    const kept = await layoutFor(ctx.tx, ctx.businessId, id, version);
    const now = await layoutFor(ctx.tx, ctx.businessId, id, null);
    // Both are read through the contract, so their keys are in the same order.
    return JSON.stringify(kept) !== JSON.stringify(now);
  }

  /**
   * Keeps a version of the plan. Review 3 (R02): the document's layout is frozen with it: the
   * working copy's when it is finalized, and the finalized or approved version's own when it is
   * sent or delivered (`layoutFrom`).
   */
  private async keepVersion(
    ctx: TaxCtx,
    plan: PlanShape,
    event: 'FINALIZED' | 'SENT' | 'DELIVERED',
    kept: { snapshot: Snapshot; asOf: Date | null; layoutFrom?: number },
  ) {
    const last = await ctx.tx.taxPlanVersion.findFirst({
      where: { businessId: ctx.businessId, planId: plan.id },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const v = await ctx.tx.taxPlanVersion.create({
      data: {
        businessId: ctx.businessId,
        planId: plan.id,
        version: (last?.version ?? 0) + 1,
        event,
        taxYear: plan.planYear,
        snapshot: kept.snapshot as unknown as Prisma.InputJsonValue,
        sourceDataAsOf: kept.asOf,
        createdByUserId: ctx.actor.userId,
      },
      select: { version: true },
    });
    await freezeLayout(
      ctx.tx,
      ctx.businessId,
      plan.id,
      v.version,
      ctx.actor.userId,
      kept.layoutFrom ?? null,
    );
    return v;
  }

  /**
   * C08 (Review 2): what keeps a plan from being finalized, each named with where to fix it.
   */
  private missingForFinal(
    plan: PlanShape,
    inputs: { label: string; taxYear: number; asOf: string | null }[],
  ): string[] {
    return finalBlockersOf(
      plan,
      inputs.map((i) => ({ ...i, asOf: i.asOf ? new Date(i.asOf) : null })),
    );
  }

  finalize(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof FinalizeBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const plan = await this.editable(ctx, id, body.etag);
      this.frozen(plan);
      const kept = await this.snapshotOf(ctx, plan);
      const missing = this.missingForFinal(plan, kept.snapshot.inputs ?? []);
      if (missing.length > 0) throw tpErrors.planNotReady(missing);
      const v = await this.keepVersion(ctx, plan, 'FINALIZED', kept);
      // C08, C27 (Review 2): a finalized plan is Finalized in every view. Its updated_at stays,
      // so the version still matches the plan and it can be sent.
      const toFinal = FINALIZE_MOVES.includes(plan.status);
      if (toFinal)
        await ctx.tx.$executeRaw`
          UPDATE tax_plans SET status = 'FINALIZED'
          WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid`;
      await this.planEvent(ctx, id, 'FINALIZE', {
        fromStatus: plan.status,
        toStatus: toFinal ? 'FINALIZED' : plan.status,
        version: v.version,
      });
      await this.audit.logIn(
        ctx.tx,
        'tax_plan.finalized',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          version: v.version,
          ...(toFinal ? { from: plan.status, to: 'FINALIZED' } : {}),
        },
      );
      return this.read.detailById(ctx, id);
    });
  }

  async send(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SendBody>,
  ): Promise<TaxPlanDetail> {
    // Check and compose in one transaction, deliver, then keep the SENT version of what was sent.
    const prepared = await this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.send) throw tpErrors.forbidden();
      const plan = await this.read.load(ctx, id);
      if (plan.archivedAt) throw tpErrors.planArchived();
      if (plan.status === 'CLOSED') throw tpErrors.invalidStatus('A closed plan cannot be sent');
      // Review 2 workflow: Deliver to Client is for the plan the client approved.
      if (
        body.purpose === 'DELIVERY' &&
        plan.status !== 'CLIENT_APPROVED' &&
        plan.status !== 'IMPLEMENTED'
      )
        throw tpErrors.invalidStatus(
          "Deliver to Client comes after the client's approval: use Record Client Approval first",
        );
      let kept: { snapshot: Snapshot; asOf: Date | null; layoutFrom?: number };
      if (body.purpose === 'DELIVERY') {
        // The exact version the client approved, as it was kept: implementation work since then
        // never changes what is delivered.
        const approval = await ctx.tx.taxPlanApproval.findFirst({
          where: { businessId, planId: id },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const approvedVersion = approval
          ? await ctx.tx.taxPlanVersion.findFirst({
              where: { businessId, planId: id, version: approval.version },
              select: { version: true, snapshot: true, sourceDataAsOf: true },
            })
          : null;
        if (!approvedVersion)
          throw tpErrors.invalidStatus(
            "Deliver to Client comes after the client's approval: use Record Client Approval first",
          );
        // R04: the files go as they are shared at the delivery (a file shared for the
        // implementation since the approval reaches the client with it).
        kept = {
          snapshot: {
            ...(approvedVersion.snapshot as unknown as Snapshot),
            sharedDocuments: await this.sharedDocuments(ctx, id),
          },
          asOf: approvedVersion.sourceDataAsOf,
          // R02: delivered as approved, the document laid out as it was then.
          layoutFrom: approvedVersion.version,
        };
      } else {
        const finalized = await ctx.tx.taxPlanVersion.findFirst({
          where: { businessId, planId: id, event: 'FINALIZED' },
          orderBy: { version: 'desc' },
          select: { snapshot: true, version: true },
        });
        kept = await this.snapshotOf(ctx, plan);
        // C09 (Review 2): each blocker says what to do. C27: "changed" is its content (what the
        // client sees), so implementation tracking and internal notes since never block a send.
        const missing: string[] = [];
        if (!finalized)
          missing.push('The plan is not finalized: use Finalize Plan in Review & Save first.');
        else if (
          planContent(finalized.snapshot as unknown as Snapshot) !== planContent(kept.snapshot) ||
          noteChanged(finalized.snapshot as unknown as Snapshot, kept.snapshot) ||
          (await this.layoutChanged(ctx, id, finalized.version))
        )
          missing.push(
            'The plan changed after it was finalized: use Finalize Plan in Review & Save again.',
          );
        if (missing.length > 0) throw tpErrors.planNotReady(missing);
        const staffApproval =
          finalized &&
          (await ctx.tx.taxPlanStaffApproval.findFirst({
            where: { businessId, planId: id, version: finalized.version },
          }));
        if (
          !staffApproval ||
          ![
            'FINALIZED',
            'UNDER_REVIEW',
            'AWAITING_CLIENT',
            'READY_FOR_REVIEW',
            'CLIENT_APPROVED',
            'IMPLEMENTED',
          ].includes(plan.status)
        )
          throw tpErrors.planNotReady([
            'Staff sign-off is required for the current finalized version: finalize the plan, then use Staff Sign-off.',
          ]);
        // R02: sent as finalized and signed off, the document laid out as it was then.
        if (finalized) kept.layoutFrom = finalized.version;
      }
      const lines = kept.snapshot.strategies.map((s) => {
        const c = s.estimate.cents;
        return `- ${s.name}: ${c === null ? 'estimate not available' : `about ${money(c)} estimated savings`}`;
      });
      const total = kept.snapshot.projectedSavingsCents;
      const delivery = body.purpose === 'DELIVERY';
      const link = await this.portalPlanLink(ctx, id);
      const message = [
        delivery
          ? `Here is your approved ${plan.planYear} tax plan, ${plan.name}.`
          : `Your ${plan.planYear} tax plan, ${plan.name}, is ready for your review.`,
        ...(plan.clientNotes ? ['', plan.clientNotes] : []),
        '',
        'Strategies:',
        ...lines,
        ...(total !== null ? ['', `Total estimated savings: about ${money(total)}.`] : []),
        ...(body.message ? ['', body.message] : []),
        // P4-8: the plan's own page in the portal, where the client approves it or asks.
        '',
        delivery
          ? `View your plan: ${link}`
          : `View the plan to approve it, ask a question, request a revision or request a meeting: ${link}`,
        '',
        DISCLAIMER,
      ].join('\n');
      return { plan, kept, message, actor: ctx.actor };
    });
    await this.messages.create(businessId, prepared.actor, prepared.plan.clientId, {
      subject:
        `Your ${body.purpose === 'DELIVERY' ? 'approved ' : ''}${prepared.plan.planYear} tax plan`.slice(
          0,
          200,
        ),
      body: prepared.message,
      repliesEnabled: true,
    });
    return this.run(businessId, tenant, userId, async (ctx) => {
      await this.read.load(ctx, id);
      await ctx.tx.$queryRaw`
        SELECT 1 FROM tax_plans WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
      const plan = await this.read.load(ctx, id);
      if (body.purpose === 'DELIVERY') {
        // Deliver to Client: the delivered version is kept; the status stays (Delivered and
        // Implemented never imply each other).
        const d = await this.keepVersion(ctx, plan, 'DELIVERED', prepared.kept);
        await ctx.tx.$executeRaw`
          UPDATE tax_plans SET delivered_at = now(), delivered_version = ${d.version}
          WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid`;
        await this.planEvent(ctx, id, 'DELIVERED', { version: d.version });
        await this.audit.logIn(
          ctx.tx,
          'tax_plan.delivered',
          { type: 'tax_plan', id },
          { clientId: plan.clientId, version: d.version, channel: body.channel },
        );
        return this.read.detailById(ctx, id);
      }
      const v = await this.keepVersion(ctx, plan, 'SENT', prepared.kept);
      // C09 (Review 2): a plan sent for the client's review is Awaiting Client Review, in every
      // view. Its updated_at stays, so the finalized version still matches and it can be resent.
      const awaiting = SENT_MOVES_TO_AWAITING.includes(plan.status);
      if (awaiting)
        await ctx.tx.$executeRaw`
          UPDATE tax_plans SET status = 'AWAITING_CLIENT'
          WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid`;
      await this.planEvent(ctx, id, 'SEND', {
        fromStatus: plan.status,
        toStatus: awaiting ? 'AWAITING_CLIENT' : plan.status,
        version: v.version,
      });
      await this.audit.logIn(
        ctx.tx,
        'tax_plan.sent',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          version: v.version,
          channel: body.channel,
          ...(awaiting ? { from: plan.status, to: 'AWAITING_CLIENT' } : {}),
        },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /**
   * C27 (Review 2): Reopen (a Closed plan) or Revise (a Finalized, sent or Implemented one), with
   * the reason, back to In Progress: kept in the plan's history and the audit (never the reason).
   * A revised plan is finalized again as a new version; earlier versions never change.
   */
  reopen(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof PlanReasonBody>,
    kind: 'REOPEN' | 'REVISE',
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      await this.read.load(ctx, id);
      await tx.$queryRaw`
        SELECT 1 FROM tax_plans WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
      const plan = await this.read.load(ctx, id);
      if (plan.archivedAt) throw tpErrors.planArchived();
      if (body.etag !== plan.updatedAt.toISOString()) throw tpErrors.saveConflict();
      if (kind === 'REOPEN' && plan.status !== 'CLOSED')
        throw tpErrors.invalidStatus('Only a closed plan is reopened');
      if (kind === 'REVISE' && !REVISABLE.includes(plan.status))
        throw tpErrors.invalidStatus(
          'Only a finalized, sent or implemented plan is revised; change the plan instead',
        );
      await tx.taxPlan.update({
        where: { businessId_id: { businessId, id } },
        data: { status: 'IN_PROGRESS' },
      });
      await this.planEvent(ctx, id, kind, {
        fromStatus: plan.status,
        toStatus: 'IN_PROGRESS',
        version: plan.taxPlanVersions[0]?.version ?? null,
        reason: body.reason,
      });
      await this.audit.logIn(
        tx,
        kind === 'REOPEN' ? 'tax_plan.reopened' : 'tax_plan.revised',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, from: plan.status, to: 'IN_PROGRESS' },
      );
      return this.read.detailById(ctx, id);
    });
  }

  // ---------- Review 2's approved workflow ----------

  /** The plan locked for a workflow step: the caller's own, not archived; the etag when sent. */
  private async lockedPlan(ctx: TaxCtx, id: string, etag?: string): Promise<PlanShape> {
    await this.read.load(ctx, id);
    await ctx.tx.$queryRaw`
      SELECT 1 FROM tax_plans WHERE business_id = ${ctx.businessId}::uuid AND id = ${id}::uuid
      FOR UPDATE`;
    const plan = await this.read.load(ctx, id);
    if (plan.archivedAt) throw tpErrors.planArchived();
    if (etag !== undefined && etag !== plan.updatedAt.toISOString()) throw tpErrors.saveConflict();
    return plan;
  }

  /** A document named in a workflow step: the plan's client's own, or 404 like an unknown one. */
  private async clientDocument(ctx: TaxCtx, plan: PlanShape, documentId?: string | null) {
    if (!documentId) return;
    const doc = await ctx.tx.document.findFirst({
      where: { businessId: ctx.businessId, id: documentId, clientId: plan.clientId },
      select: { id: true },
    });
    if (!doc) throw notFound();
  }

  /** A status a workflow step moves to, with the plan's history and the audit. */
  private async moveTo(
    ctx: TaxCtx,
    plan: PlanShape,
    to: TaxPlanStatus,
    kind: 'REVIEW_REQUESTED' | 'CLIENT_REQUEST' | 'APPROVED',
    data: Prisma.TaxPlanUncheckedUpdateInput = {},
    version: number | null = null,
  ) {
    await ctx.tx.taxPlan.update({
      where: { businessId_id: { businessId: ctx.businessId, id: plan.id } },
      data: { ...data, status: to },
    });
    await this.planEvent(ctx, plan.id, kind, { fromStatus: plan.status, toStatus: to, version });
  }

  /**
   * Send for Internal Review: a chosen reviewer (an active member of the firm), Under Review.
   * Review 3 (R11-R12): the reviewer gets a bell item, after the step has committed.
   */
  async review(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof PlanReviewBody>,
  ): Promise<TaxPlanDetail> {
    const detail = await this.reviewStep(businessId, tenant, userId, id, body);
    // Never the sender's own bell; a failure is logged and never undoes the step. Each request
    // has its own key, so a plan sent for review again tells the reviewer again.
    try {
      await this.notifier.notify({
        businessId,
        event: 'tax-plan.review-requested',
        recordId: id,
        toUserIds: [body.reviewerUserId],
        actorUserId: userId,
        eventKey: `tax-plan.review-requested:${id}:${detail.etag}`,
      });
    } catch (error) {
      this.logger.warn(
        `tax-plan.review-requested for plan ${id} failed (${error instanceof Error ? error.name : 'Error'})`,
      );
    }
    return detail;
  }

  private reviewStep(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof PlanReviewBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const plan = await this.lockedPlan(ctx, id, body.etag);
      // An active member of the firm, whatever their role; checked first, so a reviewer of another
      // firm is refused like an unknown one, whatever the plan's status.
      await checkMember(ctx.tx, businessId, body.reviewerUserId);
      if (!REVIEWABLE.includes(plan.status))
        throw tpErrors.invalidStatus(
          'Send for Internal Review is for a plan in progress, finalized or being revised',
        );
      await this.moveTo(ctx, plan, 'UNDER_REVIEW', 'REVIEW_REQUESTED', {
        reviewerUserId: body.reviewerUserId,
        reviewRequestedAt: new Date(),
      });
      await this.audit.logIn(
        ctx.tx,
        'tax_plan.review_requested',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          from: plan.status,
          to: 'UNDER_REVIEW',
          reviewerUserId: body.reviewerUserId,
        },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /** Q13: one staff approval per finalized snapshot; actor and timestamp are server-owned. */
  staffApprove(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof StaffApproveBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      const plan = await this.editable(ctx, id, body.etag);
      if (
        !ctx.perms.review ||
        (!ctx.perms.admin && plan.reviewerUserId !== null && plan.reviewerUserId !== userId)
      )
        throw tpErrors.forbidden();
      if (plan.status !== 'FINALIZED')
        throw tpErrors.invalidStatus('Finalize the current plan before recording staff sign-off');
      const finalized = await ctx.tx.taxPlanVersion.findFirst({
        where: { businessId, planId: id, event: 'FINALIZED' },
        orderBy: { version: 'desc' },
      });
      if (!finalized || finalized.version !== body.version)
        throw tpErrors.invalidStatus(
          'The finalized version changed: reload the plan before signing off',
        );
      const kept = await this.snapshotOf(ctx, plan);
      if (planContent(finalized.snapshot as unknown as Snapshot) !== planContent(kept.snapshot))
        throw tpErrors.planNotReady([
          'The plan changed: revise and finalize it again before staff sign-off.',
        ]);
      if (
        await ctx.tx.taxPlanStaffApproval.findFirst({
          where: { businessId, planId: id, version: body.version },
        })
      )
        throw tpErrors.invalidStatus(
          `Staff sign-off is already recorded for version ${body.version}`,
        );
      await ctx.tx.taxPlanStaffApproval.create({
        data: { businessId, planId: id, version: body.version, approvedByUserId: userId },
      });
      await this.planEvent(ctx, id, 'STAFF_APPROVED', {
        fromStatus: plan.status,
        toStatus: plan.status,
        version: body.version,
      });
      await this.audit.logIn(
        ctx.tx,
        'tax_plan.staff_approved',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, version: body.version },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /**
   * Record Client Approval: the client's documented approval of an exact version sent for review
   * (the newest by default), with its date: Client Approved. Implementation may start.
   */
  recordApproval(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof RecordApprovalBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.lockedPlan(ctx, id, body.etag);
      // The proof is a document of the plan's client; checked first, so another firm's document
      // is refused like an unknown one, whatever the plan's status.
      await this.clientDocument(ctx, plan, body.documentId);
      if (plan.status !== 'AWAITING_CLIENT' && plan.status !== 'READY_FOR_REVIEW')
        throw tpErrors.invalidStatus(
          "Record the client's approval of a plan sent for their review (Awaiting Client Review)",
        );
      const sent = await tx.taxPlanVersion.findFirst({
        where: {
          businessId,
          planId: id,
          event: 'SENT',
          ...(body.version ? { version: body.version } : {}),
        },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      if (!sent)
        throw tpErrors.invalid('version', "Choose a version that was sent for the client's review");
      // R11 (Review 3): only the version the client has in front of them now is approved. Never an
      // earlier one a revision replaced, and never while a revision is being worked on.
      const awaiting = await versionAwaitingApproval(tx, businessId, id, plan.status);
      if (awaiting === null)
        throw tpErrors.invalidStatus(
          `The plan was opened for revision after version ${sent.version} was sent: send the revised version to the client before recording an approval`,
        );
      if (sent.version !== awaiting)
        throw tpErrors.invalidStatus(
          `Version ${sent.version} was replaced by version ${awaiting}: record the approval of version ${awaiting}, the one sent last`,
        );
      if (body.approvedOn > todayIn(ctx.timezone))
        throw tpErrors.invalid('approvedOn', 'The approval date cannot be after today');
      const already = await tx.taxPlanApproval.findFirst({
        where: { businessId, planId: id, version: sent.version },
        select: { id: true },
      });
      if (already)
        throw tpErrors.invalidStatus(`Version ${sent.version} is already recorded as approved`);
      await tx.taxPlanApproval.create({
        data: {
          businessId,
          clientId: plan.clientId,
          planId: id,
          version: sent.version,
          method: 'MANUAL',
          // Review 3 R11-R12: how the approval reached the firm, as staff chose it.
          manualMethod: body.manualMethod,
          approvedOn: toDay(body.approvedOn),
          note: body.note,
          documentId: body.documentId ?? null,
          recordedByUserId: ctx.actor.userId,
        },
      });
      await this.moveTo(ctx, plan, 'CLIENT_APPROVED', 'APPROVED', {}, sent.version);
      await this.audit.logIn(
        tx,
        'tax_plan.approval_recorded',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          from: plan.status,
          to: 'CLIENT_APPROVED',
          version: sent.version,
          method: 'MANUAL',
          manualMethod: body.manualMethod,
        },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /**
   * A request on the plan. The firm asks the client for information or a document (a portal
   * message tells them); or staff record what the client asked, which moves a plan waiting on the
   * client to Needs Review.
   */
  async createRequest(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof CreatePlanRequestBody>,
  ): Promise<TaxPlanDetail> {
    const made = await this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.lockedPlan(ctx, id);
      if (plan.status === 'CLOSED')
        throw tpErrors.invalidStatus('A closed plan changes only by Reopen, with its reason');
      const firm = body.direction === 'FIRM_TO_CLIENT';
      const row = await tx.taxPlanRequest.create({
        data: {
          businessId,
          clientId: plan.clientId,
          planId: id,
          direction: body.direction,
          kind: body.kind,
          body: body.body,
          requestedByUserId: firm ? ctx.actor.userId : null,
        },
        select: { id: true },
      });
      const moves = !firm && clientRequestMoves(plan.status, body.kind);
      if (firm) {
        await this.planEvent(ctx, id, 'INFO_REQUESTED');
      } else if (moves) {
        await this.moveTo(ctx, plan, 'READY_FOR_REVIEW', 'CLIENT_REQUEST');
      } else {
        await this.planEvent(ctx, id, 'CLIENT_REQUEST');
      }
      await this.audit.logIn(
        tx,
        firm ? 'tax_plan.information_requested' : 'tax_plan.client_request_recorded',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          requestId: row.id,
          kind: body.kind,
          ...(moves ? { from: plan.status, to: 'READY_FOR_REVIEW' } : {}),
        },
      );
      // R12: where the client answers it, in their portal's Tax Plans.
      const link = firm ? (await this.portalPlanLink(ctx, id)).replace(/\/[^/]+$/, '') : '';
      return { plan, firm, actor: ctx.actor, link };
    });
    if (made.firm) {
      // The client hears of it in the portal, in the firm's words; they answer there or upload.
      await this.messages.create(businessId, made.actor, made.plan.clientId, {
        subject: `A question about your ${made.plan.planYear} tax plan`.slice(0, 200),
        body: [
          body.body,
          '',
          body.kind === 'DOCUMENT'
            ? 'Please upload the document in your portal, or reply with it attached.'
            : 'Please reply with the information.',
          '',
          `Answer it in your portal under Tax Plans: ${made.link}`,
        ].join('\n'),
        repliesEnabled: true,
      });
    }
    return this.run(businessId, tenant, userId, (ctx) => this.read.detailById(ctx, id));
  }

  /** Answer or close a request (the answer, or a document of the client's). */
  updateRequest(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    requestId: string,
    body: Out<typeof UpdatePlanRequestBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.lockedPlan(ctx, id);
      // Review 3 R09: a closed plan's requests are closed to changes too.
      if (plan.status === 'CLOSED')
        throw tpErrors.invalidStatus('A closed plan changes only by Reopen, with its reason');
      const row = await tx.taxPlanRequest.findFirst({
        where: { businessId, planId: id, id: requestId },
        select: { id: true, status: true, answeredAt: true },
      });
      if (!row) throw notFound();
      await this.clientDocument(ctx, plan, body.documentId);
      if (row.status === 'CLOSED') throw tpErrors.invalidStatus('This request is closed');
      const now = new Date();
      await tx.taxPlanRequest.update({
        where: { businessId_id: { businessId, id: requestId } },
        data: {
          status: body.status,
          ...(body.response !== undefined ? { response: body.response } : {}),
          ...(body.documentId !== undefined ? { documentId: body.documentId } : {}),
          ...(body.status === 'ANSWERED' || !row.answeredAt
            ? { answeredAt: row.answeredAt ?? now }
            : {}),
          ...(body.status === 'CLOSED' ? { closedAt: now } : {}),
        },
      });
      await this.audit.logIn(
        tx,
        'tax_plan.request_updated',
        { type: 'tax_plan', id },
        { clientId: plan.clientId, requestId, status: body.status },
      );
      return this.read.detailById(ctx, id);
    });
  }

  /**
   * Duplicate Plan (Review 2 approved addition): an editable copy, a new Draft of the same client,
   * with the plan's setup, figures and strategies; the original is unchanged. Documents, tasks,
   * discussions, versions, approvals, requests and history stay with the original.
   */
  duplicate(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof DuplicatePlanBody>,
  ): Promise<TaxPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.edit) throw tpErrors.forbidden();
      const { tx } = ctx;
      const plan = await this.read.load(ctx, id);
      const name = (body.name ?? `${plan.name} (copy)`).slice(0, 200);
      const copy = await tx.taxPlan.create({
        data: {
          businessId,
          clientId: plan.clientId,
          engagementId: plan.engagementId,
          name,
          planYear: plan.planYear,
          filingStatus: plan.filingStatus,
          entityType: plan.entityType,
          planType: plan.planType,
          status: 'DRAFT',
          goals: plan.goals,
          otherGoal: plan.otherGoal,
          customGoals: plan.customGoals,
          notes: plan.notes,
          clientNotes: plan.clientNotes,
          assignedUserId: plan.assignedUserId,
          targetCompletionOn: plan.targetCompletionOn,
          createdByUserId: ctx.actor.userId,
        },
        select: { id: true },
      });
      const inputs = await this.read.inputRows(ctx, id);
      if (inputs.length > 0)
        await tx.taxPlanInput.createMany({
          data: inputs.map((i) => {
            const { id: _id, planId: _planId, createdAt: _c, updatedAt: _u, ...rest } = i;
            return { ...rest, planId: copy.id };
          }),
        });
      for (const s of plan.strategies) {
        const { id: _id, planId: _planId, createdAt: _c, updatedAt: _u, strategy: _s, ...rest } = s;
        await tx.taxPlanStrategy.create({
          data: {
            ...rest,
            planId: copy.id,
            // A copy is planned again: nothing of it is in progress or done yet.
            status: s.status === 'DECLINED' ? 'DECLINED' : 'PROPOSED',
            implementedOn: null,
          } as Prisma.TaxPlanStrategyUncheckedCreateInput,
        });
      }
      await this.audit.logIn(
        tx,
        'tax_plan.duplicated',
        { type: 'tax_plan', id: copy.id },
        { clientId: plan.clientId, fromPlanId: id },
      );
      return this.read.detailById(ctx, copy.id);
    });
  }

  /** C27 (Review 2): the plan's history, newest first. */
  events(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<TaxPlanEventList> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      await this.read.load(ctx, id);
      const rows = await ctx.tx.taxPlanEvent.findMany({
        where: { businessId, planId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 200,
      });
      const names = await memberNames(
        ctx.tx,
        businessId,
        rows.map((r) => r.actorUserId),
      );
      return {
        items: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          fromStatus: r.fromStatus,
          toStatus: r.toStatus,
          version: r.version,
          reason: r.reason,
          actor: memberRef(names, r.actorUserId),
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }

  versions(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<PlanVersionRow[]> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      await this.read.load(ctx, id);
      const rows = await ctx.tx.taxPlanVersion.findMany({
        where: { businessId, planId: id },
        orderBy: { version: 'desc' },
        select: {
          version: true,
          event: true,
          taxYear: true,
          sourceDataAsOf: true,
          createdByUserId: true,
          createdAt: true,
        },
      });
      const names = await memberNames(
        ctx.tx,
        businessId,
        rows.map((r) => r.createdByUserId),
      );
      return rows.map((r) => ({
        version: r.version,
        event: r.event,
        taxYear: r.taxYear,
        sourceDataAsOf: r.sourceDataAsOf?.toISOString() ?? null,
        createdBy: memberRef(names, r.createdByUserId),
        createdAt: r.createdAt.toISOString(),
      }));
    });
  }

  async version(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    version: number,
  ): Promise<PlanVersionDetail> {
    const out = await this.run(businessId, tenant, userId, async (ctx) => {
      const plan = await this.read.load(ctx, id);
      const row = await ctx.tx.taxPlanVersion.findFirst({
        where: { businessId, planId: id, version },
      });
      if (!row) throw notFound();
      const names = await memberNames(ctx.tx, businessId, [row.createdByUserId]);
      const snap = row.snapshot as unknown as Snapshot;
      return {
        clientId: plan.clientId,
        detail: {
          version: row.version,
          event: row.event,
          taxYear: row.taxYear,
          sourceDataAsOf: row.sourceDataAsOf?.toISOString() ?? null,
          createdBy: memberRef(names, row.createdByUserId),
          createdAt: row.createdAt.toISOString(),
          planName: snap.planName,
          strategies: snap.strategies,
          inputs: ctx.perms.viewInputs ? snap.inputs : null,
          projectedSavingsCents: snap.projectedSavingsCents,
          disclaimer: snap.disclaimer,
          clientNotes: snap.clientNotes?.trim() || null,
          sharedDocuments: snap.sharedDocuments ?? [],
        } satisfies PlanVersionDetail,
      };
    });
    await this.audit.log(
      'tax_plan.version_viewed',
      { type: 'tax_plan', id },
      { clientId: out.clientId, version },
    );
    return out.detail;
  }
}
