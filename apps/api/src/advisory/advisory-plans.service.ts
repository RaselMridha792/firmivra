import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma } from '@firmivra/db';
import type {
  AdvisoryPlanApprovalPreview,
  AdvisoryPlanDetail,
  AdvisoryPlanSendPreview,
  AdvisoryPlanPage,
  AdvisoryVersionDetail,
  AdvisoryVersionRow,
  DownloadLink,
} from '@firmivra/types';
import { missingSections, sectionTodo, planDocIsEmpty } from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { likeEscape } from '../clients/clients.service.js';
import type { TenantContext } from '../common/request-context.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { MessagesService } from '../messages/messages.service.js';
import { REPORT_FILES, type ReportFiles } from '../reports/report-files.js';
import { day, memberNames, memberRef, notFound, sentFields } from '../workspaces/common.js';
import { type AdvisoryCtx, AdvisoryReadService, clientInclude } from './advisory-read.service.js';
import type {
  CreatePlanBody,
  FinalizeBody,
  PlansQuery,
  RequestApprovalBody,
  SendPlanBody,
  SetPlanStatusBody,
  UpdatePlanBody,
} from './advisory-input.js';
import {
  advErrors,
  clientRefSelect,
  DISCLAIMER,
  effectiveGoalStatus,
  iso,
  LOCKED_PLAN as LOCKED,
  mergeDocument,
  todayIn,
  planApprovals,
} from './advisory.common.js';
import { clientContent, type KeptPlan, pdfLink, planFileName, renderPlanPdf } from './plan-pdf.js';
import { keptPlanDoc, planDocOf } from './plan-document.js';
import { PlanDocumentService } from './plan-document.service.js';

type Out<S extends z.ZodType> = z.output<S>;

const planInclude = {
  advisoryClient: { include: clientInclude },
  clientApprovedBy: { select: { name: true } },
} satisfies Prisma.AdvisoryPlanInclude;
type PlanShape = Prisma.AdvisoryPlanGetPayload<{ include: typeof planInclude }>;

const NEXT_STATUS: Record<string, string[]> = {
  DRAFT: ['IN_REVIEW'],
  IN_REVIEW: ['DRAFT'],
  // B9 (Octavia): Modify Plan takes a finalized or sent plan back to DRAFT as the next revision;
  // its finalized versions stay as they were, and finalizing again makes the next one.
  FINALIZED: ['IN_PROGRESS', 'DRAFT'],
  SENT: ['IN_PROGRESS', 'DRAFT'],
  // B10: waiting for the client's approval; Modify Plan withdraws it as the next revision.
  AWAITING_CLIENT_APPROVAL: ['DRAFT'],
  // BA-13: the client asked for changes; Modify Plan starts the revision that answers them.
  CHANGES_REQUESTED: ['DRAFT'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: ['IN_PROGRESS'],
};

interface Content {
  planName: string;
  targetYear: number;
  profile: Record<string, unknown>;
  assessment: Record<string, unknown>;
  strategy: Record<string, unknown>;
  goals: { title: string; area: string | null; targetDate: string | null; status: string }[];
  recommendations: {
    title: string;
    rationale: string | null;
    impactLabel: string | null;
    status: string;
    clientVisible: boolean;
  }[];
  workstreams: { serviceName: string; status: string; role: string }[];
  financials: unknown[];
  /** BP-02, BP-03; missing on a version kept before them. */
  planType?: string | null;
  /** The written sections, and Review 3 BP-05's pages when something is on them (`keptPlanDoc`). */
  document?: Record<string, unknown>;
  /** BP-14: what the firm told the client changed. */
  revisionSummary?: string | null;
  disclaimer: string;
}

/** A value with its object keys in order, so two documents compare equal whatever order they were stored in. */
function canon(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
              .map(([k, x]) => [k, sort(x)]),
          )
        : v;
  return JSON.stringify(sort(value));
}

/** BA-13: nothing else is sent while the client's request for changes is open. */
const REVISE_FIRST = 'The client asked for changes; revise the plan first';

/** B10: 409 while the plan waits for the client's approval (Modify Plan withdraws it). */
const awaitingClient = () =>
  advErrors.invalidStatus(
    "The plan is waiting for the client's approval in their portal. Modify Plan to change it first",
  );

/** B10: no approval, as a Modify Plan revision starts (all three or none, in SQL). */
const NO_CLIENT_APPROVAL = {
  clientApprovedAt: null,
  clientApprovedByUserId: null,
  clientApprovedVersion: null,
} as const;

/** The plan's own content differs from what a version kept (what a person can edit in stages 1 to 3). */
export const changedSince = (
  p: Pick<
    PlanShape,
    'name' | 'targetYear' | 'profile' | 'assessment' | 'strategy' | 'document' | 'planType'
  >,
  c: Pick<
    Content,
    'planName' | 'targetYear' | 'profile' | 'assessment' | 'strategy' | 'document' | 'planType'
  >,
) =>
  canon({
    planName: p.name,
    targetYear: p.targetYear,
    profile: p.profile,
    assessment: p.assessment,
    strategy: p.strategy,
    // A version kept before the sections has neither: words written since then still count.
    document: keptPlanDoc(p.document),
    ...(c.planType !== undefined ? { planType: p.planType } : {}),
  }) !==
  canon({
    planName: c.planName,
    targetYear: c.targetYear,
    profile: c.profile,
    assessment: c.assessment,
    strategy: c.strategy,
    document: keptPlanDoc(c.document),
    ...(c.planType !== undefined ? { planType: c.planType } : {}),
  });

/**
 * B13: a plan focuses on areas or on None / Not Applicable, never both. Sections merge at their top
 * keys, so the choice this change makes wins: None clears the stored areas, an area clears None.
 */
function focusChoice(
  merged: Record<string, unknown>,
  sent: { noFocusArea?: boolean | undefined; areas?: unknown[] | undefined },
): Prisma.InputJsonObject {
  if (sent.noFocusArea === true) merged['areas'] = [];
  else if (sent.areas?.length) merged['noFocusArea'] = false;
  return merged as Prisma.InputJsonObject;
}

/**
 * Business plans: the five-step plan, its status, immutable versions, the client's approval (B10)
 * and delivery to the client.
 */
@Injectable()
export class AdvisoryPlansService {
  private readonly logger = new Logger(AdvisoryPlansService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly read: AdvisoryReadService,
    private readonly audit: AuditService,
    private readonly messages: MessagesService,
    @Inject(ENV) private readonly env: Env,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
    private readonly documents: PlanDocumentService,
  ) {}

  private run<T>(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    fn: (ctx: AdvisoryCtx) => Promise<T>,
  ): Promise<T> {
    return this.read.inFirm(businessId, async (tx) =>
      fn(await this.read.ctx(tx, businessId, tenant, userId)),
    );
  }

  private async load(ctx: AdvisoryCtx, id: string): Promise<PlanShape> {
    const p = await ctx.tx.advisoryPlan.findFirst({
      where: { businessId: ctx.businessId, id, advisoryClient: this.read.reach(ctx) },
      include: planInclude,
    });
    if (!p) throw notFound();
    return p;
  }

  /** The plan locked for a change: the caller's own, not archived. */
  private async editable(ctx: AdvisoryCtx, id: string, etag?: string): Promise<PlanShape> {
    await this.load(ctx, id);
    await ctx.tx.$queryRaw`
      SELECT 1 FROM advisory_plans WHERE business_id = ${ctx.businessId}::uuid AND id = ${id}::uuid
      FOR UPDATE`;
    const p = await this.load(ctx, id);
    if (p.archivedAt) throw advErrors.planArchived();
    if (p.advisoryClient.archivedAt) throw advErrors.clientArchived();
    if (etag !== undefined && etag !== p.updatedAt.toISOString()) throw advErrors.saveConflict();
    return p;
  }

  /**
   * B10: the clients (of these) with an active household portal login: they approve a plan in
   * the portal, and Finalize waits for that approval (the lead's decision B).
   */
  private async withPortalLogin(ctx: AdvisoryCtx, clientIds: string[]): Promise<Set<string>> {
    if (clientIds.length === 0) return new Set();
    const rows = await ctx.tx.clientAccount.findMany({
      where: {
        businessId: ctx.businessId,
        clientId: { in: [...new Set(clientIds)] },
        status: 'ACTIVE',
        portalRole: { in: ['PRIMARY', 'SPOUSE'] },
      },
      select: { clientId: true },
    });
    return new Set(rows.flatMap((r) => (r.clientId ? [r.clientId] : [])));
  }

  async detail(ctx: AdvisoryCtx, p: PlanShape): Promise<AdvisoryPlanDetail> {
    const { tx, businessId } = ctx;
    const [standing, requests] = await Promise.all([
      this.read.planStanding(ctx, [p]),
      tx.advisoryPlanChangeRequest.findMany({
        where: { businessId, planId: p.id },
        include: { requestedBy: { select: { name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
      }),
    ]);
    const [snapshots, goals, recs, actions] = await Promise.all([
      this.read.latestSnapshots(ctx, p.advisoryClientId, 12),
      tx.advisoryGoal.findMany({
        where: { businessId, planId: p.id, archivedAt: null },
        include: {
          advisoryClient: { select: { client: { select: clientRefSelect } } },
          milestones: { select: { status: true } },
        },
        orderBy: [{ targetDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      }),
      tx.advisoryRecommendation.findMany({
        where: { businessId, planId: p.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      tx.advisoryActionItem.findMany({
        where: { businessId, planId: p.id },
        include: { advisoryClient: { select: { client: { select: clientRefSelect } } } },
        orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      }),
    ]);
    const names = await memberNames(tx, businessId, [
      ...snapshots.map((s) => s.overriddenByUserId),
      ...requests.map((r) => r.resolvedByUserId),
      p.advisoryClient.advisorUserId,
    ]);
    const asOf = snapshots.reduce<Date | null>((m, s) => (!m || s.asOf > m ? s.asOf : m), null);
    const ageDays = asOf
      ? (Date.parse(`${ctx.today}T00:00:00Z`) - asOf.getTime()) / 86_400_000
      : null;
    return {
      ...this.read.planRow(
        p,
        names,
        (await this.withPortalLogin(ctx, [p.advisoryClient.clientId])).has(
          p.advisoryClient.clientId,
        ),
        standing.get(p.id),
      ),
      document: p.document as AdvisoryPlanDetail['document'],
      changeRequests: requests.map((r) => ({
        id: r.id,
        versionNo: r.versionNo,
        comment: r.comment,
        requestedBy: r.requestedBy.name,
        requestedAt: r.createdAt.toISOString(),
        status: r.status,
        resolvedBy: memberRef(names, r.resolvedByUserId),
        resolvedAt: iso(r.resolvedAt),
      })),
      profile: p.profile as AdvisoryPlanDetail['profile'],
      assessment: p.assessment as AdvisoryPlanDetail['assessment'],
      strategy: p.strategy as AdvisoryPlanDetail['strategy'],
      financials: ctx.perms.viewFinancials
        ? snapshots.map((s) => this.read.financialRow(ctx, s, names))
        : null,
      goals: await this.read.goalRows(ctx, goals),
      recommendations: await this.read.recRows(ctx, recs),
      actionItems: await this.read.actionRows(ctx, actions),
      workstreams: p.advisoryClient.workstreams.map((w) => this.read.workstream(w)),
      sourceDataAsOf: day(asOf),
      staleFinancials: ageDays !== null && ageDays > ctx.settings.staleFinancialsDays,
      disclaimer: DISCLAIMER,
      canEdit: ctx.perms.editPlans,
      canOverride: ctx.perms.override,
      canSend: ctx.perms.send,
      createdAt: p.createdAt.toISOString(),
      etag: p.updatedAt.toISOString(),
    };
  }

  private async detailById(ctx: AdvisoryCtx, id: string) {
    return this.detail(ctx, await this.load(ctx, id));
  }

  // ---------- Lists, reads, create, change ----------

  list(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    q: Out<typeof PlansQuery>,
  ): Promise<AdvisoryPlanPage> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      const search = q.search ? likeEscape(q.search) : undefined;
      const where: Prisma.AdvisoryPlanWhereInput = {
        businessId,
        advisoryClient: {
          ...this.read.reach(ctx),
          ...(q.advisorUserId ? { advisorUserId: q.advisorUserId } : {}),
        },
        ...(q.advisoryClientId ? { advisoryClientId: q.advisoryClientId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.targetYear ? { targetYear: q.targetYear } : {}),
        // BP-02: an older plan's own type is a Regular plan.
        ...(q.planType === 'REGULAR'
          ? { AND: [{ OR: [{ planType: null }, { planType: { not: 'COMPREHENSIVE' } }] }] }
          : q.planType
            ? { planType: { equals: q.planType, mode: 'insensitive' } }
            : {}),
        ...(q.includeArchived ? {} : { archivedAt: null }),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                {
                  advisoryClient: {
                    client: { displayName: { contains: search, mode: 'insensitive' } },
                  },
                },
                // B26 (Octavia, Oct 25): the business's name too.
                {
                  advisoryClient: {
                    client: {
                      profile: { is: { businessName: { contains: search, mode: 'insensitive' } } },
                    },
                  },
                },
              ],
            }
          : {}),
      };
      const [total, rows] = await Promise.all([
        ctx.tx.advisoryPlan.count({ where }),
        ctx.tx.advisoryPlan.findMany({
          where,
          include: planInclude,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]);
      const [names, logins, standing] = await Promise.all([
        memberNames(
          ctx.tx,
          businessId,
          rows.map((r) => r.advisoryClient.advisorUserId),
        ),
        this.withPortalLogin(
          ctx,
          rows.map((r) => r.advisoryClient.clientId),
        ),
        this.read.planStanding(ctx, rows),
      ]);
      return {
        items: rows.map((r) =>
          this.read.planRow(r, names, logins.has(r.advisoryClient.clientId), standing.get(r.id)),
        ),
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
  ): Promise<AdvisoryPlanDetail> {
    const detail = await this.run(businessId, tenant, userId, (ctx) => this.detailById(ctx, id));
    await this.audit.log(
      'advisory_plan.viewed',
      { type: 'advisory_plan', id },
      { advisoryClientId: detail.advisoryClientId },
    );
    return detail;
  }

  create(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: Out<typeof CreatePlanBody>,
  ): Promise<AdvisoryPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.createPlans) throw advErrors.forbidden();
      const { tx } = ctx;
      const c = await this.read.lockClient(ctx, body.advisoryClientId);
      if (c.archivedAt) throw advErrors.clientArchived();
      const plan = await tx.advisoryPlan.create({
        data: {
          businessId,
          advisoryClientId: c.id,
          name: body.name,
          targetYear: body.targetYear,
          planType: body.planType ?? null,
          profile: mergeDocument({}, body.profile) as Prisma.InputJsonObject,
          createdByUserId: userId,
        },
        select: { id: true },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.created',
        { type: 'advisory_plan', id: plan.id },
        { advisoryClientId: c.id, targetYear: body.targetYear },
      );
      return this.detailById(ctx, plan.id);
    });
  }

  update(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof UpdatePlanBody>,
  ): Promise<AdvisoryPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.editPlans) throw advErrors.forbidden();
      const { tx } = ctx;
      const p = await this.editable(ctx, id, body.etag);
      // B9: a finalized or sent plan is locked, and one waiting for the client's approval (B10);
      // only the wizard's place (`step`) moves.
      if (
        LOCKED.includes(p.status) &&
        Object.entries(body).some(([k, v]) => v !== undefined && k !== 'etag' && k !== 'step')
      ) {
        throw advErrors.planLocked();
      }
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          updatedByUserId: userId,
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.targetYear !== undefined ? { targetYear: body.targetYear } : {}),
          ...(body.planType !== undefined ? { planType: body.planType } : {}),
          ...(body.step !== undefined ? { step: body.step } : {}),
          ...(body.profile !== undefined
            ? { profile: mergeDocument(p.profile, body.profile) as Prisma.InputJsonObject }
            : {}),
          ...(body.assessment !== undefined
            ? { assessment: mergeDocument(p.assessment, body.assessment) as Prisma.InputJsonObject }
            : {}),
          ...(body.strategy !== undefined
            ? { strategy: focusChoice(mergeDocument(p.strategy, body.strategy), body.strategy) }
            : {}),
          // The page editor's top keys stay when only the sections are sent, and the reverse.
          ...(body.document !== undefined
            ? { document: mergeDocument(p.document, body.document) as Prisma.InputJsonObject }
            : {}),
        },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.updated',
        { type: 'advisory_plan', id },
        {
          advisoryClientId: p.advisoryClientId,
          fields: sentFields(body, [
            'name',
            'targetYear',
            'planType',
            'step',
            'profile',
            'assessment',
            'strategy',
            'document',
          ]),
        },
      );
      return this.detailById(ctx, id);
    });
  }

  setStatus(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SetPlanStatusBody>,
  ): Promise<AdvisoryPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.editPlans) throw advErrors.forbidden();
      const { tx } = ctx;
      const p = await this.editable(ctx, id, body.etag);
      if (!(NEXT_STATUS[p.status] ?? []).includes(body.status))
        throw advErrors.invalidStatus(`A plan cannot go from ${p.status} to ${body.status}`);
      // B9: Modify Plan, a finalized or sent plan back to DRAFT, is its next revision: a draft again
      // (finalizing makes the next version); its versions keep what was finalized and sent. B10:
      // a plan waiting for the client's approval goes back the same way (the request is
      // withdrawn), and a revision starts with no client approval: it needs approving again.
      const revision = body.status === 'DRAFT' && LOCKED.includes(p.status);
      if (body.status === 'DRAFT' && p.finalizedAt && !revision)
        throw advErrors.invalidStatus('A plan that was finalized cannot go back to a draft');
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          status: body.status,
          updatedByUserId: userId,
          ...(revision ? { finalizedAt: null, ...NO_CLIENT_APPROVAL } : {}),
        },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.status_changed',
        { type: 'advisory_plan', id },
        { advisoryClientId: p.advisoryClientId, from: p.status, to: body.status },
      );
      return this.detailById(ctx, id);
    });
  }

  setArchived(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    archive: boolean,
  ): Promise<AdvisoryPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.editPlans) throw advErrors.forbidden();
      const { tx } = ctx;
      await this.load(ctx, id);
      await tx.$queryRaw`
        SELECT 1 FROM advisory_plans WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
      const p = await this.load(ctx, id);
      if (archive === (p.archivedAt === null)) {
        await tx.advisoryPlan.update({
          where: { businessId_id: { businessId, id } },
          data: archive
            ? { status: 'ARCHIVED', archivedAt: new Date() }
            : {
                status: p.finalizedAt ? (p.sentAt ? 'SENT' : 'FINALIZED') : 'DRAFT',
                archivedAt: null,
              },
        });
        await this.audit.logIn(
          tx,
          archive ? 'advisory_plan.archived' : 'advisory_plan.restored',
          { type: 'advisory_plan', id },
          { advisoryClientId: p.advisoryClientId },
        );
      }
      return this.detailById(ctx, id);
    });
  }

  // ---------- Versions ----------

  private async contentOf(
    ctx: AdvisoryCtx,
    p: PlanShape,
  ): Promise<{ content: Content; asOf: Date | null }> {
    const { tx, businessId } = ctx;
    const [snapshots, goals, recs] = await Promise.all([
      this.read.latestSnapshots(ctx, p.advisoryClientId, 12),
      tx.advisoryGoal.findMany({
        where: { businessId, planId: p.id, archivedAt: null },
        orderBy: [{ targetDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      }),
      tx.advisoryRecommendation.findMany({
        where: { businessId, planId: p.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const names = await memberNames(
      tx,
      businessId,
      snapshots.map((s) => s.overriddenByUserId),
    );
    const asOf = snapshots.reduce<Date | null>((m, s) => (!m || s.asOf > m ? s.asOf : m), null);
    return {
      asOf,
      content: {
        planName: p.name,
        targetYear: p.targetYear,
        profile: p.profile as Record<string, unknown>,
        assessment: p.assessment as Record<string, unknown>,
        strategy: p.strategy as Record<string, unknown>,
        planType: p.planType,
        goals: goals.map((g) => ({
          title: g.title,
          area: g.area,
          targetDate: day(g.targetDate),
          status: effectiveGoalStatus(g.status, g.targetDate, ctx.today),
        })),
        recommendations: recs.map((r) => ({
          title: r.title,
          rationale: r.rationale,
          impactLabel: r.impactLabel,
          status: r.status,
          clientVisible: r.clientVisible,
        })),
        workstreams: p.advisoryClient.workstreams.map((w) => ({
          serviceName: w.service.name,
          status: w.status,
          role: w.role,
        })),
        financials: snapshots.map((s) => this.read.financialRow(ctx, s, names)),
        disclaimer: DISCLAIMER,
        document: keptPlanDoc(p.document),
      },
    };
  }

  private async nextVersionNo(ctx: AdvisoryCtx, planId: string) {
    const last = await ctx.tx.advisoryPlanVersion.findFirst({
      where: { businessId: ctx.businessId, planId },
      orderBy: { versionNo: 'desc' },
      select: { versionNo: true },
    });
    return (last?.versionNo ?? 0) + 1;
  }

  /** The plan's content and its source date, or 409 PLAN_NOT_READY with what is missing. */
  private async ready(
    ctx: AdvisoryCtx,
    p: PlanShape,
  ): Promise<{ content: Content; asOf: Date | null }> {
    const { content, asOf, missing } = await this.checked(ctx, p);
    if (missing.length > 0) throw advErrors.planNotReady(missing);
    return { content, asOf };
  }

  /** The same with what is missing listed, for the preview. */
  private async checked(ctx: AdvisoryCtx, p: PlanShape) {
    const { content, asOf } = await this.contentOf(ctx, p);
    const missing: string[] = [];
    if (typeof content.profile.businessName !== 'string')
      missing.push('Add the business name (stage 1)');
    // B13 (Octavia's §3): the plan type, the strategy summary and an explicit focus choice.
    if (!p.planType) missing.push('Choose the plan type (stage 1)');
    if (!content.strategy.summary) missing.push('Add the strategy summary (stage 3)');
    const areas = content.strategy.areas;
    if (!(Array.isArray(areas) && areas.length > 0) && content.strategy.noFocusArea !== true)
      missing.push('Choose a focus area, or None / Not Applicable (stage 3)');
    if (content.goals.length === 0) missing.push('Add at least one goal to the plan');
    if (!asOf) missing.push('Add the financial figures');
    else if (
      (Date.parse(`${ctx.today}T00:00:00Z`) - asOf.getTime()) / 86_400_000 >
      ctx.settings.staleFinancialsDays
    )
      missing.push('The financial figures are out of date; add current ones');
    // BP-03: a Comprehensive plan's written sections.
    missing.push(...missingSections(p.planType, p.document as object).map(sectionTodo));
    return { content, asOf, missing };
  }

  /** The newest version the client was given, or null: a plan sent again is a revision of it. */
  private async lastDelivered(ctx: AdvisoryCtx, planId: string): Promise<number | null> {
    const last = await ctx.tx.advisoryPlanVersion.findFirst({
      where: { businessId: ctx.businessId, planId, deliveredAt: { not: null } },
      orderBy: { versionNo: 'desc' },
      select: { versionNo: true },
    });
    return last?.versionNo ?? null;
  }

  finalize(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof FinalizeBody>,
  ): Promise<AdvisoryPlanDetail> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.editPlans) throw advErrors.forbidden();
      const { tx } = ctx;
      const p = await this.editable(ctx, id, body.etag);
      // B10: the client is reading this plan to approve it; their Approve finalizes it.
      if (p.status === 'AWAITING_CLIENT_APPROVAL') throw awaitingClient();
      const { content, asOf } = await this.ready(ctx, p);
      // B10 (the lead's decision B): a client with a portal login approves the plan before it is
      // finalized (their Approve finalizes it); without a login, Finalize works as before. An
      // approval stands until Modify Plan clears it.
      const clientId = p.advisoryClient.clientId;
      if (
        p.clientApprovedVersion === null &&
        (await this.withPortalLogin(ctx, [clientId])).has(clientId)
      )
        throw advErrors.clientApprovalRequired();
      const versionNo = await this.nextVersionNo(ctx, id);
      await tx.advisoryPlanVersion.create({
        data: {
          businessId,
          planId: id,
          versionNo,
          content: content as unknown as Prisma.InputJsonObject,
          sourceDataAsOf: asOf,
          createdByUserId: userId,
        },
      });
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          currentVersion: versionNo,
          finalizedAt: new Date(),
          ...(['DRAFT', 'IN_REVIEW', 'FINALIZED', 'SENT'].includes(p.status)
            ? { status: 'FINALIZED' as const }
            : {}),
          updatedByUserId: userId,
        },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.finalized',
        { type: 'advisory_plan', id },
        { advisoryClientId: p.advisoryClientId, version: versionNo },
      );
      return this.detailById(ctx, id);
    });
  }

  /**
   * What Send delivers (A-X13 previews it): the version, the client-facing text, and what is
   * missing for it to go. Never sends or audits.
   */
  private async compose(ctx: AdvisoryCtx, p: PlanShape, body: Out<typeof SendPlanBody>) {
    const { tx, businessId } = ctx;
    const id = p.id;
    const version = await tx.advisoryPlanVersion.findFirst({
      where: {
        businessId,
        planId: id,
        ...(body.version !== undefined ? { versionNo: body.version } : {}),
      },
      orderBy: { versionNo: 'desc' },
    });
    if (body.version !== undefined && !version) throw notFound();
    const newest = await tx.advisoryPlanVersion.findFirst({
      where: { businessId, planId: id },
      orderBy: { versionNo: 'desc' },
      select: { versionNo: true },
    });
    const isOlder = !!version && !!newest && version.versionNo < newest.versionNo;
    const missing: string[] = [];
    if (!version) missing.push('Finalize the plan first');
    else if (changedSince(p, version.content as unknown as Content) && !isOlder)
      missing.push('The plan changed after it was finalized; finalize it again');
    const subject = `Your business plan: ${p.name}`.slice(0, 200);
    if (!version) return { version: null, subject, text: '', missing };
    const content = version.content as unknown as Content;
    // What the client opens: the version's own recommendations, not the plan's newer ones.
    const recs = content.recommendations.filter((r) => r.clientVisible);
    const actions = await tx.advisoryActionItem.findMany({
      where: {
        businessId,
        planId: id,
        clientVisible: true,
        status: { in: ['NOT_STARTED', 'IN_PROGRESS'] },
      },
      orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    });
    const summary = typeof content.strategy.summary === 'string' ? content.strategy.summary : null;
    const text = [
      `Your business plan, ${content.planName} (${content.targetYear}), is ready.`,
      ...(summary ? ['', summary] : []),
      ...(content.goals.length
        ? [
            '',
            'Goals:',
            ...content.goals.map(
              (g) => `- ${g.title}${g.targetDate ? ` (by ${g.targetDate})` : ''}`,
            ),
          ]
        : []),
      ...(recs.length
        ? [
            '',
            'Recommendations:',
            ...recs.map((r) => `- ${r.title}${r.impactLabel ? ` (${r.impactLabel})` : ''}`),
          ]
        : []),
      ...(actions.length
        ? [
            '',
            'Next steps:',
            ...actions.map((a) => `- ${a.title}${a.dueOn ? ` (due ${day(a.dueOn)})` : ''}`),
          ]
        : []),
      ...(body.message ? ['', body.message] : []),
      '',
      DISCLAIMER,
    ].join('\n');
    return { version, subject, text, missing };
  }

  /**
   * A-X13: what Send would deliver and to whom, and each check that would refuse it, in the order
   * Send checks them. Nothing is sent and nothing is audited.
   */
  async sendPreview(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SendPlanBody>,
  ): Promise<AdvisoryPlanSendPreview> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.send) throw advErrors.forbidden();
      const p = await this.load(ctx, id);
      const problems: AdvisoryPlanSendPreview['problems'] = [];
      if (p.archivedAt)
        problems.push({ code: 'PLAN_ARCHIVED', message: 'Restore the plan before sending it' });
      if (p.advisoryClient.archivedAt)
        problems.push({ code: 'CLIENT_ARCHIVED', message: 'Restore the advisory client first' });
      if (p.status === 'AWAITING_CLIENT_APPROVAL')
        problems.push({
          code: 'INVALID_STATUS',
          message: "The plan is waiting for the client's approval in their portal",
        });
      if (p.status === 'CHANGES_REQUESTED')
        problems.push({ code: 'INVALID_STATUS', message: REVISE_FIRST });
      const composed = await this.compose(ctx, p, body);
      if (composed.missing.length > 0)
        problems.push({ code: 'PLAN_NOT_READY', message: composed.missing.join('. ') });
      const login = await ctx.tx.clientAccount.findFirst({
        where: {
          businessId,
          clientId: p.advisoryClient.clientId,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
        },
        select: { email: true },
      });
      const notes: string[] = [];
      if (body.channel === 'DOWNLOAD')
        notes.push('A download goes to no one: you share the file yourself.');
      else if (!login)
        notes.push(
          'The client has no active portal login yet: the message waits in their portal until they sign in, and no email goes out.',
        );
      return {
        channel: body.channel,
        version: composed.version?.versionNo ?? null,
        to: { name: p.advisoryClient.client.displayName, email: login?.email ?? null },
        subject: composed.subject,
        body: composed.text,
        eligible: problems.length === 0,
        problems,
        notes,
      };
    });
  }

  async send(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SendPlanBody>,
  ): Promise<AdvisoryPlanDetail> {
    // Check and compose in one transaction, deliver, then record the delivery on the version.
    const prepared = await this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.send) throw advErrors.forbidden();
      const p = await this.load(ctx, id);
      if (p.archivedAt) throw advErrors.planArchived();
      if (p.advisoryClient.archivedAt) throw advErrors.clientArchived();
      // B10: the version is in the client's portal already, waiting for their approval.
      if (p.status === 'AWAITING_CLIENT_APPROVAL') throw awaitingClient();
      // Their request is on the version they read: an older one sent now would hide it.
      if (p.status === 'CHANGES_REQUESTED') throw advErrors.invalidStatus(REVISE_FIRST);
      const composed = await this.compose(ctx, p, body);
      if (composed.missing.length > 0 || !composed.version)
        throw advErrors.planNotReady(composed.missing);
      return {
        plan: p,
        version: composed.version,
        subject: composed.subject,
        text: composed.text,
        actor: ctx.actor,
      };
    });
    if (body.channel !== 'DOWNLOAD') {
      await this.messages.create(
        businessId,
        prepared.actor,
        prepared.plan.advisoryClient.clientId,
        {
          subject: prepared.subject,
          body: prepared.text,
          repliesEnabled: true,
        },
      );
    }
    return this.run(businessId, tenant, userId, async (ctx) => {
      const { tx } = ctx;
      await this.load(ctx, id);
      await tx.$queryRaw`
        SELECT 1 FROM advisory_plans WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
      const p = await this.load(ctx, id);
      const now = new Date();
      const channel = body.channel.toLowerCase();
      let versionNo = prepared.version.versionNo;
      if (prepared.version.deliveredAt === null) {
        await tx.advisoryPlanVersion.update({
          where: { id: prepared.version.id },
          data: { deliveredAt: now, deliveredChannel: channel, deliveredByUserId: userId },
        });
      } else if (versionNo !== p.clientApprovedVersion) {
        // Each delivery is its own record: a version already delivered is kept as it is, and the
        // same content is kept again as the next version, with this delivery on it. Not the version
        // the client approved: a copy of it would be one they did not approve.
        versionNo = await this.nextVersionNo(ctx, id);
        await tx.advisoryPlanVersion.create({
          data: {
            businessId,
            planId: id,
            versionNo,
            content: prepared.version.content as Prisma.InputJsonObject,
            sourceDataAsOf: prepared.version.sourceDataAsOf,
            createdByUserId: userId,
            deliveredAt: now,
            deliveredChannel: channel,
            deliveredByUserId: userId,
          },
        });
      }
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          sentAt: now,
          sentByUserId: userId,
          currentVersion: Math.max(p.currentVersion, versionNo),
          ...(p.status === 'FINALIZED' || p.status === 'SENT' ? { status: 'SENT' as const } : {}),
        },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.sent',
        { type: 'advisory_plan', id },
        { advisoryClientId: p.advisoryClientId, version: versionNo, channel },
      );
      return this.detailById(ctx, id);
    });
  }

  // ---------- B10: the client's approval before finalization ----------

  /**
   * B10 (Business Advisory review §16; Client Portal Review One): staff review, then the client's
   * approval BEFORE finalization. A plan in staff review (IN_REVIEW), ready as finalize requires,
   * for a client with an active household portal login: keeps the version the client is asked to
   * approve (delivered to the portal), moves the plan to AWAITING_CLIENT_APPROVAL (locked) and,
   * after it commits, sends the client a portal message with the plan's link. A failed message is
   * logged (ids only) and never undoes the request: the plan waits in the client's Business
   * Advisory. The client's Approve finalizes exactly that version (MyAdvisoryService.approve).
   */
  async requestApproval(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof RequestApprovalBody>,
  ): Promise<AdvisoryPlanDetail> {
    const done = await this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.send) throw advErrors.forbidden();
      const { tx } = ctx;
      const p = await this.editable(ctx, id, body.etag);
      if (p.status !== 'IN_REVIEW')
        throw advErrors.invalidStatus(
          p.status === 'DRAFT'
            ? 'Submit the plan for staff review first: a plan goes to the client for approval from review'
            : `A plan that is ${p.status.toLowerCase().replace(/_/g, ' ')} cannot be sent for approval`,
        );
      const { content, asOf } = await this.ready(ctx, p);
      // BP-14: a revision says what changed; a first version has nothing to compare with.
      const previous = await this.lastDelivered(ctx, id);
      if (previous !== null && !body.revisionSummary)
        throw advErrors.planNotReady([`Say what changed since version ${previous}`]);
      content.revisionSummary = previous === null ? null : (body.revisionSummary ?? null);
      const clientId = p.advisoryClient.clientId;
      if (!(await this.withPortalLogin(ctx, [clientId])).has(clientId))
        throw advErrors.noPortalLogin(
          `${p.advisoryClient.client.displayName} has no active portal login, so they cannot approve the plan in the portal. Send them a portal invitation first.`,
        );
      const versionNo = await this.nextVersionNo(ctx, id);
      const now = new Date();
      await tx.advisoryPlanVersion.create({
        data: {
          businessId,
          planId: id,
          versionNo,
          content: content as unknown as Prisma.InputJsonObject,
          sourceDataAsOf: asOf,
          createdByUserId: userId,
          deliveredAt: now,
          deliveredChannel: 'portal',
          deliveredByUserId: userId,
        },
      });
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          status: 'AWAITING_CLIENT_APPROVAL',
          sentAt: now,
          sentByUserId: userId,
          updatedByUserId: userId,
          ...NO_CLIENT_APPROVAL,
        },
      });
      // BA-13: this revision answers what the client asked for.
      const answered = await tx.advisoryPlanChangeRequest.updateMany({
        where: { businessId, planId: id, status: 'OPEN' },
        data: { status: 'RESOLVED', resolvedAt: now, resolvedByUserId: userId },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.approval_requested',
        { type: 'advisory_plan', id },
        {
          advisoryClientId: p.advisoryClientId,
          version: versionNo,
          ...(answered.count ? { changeRequestsAnswered: answered.count } : {}),
        },
      );
      const firm = await tx.business.findFirst({
        where: { id: businessId },
        select: { slug: true },
      });
      const base = this.env.PORTAL_BASE_URL.replace(/\/+$/, '');
      const link = `${base}/${firm?.slug ?? ''}/services/advisory/plans/${id}`;
      const text = [
        `Your business plan, ${content.planName} (${content.targetYear}), is ready for your review.`,
        ...(content.revisionSummary
          ? ['', `What changed since version ${previous}:`, content.revisionSummary]
          : []),
        '',
        `Please read it and approve it in your portal: ${link}`,
        ...(body.message ? ['', body.message] : []),
        '',
        DISCLAIMER,
      ].join('\n');
      return {
        clientId: p.advisoryClient.clientId,
        actor: ctx.actor,
        subject: `Please review your business plan: ${content.planName}`.slice(0, 200),
        text,
        detail: await this.detailById(ctx, id),
      };
    });
    try {
      await this.messages.create(businessId, done.actor, done.clientId, {
        subject: done.subject,
        body: done.text,
        repliesEnabled: true,
      });
    } catch (error) {
      this.logger.warn(
        `approval message for plan ${id} not sent (${error instanceof Error ? error.name : 'Error'})`,
      );
    }
    return done.detail;
  }

  /**
   * BP-14: the plan as the client would read it in the portal, were it sent for approval now, with
   * everything that would refuse the send. Nothing is kept, sent or audited.
   */
  approvalPreview(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<AdvisoryPlanApprovalPreview> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.send) throw advErrors.forbidden();
      const p = await this.load(ctx, id);
      const { content, missing } = await this.checked(ctx, p);
      const problems = [...missing];
      if (p.archivedAt) problems.push('Restore the plan before sending it');
      if (p.status !== 'IN_REVIEW') problems.push('Submit the plan for staff review first');
      const { clientId, client } = p.advisoryClient;
      if (!(await this.withPortalLogin(ctx, [clientId])).has(clientId))
        problems.push(
          `${client.displayName} has no active portal login. Send them a portal invitation first`,
        );
      return {
        version: await this.nextVersionNo(ctx, id),
        previousVersion: await this.lastDelivered(ctx, id),
        plan: clientContent(content as KeptPlan),
        problems,
      };
    });
  }

  // ---------- Versions ----------

  versions(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<AdvisoryVersionRow[]> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      await this.load(ctx, id);
      const rows = await ctx.tx.advisoryPlanVersion.findMany({
        where: { businessId, planId: id },
        orderBy: { versionNo: 'desc' },
      });
      const names = await memberNames(
        ctx.tx,
        businessId,
        rows.flatMap((r) => [r.createdByUserId, r.deliveredByUserId]),
      );
      return rows.map((r) => this.versionRow(r, names));
    });
  }

  private versionRow(
    r: Prisma.AdvisoryPlanVersionGetPayload<object>,
    names: Map<string, string>,
  ): AdvisoryVersionRow {
    return {
      versionNo: r.versionNo,
      sourceDataAsOf: day(r.sourceDataAsOf),
      createdBy: memberRef(names, r.createdByUserId),
      createdAt: r.createdAt.toISOString(),
      deliveredAt: iso(r.deliveredAt),
      deliveredChannel: r.deliveredChannel,
      deliveredBy: memberRef(names, r.deliveredByUserId),
    };
  }

  async version(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    versionNo: number,
  ): Promise<AdvisoryVersionDetail> {
    const out = await this.run(businessId, tenant, userId, async (ctx) => {
      const p = await this.load(ctx, id);
      const r = await ctx.tx.advisoryPlanVersion.findFirst({
        where: { businessId, planId: id, versionNo },
      });
      if (!r) throw notFound();
      const names = await memberNames(ctx.tx, businessId, [r.createdByUserId, r.deliveredByUserId]);
      const c = r.content as unknown as Content;
      return {
        advisoryClientId: p.advisoryClientId,
        detail: {
          ...this.versionRow(r, names),
          planName: c.planName,
          targetYear: c.targetYear,
          profile: c.profile as AdvisoryVersionDetail['profile'],
          assessment: c.assessment as AdvisoryVersionDetail['assessment'],
          strategy: c.strategy as AdvisoryVersionDetail['strategy'],
          goals: c.goals as AdvisoryVersionDetail['goals'],
          recommendations: c.recommendations.map(
            ({ clientVisible: _v, ...rest }) => rest,
          ) as AdvisoryVersionDetail['recommendations'],
          workstreams: c.workstreams as AdvisoryVersionDetail['workstreams'],
          financials: ctx.perms.viewFinancials
            ? (c.financials as AdvisoryVersionDetail['financials'])
            : null,
          hasPages: !planDocIsEmpty(planDocOf(c.document)),
          planType: c.planType ?? null,
          document: (c.document ?? {}) as AdvisoryVersionDetail['document'],
          revisionSummary: c.revisionSummary ?? null,
          disclaimer: c.disclaimer,
        } satisfies AdvisoryVersionDetail,
      };
    });
    await this.audit.log(
      'advisory_plan.version_viewed',
      { type: 'advisory_plan', id },
      { advisoryClientId: out.advisoryClientId, version: versionNo },
    );
    return out.detail;
  }

  /**
   * BA-07: a version as the PDF the client gets (the portal's words of it: no area notes, figures
   * or staff-only recommendations), behind a 5-minute link. Whoever reads the plan downloads it.
   * Audited.
   */
  async versionPdf(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    versionNo: number,
  ): Promise<DownloadLink> {
    const out = await this.run(businessId, tenant, userId, async (ctx) => {
      const p = await this.load(ctx, id);
      const r = await ctx.tx.advisoryPlanVersion.findFirst({
        where: { businessId, planId: id, versionNo },
        select: { content: true, deliveredAt: true },
      });
      if (!r) throw notFound();
      const approvedAt = (await planApprovals(ctx.tx, businessId, [id])).get(id)?.get(versionNo);
      const firm = await ctx.tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true },
      });
      const content = clientContent(r.content as KeptPlan);
      const status = {
        version: versionNo,
        deliveredOn: r.deliveredAt ? todayIn(ctx.timezone, r.deliveredAt) : null,
        approvedOn: approvedAt ? todayIn(ctx.timezone, approvedAt) : null,
      };
      // Review 3 BP-05: the paged document, when the version has one.
      const bytes =
        (await this.documents.versionPdf(businessId, id, r.content as KeptPlan, status)) ??
        (await renderPlanPdf({ firmName: firm.name, content, ...status }));
      return { advisoryClientId: p.advisoryClientId, bytes, name: content.name };
    });
    const link = await pdfLink(
      this.files,
      businessId,
      out.bytes,
      `${planFileName(out.name, versionNo)}.pdf`,
    );
    await this.audit.log(
      'advisory_plan.downloaded',
      { type: 'advisory_plan', id },
      { advisoryClientId: out.advisoryClientId, version: versionNo, format: 'PDF', by: 'STAFF' },
    );
    return link;
  }
}
