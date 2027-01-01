import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  RevealedTaxId,
  TaxReturnActivityList,
  TaxReturnDetail,
  TaxReturnHistoryList,
  TaxReturnPage,
  TaxReturnSummary,
  TaxReturnWorkflowStatus,
} from '@firmivra/types';
import {
  canSeeFullTaxId,
  TAX_RETURN_IN_PROGRESS_STATUSES,
  TAX_RETURN_KPI_STATUSES,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { likeEscape } from '../clients/clients.service.js';
import { readTaxId, taxIdViewDenied } from '../clients/client-secrets.js';
import { legacyFirmRole, type TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { FieldEncryption } from '../field-encryption/field-encryption.service.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { todayIn } from '../reports/engine.js';
import { zonedInstant } from '../reports/schedule-math.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { lockClient, memberNames, memberRef, notAMember } from '../workspaces/common.js';
import { ISSUES_BLOCK } from './issues.service.js';
import { notFound } from './tax-return-rules.js';
import type {
  AmendBody,
  BusinessIdentityBody,
  CarryForwardBody,
  CreateReturnBody,
  ReturnsQ,
  StatusBody,
  SummaryQ,
  CorrectTaxYearBody,
  ExtensionBody,
  UpdateDetailsBody,
} from './workspace.input.js';
import {
  backToReviewAfterChange,
  blockersOf,
  canMoveTo,
  conflict,
  detailSelect,
  invalid,
  isBackward,
  isFiled,
  type MaterialField,
  returnReach,
  rowSelect,
  toDetail,
  toDollar,
  toRow,
  workspaceRefusal,
} from './workspace.common.js';

type Out<S extends z.ZodType> = z.output<S>;

const DAY = 86_400_000;
const toDay = (v: string) => new Date(`${v}T00:00:00Z`);
// The KPI cards' statuses, shared with Settings > Tax statuses' explanation (Review 2, TX-F36).
const GROUPS: Record<string, TaxReturnWorkflowStatus[]> = Object.fromEntries(
  Object.entries(TAX_RETURN_KPI_STATUSES).map(([k, v]) => [k, [...v]]),
);

/**
 * The Tax Returns workspace, part 1 (R55): the overview (list with tabs, KPI cards, Create New
 * Return), one return's workspace header (people, dates, amendments, Next Steps), Edit Details,
 * Change Status, history, activity, archive, amend and carry forward. The database keeps the
 * workflow rules (tax_returns_0_workflow, _1_filings, _2_ready); its refusals are 4xx. `status`
 * (what the client sees) follows the workflow status and is never written here. Staff reach their
 * own clients only (404 otherwise); every change is audited with ids and field names.
 */
@Injectable()
export class TaxReturnWorkspaceService {
  private readonly logger = new Logger('TaxReturnWorkspace');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly grants: PermissionGrantsService,
    private readonly fields: FieldEncryption,
    private readonly notifier: Notifier,
  ) {}

  /**
   * Tax Returns Review 3 Missing 06 and 07: the client's notice of their return on their portal
   * bell (the Notifier's tax-return.status-changed, by the return's own year, form and client
   * status). `key` names the confirmed event, so the same step never notifies twice (a return
   * moved back to In Preparation or retransmitted sends nothing new). A failed notice never undoes
   * the change; it is logged.
   */
  async tellClient(businessId: string, id: string, userId: string, key: string): Promise<void> {
    try {
      await this.notifier.notify({
        businessId,
        event: 'tax-return.status-changed',
        recordId: id,
        audience: 'client',
        actorUserId: userId,
        eventKey: `tax-return:${id}:${key}`,
      });
    } catch (error) {
      this.logger.warn(`notice ${key} for return ${id} not sent (${errorName(error)})`);
    }
  }

  private inFirm<T>(tenant: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId: tenant.businessId }, fn);
  }

  /** Runs a write; the database's refusals become the contract's 4xx. */
  private async write<T>(tenant: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    try {
      return await this.inFirm(tenant, fn);
    } catch (error) {
      throw workspaceRefusal(error) ?? error;
    }
  }

  private async find(
    tx: TxClient,
    tenant: TenantContext,
    userId: string,
    id: string,
    lock = false,
  ) {
    const businessId = tenant.businessId;
    if (lock) {
      await tx.$executeRaw`SELECT 1 FROM tax_returns WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    }
    const r = await tx.taxReturn.findFirst({
      where: { AND: [{ businessId, id }, returnReach(tenant, userId)] },
      select: detailSelect,
    });
    if (!r) throw notFound();
    return r;
  }

  private async detail(tx: TxClient, tenant: TenantContext, userId: string, id: string) {
    const r = await this.find(tx, tenant, userId, id);
    const names = await memberNames(tx, tenant.businessId, [
      r.preparerUserId,
      r.reviewerUserId,
      r.finalValidatedByUserId,
    ]);
    // TX-F18: Ready to File and Close are the reviewer's, or an Owner's or Admin's as the override.
    const role = tenant.kind === 'staff' ? legacyFirmRole(tenant.role) : null;
    const canFinalize =
      r.reviewerUserId === userId ||
      ((role === 'OWNER' || role === 'ADMIN') &&
        (await this.grants.canTenant(tenant, 'TAX_RETURNS', 'APPROVE')));
    // Review 3 F29: the amount dialogs say how the firm keeps amounts.
    const settings = await tx.businessSettings.findUnique({
      where: { businessId: tenant.businessId },
      select: { taxAmountRounding: true },
    });
    return {
      ...toDetail(r, names),
      canFinalize,
      amountRounding: settings?.taxAmountRounding ?? 'EXACT',
      // Tax Returns F31/F32: the member's role may see the business EIN in full, one view at a time.
      taxIdFullViewAllowed: tenant.kind === 'staff' && canSeeFullTaxId(tenant.role),
    };
  }

  /**
   * TX-F16 (Review 3 F16): a filed return's year, form and service are changed by its reviewer,
   * or by an Owner or Admin who approves; anyone else gets 403.
   */
  private async mayChangeFiled(
    tenant: TenantContext,
    userId: string,
    reviewerUserId: string | null,
    what: string,
  ) {
    if (reviewerUserId === userId) return;
    const role = tenant.kind === 'staff' ? legacyFirmRole(tenant.role) : null;
    if (
      (role === 'OWNER' || role === 'ADMIN') &&
      (await this.grants.canTenant(tenant, 'TAX_RETURNS', 'APPROVE'))
    )
      return;
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: `A filed return's ${what} is changed by its reviewer, or an Owner or Admin who approves`,
    });
  }

  private async activeMember(tx: TxClient, businessId: string, userId: string | null | undefined) {
    if (!userId) return;
    const [m] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text AS status FROM memberships
      WHERE business_id = ${businessId}::uuid AND user_id = ${userId}::uuid FOR SHARE`;
    if (m?.status !== 'ACTIVE') throw notAMember();
  }

  // ---------- Overview ----------

  /** The firm's time zone, for its calendar days. */
  private async firmZone(tenant: TenantContext): Promise<string> {
    const settings = await this.inFirm(tenant, (tx) =>
      tx.businessSettings.findUnique({
        where: { businessId: tenant.businessId },
        select: { timezone: true },
      }),
    );
    return settings?.timezone ?? 'America/New_York';
  }

  async list(
    tenant: TenantContext,
    userId: string,
    q: Out<typeof ReturnsQ>,
  ): Promise<TaxReturnPage> {
    const businessId = tenant.businessId;
    const and: Prisma.TaxReturnWhereInput[] = [
      { businessId, archivedAt: q.archived ? { not: null } : null },
      returnReach(tenant, userId),
    ];
    const year = new Date().getUTCFullYear();
    if (q.tab === 'personal')
      and.push({ filingType: 'INDIVIDUAL', quarter: null, amendsReturnId: null });
    if (q.tab === 'business')
      and.push({ filingType: 'BUSINESS', quarter: null, amendsReturnId: null });
    if (q.tab === 'quarterly') and.push({ quarter: { not: null } });
    if (q.tab === 'amended') and.push({ amendsReturnId: { not: null } });
    if (q.tab === 'prior_year') and.push({ taxYear: { lt: year - 1 } });
    const statuses =
      q.workflowGroup === 'IN_PROGRESS'
        ? [...TAX_RETURN_IN_PROGRESS_STATUSES]
        : q.workflowStatus
          ? [q.workflowStatus]
          : null;
    if (q.asOf) {
      // K4 and V1 (Dashboard Review 2): a past period's card, the returns as they stood at the
      // end of that day (made by then, in the status the history gives then), as it counts them.
      const end = new Date(
        zonedInstant(q.asOf, '00:00', await this.firmZone(tenant)).getTime() + DAY,
      );
      const then = await this.inFirm(
        tenant,
        (tx) => tx.$queryRaw<{ id: string }[]>`
          SELECT t.id FROM tax_returns t
          WHERE t.business_id = ${businessId}::uuid AND t.created_at < ${end}
            AND (${statuses}::text[] IS NULL OR COALESCE(
              (SELECT h.workflow_status FROM tax_return_history h
                WHERE h.business_id = t.business_id AND h.tax_return_id = t.id
                  AND h.changed_at < ${end} ORDER BY h.seq DESC LIMIT 1),
              'IN_PREPARATION')::text = ANY(${statuses}::text[]))`,
      );
      and.push({ id: { in: then.map((r) => r.id) } });
    } else if (statuses) {
      and.push({ workflowStatus: { in: statuses } });
    }
    if (q.taxYear) and.push({ taxYear: q.taxYear });
    if (q.serviceId) and.push({ engagement: { serviceId: q.serviceId } });
    if (q.formType) and.push({ formType: { equals: q.formType, mode: 'insensitive' } });
    if (q.clientType) and.push({ client: { accountType: q.clientType } });
    if (q.assignedUserId) {
      and.push({
        OR: [{ preparerUserId: q.assignedUserId }, { reviewerUserId: q.assignedUserId }],
      });
    }
    if (q.queue === 'unassigned') and.push({ preparerUserId: null, reviewerUserId: null });
    if (q.queue === 'due_soon' || q.queue === 'overdue') {
      // Review 3 Missing 04: the firm's today; the extended deadline stands in for the original.
      const today = toDay(todayIn(await this.firmZone(tenant)));
      const soon = new Date(today.getTime() + 14 * DAY);
      const by: Prisma.DateTimeNullableFilter =
        q.queue === 'overdue' ? { lt: today } : { gte: today, lte: soon };
      and.push(
        { workflowStatus: { notIn: ['ACCEPTED', 'CLOSED'] } },
        { OR: [{ extendedDueOn: null, dueOn: by }, { extendedDueOn: by }] },
      );
    }
    if (q.updatedFrom) and.push({ updatedAt: { gte: toDay(q.updatedFrom) } });
    if (q.updatedTo) and.push({ updatedAt: { lt: new Date(toDay(q.updatedTo).getTime() + DAY) } });
    if (q.acceptedFrom || q.acceptedTo) {
      // Moved to Accepted in these days of the firm's calendar (the dashboard's Accepted Returns).
      const tz = await this.firmZone(tenant);
      const changedAt: Prisma.DateTimeFilter = {};
      if (q.acceptedFrom) changedAt.gte = zonedInstant(q.acceptedFrom, '00:00', tz);
      if (q.acceptedTo)
        changedAt.lt = new Date(zonedInstant(q.acceptedTo, '00:00', tz).getTime() + DAY);
      and.push({ history: { some: { workflowStatus: 'ACCEPTED', changedAt } } });
    }
    if (q.search) {
      const s = q.search.trim();
      const contains = { contains: likeEscape(s), mode: 'insensitive' as const };
      and.push({
        OR: [
          { client: { displayName: contains } },
          { formType: contains },
          ...(/^\d{4}$/.test(s)
            ? [{ client: { profile: { OR: [{ ssnLast4: s }, { einLast4: s }] } } }]
            : []),
          ...(/^[0-9a-f-]{36}$/i.test(s) ? [{ id: s.toLowerCase() }] : []),
        ],
      });
    }
    const orderBy: Prisma.TaxReturnOrderByWithRelationInput[] =
      q.sort === 'client'
        ? [{ client: { displayName: 'asc' } }]
        : q.sort === 'due'
          ? [{ dueOn: { sort: 'asc', nulls: 'last' } }]
          : q.sort === 'year'
            ? [{ taxYear: 'desc' }]
            : q.sort === 'status'
              ? [{ workflowStatus: 'asc' }]
              : [{ updatedAt: 'desc' }];
    const where: Prisma.TaxReturnWhereInput = { AND: and };
    const page = await this.inFirm(tenant, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.taxReturn.count({ where }),
        tx.taxReturn.findMany({
          where,
          orderBy: [...orderBy, { id: 'desc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          select: rowSelect,
        }),
      ]);
      const names = await memberNames(
        tx,
        businessId,
        rows.flatMap((r) => [r.preparerUserId, r.reviewerUserId]),
      );
      return { items: rows.map((r) => toRow(r, names)), total, page: q.page, pageSize: q.pageSize };
    });
    await this.audit.log(
      'tax_returns.listed',
      { type: 'tax_return' },
      { count: page.items.length },
    );
    return page;
  }

  /** The KPI cards (with the figure at the start of this month) and Tax Season Progress. */
  async summary(
    tenant: TenantContext,
    userId: string,
    q: Out<typeof SummaryQ>,
  ): Promise<TaxReturnSummary> {
    const businessId = tenant.businessId;
    return this.inFirm(tenant, async (tx) => {
      const reach = returnReach(tenant, userId);
      const latest = await tx.taxReturn.findFirst({
        where: { AND: [{ businessId, archivedAt: null }, reach] },
        orderBy: { taxYear: 'desc' },
        select: { taxYear: true },
      });
      const taxYear = q.taxYear ?? latest?.taxYear ?? new Date().getUTCFullYear() - 1;
      const rows = await tx.taxReturn.findMany({
        where: { AND: [{ businessId, archivedAt: null, taxYear }, reach] },
        select: { id: true, workflowStatus: true, createdAt: true },
      });
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const before = rows.length
        ? await tx.taxReturnHistory.findMany({
            where: {
              businessId,
              taxReturnId: { in: rows.map((r) => r.id) },
              changedAt: { lt: monthStart },
            },
            orderBy: [{ changedAt: 'desc' }, { seq: 'desc' }],
            distinct: ['taxReturnId'],
            select: { taxReturnId: true, workflowStatus: true },
          })
        : [];
      const then = new Map(before.map((h) => [h.taxReturnId, h.workflowStatus]));
      const count = (statuses: TaxReturnWorkflowStatus[] | null) => ({
        value: rows.filter((r) => !statuses || statuses.includes(r.workflowStatus)).length,
        previous: rows.filter(
          (r) =>
            r.createdAt < monthStart &&
            then.has(r.id) &&
            (!statuses || statuses.includes(then.get(r.id)!)),
        ).length,
      });
      const progress = new Map<TaxReturnWorkflowStatus, number>();
      for (const r of rows)
        progress.set(r.workflowStatus, (progress.get(r.workflowStatus) ?? 0) + 1);
      return {
        taxYear,
        total: count(null),
        inPreparation: count(GROUPS.inPreparation!),
        waitingOnClient: count(GROUPS.waitingOnClient!),
        readyForReviewOrFile: count(GROUPS.readyForReviewOrFile!),
        transmitted: count(GROUPS.transmitted!),
        accepted: count(GROUPS.accepted!),
        rejected: count(GROUPS.rejected!),
        progress: [...progress.entries()].map(([workflowStatus, n]) => ({
          workflowStatus,
          count: n,
        })),
      };
    });
  }

  // ---------- Create, amend, carry forward ----------

  private async duplicate(
    tx: TxClient,
    businessId: string,
    r: { clientId: string; taxYear: number; formType: string | null; quarter: number | null },
  ) {
    const same = await tx.taxReturn.findFirst({
      where: {
        businessId,
        clientId: r.clientId,
        taxYear: r.taxYear,
        quarter: r.quarter,
        formType: r.formType ? { equals: r.formType, mode: 'insensitive' } : null,
        archivedAt: null,
        amendsReturnId: null,
      },
      select: { id: true },
    });
    if (same) {
      throw conflict('DUPLICATE_RETURN', 'This client already has this return for that year', {
        taxReturnId: same.id,
      });
    }
  }

  private async lockReachable(
    tx: TxClient,
    tenant: TenantContext,
    userId: string,
    clientId: string,
  ) {
    const client = await lockClient(tx, tenant.businessId, clientId);
    const staff = Object.keys(returnReach(tenant, userId)).length > 0;
    if (!client || (staff && client.assignedUserId !== userId.toLowerCase())) throw notFound();
  }

  async create(
    tenant: TenantContext,
    userId: string,
    body: Out<typeof CreateReturnBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    if (body.amendsReturnId === null || body.amendsReturnId === undefined) {
      if (body.filingType === 'BUSINESS' && body.filingStatus) {
        throw invalid('A filing status is for individual returns', 'filingStatus');
      }
    }
    const id = await this.write(tenant, async (tx) => {
      await this.lockReachable(tx, tenant, userId, body.clientId);
      if (body.engagementId) {
        const e = await tx.engagement.findFirst({
          where: { businessId, id: body.engagementId, clientId: body.clientId },
          select: { id: true },
        });
        if (!e) throw notFound();
      }
      await this.activeMember(tx, businessId, body.preparerUserId);
      await this.activeMember(tx, businessId, body.reviewerUserId);
      if (body.amendsReturnId) {
        const original = await tx.taxReturn.findFirst({
          where: { businessId, id: body.amendsReturnId, clientId: body.clientId },
          select: { firstFiledAt: true },
        });
        if (!original) throw notFound();
        if (!original.firstFiledAt)
          throw conflict('ORIGINAL_NOT_FILED', 'An amended return amends a return that was filed');
      } else if (!body.allowDuplicate) {
        await this.duplicate(tx, businessId, {
          clientId: body.clientId,
          taxYear: body.taxYear,
          formType: body.formType ?? null,
          quarter: body.quarter ?? null,
        });
      }
      const row = await tx.taxReturn.create({
        data: {
          businessId,
          clientId: body.clientId,
          engagementId: body.engagementId ?? null,
          taxYear: body.taxYear,
          filingType: body.filingType,
          quarter: body.quarter ?? null,
          formType: body.formType ?? null,
          filingStatus: body.filingStatus ?? null,
          preparerUserId: body.preparerUserId ?? null,
          reviewerUserId: body.reviewerUserId ?? null,
          dueOn: body.dueOn ? toDay(body.dueOn) : null,
          amendsReturnId: body.amendsReturnId ?? null,
          amendReason: body.amendReason ?? null,
          updatedByUserId: userId,
        },
        select: { id: true },
      });
      const states = [...new Set(body.states ?? [])];
      if (states.length || body.quarter == null) {
        for (const jurisdiction of ['US', ...states]) {
          await tx.taxReturnFiling.create({
            data: { businessId, taxReturnId: row.id, jurisdiction },
          });
        }
      }
      await this.audit.logIn(
        tx,
        'tax_return.created',
        { type: 'tax_return', id: row.id },
        { clientId: body.clientId, taxYear: body.taxYear, amends: body.amendsReturnId ?? null },
        { businessId },
      );
      return row.id;
    });
    return this.get(tenant, userId, id, false);
  }

  async amend(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof AmendBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    const created = await this.write(tenant, async (tx) => {
      const o = await this.find(tx, tenant, userId, id, true);
      if (!o.firstFiledAt)
        throw conflict('ORIGINAL_NOT_FILED', 'An amended return amends a return that was filed');
      const full = await tx.taxReturn.findUniqueOrThrow({
        where: { id },
        select: { clientId: true, engagementId: true, filingType: true, filingStatus: true },
      });
      const row = await tx.taxReturn.create({
        data: {
          businessId,
          clientId: full.clientId,
          engagementId: full.engagementId,
          taxYear: o.taxYear,
          filingType: full.filingType,
          quarter: o.quarter,
          formType: o.formType,
          filingStatus: full.filingStatus,
          preparerUserId: o.preparerUserId,
          reviewerUserId: o.reviewerUserId,
          amendsReturnId: id,
          amendReason: body.reason,
          updatedByUserId: userId,
        },
        select: { id: true },
      });
      await this.audit.logIn(
        tx,
        'tax_return.amended',
        { type: 'tax_return', id: row.id },
        { amends: id },
        { businessId },
      );
      return row.id;
    });
    return this.get(tenant, userId, created, false);
  }

  /** Next year's return: people, states, approval steps and checklist labels; never amounts. */
  async carryForward(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof CarryForwardBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    const created = await this.write(tenant, async (tx) => {
      await this.find(tx, tenant, userId, id);
      const o = await tx.taxReturn.findUniqueOrThrow({
        where: { id },
        select: {
          clientId: true,
          engagementId: true,
          filingType: true,
          filingStatus: true,
          quarter: true,
          formType: true,
          preparerUserId: true,
          reviewerUserId: true,
          filings: { select: { jurisdiction: true, filingMethod: true, required: true } },
          approvals: {
            orderBy: { sortOrder: 'asc' },
            select: { step: true, sortOrder: true, assignedUserId: true },
          },
          checklist: {
            where: { section: { in: ['PREPARATION', 'REVIEW'] } },
            orderBy: { sortOrder: 'asc' },
            select: { section: true, label: true, sortOrder: true },
          },
        },
      });
      if (
        body.taxYear ===
        (await tx.taxReturn.findUniqueOrThrow({ where: { id }, select: { taxYear: true } })).taxYear
      ) {
        throw invalid('Carry it forward to another year', 'taxYear');
      }
      await this.duplicate(tx, businessId, {
        clientId: o.clientId,
        taxYear: body.taxYear,
        formType: o.formType,
        quarter: o.quarter,
      });
      const row = await tx.taxReturn.create({
        data: {
          businessId,
          clientId: o.clientId,
          engagementId: null,
          taxYear: body.taxYear,
          filingType: o.filingType,
          filingStatus: o.filingStatus,
          quarter: o.quarter,
          formType: o.formType,
          preparerUserId: o.preparerUserId,
          reviewerUserId: o.reviewerUserId,
          updatedByUserId: userId,
        },
        select: { id: true },
      });
      for (const f of o.filings) {
        await tx.taxReturnFiling.create({ data: { businessId, taxReturnId: row.id, ...f } });
      }
      for (const a of o.approvals) {
        await tx.taxReturnApproval.create({ data: { businessId, taxReturnId: row.id, ...a } });
      }
      for (const c of o.checklist) {
        await tx.taxReturnChecklistItem.create({
          data: { businessId, taxReturnId: row.id, ...c, updatedByUserId: userId },
        });
      }
      await this.audit.logIn(
        tx,
        'tax_return.carried_forward',
        { type: 'tax_return', id: row.id },
        { from: id, taxYear: body.taxYear },
        { businessId },
      );
      return row.id;
    });
    return this.get(tenant, userId, created, false);
  }

  // ---------- One return ----------

  async get(
    tenant: TenantContext,
    userId: string,
    id: string,
    audit = true,
  ): Promise<TaxReturnDetail> {
    const out = await this.inFirm(tenant, (tx) => this.detail(tx, tenant, userId, id));
    if (audit) await this.audit.log('tax_return.viewed', { type: 'tax_return', id });
    return out;
  }

  /**
   * Corrects a business return's own copy of the business until its first filing (Octavia's
   * TX-F31, F32; Rasel: correctable until first filed, then frozen; the database refuses it
   * after, 409 RETURN_LOCKED). An individual return has none (400). The EIN is sealed before the
   * write, in the same context as the profile EIN the database copied at creation (client_profiles,
   * the client, ein), so every snapshot EIN opens the same way; only its last 4 are kept beside
   * it. The client's profile is not changed. Audited with the fields, never their values.
   */
  async correctBusinessIdentity(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof BusinessIdentityBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    const before = await this.inFirm(tenant, (tx) => this.find(tx, tenant, userId, id));
    if (before.filingType !== 'BUSINESS') {
      throw invalid('Only a business return has a business identity', 'name');
    }
    // No KMS call inside a transaction (the house rule since #92): seal first.
    const ein =
      body.ein === undefined
        ? undefined
        : body.ein === null
          ? null
          : {
              enc: await this.fields.encrypt(
                {
                  businessId,
                  table: 'client_profiles',
                  recordId: before.client.id,
                  field: 'ein',
                },
                body.ein,
              ),
              last4: body.ein.slice(-4),
            };
    const changed = Object.keys(body)
      .filter((k) => (body as Record<string, unknown>)[k] !== undefined)
      .sort();
    await this.write(tenant, async (tx) => {
      const r = await this.find(tx, tenant, userId, id, true);
      if (r.archivedAt) throw conflict('RETURN_LOCKED', 'Restore the return first');
      // Review 3 F32: locked from the first filing recorded for any jurisdiction (transmitted,
      // accepted, rejected or paper filed), whatever the workflow status says.
      const filed = await tx.taxReturnFiling.findFirst({
        where: { businessId: tenant.businessId, taxReturnId: id, status: { not: 'NOT_FILED' } },
        select: { id: true },
      });
      if (r.firstFiledAt || filed) {
        throw conflict('RETURN_LOCKED', 'A filed return keeps its business identity');
      }
      // F32a: the audit keeps each changed field's old and new value (the EIN as its last 4).
      const old = await tx.taxReturn.findUniqueOrThrow({
        where: { id },
        select: {
          businessName: true,
          businessEinLast4: true,
          businessAddressLine1: true,
          businessAddressLine2: true,
          businessCity: true,
          businessState: true,
          businessPostalCode: true,
        },
      });
      const was: Record<string, string | null> = {
        name: old.businessName,
        ein: old.businessEinLast4,
        addressLine1: old.businessAddressLine1,
        addressLine2: old.businessAddressLine2,
        city: old.businessCity,
        state: old.businessState,
        postalCode: old.businessPostalCode,
      };
      const now = (k: string): string | null =>
        k === 'ein' ? (ein?.last4 ?? null) : ((body as Record<string, string | null>)[k] ?? null);
      const changes = Object.fromEntries(
        changed.map((k) => [k, { from: was[k] ?? null, to: now(k) }]),
      );
      await tx.taxReturn.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { businessName: body.name } : {}),
          ...(ein !== undefined
            ? { businessEinEnc: ein?.enc ?? null, businessEinLast4: ein?.last4 ?? null }
            : {}),
          ...(body.addressLine1 !== undefined ? { businessAddressLine1: body.addressLine1 } : {}),
          ...(body.addressLine2 !== undefined ? { businessAddressLine2: body.addressLine2 } : {}),
          ...(body.city !== undefined ? { businessCity: body.city } : {}),
          ...(body.state !== undefined ? { businessState: body.state } : {}),
          ...(body.postalCode !== undefined ? { businessPostalCode: body.postalCode } : {}),
          updatedByUserId: userId,
        },
      });
      await this.audit.logIn(
        tx,
        'tax_return.business_identity_corrected',
        { type: 'tax_return', id },
        { fields: changed, changes },
        { businessId },
      );
    });
    return this.get(tenant, userId, id, false);
  }

  /**
   * Tax Returns F31/F32: one view of a business return's own full EIN, for the Owner, an Admin or
   * a Tax Preparer (TAX_ID_FULL_VIEW_ROLES) who can read the return. Out of reach is 404 as on a
   * read; another role 403 TAX_ID_FULL_VIEW_DENIED; no EIN on the return (an individual return
   * has none) 404; a value that can't be decrypted now 503. The EIN was sealed in the client's
   * context (see correctBusinessIdentity). Each view is audited with the field only, never the
   * number, and the number goes back only after its audit row is written.
   */
  async revealBusinessEin(
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<RevealedTaxId> {
    const businessId = tenant.businessId;
    const r = await this.inFirm(tenant, (tx) =>
      tx.taxReturn.findFirst({
        where: { AND: [{ businessId, id }, returnReach(tenant, userId)] },
        select: { id: true, clientId: true, businessEinEnc: true },
      }),
    );
    if (!r) throw notFound();
    if (tenant.kind !== 'staff' || !canSeeFullTaxId(tenant.role)) throw taxIdViewDenied();
    if (!r.businessEinEnc) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'No business EIN is on file for this return.',
      });
    }
    const value = await readTaxId(this.fields, businessId, r.clientId, 'ein', r.businessEinEnc);
    await this.audit.log(
      'tax_return.business_ein_viewed',
      { type: 'tax_return', id: r.id },
      { field: 'ein' },
    );
    return { field: 'ein', value };
  }

  async updateDetails(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof UpdateDetailsBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    const fields = Object.keys(body).filter(
      (k) => (body as Record<string, unknown>)[k] !== undefined,
    );
    await this.write(tenant, async (tx) => {
      const r = await this.find(tx, tenant, userId, id, true);
      if (r.archivedAt) throw conflict('RETURN_LOCKED', 'Restore the return first');
      const estimateSent = ['estimateAmountCents', 'estimateStatus', 'estimatePaidOn'].some((k) =>
        fields.includes(k),
      );
      if (estimateSent && r.quarter === null) {
        throw invalid('Estimates are for quarterly returns', 'estimateStatus');
      }
      const status = body.estimateStatus !== undefined ? body.estimateStatus : r.estimateStatus;
      const paidOn = body.estimatePaidOn !== undefined ? body.estimatePaidOn : r.estimatePaidOn;
      if (estimateSent && (status === 'PAID') !== Boolean(paidOn)) {
        throw invalid(
          'A paid estimate has its paid date, and only a paid one does',
          'estimatePaidOn',
        );
      }
      if (body.filingStatus && r.filingType !== 'INDIVIDUAL') {
        throw invalid('A filing status is for individual returns', 'filingStatus');
      }
      // Review 3 F16: a filed return's form and service change as its tax year does: by its
      // reviewer, or an Owner or Admin who approves.
      const formChanged = body.formType !== undefined && body.formType !== r.formType;
      const serviceChanged =
        body.engagementId !== undefined && body.engagementId !== (r.engagement?.id ?? null);
      if ((formChanged || serviceChanged) && isFiled(r)) {
        await this.mayChangeFiled(tenant, userId, r.reviewerUserId, 'form and service');
      }
      // Review 3 F29: a firm that rounds keeps the estimate as it keeps a filing's amounts.
      let estimateCents = body.estimateAmountCents;
      if (typeof estimateCents === 'number') {
        const settings = await tx.businessSettings.findUnique({
          where: { businessId },
          select: { taxAmountRounding: true },
        });
        if (settings?.taxAmountRounding === 'ROUND_TO_DOLLAR')
          estimateCents = toDollar(estimateCents);
      }
      await this.activeMember(tx, businessId, body.preparerUserId);
      await this.activeMember(tx, businessId, body.reviewerUserId);
      if (body.engagementId) {
        const e = await tx.engagement.findFirst({
          where: { businessId, id: body.engagementId, clientId: r.client.id },
          select: { id: true },
        });
        if (!e) throw notFound();
      }
      await tx.taxReturn.update({
        where: { id },
        data: {
          ...(body.formType !== undefined ? { formType: body.formType } : {}),
          ...(body.filingStatus !== undefined ? { filingStatus: body.filingStatus } : {}),
          ...(body.preparerUserId !== undefined ? { preparerUserId: body.preparerUserId } : {}),
          ...(body.reviewerUserId !== undefined ? { reviewerUserId: body.reviewerUserId } : {}),
          ...(body.dueOn !== undefined ? { dueOn: body.dueOn ? toDay(body.dueOn) : null } : {}),
          ...(body.engagementId !== undefined ? { engagementId: body.engagementId } : {}),
          ...(estimateCents !== undefined ? { estimateAmountCents: estimateCents } : {}),
          ...(body.estimateStatus !== undefined ? { estimateStatus: body.estimateStatus } : {}),
          ...(body.estimatePaidOn !== undefined
            ? { estimatePaidOn: body.estimatePaidOn ? toDay(body.estimatePaidOn) : null }
            : {}),
          updatedByUserId: userId,
        },
      });
      await this.audit.logIn(
        tx,
        'tax_return.updated',
        { type: 'tax_return', id },
        { fields: fields.sort() },
        { businessId },
      );
      // CR-3 (R56): a change of form type or filing status after approval: back to review.
      const material: MaterialField[] = [
        ...(body.formType !== undefined && (body.formType ?? null) !== (r.formType ?? null)
          ? (['formType'] as const)
          : []),
        ...(body.filingStatus !== undefined &&
        (body.filingStatus ?? null) !== (r.filingStatus ?? null)
          ? (['filingStatus'] as const)
          : []),
      ];
      if (await backToReviewAfterChange(tx, businessId, r, userId, material)) {
        await this.audit.logIn(
          tx,
          'tax_return.status_changed',
          { type: 'tax_return', id },
          { from: r.workflowStatus, to: 'READY_FOR_REVIEW', changed: material },
          { businessId },
        );
      }
    });
    return this.get(tenant, userId, id, false);
  }

  /**
   * Review 2 (TX-F16): Correct Tax Year, with the reason. Never over another return: a matching
   * client, form, quarter and year is a 409 naming it. A filed return: only its reviewer, or an
   * Owner or Admin with APPROVE, whose act is the approval; its filed records keep the year it
   * was filed under (filed_tax_year, set by the database). Audited with both years and the reason.
   */
  async correctTaxYear(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof CorrectTaxYearBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    await this.write(tenant, async (tx) => {
      const r = await this.find(tx, tenant, userId, id, true);
      if (r.archivedAt) throw conflict('RETURN_LOCKED', 'Restore the return first');
      if (body.taxYear === r.taxYear) throw invalid('Choose a different year', 'taxYear');
      if (isFiled(r)) await this.mayChangeFiled(tenant, userId, r.reviewerUserId, 'year');
      await this.duplicate(tx, businessId, {
        clientId: r.client.id,
        taxYear: body.taxYear,
        formType: r.formType,
        quarter: r.quarter,
      });
      await tx.taxReturn.update({
        where: { id },
        data: { taxYear: body.taxYear, updatedByUserId: userId },
      });
      await this.audit.logIn(
        tx,
        'tax_return.tax_year_corrected',
        { type: 'tax_return', id },
        {
          from: r.taxYear,
          to: body.taxYear,
          reason: body.reason,
          filed: r.firstFiledAt !== null,
        },
        { businessId },
      );
    });
    return this.get(tenant, userId, id, false);
  }

  /**
   * Review 2 (File Extension): records that an extension was filed and the new deadline. The
   * event only: nothing is sent to an agency. Not on a filed or archived return; recording again
   * replaces it. Audited with both days, the due date and whether it replaced one.
   */
  async recordExtension(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof ExtensionBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    if (body.extensionFiledOn > new Date().toISOString().slice(0, 10)) {
      throw invalid('The extension was filed on or before today', 'extensionFiledOn');
    }
    await this.write(tenant, async (tx) => {
      const r = await this.find(tx, tenant, userId, id, true);
      if (r.archivedAt) throw conflict('RETURN_LOCKED', 'Restore the return first');
      if (r.firstFiledAt) {
        throw conflict(
          'RETURN_FILED',
          'The return is filed; an extension is for one not filed yet',
        );
      }
      const due = r.dueOn?.toISOString().slice(0, 10) ?? null;
      if (due && body.extendedDueOn <= due) {
        throw invalid('The extended deadline must be after the due date', 'extendedDueOn');
      }
      if (body.extendedDueOn <= body.extensionFiledOn) {
        throw invalid('The extended deadline is after the day it was filed', 'extendedDueOn');
      }
      // Review 3 Correction-N1: the extension is the jurisdiction's (federal when not named), kept
      // on its filing with the agency's confirmation number. The federal one is also the return's
      // deadline (the queues and the deadline card); a state's never moves the return's dates.
      // A return with no filings yet (an estimate) keeps the federal one on the return only.
      const jurisdiction = body.jurisdiction ?? 'US';
      const filing = await tx.taxReturnFiling.findFirst({
        where: { businessId, taxReturnId: id, jurisdiction },
        select: { id: true, extendedDueOn: true },
      });
      if (!filing && jurisdiction !== 'US') {
        throw invalid(`${jurisdiction} is not one of this return's filings`, 'jurisdiction');
      }
      const confirmation = body.confirmationNumber ?? null;
      if (filing) {
        await tx.taxReturnFiling.update({
          where: { id: filing.id },
          data: {
            extensionFiledOn: toDay(body.extensionFiledOn),
            extendedDueOn: toDay(body.extendedDueOn),
            extensionConfirmation: confirmation,
          },
        });
      }
      await tx.taxReturn.update({
        where: { id },
        data: {
          ...(jurisdiction === 'US'
            ? {
                extensionFiledOn: toDay(body.extensionFiledOn),
                extendedDueOn: toDay(body.extendedDueOn),
              }
            : {}),
          updatedByUserId: userId,
        },
      });
      await this.audit.logIn(
        tx,
        'tax_return.extension_recorded',
        { type: 'tax_return', id },
        {
          jurisdiction,
          extensionFiledOn: body.extensionFiledOn,
          extendedDueOn: body.extendedDueOn,
          confirmationNumber: confirmation,
          dueOn: due,
          replaced: filing ? filing.extendedDueOn !== null : r.extendedDueOn !== null,
        },
        { businessId },
      );
    });
    return this.get(tenant, userId, id, false);
  }

  /** Change Status. Ready to File and Close need APPROVE, or the return's reviewer. */
  async changeStatus(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof StatusBody>,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    let moved: string | undefined;
    let rejectedAttempt: string | undefined;
    try {
      await this.write(tenant, async (tx) => {
        const r = await this.find(tx, tenant, userId, id, true);
        const to = body.workflowStatus;
        if (to === r.workflowStatus) return;
        if (!canMoveTo(r.workflowStatus).includes(to)) {
          throw conflict(
            'STATUS_BLOCKED',
            `A ${r.workflowStatus.toLowerCase().replace(/_/g, ' ')} return cannot go there`,
            {
              blockers: blockersOf(r),
            },
          );
        }
        if (isBackward(r.workflowStatus, to) && !body.reason) {
          throw new BadRequestException({
            code: 'REASON_REQUIRED',
            message: 'Say why it goes back a step',
          });
        }
        // Octavia's TX-F22: Rejected only once an agency's rejection is recorded on the newest
        // transmission of one of its filings (agency, code, time and corrective action).
        if (to === 'REJECTED') {
          const filings = await tx.taxReturnFiling.findMany({
            where: { businessId, taxReturnId: id },
            select: {
              attempts: {
                orderBy: { transmittedAt: 'desc' },
                take: 1,
                select: { id: true, ackStatus: true },
              },
            },
          });
          rejectedAttempt = filings.find((f) => f.attempts[0]?.ackStatus === 'REJECTED')
            ?.attempts[0]?.id;
          if (!filings.some((f) => f.attempts[0]?.ackStatus === 'REJECTED')) {
            throw conflict(
              'REJECTION_NOT_RECORDED',
              "Record the agency's rejection of a transmission first",
            );
          }
        }
        // TX-F20: an unresolved Error issue blocks Ready to File and every filing (Transmitted,
        // or Accepted without a transmission; the agency's answer to one sent is not blocked).
        // Review 2: a validation line reading Error blocks them the same way.
        if (
          (r.issues.length > 0 || r.checklist.some((c) => c.result === 'ERROR')) &&
          (to === 'READY_TO_FILE' ||
            ((to === 'TRANSMITTED' || to === 'ACCEPTED') && r.workflowStatus !== 'TRANSMITTED'))
        ) {
          throw conflict('STATUS_BLOCKED', ISSUES_BLOCK);
        }
        // TX-F18: the return's reviewer, or an Owner or Admin with APPROVE as the override.
        if ((to === 'READY_TO_FILE' || to === 'CLOSED') && r.reviewerUserId !== userId) {
          const role = tenant.kind === 'staff' ? legacyFirmRole(tenant.role) : null;
          if (
            (role !== 'OWNER' && role !== 'ADMIN') ||
            !(await this.grants.canTenant(tenant, 'TAX_RETURNS', 'APPROVE'))
          ) {
            throw new ForbiddenException({
              code: 'FORBIDDEN',
              message:
                "Ready to file and closing are for the return's reviewer, or an Owner or Admin",
            });
          }
        }
        // Filed and accepted returns carry their filed date (tax_returns_filed_on): the first
        // transmission or paper filing, else today.
        let filedOn: Date | undefined;
        if ((to === 'TRANSMITTED' || to === 'ACCEPTED') && !r.filedOn) {
          const first = await tx.taxReturnFilingAttempt.findFirst({
            where: { businessId, filing: { taxReturnId: id } },
            orderBy: { transmittedAt: 'asc' },
            select: { transmittedAt: true },
          });
          const paper = await tx.taxReturnFiling.findFirst({
            where: { businessId, taxReturnId: id, paperFiledOn: { not: null } },
            orderBy: { paperFiledOn: 'asc' },
            select: { paperFiledOn: true },
          });
          const dates = [first?.transmittedAt, paper?.paperFiledOn].filter((d): d is Date => !!d);
          const earliest = dates.length
            ? new Date(Math.min(...dates.map((d) => d.getTime())))
            : new Date();
          filedOn = toDay(earliest.toISOString().slice(0, 10));
        }
        await tx.taxReturn.update({
          where: { id },
          data: {
            ...(filedOn ? { filedOn } : {}),
            workflowStatus: to,
            // The reason of this move only: a change without one clears the last, so the history
            // row (which copies it) never repeats an earlier move's reason (Review 2 audit note).
            statusReason: body.reason || null,
            updatedByUserId: userId,
          },
        });
        await this.audit.logIn(
          tx,
          'tax_return.status_changed',
          { type: 'tax_return', id },
          {
            from: r.workflowStatus,
            to,
            ...(to === 'REJECTED' ? { clientNotified: body.notifyClient === true } : {}),
          },
          { businessId },
        );
        // Review 3 Missing 07: a rejection is staff-only unless the client is to be told: the
        // work goes on to In Correction at once, so the portal shows In progress, not Rejected.
        if (to === 'REJECTED' && body.notifyClient !== true) {
          await tx.taxReturn.update({
            where: { id },
            data: {
              workflowStatus: 'IN_CORRECTION',
              statusReason: 'Rejected by the agency (staff-only): corrections in progress',
              updatedByUserId: userId,
            },
          });
          await this.audit.logIn(
            tx,
            'tax_return.status_changed',
            { type: 'tax_return', id },
            { from: 'REJECTED', to: 'IN_CORRECTION', clientNotified: false },
            { businessId },
          );
        }
        moved = to;
      });
    } catch (error) {
      // A move the database refused says what blocks it.
      const code = (error as { response?: { code?: string } }).response?.code;
      if (code === 'STATUS_BLOCKED') {
        const r = await this.inFirm(tenant, (tx) => this.find(tx, tenant, userId, id));
        const message =
          (error as { response?: { message?: string } }).response?.message ?? 'Blocked';
        throw conflict('STATUS_BLOCKED', message, { blockers: blockersOf(r) });
      }
      throw error;
    }
    // Review 3 Missing 06 and 07: the client's notice of a confirmed step, once per step.
    if (moved === 'IN_PREPARATION') await this.tellClient(businessId, id, userId, 'in-preparation');
    if (moved === 'TRANSMITTED') await this.tellClient(businessId, id, userId, 'transmitted');
    if (moved === 'ACCEPTED') await this.tellClient(businessId, id, userId, 'accepted');
    if (moved === 'REJECTED' && body.notifyClient === true) {
      await this.tellClient(businessId, id, userId, `rejected:${rejectedAttempt ?? 'return'}`);
    }
    return this.get(tenant, userId, id, false);
  }

  async history(
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<TaxReturnHistoryList['items']> {
    const businessId = tenant.businessId;
    return this.inFirm(tenant, async (tx) => {
      await this.find(tx, tenant, userId, id);
      const rows = await tx.taxReturnHistory.findMany({
        where: { businessId, taxReturnId: id },
        orderBy: [{ changedAt: 'desc' }, { seq: 'desc' }],
        take: 200,
      });
      const names = await memberNames(
        tx,
        businessId,
        rows.flatMap((r) => [r.preparerUserId, r.reviewerUserId, r.changedByUserId]),
      );
      return rows.map((r) => ({
        at: r.changedAt.toISOString(),
        workflowStatus: r.workflowStatus,
        preparer: memberRef(names, r.preparerUserId),
        reviewer: memberRef(names, r.reviewerUserId),
        reason: r.reason,
        by: memberRef(names, r.changedByUserId),
      }));
    });
  }

  async activity(
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<TaxReturnActivityList['items']> {
    const businessId = tenant.businessId;
    const KIND: Record<string, [TaxReturnActivityList['items'][number]['kind'], string]> = {
      'tax_return.created': ['CREATED', 'Return created'],
      'tax_return.amended': ['CREATED', 'Amended return created'],
      'tax_return.carried_forward': ['CREATED', 'Carried forward'],
      'tax_return.updated': ['UPDATED', 'Details changed'],
      'tax_return.status_changed': ['STATUS', 'Status changed'],
      'tax_return.archived': ['ARCHIVED', 'Archived'],
      'tax_return.restored': ['RESTORED', 'Restored'],
      'tax_return.checklist_changed': ['CHECKLIST', 'Checklist changed'],
      'tax_return.final_validation': ['VALIDATION', 'Final validation recorded'],
      'tax_return.approval': ['APPROVAL', 'Review step updated'],
      'tax_return.authorization': ['AUTHORIZATION', 'Signature updated'],
      'tax_return.filings_changed': ['FILING', 'Filings changed'],
      'tax_return.transmission': ['TRANSMISSION', 'Transmission recorded'],
      'tax_return.document': ['DOCUMENT', 'Documents changed'],
      'tax_return.issue': ['VALIDATION', 'Validation issue updated'],
      // F32a: a business return's identity corrected after it was filed.
      'tax_return.business_identity_corrected': ['UPDATED', 'Business identity corrected'],
      // F16 (R61's live check): the year correction and a recorded extension show here too.
      'tax_return.tax_year_corrected': ['UPDATED', 'Tax year corrected'],
      'tax_return.extension_recorded': ['FILING', 'Extension recorded'],
      // Review 3 Missing 05: the client's intake form reached this return (once).
      'tax_return.intake_received': ['DOCUMENT', 'Intake form received'],
    };
    const ISSUE: Record<string, string> = {
      raised: 'Validation issue raised',
      resolved: 'Validation issue resolved',
      reopened: 'Validation issue reopened',
      reassigned: 'Validation issue reassigned',
    };
    return this.inFirm(tenant, async (tx) => {
      await this.find(tx, tenant, userId, id);
      const logs = await tx.auditLog.findMany({
        where: { businessId, entityType: 'tax_return', entityId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 200,
        select: { id: true, action: true, actorUserId: true, createdAt: true, metadata: true },
      });
      const names = await memberNames(
        tx,
        businessId,
        logs.map((l) => l.actorUserId),
      );
      return logs.flatMap((l) => {
        let k = KIND[l.action];
        if (!k) return [];
        if (l.action === 'tax_return.updated') {
          const f = ((l.metadata as { fields?: string[] } | null)?.fields ?? []) as string[];
          if (f.every((x) => x === 'preparerUserId' || x === 'reviewerUserId') && f.length) {
            k = ['ASSIGNED', 'Assignment changed'];
          }
        }
        // F26d: a paper filing is not a transmission.
        if (
          l.action === 'tax_return.transmission' &&
          (l.metadata as { action?: string } | null)?.action === 'paper_filed'
        ) {
          k = ['FILING', 'Paper filing recorded'];
        }
        if (l.action === 'tax_return.issue') {
          const a = (l.metadata as { action?: string } | null)?.action ?? '';
          k = ['VALIDATION', ISSUE[a] ?? k[1]];
        }
        // F16: which years, and the new deadline (both are the firm's own dates, never content).
        const m = (l.metadata ?? {}) as {
          from?: unknown;
          to?: unknown;
          extendedDueOn?: unknown;
          jurisdiction?: unknown;
          confirmationNumber?: unknown;
        };
        if (
          l.action === 'tax_return.tax_year_corrected' &&
          typeof m.from === 'number' &&
          typeof m.to === 'number'
        ) {
          k = ['UPDATED', `Tax year corrected from ${m.from} to ${m.to}`];
        }
        if (l.action === 'tax_return.extension_recorded' && typeof m.extendedDueOn === 'string') {
          const where = typeof m.jurisdiction === 'string' ? ` (${m.jurisdiction})` : '';
          const conf =
            typeof m.confirmationNumber === 'string'
              ? ` (confirmation ${m.confirmationNumber})`
              : '';
          k = ['FILING', `Extension recorded${where}: due ${m.extendedDueOn}${conf}`];
        }
        return [
          {
            id: l.id,
            at: l.createdAt.toISOString(),
            kind: k[0],
            label: k[1],
            by: l.actorUserId ? (names.get(l.actorUserId) ?? null) : null,
          },
        ];
      });
    });
  }

  async archive(
    tenant: TenantContext,
    userId: string,
    id: string,
    archived: boolean,
  ): Promise<TaxReturnDetail> {
    const businessId = tenant.businessId;
    await this.write(tenant, async (tx) => {
      const r = await this.find(tx, tenant, userId, id, true);
      if (Boolean(r.archivedAt) === archived) return;
      await tx.taxReturn.update({
        where: { id },
        data: { archivedAt: archived ? new Date() : null, updatedByUserId: userId },
      });
      await this.audit.logIn(
        tx,
        archived ? 'tax_return.archived' : 'tax_return.restored',
        { type: 'tax_return', id },
        {},
        { businessId },
      );
    });
    return this.get(tenant, userId, id, false);
  }
}
