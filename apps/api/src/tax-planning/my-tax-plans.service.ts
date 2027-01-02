import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import {
  type DownloadLink,
  type PlanClientFile,
  PORTAL_BLOCKED_TEXT,
  type AnswerMyTaxPlanRequest,
  type ApproveMyTaxPlanRequest,
  type CreateMyTaxPlanRequest,
  type MyTaxPlan,
  type MyTaxPlanFirmRequest,
  type MyTaxPlanRow,
  type MyTaxPlanState,
  TAX_PLANNING_DISCLAIMER,
} from '@firmivra/types';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { Notifier } from '../notifications/notifier.js';
import { documentSelect, portalLogin, sourceOf } from '../storage/document-records.js';
import { viewOnlyOf, viewOnlyRefusal, visible } from '../storage/my-documents.service.js';
import { UploadsService, VIEWABLE_TYPES } from '../storage/uploads.service.js';
import { notFound } from '../workspaces/common.js';
import { todayIn, tpErrors, versionAwaitingApproval } from './tax-planning.common.js';
import { clientRequestMoves } from './workflow.js';

/** The versions the client was given: sent for their review, or delivered. */
const GIVEN = ['SENT', 'DELIVERED'] as const;

const firmRequestSelect = {
  id: true,
  planId: true,
  kind: true,
  body: true,
  status: true,
  response: true,
  documentId: true,
  createdAt: true,
  answeredAt: true,
  plan: { select: { name: true, planYear: true, status: true, archivedAt: true } },
} as const;
interface FirmRequestRow {
  id: string;
  planId: string;
  kind: string;
  body: string;
  status: 'OPEN' | 'ANSWERED' | 'CLOSED';
  response: string | null;
  documentId: string | null;
  createdAt: Date;
  answeredAt: Date | null;
  plan: { name: string; planYear: number; status: string; archivedAt: Date | null };
}

interface Snapshot {
  planName?: string;
  strategies?: {
    name: string;
    category?: string | null;
    estimate?: { cents?: number | null } | null;
  }[];
  projectedSavingsCents?: number | null;
  /** R04: kept from Review 3 on; an older version has neither. */
  clientNotes?: string | null;
  sharedDocuments?: { documentId: string }[];
}

interface PlanRow {
  id: string;
  name: string;
  planYear: number;
  status: string;
  archivedAt: Date | null;
  assignedUserId: string | null;
}

/**
 * P4-8 (Tax Planning Review 2, approved workflow): the signed-in client's tax plans in the portal.
 * Only the client's own plans, only once sent, each read at the exact version given. The client
 * approves the version awaiting review, or asks (a question, a revision, a meeting). Never the
 * firm's screening, the figures' notes or internal notes. Each change is audited and tells the
 * plan's assigned staff.
 */
@Injectable()
export class MyTaxPlansService {
  private readonly logger = new Logger(MyTaxPlansService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    private readonly uploads: UploadsService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  /** The login's client, or null (an account with no client sees no plan). */
  private async clientOf(tx: TxClient, businessId: string, clientAccountId: string) {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId },
      select: { clientId: true },
    });
    return account?.clientId ?? null;
  }

  /** The client's own plan, given to them at least once; anything else is 404. */
  private async plan(
    tx: TxClient,
    businessId: string,
    clientId: string | null,
    id: string,
    lock = false,
  ): Promise<{ plan: PlanRow; given: { version: number; event: string; createdAt: Date } }> {
    if (!clientId) throw notFound();
    if (lock) {
      await tx.$queryRaw`
        SELECT 1 FROM tax_plans
        WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid AND client_id = ${clientId}::uuid
        FOR UPDATE`;
    }
    const plan = await tx.taxPlan.findFirst({
      where: { businessId, id, clientId },
      select: {
        id: true,
        name: true,
        planYear: true,
        status: true,
        archivedAt: true,
        assignedUserId: true,
      },
    });
    const given = plan
      ? await tx.taxPlanVersion.findFirst({
          where: { businessId, planId: id, event: { in: [...GIVEN] } },
          orderBy: { version: 'desc' },
          select: { version: true, event: true, createdAt: true },
        })
      : null;
    if (!plan || !given) throw notFound();
    return { plan, given };
  }

  /** Where the plan stands for the client, from its status. */
  private stateOf(status: string): MyTaxPlanState {
    if (status === 'CLOSED') return 'CLOSED';
    if (status === 'AWAITING_CLIENT') return 'AWAITING_REVIEW';
    if (status === 'READY_FOR_REVIEW') return 'REQUEST_WITH_FIRM';
    if (status === 'CLIENT_APPROVED' || status === 'IMPLEMENTED') return 'APPROVED';
    return 'IN_PREPARATION';
  }

  async list(businessId: string, clientAccountId: string): Promise<MyTaxPlanRow[]> {
    return this.inFirm(businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      if (!clientId) return [];
      const plans = await tx.taxPlan.findMany({
        where: {
          businessId,
          clientId,
          archivedAt: null,
          taxPlanVersions: { some: { event: { in: [...GIVEN] } } },
        },
        select: { id: true, name: true, planYear: true, status: true },
        orderBy: [{ planYear: 'desc' }, { createdAt: 'desc' }],
      });
      const rows: MyTaxPlanRow[] = [];
      for (const p of plans) {
        const given = await tx.taxPlanVersion.findFirst({
          where: { businessId, planId: p.id, event: { in: [...GIVEN] } },
          orderBy: { version: 'desc' },
          select: { version: true, createdAt: true },
        });
        if (!given) continue;
        rows.push({
          id: p.id,
          name: p.name,
          planYear: p.planYear,
          version: given.version,
          sentAt: given.createdAt.toISOString(),
          state: this.stateOf(p.status),
        });
      }
      return rows;
    });
  }

  get(businessId: string, clientAccountId: string, id: string): Promise<MyTaxPlan> {
    return this.inFirm(businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      const { plan } = await this.plan(tx, businessId, clientId, id);
      if (plan.archivedAt) throw notFound();
      return this.view(tx, businessId, clientAccountId, clientId!, id);
    });
  }

  /** The plan as the client reads it: the exact version given, its approval, their requests. */
  private async view(
    tx: TxClient,
    businessId: string,
    clientAccountId: string,
    clientId: string,
    id: string,
  ): Promise<MyTaxPlan> {
    const { plan, given } = await this.plan(tx, businessId, clientId, id);
    const [kept, approval, requests, sentForReview, firmRequests] = await Promise.all([
      tx.taxPlanVersion.findFirst({
        where: { businessId, planId: id, version: given.version },
        select: { snapshot: true },
      }),
      tx.taxPlanApproval.findFirst({
        where: { businessId, planId: id },
        orderBy: { version: 'desc' },
        select: { version: true, approvedOn: true, method: true },
      }),
      tx.taxPlanRequest.findMany({
        where: { businessId, planId: id, clientId, direction: 'CLIENT_TO_FIRM' },
        orderBy: { createdAt: 'desc' },
        select: { id: true, kind: true, body: true, status: true, createdAt: true },
      }),
      this.awaitingReview(tx, businessId, id),
      this.firmRequestRows(tx, businessId, clientId, id),
    ]);
    const snapshot = (kept?.snapshot ?? {}) as Snapshot;
    const documents = await this.sharedFiles(tx, businessId, clientAccountId, id, snapshot);
    const open = !plan.archivedAt && plan.status !== 'CLOSED';
    return {
      id: plan.id,
      name: snapshot.planName ?? plan.name,
      planYear: plan.planYear,
      version: given.version,
      sentAt: given.createdAt.toISOString(),
      state: this.stateOf(plan.status),
      // As the plan's own message says it: each strategy and its estimate, never the figures'
      // sources or notes, the overrides' reasons or the firm's screening.
      strategies: (snapshot.strategies ?? []).map((s) => ({
        name: s.name,
        category: s.category ?? null,
        estimatedSavingsCents: s.estimate?.cents ?? null,
      })),
      projectedSavingsCents: snapshot.projectedSavingsCents ?? null,
      disclaimer: TAX_PLANNING_DISCLAIMER,
      clientNotes: snapshot.clientNotes?.trim() || null,
      documents,
      approval: approval
        ? {
            version: approval.version,
            approvedOn: approval.approvedOn.toISOString().slice(0, 10),
            method: approval.method,
          }
        : null,
      requests: requests.map((r) => ({
        id: r.id,
        kind: r.kind as MyTaxPlan['requests'][number]['kind'],
        body: r.body,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
      firmRequests: firmRequests.map((r) => this.firmRequestView(r, true)),
      can: {
        approve:
          open &&
          sentForReview !== null &&
          sentForReview === given.version &&
          approval?.version !== given.version,
        request: open,
      },
    };
  }

  /**
   * Review 3 R04: the plan's files the client may open: the ones shared when the version they
   * have was sent, as long as staff still share them and this login may see them in My Documents
   * (never a firm-only one, nor one whose access was revoked or ended). A file staff stop sharing
   * is gone at once; one shared since arrives with the next version sent.
   */
  private async sharedFiles(
    tx: TxClient,
    businessId: string,
    clientAccountId: string,
    planId: string,
    snapshot: Snapshot,
  ): Promise<PlanClientFile[]> {
    const ids = (snapshot.sharedDocuments ?? []).map((d) => d.documentId);
    if (ids.length === 0) return [];
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId },
      select: { userId: true },
    });
    if (!account) return [];
    const login = await portalLogin(tx, { businessId, clientAccountId, userId: account.userId });
    const sources = [visible(login, 'FIRM'), visible(login, 'MINE')].filter((w) => w !== null);
    if (sources.length === 0) return [];
    const rows = await tx.taxPlanDocument.findMany({
      where: {
        businessId,
        planId,
        documentId: { in: ids },
        sharedWithClient: true,
        document: { OR: sources },
      },
      select: {
        documentId: true,
        category: true,
        document: { select: { fileName: true, direction: true, contentType: true } },
      },
    });
    const viewOnly = await viewOnlyOf(
      tx,
      login,
      rows.filter((r) => r.document.direction === 'FIRM_TO_CLIENT').map((r) => r.documentId),
    );
    const byId = new Map(rows.map((r) => [r.documentId, r]));
    return ids.flatMap((documentId) => {
      const row = byId.get(documentId);
      if (!row) return [];
      return [
        {
          documentId,
          fileName: row.document.fileName,
          category: row.category,
          ...(viewOnly.has(documentId) && { viewOnly: true }),
          ...(!VIEWABLE_TYPES.has(row.document.contentType) && { downloadOnly: true }),
        },
      ];
    });
  }

  /**
   * R04: a 5-minute link to a file shared with the plan. 404 for another client's plan, a plan
   * never sent, and any file that is not shared with this client on it (as an unknown one). A file
   * shared with the login to view only opens with `view`; its download is 403 VIEW_ONLY, and so is
   * its view when it is a type no browser tab shows (the link would save it).
   */
  async documentLink(
    caller: { businessId: string; clientAccountId: string },
    id: string,
    documentId: string,
    view = false,
  ): Promise<DownloadLink> {
    const { businessId, clientAccountId } = caller;
    const row = await this.inFirm(businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      const { plan, given } = await this.plan(tx, businessId, clientId, id);
      if (plan.archivedAt || !clientId) throw notFound();
      const kept = await tx.taxPlanVersion.findFirst({
        where: { businessId, planId: id, version: given.version },
        select: { snapshot: true },
      });
      const files = await this.sharedFiles(
        tx,
        businessId,
        clientAccountId,
        id,
        (kept?.snapshot ?? {}) as Snapshot,
      );
      const file = files.find((f) => f.documentId === documentId);
      if (!file) throw notFound();
      if (file.viewOnly && (!view || file.downloadOnly)) throw viewOnlyRefusal();
      const doc = await tx.document.findFirst({
        where: { businessId, id: documentId, clientId },
        select: documentSelect,
      });
      if (!doc) throw notFound();
      return doc;
    });
    return this.uploads.downloadLink(
      row,
      { blocked: PORTAL_BLOCKED_TEXT[sourceOf(row)], clientAccountId },
      { view },
    );
  }

  /**
   * The version awaiting the client's approval: the newest sent for review, while the plan is
   * Awaiting Client Review or Needs Review (as Record Client Approval allows), else null. R11:
   * never once the plan was opened for work after that send (a revision is on its way).
   */
  private async awaitingReview(tx: TxClient, businessId: string, id: string) {
    const plan = await tx.taxPlan.findFirst({
      where: { businessId, id },
      select: { status: true },
    });
    return plan ? versionAwaitingApproval(tx, businessId, id, plan.status) : null;
  }

  // ---------- R12: what the firm asked of the client ----------

  /** The firm's requests to this client, on one plan or on every plan not archived. */
  private firmRequestRows(
    tx: TxClient,
    businessId: string,
    clientId: string,
    planId?: string,
  ): Promise<FirmRequestRow[]> {
    return tx.taxPlanRequest.findMany({
      where: {
        businessId,
        clientId,
        direction: 'FIRM_TO_CLIENT',
        ...(planId ? { planId } : { plan: { archivedAt: null } }),
      },
      orderBy: { createdAt: 'desc' },
      select: firmRequestSelect,
    });
  }

  /** A request as the client reads it; the plan's name and link only once the plan was sent. */
  private firmRequestView(r: FirmRequestRow, given: boolean): MyTaxPlanFirmRequest {
    return {
      id: r.id,
      onPlanId: r.planId,
      planId: given ? r.planId : null,
      planName: given ? r.plan.name : null,
      planYear: r.plan.planYear,
      kind: r.kind as MyTaxPlanFirmRequest['kind'],
      body: r.body,
      status: r.status,
      response: r.response,
      documentId: r.documentId,
      createdAt: r.createdAt.toISOString(),
      answeredAt: r.answeredAt?.toISOString() ?? null,
      canAnswer: r.status === 'OPEN' && !r.plan.archivedAt && r.plan.status !== 'CLOSED',
    };
  }

  /**
   * What the firm asked of the signed-in client, on every plan of theirs: also on a plan not sent
   * yet, of which only the year shows (never its name or content).
   */
  firmRequests(businessId: string, clientAccountId: string): Promise<MyTaxPlanFirmRequest[]> {
    return this.inFirm(businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      if (!clientId) return [];
      const rows = await this.firmRequestRows(tx, businessId, clientId);
      if (rows.length === 0) return [];
      const given = await tx.taxPlanVersion.findMany({
        where: {
          businessId,
          planId: { in: [...new Set(rows.map((r) => r.planId))] },
          event: { in: [...GIVEN] },
        },
        distinct: ['planId'],
        select: { planId: true },
      });
      const sent = new Set(given.map((g) => g.planId));
      return rows.map((r) => this.firmRequestView(r, sent.has(r.planId)));
    });
  }

  /**
   * The client's answer to what the firm asked (R12): kept with the request (Answered), with one
   * of the client's own portal documents when given, and recorded as the client's own information
   * on the plan. The plan moves to Needs Review (workflow.ts clientRequestMoves); history, audit
   * with ids only, and a bell item for the assigned staff. Another client's request, or a document
   * that is not the login's own, is 404; one already answered or closed is 409.
   */
  async answer(
    caller: { businessId: string; clientAccountId: string; userId: string },
    id: string,
    requestId: string,
    body: AnswerMyTaxPlanRequest,
  ): Promise<MyTaxPlanFirmRequest> {
    const { businessId } = caller;
    const done = await this.inFirm(businessId, async (tx) => {
      const login = await portalLogin(tx, caller);
      const clientId = login.clientId;
      if (!clientId) throw notFound();
      await tx.$queryRaw`
        SELECT 1 FROM tax_plans
        WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid AND client_id = ${clientId}::uuid
        FOR UPDATE`;
      const plan = await tx.taxPlan.findFirst({
        where: { businessId, id, clientId, archivedAt: null },
        select: {
          id: true,
          name: true,
          planYear: true,
          status: true,
          archivedAt: true,
          assignedUserId: true,
        },
      });
      const row = plan
        ? await tx.taxPlanRequest.findFirst({
            where: { businessId, clientId, planId: id, id: requestId, direction: 'FIRM_TO_CLIENT' },
            select: { id: true, status: true },
          })
        : null;
      if (!plan || !row) throw notFound();
      if (body.documentId) {
        const mine = visible(login, 'MINE');
        const doc = mine
          ? await tx.document.findFirst({
              where: { AND: [{ id: body.documentId }, mine] },
              select: { id: true },
            })
          : null;
        if (!doc) throw notFound();
      }
      if (plan.status === 'CLOSED')
        throw tpErrors.invalidStatus('This plan is closed: send the firm a message instead');
      if (row.status !== 'OPEN')
        throw tpErrors.invalidStatus('This request was already answered: reload the page');
      const response = body.response.trim();
      const documentId = body.documentId ?? null;
      await tx.taxPlanRequest.update({
        where: { businessId_id: { businessId, id: requestId } },
        data: { status: 'ANSWERED', response, documentId, answeredAt: new Date() },
      });
      // The answer is the client's own information on the plan, for the staff to work from.
      const info = await tx.taxPlanRequest.create({
        data: {
          businessId,
          clientId,
          planId: id,
          direction: 'CLIENT_TO_FIRM',
          kind: 'INFORMATION',
          body: response,
          documentId,
        },
        select: { id: true },
      });
      const moves = clientRequestMoves(plan.status, 'INFORMATION');
      if (moves) {
        await tx.taxPlan.update({
          where: { businessId_id: { businessId, id } },
          data: { status: 'READY_FOR_REVIEW' },
        });
      }
      await tx.taxPlanEvent.create({
        data: {
          businessId,
          planId: id,
          kind: 'CLIENT_REQUEST',
          fromStatus: moves ? (plan.status as 'AWAITING_CLIENT') : null,
          toStatus: moves ? 'READY_FOR_REVIEW' : null,
          version: null,
          reason: null,
          actorUserId: null,
        },
      });
      await this.audit.logIn(
        tx,
        'tax_plan.information_provided',
        { type: 'tax_plan', id },
        {
          clientId,
          requestId,
          informationId: info.id,
          documentId,
          by: 'CLIENT',
          ...(moves ? { from: plan.status, to: 'READY_FOR_REVIEW' } : {}),
        },
      );
      const given = await tx.taxPlanVersion.findFirst({
        where: { businessId, planId: id, event: { in: [...GIVEN] } },
        select: { version: true },
      });
      const [saved] = (await this.firmRequestRows(tx, businessId, clientId, id)).filter(
        (r) => r.id === requestId,
      );
      return { plan, view: this.firmRequestView(saved!, given !== null) };
    });
    await this.tellStaff('tax-plan.client-request', businessId, done.plan, `answer:${requestId}`);
    return done.view;
  }

  /**
   * Ask a Question, Request a Revision or Request a Meeting: the client's own request on the plan.
   * A plan waiting on the client moves to Needs Review; the plan's history records it; audited
   * with ids only; the assigned staff get a bell item.
   */
  async ask(
    businessId: string,
    clientAccountId: string,
    id: string,
    body: CreateMyTaxPlanRequest,
  ): Promise<MyTaxPlan> {
    const { plan, requestId } = await this.inFirm(businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      const { plan } = await this.plan(tx, businessId, clientId, id, true);
      if (plan.archivedAt) throw notFound();
      if (plan.status === 'CLOSED')
        throw tpErrors.invalidStatus('This plan is closed: send the firm a message instead');
      const row = await tx.taxPlanRequest.create({
        data: {
          businessId,
          clientId: clientId!,
          planId: id,
          direction: 'CLIENT_TO_FIRM',
          kind: body.kind,
          body: body.body.trim(),
        },
        select: { id: true },
      });
      const moves = clientRequestMoves(plan.status, body.kind);
      if (moves) {
        await tx.taxPlan.update({
          where: { businessId_id: { businessId, id } },
          data: { status: 'READY_FOR_REVIEW' },
        });
      }
      await tx.taxPlanEvent.create({
        data: {
          businessId,
          planId: id,
          kind: 'CLIENT_REQUEST',
          fromStatus: moves ? (plan.status as 'AWAITING_CLIENT') : null,
          toStatus: moves ? 'READY_FOR_REVIEW' : null,
          version: null,
          reason: null,
          actorUserId: null,
        },
      });
      await this.audit.logIn(
        tx,
        'tax_plan.client_request',
        { type: 'tax_plan', id },
        {
          clientId,
          requestId: row.id,
          kind: body.kind,
          by: 'CLIENT',
          ...(moves ? { from: plan.status, to: 'READY_FOR_REVIEW' } : {}),
        },
      );
      return { plan, requestId: row.id };
    });
    await this.tellStaff('tax-plan.client-request', businessId, plan, `request:${requestId}`);
    return this.get(businessId, clientAccountId, id);
  }

  /**
   * Approve: the client's own approval of exactly the version awaiting their review, dated today
   * in the firm's time zone (method PORTAL). The plan is Client Approved; history, audit and the
   * assigned staff's bell item record it. Any other version, or one already approved, is 409.
   */
  async approve(
    businessId: string,
    clientAccountId: string,
    id: string,
    body: ApproveMyTaxPlanRequest,
  ): Promise<MyTaxPlan> {
    const plan = await this.inFirm(businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      const { plan } = await this.plan(tx, businessId, clientId, id, true);
      if (plan.archivedAt) throw notFound();
      const awaiting = await this.awaitingReview(tx, businessId, id);
      if (awaiting === null)
        throw tpErrors.invalidStatus('This plan is not waiting for your approval');
      if (awaiting !== body.version)
        throw tpErrors.invalidStatus(
          `Version ${body.version} is not the one awaiting your approval: reload the plan`,
        );
      const already = await tx.taxPlanApproval.findFirst({
        where: { businessId, planId: id, version: awaiting },
        select: { id: true },
      });
      if (already) throw tpErrors.invalidStatus(`Version ${awaiting} is already approved`);
      const today = todayIn(await firmTimeZone(tx, businessId));
      await tx.taxPlanApproval.create({
        data: {
          businessId,
          clientId: clientId!,
          planId: id,
          version: awaiting,
          method: 'PORTAL',
          approvedOn: new Date(`${today}T00:00:00.000Z`),
        },
      });
      await tx.taxPlan.update({
        where: { businessId_id: { businessId, id } },
        data: { status: 'CLIENT_APPROVED' },
      });
      await tx.taxPlanEvent.create({
        data: {
          businessId,
          planId: id,
          kind: 'APPROVED',
          fromStatus: plan.status as 'AWAITING_CLIENT',
          toStatus: 'CLIENT_APPROVED',
          version: awaiting,
          reason: null,
          actorUserId: null,
        },
      });
      await this.audit.logIn(
        tx,
        'tax_plan.approval_recorded',
        { type: 'tax_plan', id },
        {
          clientId,
          from: plan.status,
          to: 'CLIENT_APPROVED',
          version: awaiting,
          method: 'PORTAL',
          by: 'CLIENT',
        },
      );
      return plan;
    });
    await this.tellStaff('tax-plan.client-approved', businessId, plan, `approved:${body.version}`);
    return this.get(businessId, clientAccountId, id);
  }

  /** The plan's assigned staff get a bell item; a failure is logged, never the client's error. */
  private async tellStaff(
    event: 'tax-plan.client-request' | 'tax-plan.client-approved',
    businessId: string,
    plan: PlanRow,
    key: string,
  ): Promise<void> {
    if (!plan.assignedUserId) return;
    try {
      await this.notifier.notify({
        businessId,
        event,
        recordId: plan.id,
        toUserIds: [plan.assignedUserId],
        eventKey: `${event}:${plan.id}:${key}`,
      });
    } catch (error) {
      this.logger.warn(
        `${event} for plan ${plan.id} failed (${error instanceof Error ? error.name : 'Error'})`,
      );
    }
  }
}
