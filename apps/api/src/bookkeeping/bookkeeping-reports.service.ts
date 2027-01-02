import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  AddBookkeepingReportRequest,
  BookkeepingReportPage,
  BookkeepingReportRow,
  BookkeepingReportsQuery,
  DeliverBookkeepingReportRequest,
  SetBookkeepingReviewRequest,
  BookkeepingReviewerList,
  UpdateBookkeepingReportRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { isUniqueViolation, memberNames } from '../workspaces/common.js';
import {
  addActivity,
  type BookkeepingActor,
  findProfile,
  firmToday,
  lockProfile,
  lockProfileOf,
  openReconciliations,
  reachEngagement,
  reportMemberIds,
  reportSelect,
  skipTake,
  toReport,
  withSentBack,
  SENT_BACK_SUMMARY,
} from './bookkeeping.mappers.js';
import {
  addDays,
  csvRow,
  errors,
  inFirm,
  mapBookkeepingDbError,
  REPORT_NAMES,
  toDay,
} from './bookkeeping.shared.js';
import { BookkeepingStatusService, readSettings } from './bookkeeping-status.service.js';
import {
  checkReviewer,
  checkSubmit,
  chooseRouting,
  reviewersOf,
  routingOnCreate,
} from './review-routing.js';

type ReportsQuery = z.output<typeof BookkeepingReportsQuery>;

const EXPORT_LIMIT = 5_000;

/**
 * The preparation, review and delivery of each client's bookkeeping reports. This module holds
 * the work around a report (due date, who prepared, reviewed and delivered it, and when); the
 * report the client reads is the shared module's published engagement report, linked on delivery.
 * Delivered reports are frozen (the database refuses any change).
 */
@Injectable()
export class BookkeepingReportsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly status: BookkeepingStatusService,
  ) {}

  private where(
    businessId: string,
    actor: BookkeepingActor,
    q: ReportsQuery,
    today: string,
    upcomingDays: number,
    engagementId?: string,
  ): Prisma.BookkeepingReportWhereInput {
    const and: Prisma.BookkeepingReportWhereInput[] = [
      { businessId },
      {
        engagement: {
          AND: [reachEngagement(actor), { bookkeepingProfile: { is: { archivedAt: null } } }],
        },
      },
    ];
    if (engagementId) and.push({ engagementId });
    if (q.status) and.push({ status: q.status });
    if (q.reportType) and.push({ reportType: q.reportType });
    if (q.bookkeepingClientId) {
      and.push({ engagement: { bookkeepingProfile: { is: { id: q.bookkeepingClientId } } } });
    }
    if (q.periodId) and.push({ periodId: q.periodId });
    if (q.dueFrom) and.push({ dueOn: { gte: toDay(q.dueFrom) } });
    if (q.dueTo) and.push({ dueOn: { lte: toDay(q.dueTo) } });
    if (q.upcoming === 'true') {
      and.push({
        status: { not: 'DELIVERED' },
        dueOn: { gte: toDay(today), lte: addDays(toDay(today), upcomingDays) },
      });
    }
    if (q.overdue === 'true')
      and.push({ status: { not: 'DELIVERED' }, dueOn: { lt: toDay(today) } });
    if (q.search) {
      and.push({
        OR: [
          { customName: { contains: q.search, mode: 'insensitive' } },
          { periodLabel: { contains: q.search, mode: 'insensitive' } },
          { engagement: { client: { displayName: { contains: q.search, mode: 'insensitive' } } } },
        ],
      });
    }
    return { AND: and };
  }

  private async page(
    businessId: string,
    actor: BookkeepingActor,
    q: ReportsQuery,
    clientId?: string,
  ): Promise<BookkeepingReportPage> {
    const { rows, total, names, today } = await inFirm(this.database, businessId, async (tx) => {
      const today = await firmToday(tx, businessId);
      const settings = await readSettings(tx, businessId);
      const engagementId = clientId
        ? (await findProfile(tx, businessId, actor, clientId)).engagementId
        : undefined;
      const where = this.where(
        businessId,
        actor,
        q,
        today,
        settings.upcomingReportDays,
        engagementId,
      );
      const [found, total] = await Promise.all([
        tx.bookkeepingReport.findMany({
          where,
          select: reportSelect,
          orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
          ...skipTake(q),
        }),
        tx.bookkeepingReport.count({ where }),
      ]);
      const rows = await withSentBack(tx, businessId, found);
      const names = await memberNames(tx, businessId, reportMemberIds(rows));
      return { rows, total, names, today };
    });
    await this.audit.log(
      'bookkeeping.reports.listed',
      {
        type: clientId ? 'bookkeeping_client' : 'bookkeeping',
        ...(clientId ? { id: clientId } : {}),
      },
      { count: rows.length },
    );
    return {
      items: rows.map((r) => toReport(r, names, today)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  list(businessId: string, actor: BookkeepingActor, q: ReportsQuery) {
    return this.page(businessId, actor, q);
  }

  listForClient(businessId: string, actor: BookkeepingActor, clientId: string, q: ReportsQuery) {
    return this.page(businessId, actor, q, clientId);
  }

  /** The list's filters as a CSV (needs the grid's EXPORT). */
  async exportCsv(businessId: string, actor: BookkeepingActor, q: ReportsQuery): Promise<string> {
    const { rows, names, today } = await inFirm(this.database, businessId, async (tx) => {
      const today = await firmToday(tx, businessId);
      const settings = await readSettings(tx, businessId);
      const rows = await tx.bookkeepingReport.findMany({
        where: this.where(businessId, actor, q, today, settings.upcomingReportDays),
        select: reportSelect,
        orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        take: EXPORT_LIMIT,
      });
      return { rows, names: await memberNames(tx, businessId, reportMemberIds(rows)), today };
    });
    const lines = [
      csvRow(['Client', 'Report', 'Period', 'Basis', 'Due', 'Status', 'Overdue', 'Delivered']),
    ];
    for (const r of rows) {
      const row = toReport(r, names, today);
      lines.push(
        csvRow([
          row.client.displayName,
          row.name,
          row.periodLabel,
          row.basis,
          row.dueOn,
          row.status,
          row.overdue ? 'Yes' : 'No',
          row.deliveredAt,
        ]),
      );
    }
    await this.audit.log(
      'bookkeeping.reports.exported',
      { type: 'bookkeeping' },
      { count: rows.length },
    );
    return `${lines.join('\r\n')}\r\n`;
  }

  private async find(tx: TxClient, businessId: string, actor: BookkeepingActor, id: string) {
    const row = await tx.bookkeepingReport.findFirst({
      where: { businessId, id, engagement: reachEngagement(actor) },
      select: reportSelect,
    });
    if (!row) throw errors.notFound();
    return row;
  }

  private async view(tx: TxClient, businessId: string, id: string): Promise<BookkeepingReportRow> {
    const found = await tx.bookkeepingReport.findFirstOrThrow({
      where: { businessId, id },
      select: reportSelect,
    });
    const [row = { ...found, sent: null }] = await withSentBack(tx, businessId, [found]);
    return toReport(
      row,
      await memberNames(tx, businessId, reportMemberIds([row])),
      await firmToday(tx, businessId),
    );
  }

  async get(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReportRow> {
    const row = await inFirm(this.database, businessId, async (tx) => {
      await this.find(tx, businessId, actor, id);
      return this.view(tx, businessId, id);
    });
    await this.audit.log('bookkeeping.report.viewed', { type: 'bookkeeping_report', id });
    return row;
  }

  async add(
    businessId: string,
    actor: BookkeepingActor,
    clientId: string,
    body: z.output<typeof AddBookkeepingReportRequest>,
  ): Promise<BookkeepingReportRow> {
    return inFirm(this.database, businessId, async (tx) => {
      const p = await lockProfile(tx, businessId, actor, clientId);
      if (body.periodId) {
        const period = await tx.bookkeepingPeriod.findFirst({
          where: { businessId, id: body.periodId, engagementId: p.engagementId },
          select: { id: true },
        });
        if (!period) throw errors.notThisClients('period');
      }
      // Review 3 (Flow-N3): the reviewer chosen at setup, checked as Choose Reviewer checks it
      // (no preparer yet: sending it for review checks that again); else the client's reviewer.
      const routing = body.reviewRouting
        ? await chooseRouting(
            tx,
            businessId,
            actor,
            { reviewRouting: body.reviewRouting, reviewerUserId: body.reviewerUserId ?? null },
            null,
            p.engagementId,
          )
        : routingOnCreate(p.reviewerUserId);
      let created;
      try {
        created = await tx.bookkeepingReport.create({
          data: {
            businessId,
            engagementId: p.engagementId,
            periodId: body.periodId ?? null,
            reportType: body.reportType,
            customName: body.reportType === 'CUSTOM' ? (body.customName ?? null) : null,
            periodLabel: body.periodLabel,
            basis: body.basis ?? null,
            dueOn: body.dueOn ? toDay(body.dueOn) : null,
            // Review 3 (Flow-N3/N4): the reviewer chosen, or the client's (no review without one).
            ...routing,
          },
          select: { id: true },
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw errors.duplicate('This report already exists for the client and period');
        return mapBookkeepingDbError(e);
      }
      await addActivity(
        tx,
        businessId,
        p.engagementId,
        actor.userId,
        'REPORT',
        `${body.customName ?? REPORT_NAMES[body.reportType]} added for ${body.periodLabel}`,
        { reportId: created.id },
      );
      await this.status.refresh(tx, businessId, p.engagementId, actor.userId);
      await this.audit.logIn(
        tx,
        'bookkeeping.report.added',
        { type: 'bookkeeping_report', id: created.id },
        {
          clientId: p.engagement.clientId,
          reportType: body.reportType,
          reviewRouting: routing.reviewRouting,
        },
      );
      return this.view(tx, businessId, created.id);
    });
  }

  /** Runs `change` on the report, locked with its client; the status and next report date follow. */
  private async act(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    action: string,
    change: (
      tx: TxClient,
      r: Awaited<ReturnType<BookkeepingReportsService['find']>>,
      engagementId: string,
    ) => Promise<Prisma.BookkeepingReportUncheckedUpdateInput>,
    summary?: (name: string, periodLabel: string) => string,
  ): Promise<BookkeepingReportRow> {
    return inFirm(this.database, businessId, async (tx) => {
      const found = await this.find(tx, businessId, actor, id);
      const profile = await lockProfileOf(tx, businessId, actor, found.engagementId);
      const r = await this.find(tx, businessId, actor, id);
      if (r.status === 'DELIVERED') throw errors.reportState('A delivered report is frozen');
      const data = await change(tx, r, r.engagementId);
      try {
        await tx.bookkeepingReport.update({ where: { businessId_id: { businessId, id } }, data });
      } catch (e) {
        if (isUniqueViolation(e))
          throw errors.duplicate('That client report is already linked to another report');
        return mapBookkeepingDbError(e);
      }
      if (summary) {
        await addActivity(
          tx,
          businessId,
          profile.engagementId,
          actor.userId,
          'REPORT',
          summary(r.customName ?? REPORT_NAMES[r.reportType], r.periodLabel),
          { reportId: id },
        );
      }
      await this.status.followChange(tx, businessId, actor.userId, profile);
      await this.audit.logIn(
        tx,
        `bookkeeping.report.${action}`,
        { type: 'bookkeeping_report', id },
        { clientId: profile.engagement.clientId },
      );
      // Review 3 (Flow-N4): sent with no review step, it is approved too, so audit that as well.
      if (action !== 'approved' && data.status === 'APPROVED') {
        await this.audit.logIn(
          tx,
          'bookkeeping.report.approved',
          { type: 'bookkeeping_report', id },
          { clientId: profile.engagement.clientId, reviewRouting: 'NONE' },
        );
      }
      return this.view(tx, businessId, id);
    });
  }

  update(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof UpdateBookkeepingReportRequest>,
  ) {
    return this.act(businessId, actor, id, 'updated', async () => {
      const data: Prisma.BookkeepingReportUncheckedUpdateInput = {};
      if (body.dueOn !== undefined) data.dueOn = body.dueOn ? toDay(body.dueOn) : null;
      if (body.basis !== undefined) data.basis = body.basis;
      if (body.preparerNote !== undefined) data.preparerNote = body.preparerNote;
      return data;
    });
  }

  start(businessId: string, actor: BookkeepingActor, id: string) {
    return this.act(
      businessId,
      actor,
      id,
      'started',
      async (_tx, r) => {
        if (r.status !== 'NOT_STARTED') throw errors.reportState('The report is already under way');
        return { status: 'IN_PROGRESS', generatedAt: new Date(), generatedByUserId: actor.userId };
      },
      (n, l) => `${n} for ${l} started`,
    );
  }

  submitForReview(businessId: string, actor: BookkeepingActor, id: string) {
    return this.act(
      businessId,
      actor,
      id,
      'submitted',
      async (tx, r, engagementId) => {
        if (r.status !== 'IN_PROGRESS')
          throw errors.reportState('Only a report in progress can be sent for review');
        // Review 3 (Flow-N4): the preparer is whoever started it (else the sender); with self-review
        // or no review, both must be an Owner or Admin.
        await checkSubmit(
          tx,
          businessId,
          r,
          engagementId,
          r.generatedByUserId ?? actor.userId,
          actor.userId,
        );
        if (r.reviewRouting !== 'NONE') return { status: 'IN_REVIEW' };
        // No review step: sent for review is approved, with the same gate as an approval.
        await this.gate(tx, businessId, r.periodId, false);
        await tx.bookkeepingReport.update({
          where: { businessId_id: { businessId, id } },
          data: { status: 'IN_REVIEW' },
        });
        return { status: 'APPROVED', reviewedAt: new Date(), reviewedByUserId: actor.userId };
      },
      (n, l) => `${n} for ${l} sent for review`,
    );
  }

  /**
   * Review 3 (Flow-N4): the members Choose Reviewer offers (names only, no client data). For one
   * bookkeeping client, only those who can open its work (404 for a client of no profile here).
   */
  async reviewers(businessId: string, clientId?: string): Promise<BookkeepingReviewerList> {
    const items = await inFirm(this.database, businessId, async (tx) => {
      if (!clientId) return reviewersOf(tx, businessId);
      const profile = await tx.bookkeepingProfile.findFirst({
        where: { businessId, id: clientId },
        select: { engagement: { select: { client: { select: { assignedUserId: true } } } } },
      });
      if (!profile) throw errors.notFound();
      return reviewersOf(tx, businessId, profile.engagement.client.assignedUserId);
    });
    return { items };
  }

  /** Review 3 (Flow-N4): who reviews it, chosen before it goes for review. */
  setReview(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof SetBookkeepingReviewRequest>,
  ) {
    return this.act(
      businessId,
      actor,
      id,
      'review_routed',
      async (tx, r, engagementId) => {
        if (r.status !== 'NOT_STARTED' && r.status !== 'IN_PROGRESS')
          throw errors.reportState('The reviewer is chosen before the report goes for review');
        return chooseRouting(tx, businessId, actor, body, r.generatedByUserId, engagementId);
      },
      (n, l) =>
        body.reviewRouting === 'NONE'
          ? `${n} for ${l} set to go without review`
          : body.reviewRouting === 'SELF'
            ? `${n} for ${l} set for self-review`
            : `${n} for ${l} reviewer chosen`,
    );
  }

  sendBack(businessId: string, actor: BookkeepingActor, id: string, note: string) {
    return this.act(
      businessId,
      actor,
      id,
      'sent_back',
      async (_tx, r) => {
        checkReviewer(actor, r);
        if (r.status !== 'IN_REVIEW' && r.status !== 'APPROVED') {
          throw errors.reportState('Only a report in review or approved can be sent back');
        }
        // Flow-N4: the reviewer's reason; the preparer's note stays as it is. Who and when come
        // from the activity this writes (the database clears the review columns here).
        return { status: 'IN_PROGRESS', reviewNote: note };
      },
      (n, l) => `${n} for ${l}${SENT_BACK_SUMMARY}`,
    );
  }

  /**
   * BK-RPT: approving or completing a period's report never skips its reconciliation (409
   * RECON_OPEN while any of the period's reconciliations is not approved); delivering it never
   * skips the close's approval either (409 PERIOD_STATE before the period is approved).
   */
  private async gate(
    tx: TxClient,
    businessId: string,
    periodId: string | null,
    close: boolean,
  ): Promise<void> {
    if (!periodId) return;
    const open = await openReconciliations(tx, businessId, periodId);
    if (open > 0) throw errors.reconOpen(open);
    if (!close) return;
    const period = await tx.bookkeepingPeriod.findFirst({
      where: { businessId, id: periodId },
      select: { status: true },
    });
    if (period && period.status !== 'APPROVED' && period.status !== 'CLOSED')
      throw errors.periodState("Approve the period's close before delivering its report");
  }

  approve(businessId: string, actor: BookkeepingActor, id: string) {
    return this.act(
      businessId,
      actor,
      id,
      'approved',
      async (tx, r) => {
        checkReviewer(actor, r);
        if (r.status !== 'IN_REVIEW')
          throw errors.reportState('The report is not waiting for review');
        await this.gate(tx, businessId, r.periodId, false);
        return { status: 'APPROVED', reviewedAt: new Date(), reviewedByUserId: actor.userId };
      },
      (n, l) => `${n} for ${l} approved`,
    );
  }

  /** Mark Report Complete: the approved report is delivered, linked to the client's published report. */
  deliver(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof DeliverBookkeepingReportRequest>,
  ) {
    return this.act(
      businessId,
      actor,
      id,
      'delivered',
      async (tx, r, engagementId) => {
        if (r.status !== 'APPROVED')
          throw errors.reportState('Only an approved report can be delivered');
        await this.gate(tx, businessId, r.periodId, true);
        const published = await tx.engagementReport.findFirst({
          where: { businessId, id: body.engagementReportId, engagementId },
          select: { status: true },
        });
        if (!published) throw errors.notThisClients('report');
        if (published.status !== 'PUBLISHED') throw errors.reportNotPublished();
        // The client gets the latest generated version: it is recorded as sent (the database
        // stamps when, and a sent version stays sent).
        const latest = await tx.bookkeepingReportVersion.findFirst({
          where: { businessId, reportId: id },
          orderBy: { version: 'desc' },
          select: { id: true, deliveryStatus: true },
        });
        if (latest && latest.deliveryStatus !== 'SENT') {
          await tx.bookkeepingReportVersion.update({
            where: { id: latest.id },
            data: { deliveryStatus: 'SENT', sentByUserId: actor.userId, deliveryError: null },
          });
        }
        return {
          status: 'DELIVERED',
          deliveredAt: new Date(),
          deliveredByUserId: actor.userId,
          engagementReportId: body.engagementReportId,
        };
      },
      (n, l) => `${n} for ${l} delivered`,
    );
  }
}
