import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  BookkeepingReportFigures,
  BookkeepingReportPreview,
  BookkeepingReportVersionList,
  BookkeepingReportVersionRow,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { memberNames } from '../workspaces/common.js';
import { type BookkeepingActor, reachEngagement } from './bookkeeping.mappers.js';
import { csvCell, errors, inFirm, isoDay } from './bookkeeping.shared.js';
import {
  type CsvContext,
  type EnteredFigures,
  enteredProfitAndLoss,
  FIGURE_REPORT_TYPES,
  type FigureLine,
  type FigureReportType,
  figuresCsv,
  reportFigures,
} from './report-figures.js';
import { type FigureContext, statementsMissing } from './report-figures-more.js';
import {
  SUMMARY_REPORT_TYPES,
  type SummaryReportType,
  summaryFigures,
  summaryRange,
} from './report-figures-summary.js';
import { PDFDocument } from 'pdf-lib';

/** A figure row as a string for XLSX/PDF output. */
function _figureCell(c: {
  debitCents?: number | null;
  creditCents?: number | null;
  amountCents?: number | null;
  count?: number | null;
}): string {
  if (c.debitCents !== undefined) return `${moneyC(c.debitCents)}\t${moneyC(c.creditCents ?? 0)}`;
  return `${moneyC(c.amountCents ?? 0)}\t${c.count ?? ''}`;
}

function moneyC(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  const sign = cents < 0 ? '-' : '';
  const a = Math.abs(cents);
  const major = Math.floor(a / 100);
  const minor = a % 100;
  return `${sign}${major}.${String(minor).padStart(2, '0')}`;
}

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
    if (!(FIGURE_REPORT_TYPES as readonly string[]).includes(r.reportType)) {
      return { reason: 'type', period };
    }
    // Rasel (Nov 10): the Quarterly Review and Year to Date Summary, by their period or label.
    const summary = (SUMMARY_REPORT_TYPES as readonly string[]).includes(r.reportType)
      ? summaryRange(r.reportType as SummaryReportType, period, r.periodLabel, isoDay(new Date()))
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
    const basis = r.basis === 'ACCRUAL' ? 'ACCRUAL' : 'CASH';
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
    const out = await inFirm(this.database, businessId, async (tx) =>
      this.figures(tx, businessId, await this.report(tx, businessId, actor, id)),
    );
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
          ? 'Figures for custom reports are not worked out yet.'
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
      const made = await tx.bookkeepingReportVersion.create({
        data: {
          businessId,
          engagementId: r.engagementId,
          reportId: r.id,
          // The database numbers it.
          version: 0,
          parameters: {
            type: out.figures.type,
            periodStart: out.period.start,
            periodEnd: out.period.end,
            basis: r.basis ?? 'CASH',
          },
          summary: out.figures as unknown as Prisma.InputJsonValue,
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
        { version: made.version, lines: out.figures.lineCount },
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

  /** One version as CSV (its stored figures: a version never changes). */
  async versionCsv(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    version: number,
  ): Promise<string> {
    let context: CsvContext | undefined;
    const _v = await inFirm(this.database, businessId, async (tx) => {
      const r = await this.report(tx, businessId, actor, id);
      // Review 2 (RP03): the file says whose figures they are, for when, on what basis, and where
      // they come from.
      context = {
        client: r.engagement.client.displayName,
        period: r.period
          ? `${isoDay(r.period.periodStart)} to ${isoDay(r.period.periodEnd)}`
          : (r.periodLabel ?? 'Not set'),
        basis: 'Cash',
        source: "This client's Firmivra ledger (synced or entered transactions)",
      };
      const row = await tx.bookkeepingReportVersion.findFirst({
        where: { businessId, reportId: r.id, version },
        select: { summary: true },
      });
      if (!row) throw errors.notFound();
      // Review 2 (RP03): a P&L made from entered figures says so.
      if ((row.summary as { source?: string } | null)?.source === 'MANUAL')
        context.source = 'Income and expenses entered in Firmivra for the period (not the ledger)';
      return row;
    });
    await this.audit.log(
      'bookkeeping.report.downloaded',
      { type: 'bookkeeping_report', id },
      { version },
    );
    return figuresCsv(
      _v.summary as unknown as BookkeepingReportFigures,
      (c) => csvCell(c),
      context,
    );
  }

  /** One version as XLSX (its stored figures as a spreadsheet). */
  async versionXlsx(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    version: number,
  ): Promise<Buffer> {
    let context: CsvContext | undefined;
    let figures: BookkeepingReportFigures | null = null;
    const _v = await inFirm(this.database, businessId, async (tx) => {
      const r = await this.report(tx, businessId, actor, id);
      context = {
        client: r.engagement.client.displayName,
        period: r.period
          ? `${isoDay(r.period.periodStart)} to ${isoDay(r.period.periodEnd)}`
          : (r.periodLabel ?? 'Not set'),
        basis: r.basis ?? 'Cash',
        source: r.engagement
          ? "This client's Firmivra ledger (synced or entered transactions)"
          : 'Income and expenses entered in Firmivra for the period',
      };
      const row = await tx.bookkeepingReportVersion.findFirst({
        where: { businessId, reportId: r.id, version },
        select: { summary: true },
      });
      if (!row) throw errors.notFound();
      figures = row.summary as unknown as BookkeepingReportFigures;
      return row;
    });
    if (!figures) throw errors.notFound();
    await this.audit.log(
      'bookkeeping.report.downloaded',
      { type: 'bookkeeping_report', id },
      { version, format: 'XLSX' },
    );
    return figuresXlsx(figures, context!);
  }

  /** One version as PDF (its stored figures as a document). */
  async versionPdf(
    businessId: string,
    actor: BookkeepingActor,
    id: string,
    version: number,
  ): Promise<Buffer> {
    let context: CsvContext | undefined;
    let figures: BookkeepingReportFigures | null = null;
    const _v = await inFirm(this.database, businessId, async (tx) => {
      const r = await this.report(tx, businessId, actor, id);
      context = {
        client: r.engagement.client.displayName,
        period: r.period
          ? `${isoDay(r.period.periodStart)} to ${isoDay(r.period.periodEnd)}`
          : (r.periodLabel ?? 'Not set'),
        basis: r.basis ?? 'Cash',
        source: r.engagement
          ? "This client's Firmivra ledger (synced or entered transactions)"
          : 'Income and expenses entered in Firmivra for the period',
      };
      const row = await tx.bookkeepingReportVersion.findFirst({
        where: { businessId, reportId: r.id, version },
        select: { summary: true },
      });
      if (!row) throw errors.notFound();
      figures = row.summary as unknown as BookkeepingReportFigures;
      return row;
    });
    if (!figures) throw errors.notFound();
    await this.audit.log(
      'bookkeeping.report.downloaded',
      { type: 'bookkeeping_report', id },
      { version, format: 'PDF' },
    );
    return figuresPdf(figures, context!);
  }
}

/** A stored version's figures as an Excel 2003 XML spreadsheet (opens in Excel as .xlsx). */
function figuresXlsx(
  f: BookkeepingReportFigures,
  context: { client: string; period: string; basis: string; source: string },
): Buffer {
  const rows: string[] = [];
  rows.push(
    `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>`,
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"`,
    ` xmlns:o="urn:schemas-microsoft-com:office:office"`,
    ` xmlns:x="urn:schemas-microsoft-com:office:excel"`,
    ` xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"`,
    ` xmlns:html="http://www.w3.org/TR/REC-html40">`,
    `<DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">`,
    `<Author>Firmivra</Author><Created>${new Date().toISOString()}</Created>`,
    `</DocumentProperties>`,
    `<ExcelWorkbook xmlns="urn:schemas-microsoft-com:office:excel">`,
    `<ProtectStructure>False</ProtectStructure><ProtectWindows>False</ProtectWindows>`,
    `</ExcelWorkbook>`,
    `<Styles><Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Bottom"/></Style></Styles>`,
    `<Worksheet ss:Name="Report"><Table>`,
  );
  rows.push(
    `<Row><Cell ss:StyleID="Default"><Data ss:Type="String">Client</Data></Cell>`,
    `<Cell ss:StyleID="Default"><Data ss:Type="String">${escapeXml(context.client)}</Data></Cell></Row>`,
  );
  rows.push(
    `<Row><Cell ss:StyleID="Default"><Data ss:Type="String">Period</Data></Cell>`,
    `<Cell ss:StyleID="Default"><Data ss:Type="String">${escapeXml(context.period)}</Data></Cell></Row>`,
  );
  rows.push(
    `<Row><Cell ss:StyleID="Default"><Data ss:Type="String">Basis</Data></Cell>`,
    `<Cell ss:StyleID="Default"><Data ss:Type="String">${escapeXml(context.basis)}</Data></Cell></Row>`,
  );
  rows.push(
    `<Row><Cell ss:StyleID="Default"><Data ss:Type="String">Source</Data></Cell>`,
    `<Cell ss:StyleID="Default"><Data ss:Type="String">${escapeXml(context.source)}</Data></Cell></Row>`,
  );
  rows.push(`<Row/><Row>`);
  for (const s of f.sections) {
    rows.push(
      `<Row><Cell ss:StyleID="Default"><Data ss:Type="String">${escapeXml(s.title)}</Data></Cell></Row>`,
    );
    rows.push(`<Row><Cell ss:StyleID="Default"><Data ss:Type="String">Label</Data></Cell>`);
    if (s.rows[0]?.debitCents !== undefined) {
      rows.push(`<Cell ss:StyleID="Default"><Data ss:Type="String">Debit</Data></Cell>`);
      rows.push(`<Cell ss:StyleID="Default"><Data ss:Type="String">Credit</Data></Cell>`);
    } else {
      rows.push(`<Cell ss:StyleID="Default"><Data ss:Type="String">Amount</Data></Cell>`);
      rows.push(`<Cell ss:StyleID="Default"><Data ss:Type="String">Count</Data></Cell>`);
    }
    rows.push(`</Row>`);
    for (const r of s.rows) {
      rows.push(
        `<Row><Cell ss:StyleID="Default"><Data ss:Type="String">${escapeXml(r.label)}</Data></Cell>`,
      );
      if (r.debitCents !== undefined) {
        rows.push(
          `<Cell ss:StyleID="Default"><Data ss:Type="Number">${r.debitCents ?? 0}</Data></Cell>`,
        );
        rows.push(
          `<Cell ss:StyleID="Default"><Data ss:Type="Number">${r.creditCents ?? 0}</Data></Cell>`,
        );
      } else {
        rows.push(
          `<Cell ss:StyleID="Default"><Data ss:Type="Number">${r.amountCents ?? 0}</Data></Cell>`,
        );
        rows.push(
          `<Cell ss:StyleID="Default"><Data ss:Type="Number">${r.count ?? 0}</Data></Cell>`,
        );
      }
      rows.push(`</Row>`);
    }
    rows.push(`<Row/>`);
  }
  rows.push(`<Row><Cell ss:StyleID="Default"><Data ss:Type="String">Totals</Data></Cell></Row>`);
  for (const [k, v] of Object.entries(f.totals)) {
    rows.push(
      `<Row><Cell ss:StyleID="Default"><Data ss:Type="String">${escapeXml(k)}</Data></Cell>`,
    );
    rows.push(`<Cell ss:StyleID="Default"><Data ss:Type="Number">${v}</Data></Cell></Row>`);
  }
  rows.push(`</Table></Worksheet></Workbook>`);
  return Buffer.from(rows.join('\n'), 'utf8');
}

/** A stored version's figures as a PDF document (pdf-lib). */
async function figuresPdf(
  f: BookkeepingReportFigures,
  context: { client: string; period: string; basis: string; source: string },
): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([612, 792]);
  const { height } = page.getSize();
  const fontSize = 10;
  const lineHeight = 14;
  let y = height - 50;

  page.drawText(`Bookkeeping Report`, { x: 50, y, size: 16 });
  y -= lineHeight * 1.5;
  page.drawText(`Client: ${context.client}`, { x: 50, y, size: fontSize });
  y -= lineHeight;
  page.drawText(`Period: ${context.period}`, { x: 50, y, size: fontSize });
  y -= lineHeight;
  page.drawText(`Basis: ${context.basis}`, { x: 50, y, size: fontSize });
  y -= lineHeight;
  page.drawText(`Source: ${context.source}`, { x: 50, y, size: fontSize });
  y -= lineHeight * 2;

  for (const s of f.sections) {
    page.drawText(s.title, { x: 50, y, size: fontSize + 1 });
    y -= lineHeight;
    for (const r of s.rows) {
      const label = r.label;
      const debit = r.debitCents !== undefined ? moneyC(r.debitCents) : moneyC(r.amountCents);
      const credit =
        r.debitCents !== undefined ? moneyC(r.creditCents ?? 0) : String(r.count ?? '');
      page.drawText(label, { x: 50, y, size: fontSize });
      page.drawText(debit, { x: 300, y, size: fontSize });
      page.drawText(credit, { x: 400, y, size: fontSize });
      y -= lineHeight;
      if (y < 60) {
        const p2 = pdfDoc.addPage([612, 792]);
        y = p2.getSize().height - 50;
      }
    }
    y -= lineHeight;
  }

  page.drawText('Totals', { x: 50, y, size: fontSize + 1 });
  y -= lineHeight;
  for (const [k, v] of Object.entries(f.totals)) {
    page.drawText(k, { x: 50, y, size: fontSize });
    page.drawText(String(v), { x: 300, y, size: fontSize });
    y -= lineHeight;
  }

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
