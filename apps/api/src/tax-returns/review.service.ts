import { randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  TaxAmountHistory,
  TaxReturnBlocker,
  EfileReport,
  MailingReport,
  TaxApprovalList,
  TaxAuthorizationList,
  TaxChecklist,
  TaxReturnDetail,
  TaxReturnDocumentList,
  TaxReturnExportLink,
  TaxReturnFilingList,
  TaxReturnWorkflowStatus,
  DownloadLink,
} from '@firmivra/types';
import type { z } from 'zod';
import { recordTemplateUse, requireTemplate } from '../templates/template-use.js';
import { AuditService } from '../audit/audit.service.js';
import { legacyFirmRole, type TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { REPORT_FILES, type ReportFiles } from '../reports/report-files.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { isUniqueViolation, memberNames, memberRef, notAMember } from '../workspaces/common.js';
import { ISSUES_BLOCK, openErrorIssues, TaxReturnIssuesService } from './issues.service.js';
import { notFound } from './tax-return-rules.js';
import { documentSelect } from '../storage/document-records.js';
import { UploadsService } from '../storage/uploads.service.js';
import {
  backToReview,
  backToReviewAfterChange,
  type MaterialField,
  blockersOf,
  CHECK_RANK,
  conflict,
  detailSelect,
  invalid,
  returnReach,
  workspaceRefusal,
  toDollar,
} from './workspace.common.js';
import type {
  ApprovalBody,
  ApproveBody,
  AttemptBody,
  ChecklistFromTemplateBody,
  ChecklistItemBody,
  EfileQ,
  LinkAuthorizationBody,
  LinkDocumentBody,
  PaperFiledBody,
  ReturnApprovalBody,
  ReturnsQ,
  SetAuthorizationsBody,
  SetFilingsBody,
  UpdateAttemptBody,
  UpdateChecklistItemBody,
  UpdateFilingBody,
  WetSignatureBody,
} from './workspace.input.js';
import { TaxReturnWorkspaceService } from './workspace.service.js';

type Out<S extends z.ZodType> = z.output<S>;

const toDay = (v: string) => new Date(`${v}T00:00:00Z`);
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const iso = (d: Date | null) => d?.toISOString() ?? null;
/** Client Portal Review 3 R09: the current files the client uploaded for this return, not trashed. */
const clientUploadFor = (taxReturnId: string) =>
  ({
    taxReturnId,
    direction: 'CLIENT_TO_FIRM',
    trashedAt: null,
    supersededAt: null,
  }) satisfies Prisma.DocumentWhereInput;
export { toDollar } from './workspace.common.js';

/**
 * The Tax Returns workspace, part 2 (R55): Frame 3's filings per jurisdiction and their
 * transmissions, the checklists and final validation, the review steps, Form 8879 and state
 * authorizations, the return's documents, the e-file report and the list's CSV export. The
 * database keeps the rules (one waiting transmission at a time, a new one only after a rejection,
 * an answered one keeps its answer, decided steps never change, filed returns and
 * acknowledgments stay linked); its refusals are 4xx. Firmivra records filing; it never
 * transmits. Every change is audited on the return with ids and field names only.
 */
@Injectable()
export class TaxReturnReviewService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly grants: PermissionGrantsService,
    private readonly returns: TaxReturnWorkspaceService,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
    private readonly issues: TaxReturnIssuesService,
    private readonly uploads: UploadsService,
  ) {}

  private inFirm<T>(tenant: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId: tenant.businessId }, fn);
  }

  private async write<T>(tenant: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    try {
      return await this.inFirm(tenant, fn);
    } catch (error) {
      throw workspaceRefusal(error) ?? error;
    }
  }

  /** The return as the member reaches it (locked when it is about to change); 404 otherwise. */
  private async reach(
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
      select: {
        id: true,
        clientId: true,
        preparerUserId: true,
        reviewerUserId: true,
        archivedAt: true,
        workflowStatus: true,
      },
    });
    if (!r) throw notFound();
    return r;
  }

  /**
   * CR-3 (R56): after a material change (amounts, states), a return that passed review goes back
   * to Ready for Review, its approved steps asked again; the move is audited with what changed.
   */
  private async afterMaterialChange(
    tx: TxClient,
    tenant: TenantContext,
    userId: string,
    id: string,
    r: { id: string; workflowStatus: TaxReturnWorkflowStatus },
    fields: MaterialField[],
  ): Promise<void> {
    if (await backToReviewAfterChange(tx, tenant.businessId, r, userId, fields)) {
      await this.audit.logIn(
        tx,
        'tax_return.status_changed',
        { type: 'tax_return', id },
        { from: r.workflowStatus, to: 'READY_FOR_REVIEW', changed: fields },
        { businessId: tenant.businessId },
      );
    }
  }

  private log(
    tx: TxClient,
    tenant: TenantContext,
    id: string,
    action: string,
    metadata: Record<string, unknown> = {},
  ) {
    return this.audit.logIn(tx, `tax_return.${action}`, { type: 'tax_return', id }, metadata, {
      businessId: tenant.businessId,
    });
  }

  private async activeMember(tx: TxClient, businessId: string, userId: string | null | undefined) {
    if (!userId) return;
    const [m] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text AS status FROM memberships
      WHERE business_id = ${businessId}::uuid AND user_id = ${userId}::uuid FOR SHARE`;
    if (m?.status !== 'ACTIVE') throw notAMember();
  }

  /**
   * TX-F20: no filing (a transmission, a retransmission or a paper filing) while an Error issue
   * is open or a validation line reads Error. Review 2: checked at every save, also when the
   * return reached Ready to File before the Error came back.
   */
  private async notBlockedByIssues(tx: TxClient, businessId: string, id: string) {
    const issues = await openErrorIssues(tx, businessId, id);
    const lines = await tx.taxReturnChecklistItem.count({
      where: { businessId, taxReturnId: id, section: 'VALIDATION', result: 'ERROR' },
    });
    if (issues === 0 && lines === 0) return;
    const r = await tx.taxReturn.findUniqueOrThrow({ where: { id }, select: detailSelect });
    // The return's own blockers, and always the reasons this gate found (whatever its status).
    const found: TaxReturnBlocker[] = [
      ...(issues ? (['VALIDATION_ISSUES_OPEN'] as const) : []),
      ...(lines ? (['VALIDATION_ERRORS'] as const) : []),
    ];
    throw conflict('STATUS_BLOCKED', ISSUES_BLOCK, {
      blockers: [...new Set([...blockersOf(r), ...found])],
    });
  }

  // ---------- Filings and transmissions ----------

  private async filingList(
    tx: TxClient,
    businessId: string,
    id: string,
  ): Promise<TaxReturnFilingList['items']> {
    const rows = await tx.taxReturnFiling.findMany({
      where: { businessId, taxReturnId: id },
      orderBy: [{ createdAt: 'asc' }, { jurisdiction: 'asc' }],
      include: {
        attempts: {
          orderBy: [{ transmittedAt: 'desc' }, { createdAt: 'desc' }],
          include: {
            correctiveTask: {
              select: {
                id: true,
                title: true,
                status: true,
                assignedMember: { select: { userId: true, user: { select: { name: true } } } },
              },
            },
          },
        },
      },
    });
    const names = await memberNames(
      tx,
      businessId,
      rows.flatMap((f) => f.attempts.map((a) => a.recordedByUserId)),
    );
    // Federal first, then the states.
    rows.sort((a, b) => Number(b.jurisdiction === 'US') - Number(a.jurisdiction === 'US'));
    return rows.map((f) => ({
      id: f.id,
      jurisdiction: f.jurisdiction,
      filingMethod: f.filingMethod,
      required: f.required,
      status: f.status,
      paperFiledOn: day(f.paperFiledOn),
      refundCents: f.refundCents,
      amountDueCents: f.amountDueCents,
      amountStatus: f.amountStatus,
      amountSource: f.amountSource,
      amountVersion: f.amountVersion,
      mailTrackingNumber: f.mailTrackingNumber,
      extensionFiledOn: day(f.extensionFiledOn),
      extendedDueOn: day(f.extendedDueOn),
      extensionConfirmation: f.extensionConfirmation,
      attempts: f.attempts.map((a) => ({
        id: a.id,
        submissionId: a.submissionId,
        transmittedAt: a.transmittedAt.toISOString(),
        ackStatus: a.ackStatus,
        acknowledgedAt: iso(a.acknowledgedAt),
        rejectCode: a.rejectCode,
        rejectDescription: a.rejectDescription,
        rejectingAgency: a.rejectingAgency,
        correctiveAction: a.correctiveAction,
        recordedBy: memberRef(names, a.recordedByUserId),
        correctiveTask: a.correctiveTask
          ? {
              id: a.correctiveTask.id,
              title: a.correctiveTask.title,
              status: a.correctiveTask.status,
              owner: a.correctiveTask.assignedMember
                ? {
                    userId: a.correctiveTask.assignedMember.userId,
                    name: a.correctiveTask.assignedMember.user.name,
                  }
                : null,
            }
          : null,
        createdAt: a.createdAt.toISOString(),
      })),
    }));
  }

  filings(tenant: TenantContext, userId: string, id: string) {
    return this.inFirm(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id);
      return this.filingList(tx, tenant.businessId, id);
    });
  }

  /**
   * Review 2 (amount history): a filing's amount, version by version, newest first, from the
   * audit rows each save wrote (`tax_return.filings_changed` with its `amount`). Read only.
   */
  amountHistory(
    tenant: TenantContext,
    userId: string,
    id: string,
    filingId: string,
  ): Promise<TaxAmountHistory['items']> {
    const businessId = tenant.businessId;
    return this.inFirm(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id);
      const filing = await tx.taxReturnFiling.findFirst({
        where: { businessId, id: filingId, taxReturnId: id },
        select: { id: true },
      });
      if (!filing) throw notFound();
      const rows = await tx.auditLog.findMany({
        where: {
          businessId,
          entityType: 'tax_return',
          entityId: id,
          action: 'tax_return.filings_changed',
          metadata: { path: ['filingId'], equals: filingId },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 200,
        select: { actorUserId: true, metadata: true, createdAt: true },
      });
      const names = await memberNames(
        tx,
        businessId,
        rows.map((r) => r.actorUserId).filter((u): u is string => u !== null),
      );
      const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
      const items: TaxAmountHistory['items'] = [];
      for (const r of rows) {
        const amount = (r.metadata as { amount?: Record<string, unknown> } | null)?.amount;
        if (!amount) continue;
        items.push({
          version: int(amount['amountVersion']),
          refundCents: int(amount['refundCents']),
          amountDueCents: int(amount['amountDueCents']),
          amountStatus:
            amount['amountStatus'] === 'ESTIMATED' || amount['amountStatus'] === 'FINAL'
              ? amount['amountStatus']
              : null,
          amountSource:
            typeof amount['amountSource'] === 'string' &&
            ['TAX_SOFTWARE', 'AGENCY_NOTICE', 'STAFF_ESTIMATE'].includes(amount['amountSource'])
              ? (amount['amountSource'] as TaxAmountHistory['items'][number]['amountSource'])
              : null,
          by: memberRef(names, r.actorUserId),
          at: r.createdAt.toISOString(),
        });
      }
      return items;
    });
  }

  /** The jurisdictions it is filed in; one left out stays, as not required (filings are kept). */
  setFilings(tenant: TenantContext, userId: string, id: string, body: Out<typeof SetFilingsBody>) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      const ret = await this.reach(tx, tenant, userId, id, true);
      const wanted = new Map(body.filings.map((f) => [f.jurisdiction, f]));
      if (wanted.size !== body.filings.length) throw invalid('Each jurisdiction once', 'filings');
      const have = await tx.taxReturnFiling.findMany({
        where: { businessId, taxReturnId: id },
        select: { id: true, jurisdiction: true, filingMethod: true, required: true },
      });
      for (const f of have) {
        const w = wanted.get(f.jurisdiction);
        const data = w
          ? {
              required: w.required,
              ...(w.filingMethod !== f.filingMethod ? { filingMethod: w.filingMethod } : {}),
            }
          : { required: false };
        await tx.taxReturnFiling.update({ where: { id: f.id }, data });
        wanted.delete(f.jurisdiction);
      }
      for (const w of wanted.values()) {
        await tx.taxReturnFiling.create({
          data: {
            businessId,
            taxReturnId: id,
            jurisdiction: w.jurisdiction,
            filingMethod: w.filingMethod,
            required: w.required,
          },
        });
      }
      await this.log(tx, tenant, id, 'filings_changed', {
        jurisdictions: body.filings.map((f) => f.jurisdiction).sort(),
      });
      // CR-3 (R56): the states it is filed in changed after approval: back to review.
      const requiredBefore = have
        .filter((f) => f.required)
        .map((f) => f.jurisdiction)
        .sort()
        .join(',');
      const requiredAfter = body.filings
        .filter((f) => f.required)
        .map((f) => f.jurisdiction)
        .sort()
        .join(',');
      await this.afterMaterialChange(
        tx,
        tenant,
        userId,
        id,
        ret,
        requiredBefore !== requiredAfter ? ['states'] : [],
      );
      return this.filingList(tx, businessId, id);
    });
  }

  private async filing(tx: TxClient, businessId: string, id: string, filingId: string) {
    const f = await tx.taxReturnFiling.findFirst({
      where: { businessId, id: filingId, taxReturnId: id },
      select: {
        id: true,
        filingMethod: true,
        refundCents: true,
        amountDueCents: true,
        amountStatus: true,
        amountSource: true,
        amountVersion: true,
      },
    });
    if (!f) throw notFound();
    return f;
  }

  updateFiling(
    tenant: TenantContext,
    userId: string,
    id: string,
    filingId: string,
    body: Out<typeof UpdateFilingBody>,
  ) {
    const businessId = tenant.businessId;
    const fields = Object.keys(body).filter(
      (k) => (body as Record<string, unknown>)[k] !== undefined,
    );
    return this.write(tenant, async (tx) => {
      const ret = await this.reach(tx, tenant, userId, id, true);
      const f = await this.filing(tx, businessId, id, filingId);
      // Review 2 (rounding): a firm that rounds up figures stores each amount sent with any cents
      // taken up to the next whole dollar (toDollar); the audit keeps the figure as entered.
      const settings = await tx.businessSettings.findUnique({
        where: { businessId },
        select: { taxAmountRounding: true },
      });
      const rounding = settings?.taxAmountRounding ?? 'EXACT';
      const entered = { refundCents: body.refundCents, amountDueCents: body.amountDueCents };
      if (rounding === 'ROUND_TO_DOLLAR') {
        body = {
          ...body,
          ...(typeof body.refundCents === 'number'
            ? { refundCents: toDollar(body.refundCents) }
            : {}),
          ...(typeof body.amountDueCents === 'number'
            ? { amountDueCents: toDollar(body.amountDueCents) }
            : {}),
        };
      }
      const rounded =
        entered.refundCents !== body.refundCents || entered.amountDueCents !== body.amountDueCents;
      const refund = body.refundCents !== undefined ? body.refundCents : f.refundCents;
      const due = body.amountDueCents !== undefined ? body.amountDueCents : f.amountDueCents;
      const status = body.amountStatus !== undefined ? body.amountStatus : f.amountStatus;
      if ((refund ?? 0) > 0 && (due ?? 0) > 0)
        throw invalid('A refund or an amount due, not both', 'amountDueCents');
      if ((refund !== null || due !== null) !== (status !== null)) {
        throw invalid(
          'An amount says whether it is estimated or final, and only an amount does',
          'amountStatus',
        );
      }
      // TX-F28: an amount keeps where it came from, and each change of it is a new version.
      const amountSent = (
        ['refundCents', 'amountDueCents', 'amountStatus', 'amountSource'] as const
      ).some((k) => body[k] !== undefined);
      const source =
        status === null
          ? null
          : body.amountSource !== undefined
            ? body.amountSource
            : f.amountSource;
      if (amountSent && status !== null && !source) {
        throw invalid('Say where the amount came from', 'amountSource');
      }
      const amount = amountSent
        ? {
            refundCents: refund,
            amountDueCents: due,
            amountStatus: status,
            amountSource: source,
            amountVersion: status === null ? null : (f.amountVersion ?? 0) + 1,
          }
        : undefined;
      await tx.taxReturnFiling.update({
        where: { id: filingId },
        data: {
          ...(amount
            ? { amountSource: amount.amountSource, amountVersion: amount.amountVersion }
            : {}),
          ...(body.required !== undefined ? { required: body.required } : {}),
          ...(body.filingMethod !== undefined ? { filingMethod: body.filingMethod } : {}),
          ...(body.refundCents !== undefined ? { refundCents: body.refundCents } : {}),
          ...(body.amountDueCents !== undefined ? { amountDueCents: body.amountDueCents } : {}),
          ...(body.amountStatus !== undefined ? { amountStatus: body.amountStatus } : {}),
        },
      });
      // CR-3 (R56): the refund or amount due changed after approval: back to review.
      const amountChanged =
        (body.refundCents !== undefined && body.refundCents !== f.refundCents) ||
        (body.amountDueCents !== undefined && body.amountDueCents !== f.amountDueCents);
      await this.afterMaterialChange(tx, tenant, userId, id, ret, amountChanged ? ['amounts'] : []);
      await this.log(tx, tenant, id, 'filings_changed', {
        filingId,
        fields: fields.sort(),
        ...(amount ? { amount } : {}),
        ...(rounded
          ? {
              rounding,
              entered: {
                ...(entered.refundCents !== undefined ? { refundCents: entered.refundCents } : {}),
                ...(entered.amountDueCents !== undefined
                  ? { amountDueCents: entered.amountDueCents }
                  : {}),
              },
            }
          : {}),
      });
      return this.filingList(tx, businessId, id);
    });
  }

  /** A transmission (or a retransmission after a rejection): 409 ATTEMPT_PENDING otherwise. */
  recordAttempt(
    tenant: TenantContext,
    userId: string,
    id: string,
    filingId: string,
    body: Out<typeof AttemptBody>,
  ) {
    const businessId = tenant.businessId;
    if (Date.parse(body.transmittedAt) > Date.now())
      throw invalid('Not in the future', 'transmittedAt');
    return this.write(tenant, async (tx) => {
      const r = await this.reach(tx, tenant, userId, id, true);
      // Review 2 (TX-F22): a rejected return is corrected and reviewed before it is sent again.
      if (r.workflowStatus === 'REJECTED' || r.workflowStatus === 'IN_CORRECTION') {
        throw conflict(
          'STATUS_BLOCKED',
          'Correct the return and take it through review before it is sent again',
        );
      }
      const f = await this.filing(tx, businessId, id, filingId);
      if (f.filingMethod !== 'EFILE')
        throw invalid('A paper filing has no transmissions', 'filingId');
      await this.notBlockedByIssues(tx, businessId, id);
      await tx.taxReturnFilingAttempt
        .create({
          data: {
            businessId,
            filingId,
            submissionId: body.submissionId,
            transmittedAt: new Date(body.transmittedAt),
            recordedByUserId: userId,
          },
        })
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) {
            throw conflict(
              'ATTEMPT_PENDING',
              'This submission id is recorded already, or one waits for its answer',
            );
          }
          throw e;
        });
      await this.log(tx, tenant, id, 'transmission', { filingId, action: 'recorded' });
      return this.filingList(tx, businessId, id);
    });
  }

  /** The acknowledgment (accepted or rejected with its code), or the corrective action after it. */
  updateAttempt(
    tenant: TenantContext,
    userId: string,
    id: string,
    attemptId: string,
    body: Out<typeof UpdateAttemptBody>,
  ) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const a = await tx.taxReturnFilingAttempt.findFirst({
        where: { businessId, id: attemptId, filing: { taxReturnId: id } },
        select: {
          id: true,
          ackStatus: true,
          transmittedAt: true,
          filing: { select: { jurisdiction: true } },
        },
      });
      if (!a) throw notFound();
      if (body.ackStatus === 'NOTE') {
        await tx.taxReturnFilingAttempt.update({
          where: { id: attemptId },
          data: { correctiveAction: body.correctiveAction ?? null },
        });
      } else {
        if (a.ackStatus !== 'PENDING')
          throw conflict('RETURN_LOCKED', 'This transmission has its answer already');
        if (Date.parse(body.acknowledgedAt) < a.transmittedAt.getTime()) {
          throw invalid('The answer comes after the transmission', 'acknowledgedAt');
        }
        if (body.ackStatus === 'REJECTED' && !body.rejectCode && !body.rejectDescription) {
          throw invalid('Enter the reject code or what was rejected', 'rejectCode');
        }
        await tx.taxReturnFilingAttempt.update({
          where: { id: attemptId },
          data: {
            ackStatus: body.ackStatus,
            acknowledgedAt: new Date(body.acknowledgedAt),
            ...(body.ackStatus === 'REJECTED'
              ? {
                  rejectingAgency: body.rejectingAgency,
                  rejectCode: body.rejectCode ?? null,
                  rejectDescription: body.rejectDescription ?? null,
                  correctiveAction: body.correctiveAction,
                }
              : {}),
          },
        });
        // Review 2 (TX-F24): a rejection makes the corrective task, for the return's preparer
        // (unassigned when there is none or they left), linked to the attempt.
        if (body.ackStatus === 'REJECTED') {
          const r = await tx.taxReturn.findUniqueOrThrow({
            where: { id },
            select: {
              clientId: true,
              engagementId: true,
              preparerUserId: true,
              taxYear: true,
              formType: true,
            },
          });
          const preparer = r.preparerUserId
            ? await tx.membership.findFirst({
                where: { businessId, userId: r.preparerUserId, status: 'ACTIVE' },
                select: { userId: true },
              })
            : null;
          const code = body.rejectCode ? ` ${body.rejectCode}` : '';
          const task = await tx.task.create({
            data: {
              businessId,
              clientId: r.clientId,
              engagementId: r.engagementId,
              kind: 'GENERAL',
              title: `Correct the ${body.rejectingAgency} rejection${code}`.slice(0, 200),
              details: [
                `Tax return: ${r.formType ?? 'Return'} ${r.taxYear}, ${a.filing.jurisdiction}`,
                body.rejectDescription ? `Rejected: ${body.rejectDescription}` : null,
                `Corrective action: ${body.correctiveAction}`,
              ]
                .filter(Boolean)
                .join('\n')
                .slice(0, 5000),
              priority: 'HIGH',
              assignedUserId: preparer?.userId ?? null,
              createdByUserId: userId,
            },
            select: { id: true },
          });
          await tx.taxReturnFilingAttempt.update({
            where: { id: attemptId },
            data: { correctiveTaskId: task.id },
          });
        }
      }
      await this.log(tx, tenant, id, 'transmission', { attemptId, action: body.ackStatus });
      return this.filingList(tx, businessId, id);
    });
  }

  paperFiled(
    tenant: TenantContext,
    userId: string,
    id: string,
    filingId: string,
    body: Out<typeof PaperFiledBody>,
  ) {
    const businessId = tenant.businessId;
    if (body.paperFiledOn > new Date().toISOString().slice(0, 10))
      throw invalid('Not in the future', 'paperFiledOn');
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const f = await this.filing(tx, businessId, id, filingId);
      if (f.filingMethod !== 'PAPER')
        throw invalid('Only a paper filing is filed on paper', 'filingId');
      await this.notBlockedByIssues(tx, businessId, id);
      // F26d: the audit keeps what was recorded, and what it replaced.
      const before = await tx.taxReturnFiling.findUniqueOrThrow({
        where: { id: filingId },
        select: { jurisdiction: true, status: true, paperFiledOn: true, mailTrackingNumber: true },
      });
      await tx.taxReturnFiling.update({
        where: { id: filingId },
        data: {
          status: 'PAPER_FILED',
          paperFiledOn: toDay(body.paperFiledOn),
          mailTrackingNumber: body.mailTrackingNumber,
        },
      });
      const replaced = before.status === 'PAPER_FILED' || before.paperFiledOn !== null;
      await this.log(tx, tenant, id, 'transmission', {
        filingId,
        action: 'paper_filed',
        jurisdiction: before.jurisdiction,
        paperFiledOn: body.paperFiledOn,
        mailTrackingNumber: body.mailTrackingNumber ?? null,
        replaced: replaced
          ? {
              paperFiledOn: before.paperFiledOn?.toISOString().slice(0, 10) ?? null,
              mailTrackingNumber: before.mailTrackingNumber,
            }
          : null,
      });
      return this.filingList(tx, businessId, id);
    });
  }

  // ---------- Checklists and validation ----------

  private async checklistOf(
    tx: TxClient,
    businessId: string,
    id: string,
  ): Promise<TaxChecklist['items']> {
    const rows = await tx.taxReturnChecklistItem.findMany({
      where: { businessId, taxReturnId: id },
      orderBy: [{ section: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const names = await memberNames(
      tx,
      businessId,
      rows.map((r) => r.acknowledgedByUserId),
    );
    return rows.map((r) => ({
      id: r.id,
      section: r.section,
      label: r.label,
      sortOrder: r.sortOrder,
      result: r.result,
      note: r.note,
      acknowledgedAt: iso(r.acknowledgedAt),
      acknowledgedBy: memberRef(names, r.acknowledgedByUserId),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  checklist(tenant: TenantContext, userId: string, id: string) {
    return this.inFirm(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id);
      return this.checklistOf(tx, tenant.businessId, id);
    });
  }

  private resultFits(section: string, result: string) {
    const validation = ['VALID', 'INFO', 'WARNING', 'ERROR'].includes(result);
    if ((section === 'VALIDATION') !== validation) {
      throw invalid(
        section === 'VALIDATION'
          ? 'A validation line is valid, info, a warning or an error'
          : 'A checklist line is open or done',
        'result',
      );
    }
  }

  addChecklistItem(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof ChecklistItemBody>,
  ) {
    const businessId = tenant.businessId;
    const result = body.result ?? (body.section === 'VALIDATION' ? undefined : 'OPEN');
    if (!result) throw invalid('Give a validation line its result', 'result');
    this.resultFits(body.section, result);
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const top = await tx.taxReturnChecklistItem.aggregate({
        where: { businessId, taxReturnId: id, section: body.section },
        _max: { sortOrder: true },
      });
      await tx.taxReturnChecklistItem.create({
        data: {
          businessId,
          taxReturnId: id,
          section: body.section,
          label: body.label,
          result,
          note: body.note ?? null,
          sortOrder: (top._max.sortOrder ?? -1) + 1,
          updatedByUserId: userId,
        },
      });
      await this.log(tx, tenant, id, 'checklist_changed', {
        section: body.section,
        action: 'added',
      });
      return this.checklistOf(tx, businessId, id);
    });
  }

  /**
   * Templates Review 3 M10: a Tax Workflow or Task template's steps, as staff reviewed them, on the
   * return's own checklist. A line the list already has is left as it is, so using a template
   * twice, or two that share a step, never repeats one. The template itself does not change.
   */
  addChecklistFromTemplate(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof ChecklistFromTemplateBody>,
  ) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      await requireTemplate(tx, businessId, body.templateId, ['TAX_WORKFLOW', 'TASK']);
      const have = await tx.taxReturnChecklistItem.findMany({
        where: { businessId, taxReturnId: id, section: body.section },
        select: { label: true, sortOrder: true },
      });
      const seen = new Set(have.map((l) => l.label.toLowerCase()));
      const labels = body.labels.filter((label) => {
        const key = label.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (labels.length > 0) {
        const first = have.reduce((top, l) => Math.max(top, l.sortOrder), -1) + 1;
        await tx.taxReturnChecklistItem.createMany({
          data: labels.map((label, i) => ({
            businessId,
            taxReturnId: id,
            section: body.section,
            label,
            result: 'OPEN' as const,
            sortOrder: first + i,
            updatedByUserId: userId,
          })),
        });
        await recordTemplateUse(
          tx,
          {
            businessId,
            templateId: body.templateId,
            purpose: 'WORKFLOW',
            entityType: 'tax_return',
            entityId: id,
            usedByUserId: userId,
          },
          this.audit,
        );
        await this.log(tx, tenant, id, 'checklist_changed', {
          section: body.section,
          action: 'added',
          templateId: body.templateId,
          count: labels.length,
        });
      }
      return this.checklistOf(tx, businessId, id);
    });
  }

  updateChecklistItem(
    tenant: TenantContext,
    userId: string,
    id: string,
    itemId: string,
    body: Out<typeof UpdateChecklistItemBody>,
  ) {
    const businessId = tenant.businessId;
    const fields = Object.keys(body).filter(
      (k) => (body as Record<string, unknown>)[k] !== undefined,
    );
    return this.write(tenant, async (tx) => {
      const r = await this.reach(tx, tenant, userId, id, true);
      const item = await tx.taxReturnChecklistItem.findFirst({
        where: { businessId, id: itemId, taxReturnId: id },
        select: { section: true, result: true },
      });
      if (!item) throw notFound();
      if (body.result !== undefined) this.resultFits(item.section, body.result);
      const result = body.result ?? item.result;
      // Review 2 (TX-F21): a validation line's result changes with a reason, kept in the
      // history; marking it Valid or lowering it is for the return's preparer or reviewer, or an
      // Owner or Admin as the override; an Error lowered past Ready for Review goes back for the
      // reviewer's approval.
      const changed = item.section === 'VALIDATION' && result !== item.result;
      let override = false;
      let reReview = false;
      if (changed) {
        if (!body.reason) throw invalid('Say why the result changes', 'reason');
        if ((CHECK_RANK[result] ?? 0) < (CHECK_RANK[item.result] ?? 0)) {
          const own = r.preparerUserId === userId || r.reviewerUserId === userId;
          if (!own) {
            if (!(await this.mayOverride(tenant))) {
              throw new ForbiddenException({
                code: 'FORBIDDEN',
                message:
                  "Only the return's preparer or reviewer, or an Owner or Admin, can mark a check Valid or lower it",
              });
            }
            override = true;
          }
        }
      }
      if (body.acknowledge && result !== 'WARNING')
        throw invalid('Only a warning is acknowledged', 'acknowledge');
      await tx.taxReturnChecklistItem.update({
        where: { id: itemId },
        data: {
          ...(body.label !== undefined ? { label: body.label } : {}),
          ...(body.result !== undefined ? { result: body.result } : {}),
          ...(body.note !== undefined ? { note: body.note } : {}),
          ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
          ...(body.acknowledge === true
            ? { acknowledgedAt: new Date(), acknowledgedByUserId: userId }
            : {}),
          ...(body.acknowledge === false
            ? { acknowledgedAt: null, acknowledgedByUserId: null }
            : {}),
          updatedByUserId: userId,
        },
      });
      if (changed && item.result === 'ERROR') {
        reReview = await backToReview(tx, r, userId, body.reason!);
      }
      await this.log(tx, tenant, id, 'checklist_changed', {
        itemId,
        fields: fields.filter((f) => f !== 'reason').sort(),
        ...(changed ? { from: item.result, to: result, reason: body.reason } : {}),
        ...(reReview ? { reReview: true } : {}),
        ...(override ? { override: true } : {}),
      });
      return this.checklistOf(tx, businessId, id);
    });
  }

  removeChecklistItem(tenant: TenantContext, userId: string, id: string, itemId: string) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const item = await tx.taxReturnChecklistItem.findFirst({
        where: { businessId, id: itemId, taxReturnId: id },
        select: { id: true, section: true },
      });
      if (!item) throw notFound();
      // Review 2 (TX-F21): a validation line is resolved (with a reason, in the history), never
      // removed, so its result can't be bypassed by deleting it.
      if (item.section === 'VALIDATION') {
        throw conflict(
          'VALIDATION_LINE',
          'Resolve it instead: a validation line stays on the return',
        );
      }
      await tx.taxReturnChecklistItem.delete({ where: { id: itemId } });
      await this.log(tx, tenant, id, 'checklist_changed', { itemId, action: 'removed' });
      return this.checklistOf(tx, businessId, id);
    });
  }

  /** Run Final Validation: recorded when no line is an error and every warning is acknowledged. */
  async finalValidation(
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<TaxReturnDetail> {
    await this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const lines = await tx.taxReturnChecklistItem.findMany({
        where: { businessId: tenant.businessId, taxReturnId: id, section: 'VALIDATION' },
        select: { result: true, acknowledgedAt: true },
      });
      if (
        lines.some((l) => l.result === 'ERROR' || (l.result === 'WARNING' && !l.acknowledgedAt))
      ) {
        const r = await tx.taxReturn.findUniqueOrThrow({ where: { id }, select: detailSelect });
        throw conflict('STATUS_BLOCKED', 'Fix the errors and acknowledge the warnings first', {
          blockers: blockersOf(r),
        });
      }
      // TX-F20: a line marked Valid never clears an open Error issue.
      await this.notBlockedByIssues(tx, tenant.businessId, id);
      await tx.taxReturn.update({
        where: { id },
        data: {
          finalValidatedAt: new Date(),
          finalValidatedByUserId: userId,
          updatedByUserId: userId,
        },
      });
      await this.log(tx, tenant, id, 'final_validation');
    });
    return this.returns.get(tenant, userId, id, false);
  }

  // ---------- Approvals ----------

  /**
   * TX-F18 (Rasel's go on the role check): who may approve or return a step. Its assignee; a step
   * with no assignee falls to the return's reviewer. Anyone else only as an Owner or Admin whose
   * grid keeps APPROVE (the override), which the activity records.
   */
  private async authority(
    tx: TxClient,
    tenant: TenantContext,
    userId: string,
    id: string,
    assignedUserId: string | null,
  ): Promise<'responsible' | 'override' | null> {
    const r = await tx.taxReturn.findFirst({
      where: { businessId: tenant.businessId, id },
      select: { reviewerUserId: true },
    });
    const responsible = assignedUserId ?? r?.reviewerUserId ?? null;
    if (responsible === userId) return 'responsible';
    return (await this.mayOverride(tenant)) ? 'override' : null;
  }

  /** An Owner, or an Admin whose grid keeps APPROVE on Tax Returns. */
  private async mayOverride(tenant: TenantContext): Promise<boolean> {
    if (tenant.kind !== 'staff') return false;
    const role = legacyFirmRole(tenant.role);
    if (role !== 'OWNER' && role !== 'ADMIN') return false;
    return this.grants.canTenant(tenant, 'TAX_RETURNS', 'APPROVE');
  }

  private async approvalsOf(
    tx: TxClient,
    businessId: string,
    id: string,
    viewer: { tenant: TenantContext; userId: string },
  ): Promise<TaxApprovalList['items']> {
    const rows = await tx.taxReturnApproval.findMany({
      where: { businessId, taxReturnId: id },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { approvedDocument: { select: { id: true, fileName: true } } },
    });
    const ret = await tx.taxReturn.findFirst({
      where: { businessId, id },
      select: { reviewerUserId: true },
    });
    const override = await this.mayOverride(viewer.tenant);
    const names = await memberNames(
      tx,
      businessId,
      rows.flatMap((r) => [r.assignedUserId, r.decidedByUserId]),
    );
    return rows.map((r) => ({
      id: r.id,
      step: r.step,
      sortOrder: r.sortOrder,
      assignedTo: memberRef(names, r.assignedUserId),
      status: r.status,
      decidedAt: iso(r.decidedAt),
      decidedBy: memberRef(names, r.decidedByUserId),
      approvedDocument: r.approvedDocument,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      canDecide:
        r.status === 'PENDING' &&
        ((r.assignedUserId ?? ret?.reviewerUserId ?? null) === viewer.userId || override),
    }));
  }

  approvals(tenant: TenantContext, userId: string, id: string) {
    return this.inFirm(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id);
      return this.approvalsOf(tx, tenant.businessId, id, { tenant, userId });
    });
  }

  addApproval(tenant: TenantContext, userId: string, id: string, body: Out<typeof ApprovalBody>) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      await this.activeMember(tx, businessId, body.assignedUserId);
      const top = await tx.taxReturnApproval.aggregate({
        where: { businessId, taxReturnId: id },
        _max: { sortOrder: true },
      });
      await tx.taxReturnApproval.create({
        data: {
          businessId,
          taxReturnId: id,
          step: body.step,
          assignedUserId: body.assignedUserId ?? null,
          sortOrder: (top._max.sortOrder ?? -1) + 1,
        },
      });
      await this.log(tx, tenant, id, 'approval', { action: 'added' });
      return this.approvalsOf(tx, businessId, id, { tenant, userId });
    });
  }

  /** Approve or return a step: its assignee, or a member with the grid's APPROVE. */
  private async decide(
    tenant: TenantContext,
    userId: string,
    id: string,
    approvalId: string,
    decision:
      | { status: 'APPROVED'; approvedDocumentId?: string | null; note?: string | null }
      | ({ status: 'RETURNED' } & Out<typeof ReturnApprovalBody>),
  ) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const step = await tx.taxReturnApproval.findFirst({
        where: { businessId, id: approvalId, taxReturnId: id },
        select: { status: true, assignedUserId: true },
      });
      if (!step) throw notFound();
      const authority = await this.authority(tx, tenant, userId, id, step.assignedUserId);
      if (!authority) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'This step is for its assigned reviewer, or an Owner or Admin',
        });
      }
      if (step.status !== 'PENDING')
        throw conflict('RETURN_LOCKED', 'This step is decided already');
      // TX-F19: returned with the issues the preparer must fix, raised now or already open.
      const issueIds: string[] = [];
      if (decision.status === 'RETURNED') {
        if (decision.issueIds?.length) {
          issueIds.push(...(await this.issues.openOf(tx, businessId, id, decision.issueIds)));
        }
        if (decision.issue) {
          issueIds.push(await this.issues.createIn(tx, tenant, userId, id, decision.issue));
        }
      }
      await tx.taxReturnApproval.update({
        where: { id: approvalId },
        data: {
          status: decision.status,
          decidedAt: new Date(),
          decidedByUserId: userId,
          note: decision.note ?? null,
          ...(decision.status === 'APPROVED'
            ? { approvedDocumentId: decision.approvedDocumentId ?? null }
            : {}),
        },
      });
      await this.log(tx, tenant, id, 'approval', {
        approvalId,
        action: decision.status,
        ...(authority === 'override' ? { override: true } : {}),
        ...(issueIds.length ? { issueIds } : {}),
      });
      return this.approvalsOf(tx, businessId, id, { tenant, userId });
    });
  }

  approve(
    tenant: TenantContext,
    userId: string,
    id: string,
    approvalId: string,
    body: Out<typeof ApproveBody>,
  ) {
    return this.decide(tenant, userId, id, approvalId, { status: 'APPROVED', ...body });
  }

  returnStep(
    tenant: TenantContext,
    userId: string,
    id: string,
    approvalId: string,
    body: Out<typeof ReturnApprovalBody>,
  ) {
    return this.decide(tenant, userId, id, approvalId, { status: 'RETURNED', ...body });
  }

  // ---------- Authorizations ----------

  private async authorizationsOf(
    tx: TxClient,
    businessId: string,
    id: string,
  ): Promise<TaxAuthorizationList['items']> {
    const rows = await tx.taxReturnAuthorization.findMany({
      where: { businessId, taxReturnId: id },
      orderBy: [{ kind: 'asc' }, { jurisdiction: 'asc' }],
      include: {
        esignRequest: { select: { status: true } },
        document: { select: { id: true, fileName: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      jurisdiction: r.jurisdiction,
      required: r.required,
      status: r.signedOn ? 'SIGNED' : (r.esignRequest?.status ?? 'NOT_SENT'),
      esignRequestId: r.esignRequestId,
      signedOn: day(r.signedOn),
      document: r.document,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  authorizations(tenant: TenantContext, userId: string, id: string) {
    return this.inFirm(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id);
      return this.authorizationsOf(tx, tenant.businessId, id);
    });
  }

  /** The authorizations the return needs; one left out stays, as not required (never deleted). */
  setAuthorizations(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SetAuthorizationsBody>,
  ) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const keyOf = (a: { kind: string; jurisdiction?: string | null }) =>
        `${a.kind}:${a.jurisdiction ?? ''}`;
      const wanted = new Map(body.items.map((a) => [keyOf(a), a]));
      if (wanted.size !== body.items.length) throw invalid('Each authorization once', 'items');
      const have = await tx.taxReturnAuthorization.findMany({
        where: { businessId, taxReturnId: id },
        select: { id: true, kind: true, jurisdiction: true },
      });
      for (const a of have) {
        const w = wanted.get(keyOf(a));
        await tx.taxReturnAuthorization.update({
          where: { id: a.id },
          data: { required: w ? w.required : false },
        });
        wanted.delete(keyOf(a));
      }
      for (const w of wanted.values()) {
        await tx.taxReturnAuthorization.create({
          data: {
            businessId,
            taxReturnId: id,
            kind: w.kind,
            jurisdiction: w.jurisdiction ?? null,
            required: w.required,
          },
        });
      }
      await this.log(tx, tenant, id, 'authorization', { action: 'set', count: body.items.length });
      return this.authorizationsOf(tx, businessId, id);
    });
  }

  private async authorization(
    tx: TxClient,
    businessId: string,
    id: string,
    authorizationId: string,
  ) {
    const a = await tx.taxReturnAuthorization.findFirst({
      where: { businessId, id: authorizationId, taxReturnId: id },
      select: { id: true },
    });
    if (!a) throw notFound();
  }

  linkAuthorization(
    tenant: TenantContext,
    userId: string,
    id: string,
    authorizationId: string,
    body: Out<typeof LinkAuthorizationBody>,
  ) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      const r = await this.reach(tx, tenant, userId, id, true);
      await this.authorization(tx, businessId, id, authorizationId);
      const esign = await tx.esignRequest.findFirst({
        where: { businessId, id: body.esignRequestId },
        select: { id: true, clientId: true },
      });
      if (!esign) throw notFound();
      if (esign.clientId !== r.clientId)
        throw conflict('INVALID_DOCUMENT', "This request is not this client's");
      await tx.taxReturnAuthorization.update({
        where: { id: authorizationId },
        data: { esignRequestId: body.esignRequestId },
      });
      await this.log(tx, tenant, id, 'authorization', { authorizationId, action: 'linked' });
      return this.authorizationsOf(tx, businessId, id);
    });
  }

  wetSignature(
    tenant: TenantContext,
    userId: string,
    id: string,
    authorizationId: string,
    body: Out<typeof WetSignatureBody>,
  ) {
    const businessId = tenant.businessId;
    if (body.signedOn > new Date().toISOString().slice(0, 10))
      throw invalid('Not in the future', 'signedOn');
    return this.write(tenant, async (tx) => {
      const r = await this.reach(tx, tenant, userId, id, true);
      await this.authorization(tx, businessId, id, authorizationId);
      const doc = await tx.document.findFirst({
        where: { businessId, id: body.documentId },
        select: { clientId: true },
      });
      if (!doc) throw notFound();
      if (doc.clientId !== r.clientId)
        throw conflict('INVALID_DOCUMENT', "This file is not this client's");
      await tx.taxReturnAuthorization.update({
        where: { id: authorizationId },
        data: { signedOn: toDay(body.signedOn), documentId: body.documentId },
      });
      await this.log(tx, tenant, id, 'authorization', {
        authorizationId,
        action: 'signed_on_paper',
      });
      return this.authorizationsOf(tx, businessId, id);
    });
  }

  // ---------- Documents ----------

  private async documentsOf(
    tx: TxClient,
    businessId: string,
    id: string,
  ): Promise<TaxReturnDocumentList> {
    const rows = await tx.taxReturnDocument.findMany({
      where: { businessId, taxReturnId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        document: { select: { id: true, fileName: true, scanStatus: true, direction: true } },
      },
    });
    const names = await memberNames(
      tx,
      businessId,
      rows.map((r) => r.createdByUserId),
    );
    // R09: what the client uploaded for this return and nobody linked yet.
    const uploads = await tx.document.findMany({
      where: {
        businessId,
        ...clientUploadFor(id),
        taxReturnDocuments: { none: { taxReturnId: id } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, fileName: true, scanStatus: true, createdAt: true },
    });
    const items = rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      jurisdiction: r.jurisdiction,
      document: {
        id: r.document.id,
        fileName: r.document.fileName,
        scanStatus: r.document.scanStatus,
        internal: r.document.direction === 'INTERNAL',
      },
      addedBy: memberRef(names, r.createdByUserId),
      createdAt: r.createdAt.toISOString(),
    }));
    return {
      items,
      clientUploads: uploads.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
    };
  }

  /**
   * F18: a 5-minute link to a document linked to this return, for anyone who reaches the return
   * (its preparer or reviewer too, without the client), or (R09) to one the client uploaded for
   * it: 404 for any other document, then
   * 409 SCAN_PENDING or FILE_BLOCKED. Audited as every download link is.
   */
  async documentDownload(
    tenant: TenantContext,
    userId: string,
    id: string,
    documentId: string,
  ): Promise<DownloadLink> {
    const doc = await this.inFirm(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id);
      const link = await tx.taxReturnDocument.findFirst({
        where: { businessId: tenant.businessId, taxReturnId: id, documentId },
        select: { document: { select: documentSelect } },
      });
      if (link) return link.document;
      const upload = await tx.document.findFirst({
        where: { businessId: tenant.businessId, id: documentId, ...clientUploadFor(id) },
        select: documentSelect,
      });
      if (!upload) throw notFound();
      return upload;
    });
    return this.uploads.downloadLink(doc);
  }

  documents(tenant: TenantContext, userId: string, id: string) {
    return this.inFirm(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id);
      return this.documentsOf(tx, tenant.businessId, id);
    });
  }

  linkDocument(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof LinkDocumentBody>,
  ) {
    const businessId = tenant.businessId;
    return this.write(tenant, async (tx) => {
      const r = await this.reach(tx, tenant, userId, id, true);
      const doc = await tx.document.findFirst({
        where: { businessId, id: body.documentId },
        select: { clientId: true },
      });
      if (!doc) throw notFound();
      if (doc.clientId !== r.clientId)
        throw conflict('INVALID_DOCUMENT', "This file is not this client's");
      await tx.taxReturnDocument
        .create({
          data: {
            businessId,
            taxReturnId: id,
            documentId: body.documentId,
            kind: body.kind,
            jurisdiction: body.jurisdiction ?? null,
            createdByUserId: userId,
          },
        })
        .catch((e: unknown) => {
          if (isUniqueViolation(e))
            throw conflict('INVALID_DOCUMENT', 'This file is linked to the return already');
          throw e;
        });
      await this.log(tx, tenant, id, 'document', { documentId: body.documentId, kind: body.kind });
      return this.documentsOf(tx, businessId, id);
    });
  }

  async unlinkDocument(
    tenant: TenantContext,
    userId: string,
    id: string,
    documentId: string,
  ): Promise<{ ok: true }> {
    const businessId = tenant.businessId;
    await this.write(tenant, async (tx) => {
      await this.reach(tx, tenant, userId, id, true);
      const link = await tx.taxReturnDocument.findFirst({
        where: { businessId, taxReturnId: id, documentId },
        select: { id: true, kind: true },
      });
      if (!link) throw notFound();
      if (link.kind === 'FILED_RETURN' || link.kind === 'ACKNOWLEDGMENT') {
        throw conflict('DOCUMENT_LOCKED', 'The filed return and acknowledgment stay linked');
      }
      await tx.taxReturnDocument.delete({ where: { id: link.id } });
      await this.log(tx, tenant, id, 'document', { documentId, action: 'unlinked' });
    });
    return { ok: true };
  }

  // ---------- Reports ----------

  async efileReport(
    tenant: TenantContext,
    userId: string,
    q: Out<typeof EfileQ>,
  ): Promise<EfileReport> {
    const businessId = tenant.businessId;
    return this.inFirm(tenant, async (tx) => {
      const reach = returnReach(tenant, userId);
      const latest = await tx.taxReturn.findFirst({
        where: { AND: [{ businessId, archivedAt: null }, reach] },
        orderBy: { taxYear: 'desc' },
        select: { taxYear: true },
      });
      const taxYear = q.taxYear ?? latest?.taxYear ?? new Date().getUTCFullYear() - 1;
      const filings = await tx.taxReturnFiling.findMany({
        where: { businessId, taxReturn: { AND: [{ taxYear, archivedAt: null }, reach] } },
        select: {
          jurisdiction: true,
          status: true,
          taxReturnId: true,
          taxReturn: { select: { client: { select: { displayName: true } } } },
          attempts: {
            where: { ackStatus: 'REJECTED' },
            orderBy: { acknowledgedAt: 'desc' },
            take: 1,
            select: { rejectCode: true, acknowledgedAt: true },
          },
        },
      });
      const by = new Map<string, EfileReport['byJurisdiction'][number]>();
      for (const f of filings) {
        const row = by.get(f.jurisdiction) ?? {
          jurisdiction: f.jurisdiction,
          notFiled: 0,
          transmitted: 0,
          accepted: 0,
          rejected: 0,
          paperFiled: 0,
        };
        const key = {
          NOT_FILED: 'notFiled',
          TRANSMITTED: 'transmitted',
          ACCEPTED: 'accepted',
          REJECTED: 'rejected',
          PAPER_FILED: 'paperFiled',
        } as const;
        row[key[f.status]]++;
        by.set(f.jurisdiction, row);
      }
      const rejections = filings
        .filter((f) => f.status === 'REJECTED' && f.attempts[0]?.acknowledgedAt)
        .map((f) => ({
          taxReturnId: f.taxReturnId,
          clientName: f.taxReturn.client.displayName,
          jurisdiction: f.jurisdiction,
          rejectCode: f.attempts[0]!.rejectCode,
          acknowledgedAt: f.attempts[0]!.acknowledgedAt!.toISOString(),
        }))
        .sort((a, b) => b.acknowledgedAt.localeCompare(a.acknowledgedAt))
        .slice(0, 200);
      const order = (j: string) => (j === 'US' ? '' : j);
      return {
        taxYear,
        byJurisdiction: [...by.values()].sort((a, b) =>
          order(a.jurisdiction).localeCompare(order(b.jurisdiction)),
        ),
        rejections,
      };
    });
  }

  /** TX-F27: the year's paper filings, record by record, newest mailed first; audited. */
  async mailingReport(
    tenant: TenantContext,
    userId: string,
    q: Out<typeof EfileQ>,
  ): Promise<MailingReport> {
    const businessId = tenant.businessId;
    return this.inFirm(tenant, async (tx) => {
      const reach = returnReach(tenant, userId);
      const latest = await tx.taxReturn.findFirst({
        where: { AND: [{ businessId, archivedAt: null }, reach] },
        orderBy: { taxYear: 'desc' },
        select: { taxYear: true },
      });
      const taxYear = q.taxYear ?? latest?.taxYear ?? new Date().getUTCFullYear() - 1;
      const filings = await tx.taxReturnFiling.findMany({
        where: {
          businessId,
          filingMethod: 'PAPER',
          taxReturn: { AND: [{ taxYear, archivedAt: null }, reach] },
        },
        orderBy: [{ paperFiledOn: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        take: 1000,
        select: {
          taxReturnId: true,
          jurisdiction: true,
          status: true,
          paperFiledOn: true,
          mailTrackingNumber: true,
          taxReturn: {
            select: { filingType: true, client: { select: { displayName: true } } },
          },
        },
      });
      await this.audit.logIn(
        tx,
        'tax_returns.mailing_report_viewed',
        { type: 'tax_return' },
        { taxYear, rows: filings.length },
        { businessId },
      );
      return {
        taxYear,
        rows: filings.map((f) => ({
          taxReturnId: f.taxReturnId,
          clientName: f.taxReturn.client.displayName,
          filingType: f.taxReturn.filingType,
          jurisdiction: f.jurisdiction,
          status: f.status,
          paperFiledOn: f.paperFiledOn ? f.paperFiledOn.toISOString().slice(0, 10) : null,
          mailTrackingNumber: f.mailTrackingNumber,
        })),
      };
    });
  }

  /** Print/Export List (EXPORT): the filtered list as CSV, SSN/EIN as their last four only. */
  async exportList(
    tenant: TenantContext,
    userId: string,
    q: Out<typeof ReturnsQ>,
  ): Promise<TaxReturnExportLink> {
    if (
      tenant.role === 'STAFF' &&
      !(await this.grants.canTenant(tenant, 'TAX_RETURNS', 'EXPORT'))
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have access to this action',
      });
    }
    const rows: string[][] = [];
    for (let page = 1; page <= 50; page++) {
      const part = await this.returns.list(tenant, userId, { ...q, page, pageSize: 100 });
      for (const r of part.items) {
        rows.push([
          r.client.name,
          r.client.maskedId ?? '',
          String(r.taxYear),
          r.formType ?? '',
          r.quarter ? `Q${String(r.quarter)}` : '',
          r.workflowStatus,
          r.preparer?.name ?? '',
          r.reviewer?.name ?? '',
          r.dueOn ?? '',
          r.updatedAt.slice(0, 10),
        ]);
      }
      if (page * 100 >= part.total) break;
    }
    const cell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
    const quote = (v: string) => `"${cell(v).replace(/"/g, '""')}"`;
    const head = [
      'Client',
      'SSN/EIN',
      'Tax year',
      'Form',
      'Quarter',
      'Status',
      'Preparer',
      'Reviewer',
      'Due',
      'Updated',
    ];
    const BOM = '\uFEFF';
    const csv = `${BOM}${[head, ...rows].map((r) => r.map(quote).join(',')).join('\r\n')}\r\n`;
    const key = `tenant/${tenant.businessId}/reports/tax-returns-${randomUUID()}.csv`;
    const fileName = `tax-returns-${new Date().toISOString().slice(0, 10)}.csv`;
    let url: string;
    try {
      await this.files.put(key, Buffer.from(csv, 'utf8'), 'text/csv; charset=utf-8');
      url = await this.files.presignDownload({ key, fileName, contentType: 'text/csv' });
    } catch {
      throw new ServiceUnavailableException({
        code: 'FILE_STORE_UNAVAILABLE',
        message: 'The file could not be saved. Try again shortly.',
      });
    }
    await this.audit.log('tax_returns.exported', { type: 'tax_return' }, { rows: rows.length });
    return {
      url,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      fileName,
      rowCount: rows.length,
    };
  }
}
