import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  BookkeepingPeriod,
  BookkeepingPeriodList,
  BookkeepingPeriodsQuery,
  BookkeepingReconciliation,
  BookkeepingReconciliationItems,
  BookkeepingReconciliationList,
  ClearBookkeepingReconciliationItemsRequest,
  CreateBookkeepingPeriodRequest,
  CreateBookkeepingReconciliationRequest,
  UpdateBookkeepingCloseItemRequest,
  UpdateBookkeepingPeriodRequest,
  UpdateBookkeepingReconciliationRequest,
  SetBookkeepingReviewRequest,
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
  iso,
  lockProfile,
  lockProfileOf,
  memberRefOf,
  openReconciliations,
  periodSelect,
  isManager,
  reachEngagement,
  reconSelect,
  reportMemberIds,
  reportSelect,
  skipTake,
  toClientRef,
  toPeriodSummary,
  toReconciliation,
  toReport,
  SENT_BACK_SUMMARY,
  withSentBack,
  clientRefSelect,
} from './bookkeeping.mappers.js';
import {
  dueAfter,
  errors,
  inFirm,
  isoDay,
  mapBookkeepingDbError,
  periodLabel,
  toDay,
} from './bookkeeping.shared.js';
import {
  effectOf,
  exceptionOf,
  hasLedger,
  type LedgerFigures,
  ledgerFigures,
  reconScope,
} from './bookkeeping-reconciliation-ledger.js';
import {
  BookkeepingStatusService,
  closeChecklistOf,
  readSettings,
} from './bookkeeping-status.service.js';
import { checkReviewer, checkSubmit, chooseRouting, routingOnCreate } from './review-routing.js';

const detailSelect = {
  ...periodSelect,
  readyForReviewAt: true,
  readyForReviewBy: true,
  approvedAt: true,
  approvedBy: true,
  closedAt: true,
  closedBy: true,
  reopenedAt: true,
  reopenedBy: true,
  reopenReason: true,
  engagement: {
    select: { client: { select: clientRefSelect }, bookkeepingProfile: { select: { id: true } } },
  },
} satisfies Prisma.BookkeepingPeriodSelect;

type PeriodRow = Prisma.BookkeepingPeriodGetPayload<{ select: typeof detailSelect }>;

/**
 * A client's reporting periods, their close workflow (start, ready for review, approve, close,
 * reopen with a reason) and the bank and credit card reconciliations inside them. The database
 * locks a closed period and everything in it; the services check the same rules first so the
 * answer is a clear 409 and never a database error.
 */
/** The close step that approving the period completes. */
const REVIEWER_APPROVAL = 'reviewer_approval';
/** At most this many lines in a reconciliation's list. */
const ITEMS_LIMIT = 500;

/** With ledger lines, the cleared figures and exceptions are worked out, never typed. */
function typedFiguresRefused(body: {
  clearedBalanceCents?: number | undefined;
  clearedCount?: number | undefined;
  exceptionsCount?: number | undefined;
}) {
  for (const key of ['clearedBalanceCents', 'clearedCount', 'exceptionsCount'] as const) {
    if (body[key] !== undefined) {
      throw errors.invalid(
        key,
        'This account has ledger lines: the figure comes from the lines cleared',
      );
    }
  }
}

@Injectable()
export class BookkeepingPeriodsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly status: BookkeepingStatusService,
  ) {}

  // ---------- Reading ----------

  private async findPeriod(tx: TxClient, businessId: string, actor: BookkeepingActor, id: string) {
    const row = await tx.bookkeepingPeriod.findFirst({
      where: { businessId, id, engagement: reachEngagement(actor) },
      select: detailSelect,
    });
    if (!row) throw errors.notFound();
    return row;
  }

  /**
   * Who sent the period back, and why, when that is how it came to be in progress; null when it
   * was started or reopened. Read from its last step to In Progress: the database clears the
   * review's own time on a send-back.
   */
  private async sentBackOf(tx: TxClient, businessId: string, p: PeriodRow) {
    if (p.status !== 'IN_PROGRESS') return null;
    const last = await tx.bookkeepingActivity.findFirst({
      where: {
        businessId,
        engagementId: p.engagementId,
        kind: 'CLOSE',
        AND: [
          { details: { path: ['periodId'], equals: p.id } },
          { details: { path: ['to'], equals: 'IN_PROGRESS' } },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { summary: true, details: true, actorUserId: true, createdAt: true },
    });
    const reason = (last?.details as { reason?: unknown } | null | undefined)?.reason;
    return last?.summary.endsWith(SENT_BACK_SUMMARY) && typeof reason === 'string'
      ? { by: last.actorUserId, at: last.createdAt, reason }
      : null;
  }

  private async detail(tx: TxClient, businessId: string, p: PeriodRow): Promise<BookkeepingPeriod> {
    const today = await firmToday(tx, businessId);
    const [items, recons, accounts, found] = await Promise.all([
      tx.bookkeepingCloseItem.findMany({
        where: { businessId, periodId: p.id },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      }),
      tx.bookkeepingReconciliation.findMany({
        where: { businessId, periodId: p.id },
        select: reconSelect,
        orderBy: [{ account: { name: 'asc' } }, { id: 'asc' }],
      }),
      tx.bookkeepingAccount.findMany({
        where: { businessId, engagementId: p.engagementId, reconcile: true, archivedAt: null },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      tx.bookkeepingReport.findMany({
        where: { businessId, periodId: p.id },
        select: reportSelect,
        orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      }),
    ]);
    const reports = await withSentBack(tx, businessId, found);
    const back = await this.sentBackOf(tx, businessId, p);
    const names = await memberNames(tx, businessId, [
      back?.by ?? null,
      p.readyForReviewBy,
      p.approvedBy,
      p.closedBy,
      p.reopenedBy,
      ...items.map((i) => i.completedByUserId),
      ...recons.map((r) => r.approvedBy),
      ...recons.map((r) => r.discrepancyNoteBy),
      ...recons.map((r) => r.reviewerUserId),
      ...reportMemberIds(reports),
    ]);
    const reconciled = new Set(recons.map((r) => r.account.id));
    return {
      ...toPeriodSummary(p, today),
      bookkeepingClientId: p.engagement.bookkeepingProfile?.id as string,
      client: toClientRef(p.engagement.client),
      readyForReviewAt: iso(p.readyForReviewAt),
      readyForReviewBy: memberRefOf(names, p.readyForReviewBy),
      approvedAt: iso(p.approvedAt),
      approvedBy: memberRefOf(names, p.approvedBy),
      closedAt: iso(p.closedAt),
      closedBy: memberRefOf(names, p.closedBy),
      reopenedAt: iso(p.reopenedAt),
      reopenedBy: memberRefOf(names, p.reopenedBy),
      reopenReason: p.reopenReason,
      sentBack: back
        ? { by: memberRefOf(names, back.by), at: back.at.toISOString(), reason: back.reason }
        : null,
      closeItems: items.map((i) => ({
        id: i.id,
        itemKey: i.itemKey,
        label: i.label,
        required: i.required,
        position: i.position,
        completed: i.completedAt !== null,
        completedAt: iso(i.completedAt),
        completedBy: memberRefOf(names, i.completedByUserId),
        note: i.note,
      })),
      reconciliations: recons.map((r) => toReconciliation(r, names)),
      accountsWithoutReconciliation: accounts.filter((a) => !reconciled.has(a.id)),
      reports: reports.map((r) => toReport(r, names, today)),
    };
  }

  async list(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    q: z.output<typeof BookkeepingPeriodsQuery>,
  ): Promise<BookkeepingPeriodList> {
    const { rows, total, today } = await inFirm(this.database, businessId, async (tx) => {
      const today = await firmToday(tx, businessId);
      const p = await findProfile(tx, businessId, actor, id);
      const where: Prisma.BookkeepingPeriodWhereInput = {
        businessId,
        engagementId: p.engagementId,
        ...(q.status ? { status: q.status } : {}),
        ...(q.year
          ? { periodStart: { gte: toDay(`${q.year}-01-01`), lte: toDay(`${q.year}-12-31`) } }
          : {}),
      };
      const [rows, total] = await Promise.all([
        tx.bookkeepingPeriod.findMany({
          where,
          select: periodSelect,
          orderBy: [{ periodStart: 'desc' }, { id: 'asc' }],
          ...skipTake(q),
        }),
        tx.bookkeepingPeriod.count({ where }),
      ]);
      return { rows, total, today };
    });
    await this.audit.log(
      'bookkeeping.periods.listed',
      { type: 'bookkeeping_client', id },
      { count: rows.length },
    );
    return {
      items: rows.map((r) => toPeriodSummary(r, today)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async get(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    log = true,
  ): Promise<BookkeepingPeriod> {
    const result = await inFirm(this.database, businessId, async (tx) => {
      const p = await this.findPeriod(tx, businessId, actor, id);
      return this.detail(tx, businessId, p);
    });
    if (log) await this.audit.log('bookkeeping.period.viewed', { type: 'bookkeeping_period', id });
    return result;
  }

  // ---------- Periods ----------

  async create(
    businessId: string,
    actor: BookkeepingActor,
    clientId: string,
    body: z.output<typeof CreateBookkeepingPeriodRequest>,
  ): Promise<BookkeepingPeriod> {
    const id = await inFirm(this.database, businessId, async (tx) => {
      const p = await lockProfile(tx, businessId, actor, clientId);
      const settings = await readSettings(tx, businessId);
      const label = body.label ?? periodLabel(body.kind, body.periodStart, body.periodEnd);
      if (!label) {
        throw errors.invalid(
          'label',
          `The dates are not a whole ${body.kind.toLowerCase()}: name the period`,
        );
      }
      const closeBy =
        body.closeByOn !== undefined
          ? body.closeByOn
          : dueAfter(body.periodEnd, p.closeTargetDay ?? settings.closeTargetDay);
      let created;
      try {
        created = await tx.bookkeepingPeriod.create({
          data: {
            businessId,
            engagementId: p.engagementId,
            kind: body.kind,
            periodStart: toDay(body.periodStart),
            periodEnd: toDay(body.periodEnd),
            label,
            closeByOn: closeBy ? toDay(closeBy) : null,
          },
          select: { id: true },
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw errors.duplicate('This period already exists for the client');
        return mapBookkeepingDbError(e);
      }
      const steps = closeChecklistOf(settings);
      await tx.bookkeepingCloseItem.createMany({
        data: steps.map((s, position) => ({
          businessId,
          periodId: created.id,
          itemKey: s.key,
          label: s.label,
          required: s.required,
          position,
        })),
      });
      await addActivity(
        tx,
        businessId,
        p.engagementId,
        actor.userId,
        'CLOSE',
        `Period ${label} added`,
        {
          periodId: created.id,
        },
      );
      await this.status.refresh(tx, businessId, p.engagementId, actor.userId, settings);
      await this.audit.logIn(
        tx,
        'bookkeeping.period.created',
        { type: 'bookkeeping_period', id: created.id },
        { clientId: p.engagement.clientId },
      );
      return created.id;
    });
    return this.get(businessId, actor, id, false);
  }

  /** Runs `change` on the period, locked with its client; the status and next report date follow. */
  private async act(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    action: string,
    change: (
      tx: TxClient,
      p: PeriodRow,
      profile: Awaited<ReturnType<typeof lockProfileOf>>,
    ) => Promise<void>,
  ): Promise<BookkeepingPeriod> {
    await inFirm(this.database, businessId, async (tx) => {
      const found = await this.findPeriod(tx, businessId, actor, id);
      const profile = await lockProfileOf(tx, businessId, actor, found.engagementId);
      // Read again under the lock: a change that committed first wins.
      const p = await this.findPeriod(tx, businessId, actor, id);
      try {
        await change(tx, p, profile);
      } catch (e) {
        return mapBookkeepingDbError(e);
      }
      await this.status.followChange(tx, businessId, actor.userId, profile);
      await this.audit.logIn(
        tx,
        `bookkeeping.period.${action}`,
        { type: 'bookkeeping_period', id },
        { clientId: profile.engagement.clientId },
      );
    });
    return this.get(businessId, actor, id, false);
  }

  async update(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof UpdateBookkeepingPeriodRequest>,
  ): Promise<BookkeepingPeriod> {
    return this.act(businessId, actor, id, 'updated', async (tx, p, profile) => {
      if (p.status === 'CLOSED') throw errors.periodLocked();
      const figures =
        body.incomeCents !== undefined ||
        body.expensesCents !== undefined ||
        body.uncategorizedCount !== undefined;
      if (figures && p.status === 'APPROVED') {
        throw errors.periodState('The period is approved: reopen it to change its figures');
      }
      const data: Prisma.BookkeepingPeriodUncheckedUpdateInput = {};
      if (body.closeByOn !== undefined)
        data.closeByOn = body.closeByOn ? toDay(body.closeByOn) : null;
      if (body.incomeCents !== undefined || body.expensesCents !== undefined) {
        const income = body.incomeCents !== undefined ? body.incomeCents : p.incomeCents;
        const expenses = body.expensesCents !== undefined ? body.expensesCents : p.expensesCents;
        if ((income === null) !== (expenses === null)) {
          throw errors.invalid('expensesCents', 'Income and expenses are entered together');
        }
        data.incomeCents = income;
        data.expensesCents = expenses;
        data.figuresSource = income === null ? null : 'MANUAL';
        data.figuresAsOf = income === null ? null : new Date();
      }
      if (body.uncategorizedCount !== undefined) data.uncategorizedCount = body.uncategorizedCount;
      await tx.bookkeepingPeriod.update({
        where: { businessId_id: { businessId, id: p.id } },
        data,
      });
      await addActivity(
        tx,
        businessId,
        profile.engagementId,
        actor.userId,
        'CLOSE',
        `Period ${p.label} updated`,
        {
          periodId: p.id,
        },
      );
    });
  }

  /** 409 RECON_OPEN until each of the period's reconciled accounts has an approved reconciliation. */
  private async requireReconciled(
    tx: TxClient,
    businessId: string,
    engagementId: string,
    periodId: string,
  ): Promise<void> {
    const open = await openReconciliations(tx, businessId, periodId);
    const missing = await tx.bookkeepingAccount.count({
      where: {
        businessId,
        engagementId,
        reconcile: true,
        archivedAt: null,
        bookkeepingReconciliations: { none: { periodId } },
      },
    });
    if (open + missing > 0) throw errors.reconOpen(open + missing);
  }

  private transition(
    id: string,
    from: readonly string[],
    to: 'IN_PROGRESS' | 'READY_FOR_REVIEW' | 'APPROVED' | 'CLOSED',
    extra: (actor: BookkeepingActor) => Prisma.BookkeepingPeriodUncheckedUpdateInput,
    summary: (label: string) => string,
    details: Prisma.InputJsonObject = {},
  ) {
    return (businessId: string, actor: BookkeepingActor, action: string) =>
      this.act(businessId, actor, id, action, async (tx, p, profile) => {
        if (!from.includes(p.status)) {
          throw p.status === 'CLOSED'
            ? errors.periodLocked()
            : errors.periodState(
                `A ${p.status.toLowerCase().replace(/_/g, ' ')} period cannot do this`,
              );
        }
        if (to === 'APPROVED' || to === 'CLOSED')
          await this.requireReconciled(tx, businessId, profile.engagementId, p.id);
        await tx.bookkeepingPeriod.update({
          where: { businessId_id: { businessId, id: p.id } },
          data: { status: to, ...extra(actor) },
        });
        // Approving completes the Reviewer approval step; back in progress, it is open again.
        if (to === 'APPROVED' || to === 'IN_PROGRESS') {
          const done = to === 'APPROVED';
          await tx.bookkeepingCloseItem.updateMany({
            where: { businessId, periodId: p.id, itemKey: REVIEWER_APPROVAL },
            data: {
              completedAt: done ? new Date() : null,
              completedByUserId: done ? actor.userId : null,
            },
          });
        }
        await addActivity(
          tx,
          businessId,
          profile.engagementId,
          actor.userId,
          'CLOSE',
          summary(p.label),
          {
            periodId: p.id,
            to,
            ...details,
          },
        );
      });
  }

  start(businessId: string, actor: BookkeepingActor, id: string) {
    return this.transition(
      id,
      ['NOT_STARTED'],
      'IN_PROGRESS',
      () => ({}),
      (l) => `Started ${l}`,
    )(businessId, actor, 'started');
  }

  markReady(businessId: string, actor: BookkeepingActor, id: string) {
    return this.transition(
      id,
      ['IN_PROGRESS'],
      'READY_FOR_REVIEW',
      (a) => ({ readyForReviewAt: new Date(), readyForReviewBy: a.userId }),
      (l) => `${l} sent for review`,
    )(businessId, actor, 'ready');
  }

  /** Review 3 (Flow-N4): the reason is kept with the period's history and shown until it is resubmitted. */
  sendBack(businessId: string, actor: BookkeepingActor, id: string, reason: string) {
    return this.transition(
      id,
      ['READY_FOR_REVIEW'],
      'IN_PROGRESS',
      () => ({}),
      (l) => `${l}${SENT_BACK_SUMMARY}`,
      { reason },
    )(businessId, actor, 'sent_back');
  }

  approve(businessId: string, actor: BookkeepingActor, id: string) {
    return this.transition(
      id,
      ['READY_FOR_REVIEW'],
      'APPROVED',
      (a) => ({ approvedAt: new Date(), approvedBy: a.userId }),
      (l) => `${l} approved`,
    )(businessId, actor, 'approved');
  }

  close(businessId: string, actor: BookkeepingActor, id: string) {
    return this.transition(
      id,
      ['APPROVED'],
      'CLOSED',
      (a) => ({ closedAt: new Date(), closedBy: a.userId }),
      (l) => `${l} closed`,
    )(businessId, actor, 'closed');
  }

  reopen(businessId: string, actor: BookkeepingActor, id: string, reason: string) {
    return this.transition(
      id,
      ['APPROVED', 'CLOSED'],
      'IN_PROGRESS',
      (a) => ({ reopenedAt: new Date(), reopenedBy: a.userId, reopenReason: reason }),
      (l) => `${l} reopened`,
    )(businessId, actor, 'reopened');
  }

  async updateCloseItem(
    businessId: string,
    actor: BookkeepingActor,
    periodId: string,
    itemId: string,
    body: z.output<typeof UpdateBookkeepingCloseItemRequest>,
  ): Promise<BookkeepingPeriod> {
    return this.act(businessId, actor, periodId, 'close_item_updated', async (tx, p, profile) => {
      if (p.status === 'CLOSED') throw errors.periodLocked();
      const item = await tx.bookkeepingCloseItem.findFirst({
        where: { businessId, periodId, id: itemId },
      });
      if (!item) throw errors.notFound();
      if (body.completed !== undefined && item.itemKey === REVIEWER_APPROVAL)
        throw errors.periodState('Approving the period completes this step');
      const data: Prisma.BookkeepingCloseItemUncheckedUpdateInput = {};
      if (body.completed !== undefined) {
        data.completedAt = body.completed ? (item.completedAt ?? new Date()) : null;
        data.completedByUserId = body.completed ? (item.completedByUserId ?? actor.userId) : null;
      }
      if (body.note !== undefined) data.note = body.note;
      await tx.bookkeepingCloseItem.update({ where: { id: itemId }, data });
      if (body.completed !== undefined && body.completed !== (item.completedAt !== null)) {
        await addActivity(
          tx,
          businessId,
          profile.engagementId,
          actor.userId,
          'CLOSE',
          `${item.label}: ${body.completed ? 'done' : 'reopened'}`,
          { periodId, itemKey: item.itemKey },
        );
      }
    });
  }

  // ---------- Reconciliations ----------

  private async findRecon(tx: TxClient, businessId: string, actor: BookkeepingActor, id: string) {
    const row = await tx.bookkeepingReconciliation.findFirst({
      where: { businessId, id, period: { engagement: reachEngagement(actor) } },
      select: {
        ...reconSelect,
        period: { select: { engagementId: true, status: true, label: true } },
      },
    });
    if (!row) throw errors.notFound();
    return row;
  }

  private async toRecon(
    tx: TxClient,
    businessId: string,
    id: string,
  ): Promise<BookkeepingReconciliation> {
    const row = await tx.bookkeepingReconciliation.findFirstOrThrow({
      where: { businessId, id },
      select: reconSelect,
    });
    return toReconciliation(
      row,
      await memberNames(tx, businessId, [
        row.approvedBy,
        row.discrepancyNoteBy,
        row.reviewerUserId,
      ]),
    );
  }

  async reconciliations(
    businessId: string,
    actor: BookkeepingActor,
    periodId: string,
  ): Promise<BookkeepingReconciliationList> {
    const items = await inFirm(this.database, businessId, async (tx) => {
      await this.findPeriod(tx, businessId, actor, periodId);
      const rows = await tx.bookkeepingReconciliation.findMany({
        where: { businessId, periodId },
        select: reconSelect,
        orderBy: [{ account: { name: 'asc' } }, { id: 'asc' }],
      });
      const names = await memberNames(
        tx,
        businessId,
        rows.flatMap((r) => [r.approvedBy, r.discrepancyNoteBy, r.reviewerUserId]),
      );
      return rows.map((r) => toReconciliation(r, names));
    });
    await this.audit.log(
      'bookkeeping.reconciliations.listed',
      { type: 'bookkeeping_period', id: periodId },
      { count: items.length },
    );
    return { items };
  }

  async getReconciliation(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReconciliation> {
    const row = await inFirm(this.database, businessId, async (tx) => {
      await this.findRecon(tx, businessId, actor, id);
      return this.toRecon(tx, businessId, id);
    });
    await this.audit.log('bookkeeping.reconciliation.viewed', {
      type: 'bookkeeping_reconciliation',
      id,
    });
    return row;
  }

  /** The statement must be a document of the client; another client's or firm's is refused alike. */
  private async checkStatement(
    tx: TxClient,
    businessId: string,
    engagementId: string,
    documentId: string | null | undefined,
  ) {
    if (!documentId) return;
    const doc = await tx.document.findFirst({
      where: { businessId, id: documentId, engagementId, archivedAt: null },
      select: { id: true },
    });
    if (!doc) throw errors.notThisClients('statement');
  }

  async createReconciliation(
    businessId: string,
    actor: BookkeepingActor,
    periodId: string,
    body: z.output<typeof CreateBookkeepingReconciliationRequest>,
  ): Promise<BookkeepingReconciliation> {
    const id = await inFirm(this.database, businessId, async (tx) => {
      const found = await this.findPeriod(tx, businessId, actor, periodId);
      const profile = await lockProfileOf(tx, businessId, actor, found.engagementId);
      if (found.status === 'CLOSED') throw errors.periodLocked();
      const account = await tx.bookkeepingAccount.findFirst({
        where: {
          businessId,
          id: body.accountId,
          engagementId: found.engagementId,
          archivedAt: null,
        },
        select: { id: true, type: true },
      });
      if (!account) throw errors.notThisClients('account');
      await this.checkStatement(tx, businessId, found.engagementId, body.statementDocumentId);
      // BK-R01: an account with ledger lines takes its figures from the lines cleared.
      const ledger = await hasLedger(tx, businessId, found.engagementId, account.id);
      if (ledger) typedFiguresRefused(body);
      const cleared = body.clearedBalanceCents ?? 0;
      let created;
      try {
        created = await tx.bookkeepingReconciliation.create({
          data: {
            businessId,
            periodId,
            accountId: account.id,
            statementStart: toDay(body.statementStart),
            statementEnd: toDay(body.statementEnd),
            beginningBalanceCents: body.beginningBalanceCents,
            endingBalanceCents: body.endingBalanceCents,
            clearedBalanceCents: cleared,
            clearedCount: body.clearedCount ?? 0,
            differenceCents: body.endingBalanceCents - cleared,
            // Zero tolerance (Octavia, Oct 26): the firm's tolerance setting no longer applies.
            toleranceCents: 0,
            exceptionsCount: body.exceptionsCount ?? 0,
            statementDocumentId: body.statementDocumentId ?? null,
            // Review 3 (Flow-N4): the client's reviewer, or no review without one.
            ...routingOnCreate(profile.reviewerUserId),
          },
          select: { id: true },
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw errors.duplicate('This account already has a reconciliation for the period');
        return mapBookkeepingDbError(e);
      }
      if (ledger) {
        const figures = await ledgerFigures(tx, businessId, found.engagementId, {
          id: created.id,
          statementEnd: toDay(body.statementEnd),
          beginningBalanceCents: body.beginningBalanceCents,
          endingBalanceCents: body.endingBalanceCents,
          account,
        });
        await tx.bookkeepingReconciliation.update({ where: { id: created.id }, data: figures });
      }
      await addActivity(
        tx,
        businessId,
        profile.engagementId,
        actor.userId,
        'RECONCILIATION',
        `Reconciliation started for ${found.label}`,
        {
          reconciliationId: created.id,
        },
      );
      await this.audit.logIn(
        tx,
        'bookkeeping.reconciliation.created',
        { type: 'bookkeeping_reconciliation', id: created.id },
        { clientId: profile.engagement.clientId },
      );
      return created.id;
    });
    return this.getReconciliation(businessId, actor, id);
  }

  private async reconAct(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    action: string,
    change: (
      tx: TxClient,
      r: Awaited<ReturnType<BookkeepingPeriodsService['findRecon']>>,
      engagementId: string,
    ) => Promise<Prisma.BookkeepingReconciliationUncheckedUpdateInput>,
    summary?: (periodLabel: string) => string,
    metadata: Record<string, string | number | boolean> = {},
  ): Promise<BookkeepingReconciliation> {
    await inFirm(this.database, businessId, async (tx) => {
      const found = await this.findRecon(tx, businessId, actor, id);
      const profile = await lockProfileOf(tx, businessId, actor, found.period.engagementId);
      const r = await this.findRecon(tx, businessId, actor, id);
      if (r.period.status === 'CLOSED') throw errors.periodLocked();
      const data = await change(tx, r, r.period.engagementId);
      try {
        await tx.bookkeepingReconciliation.update({ where: { id }, data });
      } catch (e) {
        return mapBookkeepingDbError(e);
      }
      if (summary) {
        await addActivity(
          tx,
          businessId,
          profile.engagementId,
          actor.userId,
          'RECONCILIATION',
          summary(r.period.label),
          {
            reconciliationId: id,
          },
        );
      }
      await this.audit.logIn(
        tx,
        `bookkeeping.reconciliation.${action}`,
        { type: 'bookkeeping_reconciliation', id },
        { clientId: profile.engagement.clientId, ...metadata },
      );
      // Review 3 (Flow-N4): marked ready with no review step, it is approved too, so audit that.
      if (action !== 'approved' && data.status === 'APPROVED') {
        await this.audit.logIn(
          tx,
          'bookkeeping.reconciliation.approved',
          { type: 'bookkeeping_reconciliation', id },
          { clientId: profile.engagement.clientId, reviewRouting: 'NONE' },
        );
      }
    });
    return this.getReconciliation(businessId, actor, id);
  }

  /** Review 3 (Flow-N4): who reviews it, chosen before it goes for review. */
  setReconciliationReview(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof SetBookkeepingReviewRequest>,
  ) {
    return this.reconAct(
      businessId,
      actor,
      id,
      'review_routed',
      async (tx, r, engagementId) => {
        if (r.status !== 'IN_PROGRESS' && r.status !== 'REOPENED') {
          throw errors.reconState('The reviewer is chosen before it goes for review');
        }
        // Whoever marks it ready prepares it, so a Staff member never routes it to themselves.
        return chooseRouting(
          tx,
          businessId,
          actor,
          body,
          isManager(actor) ? null : actor.userId,
          engagementId,
        );
      },
      (l) => `Reviewer for the ${l} reconciliation set`,
      { routing: body.reviewRouting },
    );
  }

  saveReconciliation(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof UpdateBookkeepingReconciliationRequest>,
  ) {
    return this.reconAct(businessId, actor, id, 'saved', async (tx, r, engagementId) => {
      if (r.status !== 'IN_PROGRESS' && r.status !== 'REOPENED') {
        throw errors.reconState('Reopen the reconciliation to change it');
      }
      await this.checkStatement(tx, businessId, engagementId, body.statementDocumentId);
      const ending = body.endingBalanceCents ?? r.endingBalanceCents;
      const cleared = body.clearedBalanceCents ?? r.clearedBalanceCents;
      const start = body.statementStart ?? isoDay(r.statementStart);
      const end = body.statementEnd ?? isoDay(r.statementEnd);
      if (end < start)
        throw errors.invalid('statementEnd', 'The statement cannot end before it starts');
      const data: Prisma.BookkeepingReconciliationUncheckedUpdateInput = {
        statementStart: toDay(start),
        statementEnd: toDay(end),
        endingBalanceCents: ending,
        clearedBalanceCents: cleared,
        differenceCents: ending - cleared,
      };
      if (body.beginningBalanceCents !== undefined)
        data.beginningBalanceCents = body.beginningBalanceCents;
      if (body.clearedCount !== undefined) data.clearedCount = body.clearedCount;
      if (body.exceptionsCount !== undefined) data.exceptionsCount = body.exceptionsCount;
      if (body.statementDocumentId !== undefined)
        data.statementDocumentId = body.statementDocumentId;
      // Review 2 (R01): the note, with who wrote it and when (all three or none).
      if (body.discrepancyNote !== undefined) {
        const note = body.discrepancyNote?.trim() || null;
        data.discrepancyNote = note;
        data.discrepancyNoteBy = note ? actor.userId : null;
        data.discrepancyNoteAt = note ? new Date() : null;
        // Review 3 (A01): log the discrepancy-note save in Client Activity with actor and timestamp,
        // but never expose the note contents.
        await addActivity(
          tx,
          businessId,
          engagementId,
          actor.userId,
          'OTHER',
          note ? 'Discrepancy note saved.' : 'Discrepancy note cleared.',
          { reconciliationId: id },
        );
      }
      // BK-R01: with ledger lines, the figures come from the lines cleared; none may fall after
      // a new statement end.
      if (await hasLedger(tx, businessId, engagementId, r.account.id)) {
        typedFiguresRefused(body);
        const later = await tx.bookkeepingTransaction.count({
          where: { businessId, clearedReconciliationId: r.id, transactionDate: { gt: toDay(end) } },
        });
        if (later > 0) {
          throw errors.reconState(
            'Lines after the new statement end are cleared. Unclear them first',
          );
        }
        Object.assign(
          data,
          await ledgerFigures(tx, businessId, engagementId, {
            id: r.id,
            statementEnd: toDay(end),
            beginningBalanceCents: body.beginningBalanceCents ?? r.beginningBalanceCents,
            endingBalanceCents: ending,
            account: r.account,
          }),
        );
      }
      return data;
    });
  }

  markReconciliationReady(businessId: string, actor: BookkeepingActor, id: string) {
    return this.reconAct(
      businessId,
      actor,
      id,
      'ready',
      async (tx, r, engagementId) => {
        if (r.status !== 'IN_PROGRESS' && r.status !== 'REOPENED') {
          throw errors.reconState('The reconciliation is not in progress');
        }
        // Review 3 (Flow-N4): whoever marks it ready is its preparer.
        await checkSubmit(tx, businessId, r, engagementId, actor.userId);
        if (r.reviewRouting !== 'NONE')
          return { status: 'READY_FOR_REVIEW', readyForReviewAt: new Date() };
        // No review step: ready is approved, on the same checks as an approval.
        return {
          ...(await this.approvalOf(tx, businessId, engagementId, r, actor)),
          readyForReviewAt: new Date(),
        };
      },
      (l) => `Reconciliation for ${l} ready for review`,
    );
  }

  approveReconciliation(businessId: string, actor: BookkeepingActor, id: string) {
    return this.reconAct(
      businessId,
      actor,
      id,
      'approved',
      async (tx, r, engagementId) => {
        checkReviewer(actor, r);
        if (r.status !== 'READY_FOR_REVIEW') {
          throw errors.reconState('The reconciliation is not waiting for review');
        }
        return this.approvalOf(tx, businessId, engagementId, r, actor);
      },
      (l) => `Reconciliation for ${l} approved`,
    );
  }

  /** An approval's checks and its change (approve, or ready with no review step). */
  private async approvalOf(
    tx: TxClient,
    businessId: string,
    engagementId: string,
    r: Awaited<ReturnType<BookkeepingPeriodsService['findRecon']>>,
    actor: BookkeepingActor,
  ): Promise<Prisma.BookkeepingReconciliationUncheckedUpdateInput> {
    // Review 2 (R01c, Octavia): the statement for this account and period comes first; a zero
    // difference is a separate gate below.
    if (!r.statementDocumentId) throw errors.reconStatement();
    // BK-R01: the ledger may have changed since the last save; approve on today's figures.
    const figures: Partial<LedgerFigures> = (await hasLedger(
      tx,
      businessId,
      engagementId,
      r.account.id,
    ))
      ? await ledgerFigures(tx, businessId, engagementId, r)
      : {};
    if ((figures.differenceCents ?? r.differenceCents) !== 0) throw errors.reconDifference();
    if ((figures.exceptionsCount ?? r.exceptionsCount) > 0) {
      throw errors.reconState('Resolve the open exceptions first');
    }
    return { ...figures, status: 'APPROVED', approvedAt: new Date(), approvedBy: actor.userId };
  }

  reopenReconciliation(businessId: string, actor: BookkeepingActor, id: string, reason: string) {
    return this.reconAct(
      businessId,
      actor,
      id,
      'reopened',
      async (_tx, r) => {
        checkReviewer(actor, r);
        if (r.status !== 'APPROVED' && r.status !== 'READY_FOR_REVIEW') {
          throw errors.reconState(
            'Only a reconciliation waiting for review or approved can be reopened',
          );
        }
        return {
          status: 'REOPENED',
          reopenedAt: new Date(),
          reopenedBy: actor.userId,
          reopenReason: reason,
          approvedAt: null,
          approvedBy: null,
          readyForReviewAt: null,
        };
      },
      (l) => `Reconciliation for ${l} reopened`,
    );
  }

  // ---------- BK-R01: the lines a reconciliation clears ----------

  async reconciliationItems(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReconciliationItems> {
    const result = await inFirm(this.database, businessId, async (tx) => {
      const r = await this.findRecon(tx, businessId, actor, id);
      const engagementId = r.period.engagementId;
      const fromLedger = await hasLedger(tx, businessId, engagementId, r.account.id);
      const rows = await tx.bookkeepingTransaction.findMany({
        where: reconScope(businessId, engagementId, r),
        select: {
          id: true,
          transactionDate: true,
          description: true,
          payee: true,
          amountCents: true,
          direction: true,
          kind: true,
          status: true,
          duplicateOfId: true,
          clearedReconciliationId: true,
        },
        orderBy: [{ transactionDate: 'asc' }, { id: 'asc' }],
        take: ITEMS_LIMIT + 1,
      });
      const figures: LedgerFigures = fromLedger
        ? await ledgerFigures(tx, businessId, engagementId, r)
        : {
            clearedCount: r.clearedCount,
            clearedBalanceCents: r.clearedBalanceCents,
            differenceCents: r.differenceCents,
            exceptionsCount: r.exceptionsCount,
          };
      return {
        items: rows.slice(0, ITEMS_LIMIT).map((t) => ({
          id: t.id,
          transactionDate: isoDay(t.transactionDate),
          description: t.description,
          payee: t.payee,
          amountCents: t.amountCents,
          direction: t.direction,
          kind: t.kind,
          status: t.status,
          effectCents: effectOf(r.account.type, t.direction, t.amountCents),
          cleared: t.clearedReconciliationId === r.id,
          exception: exceptionOf(t),
        })),
        truncated: rows.length > ITEMS_LIMIT,
        fromLedger,
        ...figures,
      };
    });
    await this.audit.log(
      'bookkeeping.reconciliation.items_listed',
      { type: 'bookkeeping_reconciliation', id },
      { count: result.items.length },
    );
    return result;
  }

  clearReconciliationItems(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof ClearBookkeepingReconciliationItemsRequest>,
  ) {
    return this.reconAct(
      businessId,
      actor,
      id,
      body.cleared ? 'items_cleared' : 'items_uncleared',
      async (tx, r, engagementId) => {
        if (r.status !== 'IN_PROGRESS' && r.status !== 'REOPENED') {
          throw errors.reconState('Reopen the reconciliation to change it');
        }
        const ids = body.transactionIds;
        const own = await tx.bookkeepingTransaction.count({
          where: { businessId, engagementId, accountId: r.account.id, id: { in: ids } },
        });
        if (own !== ids.length) throw errors.notThisClients('transaction');
        const inScope = await tx.bookkeepingTransaction.count({
          where: { AND: [reconScope(businessId, engagementId, r), { id: { in: ids } }] },
        });
        if (inScope !== ids.length) {
          throw errors.reconState(
            'A line is excluded, after the statement end, matched to another line or cleared in another reconciliation',
          );
        }
        try {
          await tx.bookkeepingTransaction.updateMany({
            where: body.cleared
              ? { businessId, id: { in: ids }, clearedReconciliationId: null }
              : { businessId, id: { in: ids }, clearedReconciliationId: r.id },
            data: { clearedReconciliationId: body.cleared ? r.id : null },
          });
        } catch (e) {
          return mapBookkeepingDbError(e);
        }
        return ledgerFigures(tx, businessId, engagementId, r);
      },
      undefined,
      { lines: body.transactionIds.length },
    );
  }
}
