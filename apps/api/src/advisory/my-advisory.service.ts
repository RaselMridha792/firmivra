import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  ApproveMyAdvisoryPlanRequest,
  DownloadLink,
  MyAdvisory,
  RequestMyAdvisoryPlanChangesRequest,
  MyAdvisoryPlan,
  MyAdvisoryPlanRow,
  MyAdvisoryResource,
  MyAdvisoryResourcePdf,
} from '@firmivra/types';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { Notifier } from '../notifications/notifier.js';
import { REPORT_FILES, type ReportFiles } from '../reports/report-files.js';
import { type PortalCaller, type PortalLogin, portalLogin } from '../storage/document-records.js';
import { visible } from '../storage/my-documents.service.js';
import { day, memberNames, notFound } from '../workspaces/common.js';
import {
  advErrors,
  DISCLAIMER,
  todayIn,
  newestApproved,
  planApprovals,
} from './advisory.common.js';
import { AdvisoryResourcesService } from './advisory-resources.service.js';
import { clientContent, type KeptPlan, pdfLink, planFileName, renderPlanPdf } from './plan-pdf.js';
import { PlanDocumentService } from './plan-document.service.js';
import { renderResourcePdf } from './resource-pdf.js';

type Kept = KeptPlan;

/** A plan in staff hands (a revision being prepared), as the client's view words it. */
const PREPARING: readonly string[] = ['DRAFT', 'IN_REVIEW'];
const OPEN_ACTION: readonly string[] = ['NOT_STARTED', 'IN_PROGRESS'];

const advisorySelect = {
  id: true,
  advisorUserId: true,
  engagementId: true,
  client: {
    select: { displayName: true, accountType: true, profile: { select: { businessName: true } } },
  },
  workstreams: {
    select: { serviceId: true, status: true, service: { select: { name: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.AdvisoryClientSelect;
type Advisory = Prisma.AdvisoryClientGetPayload<{ select: typeof advisorySelect }>;

/**
 * BA-CP (Client Portal Review One; the lead's decision 4, option A): the signed-in client's
 * Business Advisory under My Services. Only what the firm marked for the client: delivered plans
 * at the version delivered, recommendations shown, tasks not hidden (never cancelled ones),
 * resources sent and advisory files shared. Never figures, the health score, the assessment,
 * notes or anything hidden. The client is the session's login (household logins only), never the
 * URL; a plan of another client or firm, never delivered, or archived, is 404. Each view is
 * audited (`by: 'CLIENT'`). B10: the client approves the plan the firm sent for their approval.
 */
@Injectable()
export class MyAdvisoryService {
  private readonly logger = new Logger(MyAdvisoryService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
    private readonly library: AdvisoryResourcesService,
    private readonly documents: PlanDocumentService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  /** The login's advisory record: a household login's client, in the program; else null. */
  private async mine(
    tx: TxClient,
    caller: PortalCaller,
  ): Promise<{ login: PortalLogin; advisory: Advisory } | null> {
    const login = await portalLogin(tx, caller);
    if (!login.clientId || !login.household) return null;
    const advisory = await tx.advisoryClient.findFirst({
      where: { businessId: caller.businessId, clientId: login.clientId, archivedAt: null },
      select: advisorySelect,
    });
    return advisory ? { login, advisory } : null;
  }

  /** The newest delivered version of each of the client's live plans, newest first. */
  private async delivered(tx: TxClient, businessId: string, advisoryClientId: string) {
    const versions = await tx.advisoryPlanVersion.findMany({
      where: {
        businessId,
        deliveredAt: { not: null },
        plan: { advisoryClientId, archivedAt: null },
      },
      orderBy: [{ versionNo: 'desc' }],
      select: {
        planId: true,
        versionNo: true,
        deliveredAt: true,
        content: true,
        plan: {
          select: { status: true, clientApprovedAt: true, clientApprovedVersion: true },
        },
      },
    });
    const seen = new Set<string>();
    return versions
      .filter((v) => !seen.has(v.planId) && seen.add(v.planId))
      .sort((a, b) => b.deliveredAt!.getTime() - a.deliveredAt!.getTime());
  }

  private planRow(v: Awaited<ReturnType<MyAdvisoryService['delivered']>>[number]) {
    const kept = v.content as Kept;
    const { status, clientApprovedAt, clientApprovedVersion } = v.plan;
    return {
      id: v.planId,
      name: kept.planName ?? 'Business plan',
      targetYear: kept.targetYear ?? 0,
      version: v.versionNo,
      deliveredAt: v.deliveredAt!.toISOString(),
      // B10: waiting for the client's approval, or approved (until a revision clears it).
      state:
        status === 'AWAITING_CLIENT_APPROVAL'
          ? 'AWAITING_APPROVAL'
          : status === 'CHANGES_REQUESTED'
            ? 'CHANGES_REQUESTED'
            : clientApprovedVersion
              ? 'APPROVED'
              : PREPARING.includes(status)
                ? 'IN_PREPARATION'
                : 'DELIVERED',
      approval:
        clientApprovedAt && clientApprovedVersion
          ? { version: clientApprovedVersion, approvedAt: clientApprovedAt.toISOString() }
          : null,
    } satisfies MyAdvisoryPlanRow;
  }

  async get(caller: PortalCaller): Promise<MyAdvisory> {
    const { view, advisoryClientId } = await this.inFirm(caller.businessId, async (tx) => {
      const empty: MyAdvisory = {
        enrolled: false,
        businessName: null,
        advisor: null,
        services: [],
        plans: [],
        recommendations: [],
        tasks: [],
        resources: [],
        files: [],
        disclaimer: DISCLAIMER,
      };
      const found = await this.mine(tx, caller);
      if (!found) return { view: empty, advisoryClientId: null };
      const { login, advisory: a } = found;
      const { businessId } = caller;
      const serviceIds = a.workstreams.map((w) => w.serviceId);
      const files = visible(login, 'FIRM');
      const [plans, recs, tasks, sent, docs, names, today] = await Promise.all([
        this.delivered(tx, businessId, a.id),
        tx.advisoryRecommendation.findMany({
          where: { businessId, advisoryClientId: a.id, clientVisible: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 100,
        }),
        tx.advisoryActionItem.findMany({
          where: {
            businessId,
            advisoryClientId: a.id,
            clientVisible: true,
            status: { not: 'CANCELLED' },
          },
          orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
          take: 100,
        }),
        this.sentResources(tx, businessId, a.id),
        files && (serviceIds.length || a.engagementId)
          ? tx.document.findMany({
              where: {
                AND: [
                  files,
                  {
                    OR: [
                      { engagement: { serviceId: { in: serviceIds } } },
                      ...(a.engagementId ? [{ engagementId: a.engagementId }] : []),
                    ],
                  },
                ],
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 50,
              select: {
                id: true,
                fileName: true,
                createdAt: true,
                engagement: { select: { service: { select: { name: true } } } },
              },
            })
          : Promise.resolve([]),
        memberNames(tx, businessId, [a.advisorUserId]),
        firmTimeZone(tx, businessId).then((zone) => todayIn(zone)),
      ]);
      const view: MyAdvisory = {
        enrolled: true,
        businessName:
          a.client.profile?.businessName ??
          (a.client.accountType === 'BUSINESS' ? a.client.displayName : null),
        advisor: a.advisorUserId ? (names.get(a.advisorUserId) ?? null) : null,
        services: a.workstreams
          .filter((w) => w.status !== 'DECLINED')
          .map((w) => ({ name: w.service.name, status: w.status })),
        plans: plans.map((v) => this.planRow(v)),
        recommendations: recs.map((r) => ({
          id: r.id,
          title: r.title,
          category: r.category,
          rationale: r.rationale,
          impactLabel: r.impactLabel,
          impactCents: r.impactCents,
          status: r.status,
        })),
        tasks: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          details: t.details,
          dueOn: day(t.dueOn),
          status: t.status,
          overdue: t.dueOn !== null && OPEN_ACTION.includes(t.status) && day(t.dueOn)! < today,
          forYou: t.assigneeKind === 'CLIENT',
        })),
        resources: sent,
        files: docs.map((d) => ({
          id: d.id,
          fileName: d.fileName,
          sharedAt: d.createdAt.toISOString(),
          service: d.engagement?.service?.name ?? null,
        })),
        disclaimer: DISCLAIMER,
      };
      return { view, advisoryClientId: a.id };
    });
    if (advisoryClientId) {
      await this.audit.log(
        'advisory_client.viewed',
        { type: 'advisory_client', id: advisoryClientId },
        { advisoryClientId, by: 'CLIENT' },
      );
    }
    return view;
  }

  /**
   * The resources the firm sent this client (each `advisory_resource.sent` row), newest first and
   * once per resource; only client-facing ones of the library. A-X10: as the library has it now
   * (the firm's edits, its own resources, a link, a file once it is clean); one the firm archived
   * since is no longer shown.
   */
  private async sentResources(
    tx: TxClient,
    businessId: string,
    advisoryClientId: string,
  ): Promise<MyAdvisoryResource[]> {
    const rows = await tx.auditLog.findMany({
      where: {
        businessId,
        action: 'advisory_resource.sent',
        metadata: { path: ['advisoryClientId'], equals: advisoryClientId },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
      select: { metadata: true, createdAt: true },
    });
    const library = rows.length
      ? new Map((await this.library.all(tx, businessId)).map((r) => [r.key, r]))
      : new Map();
    const out: MyAdvisoryResource[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      const key = typeof meta['resourceKey'] === 'string' ? meta['resourceKey'] : '';
      const r = library.get(key);
      if (!r?.clientFacing || seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        title: r.title,
        category: r.category,
        kind: r.kind,
        summary: r.summary,
        // B28: sent before the choice existed: a link.
        format: meta['format'] === 'PDF' ? 'PDF' : 'SECURE_LINK',
        sentAt: row.createdAt.toISOString(),
        url: r.url,
        file:
          r.file?.status === 'READY'
            ? {
                fileName: r.file.fileName,
                contentType: r.file.contentType,
                sizeBytes: r.file.sizeBytes,
              }
            : null,
      });
    }
    return out;
  }

  async plan(caller: PortalCaller, id: string, audited = true): Promise<MyAdvisoryPlan> {
    const out = await this.inFirm(caller.businessId, async (tx) => {
      const found = await this.mine(tx, caller);
      if (!found) throw notFound();
      const version = (await this.delivered(tx, caller.businessId, found.advisory.id)).find(
        (v) => v.planId === id,
      );
      if (!version) throw notFound();
      // BA-13: what they asked for on the version they read, until a revision answers it.
      const asked = await tx.advisoryPlanChangeRequest.findFirst({
        where: {
          businessId: caller.businessId,
          planId: id,
          versionNo: version.versionNo,
          status: 'OPEN',
        },
        orderBy: { createdAt: 'desc' },
        select: { comment: true, createdAt: true },
      });
      const approvals = (await planApprovals(tx, caller.businessId, [id])).get(id);
      return { advisoryClientId: found.advisory.id, version, asked, approvals };
    });
    const { version, asked, approvals } = out;
    const approved = newestApproved(approvals);
    const waiting = version.plan.status === 'AWAITING_CLIENT_APPROVAL';
    const view: MyAdvisoryPlan = {
      ...this.planRow(version),
      ...clientContent(version.content as Kept),
      // B10: while the plan waits, the version delivered is the one sent for approval (the firm
      // can neither finalize nor send another until the client answers or it is withdrawn).
      can: { approve: waiting, requestChanges: waiting },
      changeRequest: asked
        ? { comment: asked.comment, requestedAt: asked.createdAt.toISOString() }
        : null,
      approvedVersion:
        approved === null
          ? null
          : { version: approved, approvedAt: approvals!.get(approved)!.toISOString() },
    };
    if (audited) {
      await this.audit.log(
        'advisory_plan.viewed',
        { type: 'advisory_plan', id },
        { advisoryClientId: out.advisoryClientId, version: version.versionNo, by: 'CLIENT' },
      );
    }
    return view;
  }

  /**
   * BA-07: the version of the plan the client can read (the newest delivered) as a PDF, behind a
   * 5-minute link: the same words as the portal's view. BP-10: with `versionNo`, a version they
   * approved earlier. A plan or version the client can't see is 404. Audited.
   */
  async planPdf(caller: PortalCaller, id: string, versionNo?: number): Promise<DownloadLink> {
    const { businessId } = caller;
    const found = await this.inFirm(businessId, async (tx) => {
      const mine = await this.mine(tx, caller);
      if (!mine) throw notFound();
      const newest = (await this.delivered(tx, businessId, mine.advisory.id)).find(
        (v) => v.planId === id,
      );
      if (!newest) throw notFound();
      const approvals = (await planApprovals(tx, businessId, [id])).get(id);
      const wanted = versionNo ?? newest.versionNo;
      if (wanted !== newest.versionNo && !approvals?.has(wanted)) throw notFound();
      const version =
        wanted === newest.versionNo
          ? newest
          : await tx.advisoryPlanVersion.findFirst({
              where: { businessId, planId: id, versionNo: wanted, deliveredAt: { not: null } },
              select: { versionNo: true, deliveredAt: true, content: true },
            });
      if (!version) throw notFound();
      const firm = await tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true },
      });
      const zone = await firmTimeZone(tx, businessId);
      const approvedAt = approvals?.get(wanted);
      return { advisoryClientId: mine.advisory.id, version, firm: firm.name, zone, approvedAt };
    });
    const { version, zone, approvedAt } = found;
    const content = clientContent(version.content as Kept);
    const status = {
      version: version.versionNo,
      deliveredOn: todayIn(zone, version.deliveredAt!),
      approvedOn: approvedAt ? todayIn(zone, approvedAt) : null,
    };
    // Review 3 BP-05: the paged document, when the version has one.
    const bytes =
      (await this.documents.versionPdf(businessId, id, version.content as KeptPlan, status)) ??
      (await renderPlanPdf({ firmName: found.firm, content, ...status }));
    const link = await pdfLink(
      this.files,
      businessId,
      bytes,
      `${planFileName(content.name, version.versionNo)}.pdf`,
    );
    await this.audit.log(
      'advisory_plan.downloaded',
      { type: 'advisory_plan', id },
      {
        advisoryClientId: found.advisoryClientId,
        version: version.versionNo,
        format: 'PDF',
        by: 'CLIENT',
      },
    );
    return link;
  }

  /**
   * B10: the client approves exactly the version the firm sent for their approval. The plan is
   * then finalized at that version (the approval comes before finalization), with who, when and
   * which version; audited, and the plan's advisor and sender get a bell item. A plan not waiting
   * for approval, or another version, is 409 INVALID_STATUS; a plan the client can't see is 404.
   */
  async approve(
    caller: PortalCaller,
    id: string,
    body: ApproveMyAdvisoryPlanRequest,
  ): Promise<MyAdvisoryPlan> {
    const { businessId } = caller;
    const told = await this.inFirm(businessId, async (tx) => {
      const { found, plan, newest } = await this.awaiting(tx, caller, id, body.version);
      const now = new Date();
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          status: 'FINALIZED',
          finalizedAt: now,
          currentVersion: newest.versionNo,
          clientApprovedAt: now,
          clientApprovedByUserId: caller.userId,
          clientApprovedVersion: newest.versionNo,
        },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.client_approved',
        { type: 'advisory_plan', id },
        {
          advisoryClientId: found.advisory.id,
          version: newest.versionNo,
          from: 'AWAITING_CLIENT_APPROVAL',
          to: 'FINALIZED',
          by: 'CLIENT',
        },
      );
      return [found.advisory.advisorUserId, plan.sentByUserId].filter(
        (u): u is string => u !== null,
      );
    });
    await this.tellFirm('client-approved', businessId, id, body.version, [...new Set(told)]);
    return this.plan(caller, id, false);
  }

  /** The plan, locked, only while exactly `version` waits for this client's answer (409, 404). */
  private async awaiting(tx: TxClient, caller: PortalCaller, id: string, version: number) {
    const { businessId } = caller;
    const found = await this.mine(tx, caller);
    if (!found) throw notFound();
    await tx.$queryRaw`
      SELECT 1 FROM advisory_plans
      WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        AND advisory_client_id = ${found.advisory.id}::uuid
      FOR UPDATE`;
    const shown = (await this.delivered(tx, businessId, found.advisory.id)).some(
      (v) => v.planId === id,
    );
    const plan = shown
      ? await tx.advisoryPlan.findFirst({
          where: { businessId, id, advisoryClientId: found.advisory.id, archivedAt: null },
          select: { status: true, sentByUserId: true },
        })
      : null;
    if (!plan) throw notFound();
    if (plan.status !== 'AWAITING_CLIENT_APPROVAL')
      throw advErrors.invalidStatus('This plan is not waiting for your approval');
    const newest = await tx.advisoryPlanVersion.findFirstOrThrow({
      where: { businessId, planId: id },
      orderBy: { versionNo: 'desc' },
      select: { versionNo: true },
    });
    if (newest.versionNo !== version)
      throw advErrors.invalidStatus(
        `Version ${version} is not the one awaiting your approval: reload the plan`,
      );
    return { found, plan, newest };
  }

  /**
   * BA-13: the client asks for changes to exactly the version they read, in place of approving it.
   * Their comment is kept on that version, the plan goes back to the firm, and its advisor and
   * sender get a bell item (never the comment). Audited without the comment.
   */
  async requestChanges(
    caller: PortalCaller,
    id: string,
    body: RequestMyAdvisoryPlanChangesRequest,
  ): Promise<MyAdvisoryPlan> {
    const { businessId } = caller;
    const told = await this.inFirm(businessId, async (tx) => {
      const { found, plan, newest } = await this.awaiting(tx, caller, id, body.version);
      await tx.advisoryPlanChangeRequest.create({
        data: {
          businessId,
          planId: id,
          versionNo: newest.versionNo,
          requestedByUserId: caller.userId,
          comment: body.comment,
        },
      });
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: { status: 'CHANGES_REQUESTED' },
      });
      await this.audit.logIn(
        tx,
        'advisory_plan.changes_requested',
        { type: 'advisory_plan', id },
        {
          advisoryClientId: found.advisory.id,
          version: newest.versionNo,
          from: 'AWAITING_CLIENT_APPROVAL',
          to: 'CHANGES_REQUESTED',
          by: 'CLIENT',
        },
      );
      return [found.advisory.advisorUserId, plan.sentByUserId].filter(
        (u): u is string => u !== null,
      );
    });
    await this.tellFirm('changes-requested', businessId, id, body.version, [...new Set(told)]);
    return this.plan(caller, id, false);
  }

  /**
   * B28: a 5-minute link to the PDF of a resource the firm sent this client as a PDF (its newest
   * send says the format), made under the firm's own prefix; any other resource is 404. Audited.
   */
  async resourcePdf(caller: PortalCaller, key: string): Promise<MyAdvisoryResourcePdf> {
    const { businessId } = caller;
    const found = await this.inFirm(businessId, async (tx) => {
      const mine = await this.mine(tx, caller);
      if (!mine) throw notFound();
      const sent = (await this.sentResources(tx, businessId, mine.advisory.id)).find(
        (r) => r.key === key,
      );
      if (sent?.format !== 'PDF') throw notFound();
      const firm = await tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true },
      });
      const sentOn = todayIn(await firmTimeZone(tx, businessId), new Date(sent.sentAt));
      return { advisoryClientId: mine.advisory.id, sent, firm: firm.name, sentOn };
    });
    const bytes = await renderResourcePdf({
      firmName: found.firm,
      title: found.sent.title,
      category: found.sent.category,
      summary: found.sent.summary,
      sentOn: found.sentOn,
      disclaimer: DISCLAIMER,
    });
    const link = await pdfLink(this.files, businessId, bytes, `${key}.pdf`, 'advisory-resource');
    await this.audit.log(
      'advisory_resource.downloaded',
      { type: 'advisory_client', id: found.advisoryClientId },
      { advisoryClientId: found.advisoryClientId, resourceKey: key, format: 'PDF', by: 'CLIENT' },
    );
    return link;
  }

  /**
   * A-X10: a 5-minute link to the file of a resource the firm sent this client; 409 SCAN_PENDING
   * or FILE_BLOCKED until it is clean; a resource not sent, or with no file, is 404. Audited.
   */
  async resourceFile(caller: PortalCaller, key: string): Promise<DownloadLink> {
    const { businessId } = caller;
    const found = await this.inFirm(businessId, async (tx) => {
      const mine = await this.mine(tx, caller);
      if (!mine) throw notFound();
      const sent = (await this.sentResources(tx, businessId, mine.advisory.id)).some(
        (r) => r.key === key,
      );
      const file = sent ? (await this.library.resolve(tx, businessId, key))?.fileRow : null;
      if (!file) throw notFound();
      return { advisoryClientId: mine.advisory.id, file };
    });
    const link = await this.library.link(businessId, found.file);
    await this.audit.log(
      'advisory_resource.downloaded',
      { type: 'advisory_client', id: found.advisoryClientId },
      { advisoryClientId: found.advisoryClientId, resourceKey: key, format: 'FILE', by: 'CLIENT' },
    );
    return link;
  }

  /** The plan's advisor and sender get a bell item; a failure is logged, never the client's error. */
  private async tellFirm(
    what: 'client-approved' | 'changes-requested',
    businessId: string,
    id: string,
    version: number,
    toUserIds: string[],
  ): Promise<void> {
    if (toUserIds.length === 0) return;
    try {
      await this.notifier.notify({
        businessId,
        event: `advisory-plan.${what}`,
        recordId: id,
        toUserIds,
        eventKey: `advisory-plan.${what}:${id}:${version}`,
      });
    } catch (error) {
      this.logger.warn(
        `advisory-plan.${what} for plan ${id} failed (${error instanceof Error ? error.name : 'Error'})`,
      );
    }
  }
}
