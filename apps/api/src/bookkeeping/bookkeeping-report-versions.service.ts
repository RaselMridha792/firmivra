import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type { z } from 'zod';
import type {
  SaveBookkeepingCustomDefinitionRequest,
  AddBookkeepingAdjustmentRequest,
  AddBookkeepingEvidenceRequest,
  BookkeepingReportDraft,
  BookkeepingReportFigures,
  BookkeepingReportPreview,
  BookkeepingReportVersionList,
  BookkeepingReportVersionRow,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { DATABASE } from '../database/database.module.js';
import { memberNames } from '../workspaces/common.js';
import {
  addActivity,
  type BookkeepingActor,
  firmToday,
  lockProfileOf,
  memberRefOf,
  reachEngagement,
} from './bookkeeping.mappers.js';
import {
  adjustmentLines,
  dollars,
  draftReason,
  takesAdjustments,
  withoutAdjustmentSource,
} from './report-draft.js';
import { customDefinitionOf, customFigures } from './report-custom.js';
import {
  csvCell,
  errors,
  inFirm,
  isoDay,
  providerLabel,
  REPORT_NAMES,
  syncStatusOf,
} from './bookkeeping.shared.js';
import {
  type CsvContext,
  type EnteredFigures,
  enteredProfitAndLoss,
  FIGURE_REPORT_TYPES,
  type FigureLine,
  type FigureReportType,
  figuresCsv,
  totalLabel,
  reportFigures,
} from './report-figures.js';
import { type FigureContext, statementsMissing } from './report-figures-more.js';
import {
  SUMMARY_REPORT_TYPES,
  type SummaryReportType,
  summaryFigures,
  summaryRange,
} from './report-figures-summary.js';
import { readSettings } from './bookkeeping-status.service.js';
import { toXlsx } from '../reports/report-formats.js';
import { nothingRecorded, reportPdf, totalColumn, usedValueColumns } from './report-pdf.js';

/**
 * BK-RPT (Octavia's Oct 25 Bookkeeping review): a report's figures from the client's ledger,
 * statements, refunds, settlements and close for its period (part 1: P&L, Trial Balance,
 * Transaction Detail, Uncategorized; part 2: General Ledger, Balance Sheet, Cash Flow,
 * Reconciliation, Bookkeeping Status, Missing Documents): previewed, generated as an immutable numbered version (the database
 * numbers it and refuses any change), listed, and downloaded as CSV. Everyone with Bookkeeping
 * reaches their clients' reports (Staff: their clients); each generation and download is
 * audited with ids and counts only.
 */
@Injectable()
export class BookkeepingReportVersionsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  /** The report in reach, with its period (404 otherwise). */
  private async report(tx: TxClient, businessId: string, actor: BookkeepingActor, id: string) {
    const r = await tx.bookkeepingReport.findFirst({
      where: { businessId, id, engagement: reachEngagement(actor) },
      select: {
        id: true,
        engagementId: true,
        reportType: true,
        basis: true,
        periodLabel: true,
        customName: true,
        customDefinition: true,
        status: true,
        preparerNote: true,
        period: { select: { id: true, periodStart: true, periodEnd: true, status: true } },
        engagement: { select: { client: { select: { displayName: true } } } },
      },
    });
    if (!r) throw errors.notFound();
    return r;
  }

  /** The figures for the report's type and period, or why there are none. */
  private async figures(
    tx: TxClient,
    businessId: string,
    r: Awaited<ReturnType<BookkeepingReportVersionsService['report']>>,
    /** Review 3 (Flow-N10): the draft's adjustments, as extra ledger lines. */
    extra: readonly FigureLine[] = [],
  ): Promise<
    | {
        figures: BookkeepingReportFigures;
        period: { start: string; end: string };
        /** Accounts a Balance Sheet or Cash Flow has no statement for (generation waits). */
        missing: string[];
      }
    | {
        reason: 'type' | 'period' | 'source' | 'figures';
        period: { start: string; end: string } | null;
      }
  > {
    const period = r.period
      ? { start: isoDay(r.period.periodStart), end: isoDay(r.period.periodEnd) }
      : null;
    // Flow-N11: a Custom report is worked out from its definition, once it has one.
    const custom = r.reportType === 'CUSTOM' ? customDefinitionOf(r.customDefinition) : null;
    if (
      r.reportType === 'CUSTOM'
        ? !custom
        : !(FIGURE_REPORT_TYPES as readonly string[]).includes(r.reportType)
    ) {
      return { reason: 'type', period };
    }
    // Rasel (Nov 10): the Quarterly Review and Year to Date Summary, by their period or label.
    const summary = (SUMMARY_REPORT_TYPES as readonly string[]).includes(r.reportType)
      ? summaryRange(
          r.reportType as SummaryReportType,
          period,
          r.periodLabel,
          await firmToday(tx, businessId),
        )
      : null;
    const range = summary ?? period;
    if (!range || (!summary && !r.period)) return { reason: 'period', period: null };
    const category = { select: { id: true, name: true, type: true } };
    const during = {
      gte: new Date(`${range.start}T00:00:00.000Z`),
      lte: new Date(`${range.end}T00:00:00.000Z`),
    };
    const scope = { businessId, engagementId: r.engagementId };
    const rows = await tx.bookkeepingTransaction.findMany({
      where: { ...scope, transactionDate: during },
      select: {
        amountCents: true,
        direction: true,
        status: true,
        kind: true,
        receiptDocumentId: true,
        transactionDate: true,
        account: { select: { id: true, name: true, type: true } },
        category,
        splits: { select: { amountCents: true, category } },
        transferPair: { select: { account: { select: { type: true } } } },
      },
    });
    const lines: FigureLine[] = rows.map(
      ({ receiptDocumentId, transferPair, transactionDate, ...l }) => ({
        ...l,
        hasReceipt: receiptDocumentId !== null,
        transferPairAccountType: transferPair?.account.type ?? null,
        on: isoDay(transactionDate),
      }),
    );
    lines.push(...extra);
    const basis = r.basis === 'ACCRUAL' ? 'ACCRUAL' : 'CASH';
    if (custom) {
      const [accounts, categories] = await Promise.all([
        tx.bookkeepingAccount.findMany({
          where: { ...scope, id: { in: custom.filters.accountIds } },
          select: { name: true },
          orderBy: { name: 'asc' },
        }),
        tx.bookkeepingCategory.findMany({
          where: { ...scope, id: { in: custom.filters.categoryIds } },
          select: { name: true },
          orderBy: { name: 'asc' },
        }),
      ]);
      return {
        figures: customFigures(custom, r.basis, lines, {
          accounts: accounts.map((a) => a.name),
          categories: categories.map((c) => c.name),
        }),
        period: range,
        missing: [],
      };
    }
    // Review 2 (RP03): a P&L (and a summary's) comes from the one source staff chose for this
    // client: the ledger (synced from the accounting software) or the figures entered per period.
    const pnl = summary || r.reportType === 'PROFIT_LOSS';
    let entered: EnteredFigures[] | null = null;
    if (pnl) {
      const profile = await tx.bookkeepingProfile.findFirst({
        where: scope,
        select: { pnlSource: true },
      });
      if (!profile?.pnlSource) return { reason: 'source', period: range };
      if (profile.pnlSource === 'MANUAL') {
        const periods = await tx.bookkeepingPeriod.findMany({
          where: {
            ...scope,
            ...(summary
              ? { periodStart: { gte: during.gte }, periodEnd: { lte: during.lte }, kind: 'MONTH' }
              : { id: r.period!.id }),
            incomeCents: { not: null },
            expensesCents: { not: null },
          },
          select: { periodStart: true, incomeCents: true, expensesCents: true },
          orderBy: { periodStart: 'asc' },
        });
        if (!periods.length) return { reason: 'figures', period: range };
        entered = periods.map((p) => ({
          start: isoDay(p.periodStart),
          incomeCents: p.incomeCents!,
          expensesCents: p.expensesCents!,
        }));
      }
    }
    if (summary) {
      return {
        figures: summaryFigures(
          r.reportType as SummaryReportType,
          summary,
          entered
            ? enteredProfitAndLoss(r.basis, entered)
            : reportFigures('PROFIT_LOSS', basis, lines),
          lines,
          entered
            ? new Map(entered.map((p) => [p.start.slice(0, 7), p.incomeCents - p.expensesCents]))
            : undefined,
        ),
        period: summary,
        missing: [],
      };
    }
    if (entered) {
      return { figures: enteredProfitAndLoss(r.basis, entered), period: range, missing: [] };
    }
    const ctx = await this.context(tx, businessId, r.engagementId, r.period!, during);
    const type = r.reportType as FigureReportType;
    return {
      figures: reportFigures(type, basis, lines, ctx),
      period: range,
      missing: statementsMissing(type, ctx).map((a) => a.name),
    };
  }

  /** The period's statements, refunds, settlements and close, for the part-2 reports. */
  private async context(
    tx: TxClient,
    businessId: string,
    engagementId: string,
    period: { id: string; status: string },
    during: { gte: Date; lte: Date },
  ): Promise<FigureContext> {
    const scope = { businessId, engagementId };
    const account = { select: { id: true, name: true, type: true, reconcile: true } };
    const [accounts, recs, refunds, settlements, steps] = await Promise.all([
      tx.bookkeepingAccount.findMany({ where: { ...scope, archivedAt: null }, ...account }),
      tx.bookkeepingReconciliation.findMany({
        where: { businessId, periodId: period.id },
        select: {
          account,
          beginningBalanceCents: true,
          endingBalanceCents: true,
          clearedBalanceCents: true,
          clearedCount: true,
          differenceCents: true,
          exceptionsCount: true,
          status: true,
          statementDocumentId: true,
        },
      }),
      tx.bookkeepingRefund.findMany({
        where: { ...scope, refundDate: during, includeInReport: true },
        select: { kind: true, status: true, amountCents: true, reason: true },
      }),
      tx.bookkeepingSettlement.findMany({
        where: { ...scope, payoutDate: during },
        select: {
          processor: true,
          payoutDate: true,
          grossCents: true,
          refundsCents: true,
          chargebacksCents: true,
          feesCents: true,
          adjustmentsCents: true,
          netPayoutCents: true,
          status: true,
        },
      }),
      tx.bookkeepingCloseItem.findMany({
        where: { businessId, periodId: period.id },
        select: { completedAt: true },
      }),
    ]);
    return {
      accounts,
      reconciliations: recs.map(({ statementDocumentId, ...x }) => ({
        ...x,
        hasStatement: statementDocumentId !== null,
      })),
      refunds,
      settlements: settlements.map(({ payoutDate, ...s }) => ({
        ...s,
        payoutOn: isoDay(payoutDate),
      })),
      period: {
        status: period.status,
        closeDone: steps.filter((s) => s.completedAt).length,
        closeTotal: steps.length,
      },
    };
  }

  async preview(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReportPreview> {
    // Review 3 (Flow-N10): with the draft's adjustments, as generating it would store them.
    const out = await inFirm(this.database, businessId, async (tx) => {
      const r = await this.report(tx, businessId, actor, id);
      const found = await this.figures(tx, businessId, r);
      return 'figures' in found
        ? { ...found, figures: (await this.adjusted(tx, businessId, r, found)).figures }
        : found;
    });
    if ('figures' in out) {
      return {
        supported: true,
        reason: null,
        period: out.period,
        figures: out.figures,
        missingStatements: out.missing,
      };
    }
    return {
      supported: false,
      reason:
        out.reason === 'type'
          ? 'Set up this custom report first: choose its sections and filters in Edit Custom Report.'
          : out.reason === 'source'
            ? "Choose where this client's P&L comes from first, in the client's Settings: the connected accounting software (QuickBooks...) or figures entered in Firmivra from what the client provides. The two are never added together."
            : out.reason === 'figures'
              ? "Enter the period's income and expenses first: this client's P&L is made in Firmivra from the figures the client provides, so there is nothing to show yet."
              : 'Set the bookkeeping period this report covers first (a Quarterly Review or Year to Date Summary can say it in its label instead, such as "Q3 2026" or "2026").',
      period: out.period,
      figures: null,
      missingStatements: [],
    };
  }

  // ---------- Review 3 (Flow-N1 Open Draft, Flow-N10 draft report controls) ----------

  /** The report's live (not voided) adjustments, oldest first. */
  private adjustmentsOf(tx: TxClient, businessId: string, reportId: string) {
    const category = { select: { id: true, name: true, type: true } };
    return tx.bookkeepingReportAdjustment.findMany({
      where: { businessId, reportId, voidedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        amountCents: true,
        reason: true,
        createdAt: true,
        createdByUserId: true,
        debitCategory: category,
        creditCategory: category,
        document: { select: { id: true, fileName: true } },
      },
    });
  }

  /**
   * GET .../reports/{id}/draft: the source figures as they are now, the same figures with the live
   * adjustments, the adjustments and evidence, the sync status and the preparer's note. Worked out
   * on every read, so a source correction shows the next time (Recalculate). Nothing is stored.
   */
  async draft(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReportDraft> {
    return inFirm(this.database, businessId, (tx) => this.draftIn(tx, businessId, actor, id));
  }

  private async draftIn(
    tx: TxClient,
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReportDraft> {
    const r = await this.report(tx, businessId, actor, id);
    const [adjustments, evidence, connections, settings] = await Promise.all([
      this.adjustmentsOf(tx, businessId, r.id),
      tx.bookkeepingReportEvidence.findMany({
        where: { businessId, reportId: r.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          note: true,
          createdAt: true,
          createdByUserId: true,
          document: { select: { id: true, fileName: true } },
        },
      }),
      tx.bookkeepingConnection.findMany({
        where: { businessId, engagementId: r.engagementId, status: { not: 'DISCONNECTED' } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { provider: true, status: true, lastSuccessfulSyncAt: true },
      }),
      readSettings(tx, businessId),
    ]);
    const out = await this.figures(tx, businessId, r);
    const original = 'figures' in out ? out.figures : null;
    const adjustable = original !== null && takesAdjustments(original);
    const revised =
      original && adjustable && adjustments.length && 'figures' in out
        ? await this.revisedFigures(tx, businessId, r, adjustments, out.period.end)
        : original;
    const names = await memberNames(tx, businessId, [
      ...adjustments.map((a) => a.createdByUserId),
      ...evidence.map((e) => e.createdByUserId),
    ]);
    const shown = connections[0] ?? null;
    const now = new Date();
    return {
      reportId: r.id,
      editable: r.status === 'IN_PROGRESS',
      adjustable,
      reason: 'figures' in out ? null : draftReason(out.reason),
      period: out.period,
      original,
      revised,
      adjustments: adjustments.map((a) => ({
        id: a.id,
        debitCategory: { id: a.debitCategory.id, name: a.debitCategory.name },
        creditCategory: { id: a.creditCategory.id, name: a.creditCategory.name },
        amountCents: Number(a.amountCents),
        reason: a.reason,
        document: a.document,
        createdBy: memberRefOf(names, a.createdByUserId),
        createdAt: a.createdAt.toISOString(),
      })),
      evidence: evidence.map((e) => ({
        id: e.id,
        document: e.document,
        note: e.note,
        createdBy: memberRefOf(names, e.createdByUserId),
        createdAt: e.createdAt.toISOString(),
      })),
      sync: shown
        ? {
            provider: providerLabel(shown.provider),
            status: syncStatusOf(shown, settings.staleSyncHours, now),
            lastSyncedAt: shown.lastSuccessfulSyncAt?.toISOString() ?? null,
          }
        : null,
      missingStatements: 'figures' in out ? out.missing : [],
      preparerNote: r.preparerNote,
      calculatedAt: now.toISOString(),
    };
  }

  /**
   * Review 3 (Flow-N10): the figures a version stores. With live draft adjustments they are the
   * revised figures, and keep the source figures and the change summary beside them.
   */
  private async adjusted(
    tx: TxClient,
    businessId: string,
    r: Awaited<ReturnType<BookkeepingReportVersionsService['report']>>,
    out: { figures: BookkeepingReportFigures; period: { end: string } },
  ): Promise<{ figures: BookkeepingReportFigures; adjustments: number }> {
    const list = takesAdjustments(out.figures)
      ? await this.adjustmentsOf(tx, businessId, r.id)
      : [];
    if (!list.length) return { figures: out.figures, adjustments: 0 };
    return {
      figures: {
        ...(await this.revisedFigures(tx, businessId, r, list, out.period.end)),
        original: { sections: out.figures.sections, totals: out.figures.totals },
        changes: list.map((a) => ({
          debit: a.debitCategory.name,
          credit: a.creditCategory.name,
          amountCents: Number(a.amountCents),
          reason: a.reason,
        })),
      },
      adjustments: list.length,
    };
  }

  /** The source figures with the adjustments added in (never stored on the ledger or period). */
  private async revisedFigures(
    tx: TxClient,
    businessId: string,
    r: Awaited<ReturnType<BookkeepingReportVersionsService['report']>>,
    adjustments: Awaited<ReturnType<BookkeepingReportVersionsService['adjustmentsOf']>>,
    on: string,
  ): Promise<BookkeepingReportFigures> {
    const out = await this.figures(tx, businessId, r, adjustmentLines(adjustments, on));
    if (!('figures' in out)) throw errors.reportNotSupported();
    return withoutAdjustmentSource(out.figures);
  }

  /** The report, in reach, in progress, with figures from the ledger (409 otherwise). */
  private async adjustable(tx: TxClient, businessId: string, actor: BookkeepingActor, id: string) {
    const r = await this.report(tx, businessId, actor, id);
    if (r.status !== 'IN_PROGRESS')
      throw errors.reportState('A draft changes only while the report is in progress');
    return r;
  }

  /** POST .../adjustments: a balanced move between two of the client's categories. */
  async addAdjustment(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof AddBookkeepingAdjustmentRequest>,
  ): Promise<BookkeepingReportDraft> {
    return inFirm(this.database, businessId, async (tx) => {
      const profile = await this.lockOf(tx, businessId, actor, id);
      const r = await this.adjustable(tx, businessId, actor, id);
      const scope = { businessId, engagementId: r.engagementId };
      // The named records first: another firm's (or no) category or file is 404, as an unknown id.
      const cats = await tx.bookkeepingCategory.findMany({
        where: { businessId, id: { in: [body.debitCategoryId, body.creditCategoryId] } },
        select: { engagementId: true },
      });
      if (cats.length !== 2) throw errors.notFound();
      if (cats.some((c) => c.engagementId !== r.engagementId))
        throw errors.notThisClients('category');
      if (body.documentId) await this.documentOf(tx, businessId, r.engagementId, body.documentId);
      const out = await this.figures(tx, businessId, r);
      if (!('figures' in out) || !takesAdjustments(out.figures)) throw errors.notAdjustable();
      const made = await tx.bookkeepingReportAdjustment.create({
        data: {
          ...scope,
          reportId: r.id,
          debitCategoryId: body.debitCategoryId,
          creditCategoryId: body.creditCategoryId,
          amountCents: BigInt(body.amountCents),
          reason: body.reason,
          documentId: body.documentId ?? null,
          createdByUserId: actor.userId,
        },
        select: { id: true },
      });
      await this.changed(
        tx,
        businessId,
        actor,
        profile,
        r,
        'adjustment_added',
        made.id,
        `adjustment of ${dollars(body.amountCents)} added`,
      );
      return this.draftIn(tx, businessId, actor, id);
    });
  }

  /** POST .../adjustments/{adjustmentId}/void: kept for the record, left out of the draft. */
  async voidAdjustment(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    adjustmentId: string,
  ): Promise<BookkeepingReportDraft> {
    return inFirm(this.database, businessId, async (tx) => {
      const profile = await this.lockOf(tx, businessId, actor, id);
      const r = await this.adjustable(tx, businessId, actor, id);
      const done = await tx.bookkeepingReportAdjustment.updateMany({
        where: { businessId, reportId: r.id, id: adjustmentId, voidedAt: null },
        data: { voidedAt: new Date(), voidedByUserId: actor.userId },
      });
      if (done.count !== 1) throw errors.notFound();
      await this.changed(
        tx,
        businessId,
        actor,
        profile,
        r,
        'adjustment_voided',
        adjustmentId,
        'adjustment removed',
      );
      return this.draftIn(tx, businessId, actor, id);
    });
  }

  // ---------- Review 3 (Flow-N11: a Custom report's definition) ----------

  /**
   * PUT .../definition: a Custom report's title, sections, filters and notes, before it goes for
   * review. Answers the preview worked out from the saved definition (generating stores it as a
   * new version).
   */
  async saveDefinition(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof SaveBookkeepingCustomDefinitionRequest>,
  ): Promise<BookkeepingReportPreview> {
    await inFirm(this.database, businessId, async (tx) => {
      const profile = await this.lockOf(tx, businessId, actor, id);
      const r = await this.report(tx, businessId, actor, id);
      if (r.reportType !== 'CUSTOM') throw errors.notCustom();
      if (r.status !== 'NOT_STARTED' && r.status !== 'IN_PROGRESS')
        throw errors.reportState('A custom report is set up only before it goes for review');
      // The named records first: another firm's (or no) account or category is 404.
      const ids = { accounts: body.filters.accountIds, categories: body.filters.categoryIds };
      const [accounts, categories] = await Promise.all([
        tx.bookkeepingAccount.findMany({
          where: { businessId, id: { in: ids.accounts } },
          select: { engagementId: true },
        }),
        tx.bookkeepingCategory.findMany({
          where: { businessId, id: { in: ids.categories } },
          select: { engagementId: true },
        }),
      ]);
      if (accounts.length !== ids.accounts.length || categories.length !== ids.categories.length)
        throw errors.notFound();
      if (accounts.some((a) => a.engagementId !== r.engagementId))
        throw errors.notThisClients('account');
      if (categories.some((c) => c.engagementId !== r.engagementId))
        throw errors.notThisClients('category');
      const name = body.name.trim();
      const taken = await tx.bookkeepingReport.count({
        where: {
          businessId,
          engagementId: r.engagementId,
          reportType: 'CUSTOM',
          customName: name,
          periodLabel: r.periodLabel,
          id: { not: r.id },
        },
      });
      if (taken)
        throw errors.duplicate(
          'This client already has a custom report of that title for the period',
        );
      const definition = {
        sections: body.sections,
        filters: { accountIds: ids.accounts, categoryIds: ids.categories },
        notes: body.notes?.trim() || null,
      };
      await tx.bookkeepingReport.update({
        where: { id: r.id },
        data: { customName: name, customDefinition: definition },
      });
      await this.changed(
        tx,
        businessId,
        actor,
        profile,
        { ...r, customName: name },
        'definition_saved',
        r.id,
        `set up with ${body.sections.length} section${body.sections.length === 1 ? '' : 's'}`,
      );
    });
    return this.preview(businessId, actor, id);
  }

  /** POST .../evidence: one of the client's documents supports the report. */
  async addEvidence(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    body: z.output<typeof AddBookkeepingEvidenceRequest>,
  ): Promise<BookkeepingReportDraft> {
    return inFirm(this.database, businessId, async (tx) => {
      const profile = await this.lockOf(tx, businessId, actor, id);
      const r = await this.adjustable(tx, businessId, actor, id);
      await this.documentOf(tx, businessId, r.engagementId, body.documentId);
      const taken = await tx.bookkeepingReportEvidence.count({
        where: { businessId, reportId: r.id, documentId: body.documentId },
      });
      if (taken) throw errors.duplicate('That document is already attached to this report');
      const made = await tx.bookkeepingReportEvidence.create({
        data: {
          businessId,
          engagementId: r.engagementId,
          reportId: r.id,
          documentId: body.documentId,
          note: body.note ?? null,
          createdByUserId: actor.userId,
        },
        select: { id: true },
      });
      await this.changed(
        tx,
        businessId,
        actor,
        profile,
        r,
        'evidence_added',
        made.id,
        'supporting document attached',
      );
      return this.draftIn(tx, businessId, actor, id);
    });
  }

  /** DELETE .../evidence/{evidenceId}: the document stays in the client's documents. */
  async removeEvidence(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    evidenceId: string,
  ): Promise<BookkeepingReportDraft> {
    return inFirm(this.database, businessId, async (tx) => {
      const profile = await this.lockOf(tx, businessId, actor, id);
      const r = await this.adjustable(tx, businessId, actor, id);
      const done = await tx.bookkeepingReportEvidence.deleteMany({
        where: { businessId, reportId: r.id, id: evidenceId },
      });
      if (done.count !== 1) throw errors.notFound();
      await this.changed(
        tx,
        businessId,
        actor,
        profile,
        r,
        'evidence_removed',
        evidenceId,
        'supporting document removed',
      );
      return this.draftIn(tx, businessId, actor, id);
    });
  }

  /** Locks the report's client for the change (404 outside reach; archived clients refuse). */
  private async lockOf(tx: TxClient, businessId: string, actor: BookkeepingActor, id: string) {
    const r = await this.report(tx, businessId, actor, id);
    return lockProfileOf(tx, businessId, actor, r.engagementId);
  }

  /** One of this client's documents (404 when not this firm's; 409 when another client's). */
  private async documentOf(tx: TxClient, businessId: string, engagementId: string, id: string) {
    const d = await tx.document.findFirst({
      where: { businessId, id },
      select: { engagementId: true },
    });
    if (!d) throw errors.notFound();
    if (d.engagementId !== engagementId) throw errors.notThisClients('document');
  }

  /** The draft's activity line and audit entry (ids only, never amounts or notes in the audit). */
  private async changed(
    tx: TxClient,
    businessId: string,
    actor: BookkeepingActor,
    profile: { engagementId: string; engagement: { clientId: string } },
    r: { id: string; reportType: string; customName: string | null; periodLabel: string },
    action: string,
    itemId: string,
    what: string,
  ) {
    const name = r.customName ?? REPORT_NAMES[r.reportType as keyof typeof REPORT_NAMES];
    await addActivity(
      tx,
      businessId,
      profile.engagementId,
      actor.userId,
      'REPORT',
      `${name} for ${r.periodLabel}: ${what}`,
      { reportId: r.id },
    );
    await this.audit.logIn(
      tx,
      `bookkeeping.report.${action}`,
      { type: 'bookkeeping_report', id: r.id },
      { clientId: profile.engagement.clientId, itemId },
    );
  }

  private toRow(
    v: {
      version: number;
      generatedAt: Date;
      generatedByUserId: string | null;
      deliveryStatus: 'NOT_SENT' | 'SENT' | 'FAILED';
      sentAt: Date | null;
      parameters: Prisma.JsonValue;
      summary: Prisma.JsonValue;
    },
    names: Map<string, string>,
  ): BookkeepingReportVersionRow {
    const p = v.parameters as { periodStart: string; periodEnd: string };
    return {
      version: v.version,
      generatedAt: v.generatedAt.toISOString(),
      generatedBy: v.generatedByUserId ? (names.get(v.generatedByUserId) ?? null) : null,
      deliveryStatus: v.deliveryStatus,
      sentAt: v.sentAt?.toISOString() ?? null,
      period: { start: p.periodStart, end: p.periodEnd },
      figures: v.summary as unknown as BookkeepingReportFigures,
    };
  }

  /** A new immutable version of the figures (409 REPORT_NOT_SUPPORTED, NO_PERIOD). */
  async generate(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReportVersionRow> {
    return inFirm(this.database, businessId, async (tx) => {
      const r = await this.report(tx, businessId, actor, id);
      const out = await this.figures(tx, businessId, r);
      if (!('figures' in out)) {
        throw out.reason === 'type'
          ? errors.reportNotSupported()
          : out.reason === 'source'
            ? errors.pnlSourceNotSet()
            : out.reason === 'figures'
              ? errors.pnlFiguresMissing()
              : errors.noPeriod();
      }
      if (out.missing.length) throw errors.statementsMissing(out.missing.join(', '));
      const { figures, adjustments } = await this.adjusted(tx, businessId, r, out);
      const made = await tx.bookkeepingReportVersion.create({
        data: {
          businessId,
          engagementId: r.engagementId,
          reportId: r.id,
          // The database numbers it.
          version: 0,
          parameters: {
            type: figures.type,
            periodStart: out.period.start,
            periodEnd: out.period.end,
            basis: r.basis ?? 'CASH',
          },
          summary: figures as unknown as Prisma.InputJsonValue,
          generatedByUserId: actor.userId,
        },
      });
      await tx.bookkeepingReport.update({
        where: { businessId_id: { businessId, id: r.id } },
        data: { generatedAt: made.generatedAt, generatedByUserId: actor.userId },
      });
      await this.audit.logIn(
        tx,
        'bookkeeping.report.generated',
        { type: 'bookkeeping_report', id: r.id },
        { version: made.version, lines: figures.lineCount, adjustments },
      );
      return this.toRow(made, await memberNames(tx, businessId, [actor.userId]));
    });
  }

  async versions(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
  ): Promise<BookkeepingReportVersionList> {
    return inFirm(this.database, businessId, async (tx) => {
      const r = await this.report(tx, businessId, actor, id);
      const rows = await tx.bookkeepingReportVersion.findMany({
        where: { businessId, reportId: r.id },
        orderBy: { version: 'desc' },
        take: 50,
      });
      const names = await memberNames(
        tx,
        businessId,
        rows.map((v) => v.generatedByUserId),
      );
      return { items: rows.map((v) => this.toRow(v, names)) };
    });
  }

  /**
   * Review 3 (RP01, RP03): one version with what its files say about it: whose figures, for
   * when (a Balance Sheet as of its period's end, the others for the period), on what basis and
   * from which source. CSV, XLSX and PDF all use this, so they never disagree.
   */
  private async versionFor(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    version: number,
  ) {
    return inFirm(this.database, businessId, async (tx) => {
      const r = await this.report(tx, businessId, actor, id);
      const row = await tx.bookkeepingReportVersion.findFirst({
        where: { businessId, reportId: r.id, version },
        select: { summary: true, generatedAt: true },
      });
      if (!row) throw errors.notFound();
      const figures = row.summary as unknown as BookkeepingReportFigures;
      const asOf = r.reportType === 'BALANCE_SHEET';
      const context: CsvContext = {
        client: r.engagement.client.displayName,
        period: r.period
          ? asOf
            ? `As of ${isoDay(r.period.periodEnd)}`
            : `${isoDay(r.period.periodStart)} to ${isoDay(r.period.periodEnd)}`
          : (r.periodLabel ?? 'Not set'),
        // The stored figures are cash basis (BookkeepingReportFigures.basis); a report set to
        // accrual says its figures are still cash, never an accrual it does not compute.
        basis:
          r.basis === 'ACCRUAL'
            ? 'Cash (accrual was chosen; Firmivra figures are cash basis)'
            : 'Cash',
        source:
          (figures as { source?: string }).source === 'MANUAL'
            ? 'Income and expenses entered in Firmivra for the period (not the ledger)'
            : "This client's Firmivra ledger (synced or entered transactions)",
      };
      return {
        figures,
        context,
        title: `${r.engagement.client.displayName} - ${REPORT_NAMES[r.reportType]}`,
        name: r.customName ?? REPORT_NAMES[r.reportType],
        generatedAt: row.generatedAt,
        timezone: await firmTimeZone(tx, businessId),
      };
    });
  }

  /** One version as CSV (its stored figures: a version never changes). */
  async versionCsv(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    version: number,
  ): Promise<string> {
    const v = await this.versionFor(businessId, actor, id, version);
    await this.audit.log(
      'bookkeeping.report.downloaded',
      { type: 'bookkeeping_report', id },
      { version },
    );
    return figuresCsv(v.figures, (c) => csvCell(c), v.context);
  }

  /**
   * Review 3 (RP02): one version as an Excel workbook (a real .xlsx, the Reports writer): the same
   * lines as the CSV, money in dollars.
   */
  async versionXlsx(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    version: number,
  ): Promise<Buffer> {
    const v = await this.versionFor(businessId, actor, id, version);
    await this.audit.log(
      'bookkeeping.report.downloaded',
      { type: 'bookkeeping_report', id },
      { version, format: 'XLSX' },
    );
    return toXlsx(figuresTable(v.figures, v.context), v.title);
  }

  /**
   * Review 3 (RP02): one version as a PDF statement: the same lines as the CSV, with the client,
   * period, basis and source in full, and only the columns the report uses.
   */
  async versionPdf(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    version: number,
  ): Promise<Buffer> {
    const v = await this.versionFor(businessId, actor, id, version);
    await this.audit.log(
      'bookkeeping.report.downloaded',
      { type: 'bookkeeping_report', id },
      { version, format: 'PDF' },
    );
    return reportPdf(v.figures, {
      name: v.name,
      context: v.context,
      version,
      generatedAt: v.generatedAt,
      timezone: v.timezone,
    });
  }
}

const FIGURE_COLUMNS = [
  { key: 'section', label: 'Section', type: 'TEXT' },
  { key: 'line', label: 'Line', type: 'TEXT' },
  { key: 'debit', label: 'Debit', type: 'MONEY' },
  { key: 'credit', label: 'Credit', type: 'MONEY' },
  { key: 'amount', label: 'Amount', type: 'MONEY' },
  { key: 'count', label: 'Count', type: 'NUMBER' },
] as const;
/** A value column's key in the table (the PDF writer's keys are the figures' own). */
const TABLE_KEY = {
  debitCents: 'debit',
  creditCents: 'credit',
  amountCents: 'amount',
  count: 'count',
} as const;

/**
 * Review 3 (RP02): a version's figures as a table for the Excel writer, line for line as
 * figuresCsv: the context first, then each section's lines, the totals and the notes. Money stays
 * in cents (the writers show dollars); a period with nothing recorded has no totals, not zeros.
 */
export function figuresTable(
  f: BookkeepingReportFigures,
  context: CsvContext,
): Parameters<typeof toXlsx>[0] {
  const empty = nothingRecorded(f);
  const used = new Set(usedValueColumns(f));
  const row = (
    cells: Partial<Record<(typeof FIGURE_COLUMNS)[number]['key'], string | number>>,
  ) => ({
    cells: {
      section: null,
      line: null,
      debit: null,
      credit: null,
      amount: null,
      count: null,
      ...cells,
    },
    links: [],
  });
  const all = [
    row({ section: 'Client', line: context.client }),
    row({ section: 'Period', line: context.period }),
    row({ section: 'Basis', line: context.basis }),
    row({ section: 'Source', line: context.source }),
    row({
      section: 'Data',
      line: empty
        ? 'Nothing is recorded for this period, so there are no totals (not verified zeros).'
        : `${f.lineCount} recorded lines`,
    }),
    ...f.sections.flatMap((s) =>
      s.rows.map((r) =>
        row({
          section: s.title,
          line: r.label,
          ...(r.debitCents !== undefined ? { debit: r.debitCents } : {}),
          ...(r.creditCents !== undefined ? { credit: r.creditCents } : {}),
          ...(r.amountCents !== undefined ? { amount: r.amountCents } : {}),
          ...(r.count !== undefined ? { count: r.count } : {}),
        }),
      ),
    ),
    ...(empty
      ? []
      : Object.entries(f.totals).map(([k, v]) =>
          row({
            section: 'Total',
            line: totalLabel(k),
            [TABLE_KEY[totalColumn(k)]]: v,
          }),
        )),
    ...(f.basisNote ? [row({ section: 'Note', line: f.basisNote })] : []),
    ...(f.notes ?? []).map((n) => row({ section: 'Note', line: n })),
  ];
  return {
    // Only the columns the report fills: a P&L has no debit, credit or count column.
    columns: FIGURE_COLUMNS.filter(
      (c) =>
        c.key === 'section' || c.key === 'line' || [...used].some((k) => TABLE_KEY[k] === c.key),
    ).map((c) => ({ ...c, locked: false, sortable: false })),
    all,
    totals: null,
  };
}
