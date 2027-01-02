import { createHash, randomUUID } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  PAYROLL_YEAR_END_STEPS,
  type AddPayrollReportRequest,
  type PayrollFilingList,
  type PayrollFilingsQuery,
  type PayrollReport,
  type PayrollReportList,
  type PayrollReportPublished,
  type PayrollReportsQuery,
  type PayrollYearEnd,
  type PayrollYearEndQuery,
  type PayrollYearEndStepState,
  type SavePayrollYearEndRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { REPORT_FILES, type ReportFiles } from '../reports/report-files.js';
import { toPdf } from '../reports/report-formats.js';
import { DOCUMENTS_CONFIG, type DocumentsConfig } from '../storage/config.js';
import { LIVE_DOCUMENT } from '../storage/document-records.js';
import { isUniqueViolation, memberNames } from '../workspaces/common.js';
import {
  findPayrollClient,
  iso,
  memberRefOf,
  type PayrollActor,
  reachWhere,
  skipTake,
} from './payroll.mappers.js';
import {
  csvRow,
  day,
  dollars,
  errors,
  inFirm,
  mapPayrollDbError,
  toDay,
} from './payroll.shared.js';

type ReportRow = Prisma.PayrollReportGetPayload<object>;

const SOURCES = new Set(['provider', 'import', 'generated'] as const);

const toReport = (
  r: ReportRow,
  names: Map<string, string>,
  files: Map<string, string> = new Map(),
): PayrollReport => ({
  id: r.id,
  kind: r.kind,
  runId: r.runId,
  periodStart: day(r.periodStart) as string,
  periodEnd: day(r.periodEnd) as string,
  version: r.version,
  documentId: r.documentId,
  fileName: r.documentId ? (files.get(r.documentId) ?? null) : null,
  source: SOURCES.has(r.source as 'import') ? (r.source as PayrollReport['source']) : 'import',
  pulledAt: r.pulledAt.toISOString(),
  requestedBy: memberRefOf(names, r.requestedByUserId),
  status: r.status,
  generatedAt: iso(r.generatedAt),
  generatedBy: memberRefOf(names, r.generatedByUserId),
  publishedAt: iso(r.publishedAt),
  publishedBy: memberRefOf(names, r.publishedByUserId),
});

/** Every member a report names (requested, generated, published by). */
const peopleOf = (rows: ReportRow[]) =>
  rows.flatMap((r) => [r.requestedByUserId, r.generatedByUserId, r.publishedByUserId]);

/** Flow-N8: the run lines a generated report shows, in the order of the run's CSV. */
const REPORT_LINE_SELECT = {
  hours: true,
  regularPayCents: true,
  overtimePayCents: true,
  otherEarningsCents: true,
  deductionsCents: true,
  totalPayCents: true,
  worker: { select: { displayName: true, workerType: true } },
} satisfies Prisma.PayrollRunLineSelect;
type ReportLine = Prisma.PayrollRunLineGetPayload<{ select: typeof REPORT_LINE_SELECT }>;

const REPORT_RUN_SELECT = {
  id: true,
  status: true,
  periodStart: true,
  periodEnd: true,
  payDate: true,
  figuresConfirmed: true,
  providerConfirmation: true,
  grossCents: true,
  employeeTaxesCents: true,
  deductionsCents: true,
  netCents: true,
  employerTaxesCents: true,
  employerCostsCents: true,
  totalCostCents: true,
  payrollClient: {
    select: {
      id: true,
      clientId: true,
      engagementId: true,
      status: true,
      client: { select: { displayName: true } },
    },
  },
} satisfies Prisma.PayrollRunSelect;
type ReportRun = Prisma.PayrollRunGetPayload<{ select: typeof REPORT_RUN_SELECT }>;

const WORKER_TYPE: Record<string, string> = {
  FULL_TIME: 'Full-time',
  PART_TIME: 'Part-time',
  CONTRACTOR: 'Contractor',
};

const LINE_COLUMNS = [
  { key: 'worker', label: 'Worker', type: 'TEXT' },
  { key: 'type', label: 'Type', type: 'TEXT' },
  { key: 'hours', label: 'Hours', type: 'NUMBER' },
  { key: 'regular', label: 'Regular pay', type: 'MONEY' },
  { key: 'overtime', label: 'Overtime', type: 'MONEY' },
  { key: 'other', label: 'Other earnings', type: 'MONEY' },
  { key: 'deductions', label: 'Deductions', type: 'MONEY' },
  { key: 'total', label: 'Total pay', type: 'MONEY' },
] as const;
type LineKey = (typeof LINE_COLUMNS)[number]['key'];

/** The lines' sums, column by column; null where no line has the amount. */
function lineTotals(lines: ReportLine[]) {
  const sum = (pick: (l: ReportLine) => number | null) =>
    lines.reduce<number | null>((t, l) => {
      const v = pick(l);
      return v === null ? t : (t ?? 0) + v;
    }, null);
  return {
    hours: lines.length ? lines.reduce((t, l) => t + Number(l.hours), 0) : null,
    regular: sum((l) => l.regularPayCents),
    overtime: sum((l) => l.overtimePayCents),
    other: sum((l) => l.otherEarningsCents),
    deductions: sum((l) => l.deductionsCents),
    total: sum((l) => l.totalPayCents),
  };
}

/** The provider-confirmed run totals, label and cents (null: not supplied). */
const runTotals = (run: ReportRun): [string, number | null][] => [
  ['Gross pay', run.grossCents],
  ['Employee taxes', run.employeeTaxesCents],
  ['Deductions', run.deductionsCents],
  ['Net pay', run.netCents],
  ['Employer taxes', run.employerTaxesCents],
  ['Employer costs', run.employerCostsCents],
  ['Total payroll cost', run.totalCostCents],
];

/** Flow-N8: a run counts as provider-confirmed as provider-state.ts reads it on the screens. */
const providerConfirmed = (run: {
  figuresConfirmed: boolean;
  providerConfirmation: string | null;
}) => run.figuresConfirmed || run.providerConfirmation !== null;

/** The report's file name: the report and its period, never an amount or a worker's name. */
const reportFileName = (run: ReportRun, version: number) =>
  `Payroll Report ${day(run.periodStart)} to ${day(run.periodEnd)}${version > 1 ? ` v${version}` : ''}.pdf`;

/** Flow-N8: the run's lines and totals as the report's PDF (money in cents; the writer shows dollars). */
async function reportPdf(
  run: ReportRun,
  lines: ReportLine[],
  generatedAt: Date,
  timezone: string,
): Promise<Buffer> {
  const row = (cells: Partial<Record<LineKey, string | number | null>>) => ({
    cells: {
      worker: null,
      type: null,
      hours: null,
      regular: null,
      overtime: null,
      other: null,
      deductions: null,
      total: null,
      ...cells,
    },
    links: [],
  });
  const t = lineTotals(lines);
  const all = [
    row({ worker: 'Client', type: run.payrollClient.client.displayName }),
    row({ worker: 'Pay date', type: day(run.payDate) }),
    row({ worker: 'Source', type: 'Provider-confirmed payroll' }),
    ...lines.map((l) =>
      row({
        worker: l.worker.displayName,
        type: WORKER_TYPE[l.worker.workerType] ?? l.worker.workerType,
        hours: Number(l.hours),
        regular: l.regularPayCents,
        overtime: l.overtimePayCents,
        other: l.otherEarningsCents,
        deductions: l.deductionsCents,
        total: l.totalPayCents,
      }),
    ),
    row({ worker: 'Totals', ...t }),
    ...runTotals(run).map(([label, cents]) =>
      row({ worker: label, type: cents === null ? 'Not supplied' : null, total: cents }),
    ),
  ];
  return toPdf(
    {
      columns: LINE_COLUMNS.map((c) => ({ ...c, locked: false, sortable: false })),
      all,
      totals: null,
    },
    {
      title: 'Payroll Report',
      range: {
        from: day(run.periodStart) as string,
        to: day(run.periodEnd) as string,
        timezone,
        label: `Pay period ${day(run.periodStart)} to ${day(run.periodEnd)}`,
      },
      kpis: [],
      generatedAt,
    },
  );
}

/** Flow-N8: the same lines and totals as a CSV. */
function reportCsv(run: ReportRun, lines: ReportLine[]): string {
  const t = lineTotals(lines);
  const money = dollars;
  const rows = [
    csvRow(['Pay period start', 'Pay period end', 'Pay date']),
    csvRow([day(run.periodStart), day(run.periodEnd), day(run.payDate)]),
    csvRow(LINE_COLUMNS.map((c) => c.label)),
    ...lines.map((l) =>
      csvRow([
        l.worker.displayName,
        WORKER_TYPE[l.worker.workerType] ?? l.worker.workerType,
        Number(l.hours),
        money(l.regularPayCents),
        money(l.overtimePayCents),
        money(l.otherEarningsCents),
        money(l.deductionsCents),
        money(l.totalPayCents),
      ]),
    ),
    csvRow([
      'Totals',
      '',
      t.hours ?? '',
      money(t.regular),
      money(t.overtime),
      money(t.other),
      money(t.deductions),
      money(t.total),
    ]),
    csvRow(['Run totals (provider-confirmed)', 'Amount']),
    ...runTotals(run).map(([label, cents]) => csvRow([label, money(cents)])),
  ];
  return `${rows.join('\r\n')}\r\n`;
}

/** Review 2 (B01): the attached files' names (this firm's documents only), by document id. */
async function fileNames(tx: TxClient, businessId: string, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map<string, string>();
  const docs = await tx.document.findMany({
    where: { businessId, id: { in: wanted } },
    select: { id: true, fileName: true },
  });
  return new Map(docs.map((d) => [d.id, d.fileName]));
}

const STATES = new Set<PayrollYearEndStepState>(['NOT_STARTED', 'IN_PROGRESS', 'DONE']);

/** The stored `items` map as the ordered checklist; steps never saved are NOT_STARTED. */
function checklist(items: unknown) {
  const stored = (items && typeof items === 'object' ? items : {}) as Record<string, unknown>;
  return PAYROLL_YEAR_END_STEPS.map((step) => ({
    step,
    state: STATES.has(stored[step] as PayrollYearEndStepState)
      ? (stored[step] as PayrollYearEndStepState)
      : ('NOT_STARTED' as const),
  }));
}

/**
 * Filing visibility, the payroll report library and the year-end checklist of a payroll client.
 * Filings are read-only here: they show only what the provider or an import confirmed (the
 * database refuses FILED or PAID without it), and nothing is inferred from a Firmivra task.
 */
@Injectable()
export class PayrollRecordsService {
  private readonly logger = new Logger(PayrollRecordsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
    @Inject(DOCUMENTS_CONFIG) private readonly documents: DocumentsConfig,
  ) {}

  async filings(
    businessId: string,
    actor: PayrollActor,
    id: string,
    q: z.output<typeof PayrollFilingsQuery>,
  ): Promise<PayrollFilingList> {
    const rows = await inFirm(this.database, businessId, async (tx) => {
      await findPayrollClient(tx, businessId, actor, id);
      return tx.payrollFiling.findMany({
        where: {
          businessId,
          payrollClientId: id,
          ...(q.status ? { status: q.status } : {}),
          ...(q.year
            ? { periodEnd: { gte: toDay(`${q.year}-01-01`), lte: toDay(`${q.year}-12-31`) } }
            : {}),
        },
        orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        take: 500,
      });
    });
    await this.audit.log(
      'payroll.filings.listed',
      { type: 'payroll_client', id },
      { count: rows.length },
    );
    return {
      items: rows.map((f) => ({
        id: f.id,
        form: f.form,
        jurisdiction: f.jurisdiction,
        periodStart: day(f.periodStart) as string,
        periodEnd: day(f.periodEnd) as string,
        dueOn: day(f.dueOn),
        status: f.status,
        paymentStatus: f.paymentStatus,
        confirmationRef: f.confirmationRef,
        source: f.source === 'provider' ? 'provider' : f.source === 'import' ? 'import' : null,
        sourceSyncedAt: iso(f.sourceSyncedAt),
        confirmedAt: iso(f.confirmedAt),
      })),
      counts: {
        upcoming: rows.filter((f) => f.status === 'UPCOMING' || f.status === 'IN_PROGRESS').length,
        filed: rows.filter((f) => f.status === 'FILED' || f.status === 'PAID').length,
        needsAttention: rows.filter((f) => f.status === 'NEEDS_ATTENTION' || f.status === 'FAILED')
          .length,
      },
    };
  }

  async reports(
    businessId: string,
    actor: PayrollActor,
    id: string,
    q: z.output<typeof PayrollReportsQuery>,
  ): Promise<PayrollReportList> {
    const { rows, total, names, files } = await inFirm(this.database, businessId, async (tx) => {
      await findPayrollClient(tx, businessId, actor, id);
      const where: Prisma.PayrollReportWhereInput = {
        businessId,
        payrollClientId: id,
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.runId ? { runId: q.runId } : {}),
      };
      const [rows, total] = await Promise.all([
        tx.payrollReport.findMany({
          where,
          orderBy: [{ pulledAt: 'desc' }, { id: 'desc' }],
          ...skipTake(q),
        }),
        tx.payrollReport.count({ where }),
      ]);
      return {
        rows,
        total,
        names: await memberNames(tx, businessId, peopleOf(rows)),
        files: await fileNames(
          tx,
          businessId,
          rows.map((r) => r.documentId),
        ),
      };
    });
    await this.audit.log(
      'payroll.reports.listed',
      { type: 'payroll_client', id },
      { count: rows.length },
    );
    return {
      items: rows.map((r) => toReport(r, names, files)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  /** Adds a provider report (a vault document) to the library as the next version of its kind and period. */
  async addReport(
    businessId: string,
    actor: PayrollActor,
    id: string,
    body: z.output<typeof AddPayrollReportRequest>,
  ): Promise<PayrollReport> {
    return inFirm(this.database, businessId, async (tx) => {
      const pc = await findPayrollClient(tx, businessId, actor, id);
      if (pc.status === 'ARCHIVED') throw errors.clientState('This payroll client is archived');
      const document = await tx.document.findFirst({
        where: { businessId, id: body.documentId, clientId: pc.clientId },
        select: { id: true },
      });
      if (!document) throw errors.notThisClients('document');
      if (body.runId) {
        const run = await tx.payrollRun.findFirst({
          where: { businessId, id: body.runId, payrollClientId: id },
          select: { id: true },
        });
        if (!run) throw errors.notThisClients('run');
      }
      const same = {
        payrollClientId: id,
        kind: body.kind,
        periodStart: toDay(body.periodStart),
        periodEnd: toDay(body.periodEnd),
      };
      const last = await tx.payrollReport.aggregate({
        where: { businessId, ...same },
        _max: { version: true },
      });
      let row;
      try {
        row = await tx.payrollReport.create({
          data: {
            businessId,
            ...same,
            version: (last._max.version ?? 0) + 1,
            runId: body.runId ?? null,
            documentId: body.documentId,
            source: 'import',
            requestedByUserId: actor.userId,
          },
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw errors.duplicate('This report version was just added. Reload and try again.');
        throw e;
      }
      await this.audit.logIn(
        tx,
        'payroll.report.added',
        { type: 'payroll_report', id: row.id },
        {
          payrollClientId: id,
          clientId: pc.clientId,
          kind: body.kind,
          version: row.version,
        },
      );
      return toReport(
        row,
        await memberNames(tx, businessId, [actor.userId]),
        await fileNames(tx, businessId, [row.documentId]),
      );
    }).catch(mapPayrollDbError);
  }

  /**
   * Payroll Review 3 Flow-N8, Generate Payroll Report: a DRAFT Payroll Register of a COMPLETED,
   * provider-confirmed run (409 RUN_NOT_CONFIRMED otherwise), the next version of its period, with
   * a PDF of the run's lines and totals filed in the client's documents for the firm only
   * (INTERNAL: the client sees it once it is published). The file is stored before the
   * transaction (no S3 call inside one); a failed store is 503 and records nothing. Audited.
   */
  async generateReport(
    businessId: string,
    actor: PayrollActor,
    runId: string,
  ): Promise<PayrollReport> {
    const { run, lines, timezone } = await inFirm(this.database, businessId, async (tx) => {
      const run = await tx.payrollRun.findFirst({
        where: { AND: [{ businessId, id: runId }, { payrollClient: reachWhere(actor) }] },
        select: REPORT_RUN_SELECT,
      });
      if (!run) throw errors.notFound();
      if (run.payrollClient.status === 'ARCHIVED')
        throw errors.clientState('This payroll client is archived');
      if (run.status !== 'COMPLETED' || !providerConfirmed(run)) throw errors.runNotConfirmed();
      const lines = await tx.payrollRunLine.findMany({
        where: { businessId, runId, status: { not: 'EXCLUDED' } },
        select: REPORT_LINE_SELECT,
        orderBy: [{ worker: { displayName: 'asc' } }, { id: 'asc' }],
      });
      return { run, lines, timezone: await firmTimeZone(tx, businessId) };
    });
    const generatedAt = new Date();
    const bytes = await reportPdf(run, lines, generatedAt, timezone);
    const key = `tenant/${businessId}/documents/${randomUUID()}`;
    try {
      await this.files.put(key, bytes, 'application/pdf');
    } catch {
      throw new HttpException(
        {
          code: 'FILE_STORE_UNAVAILABLE',
          message: 'The report could not be saved. Try again shortly.',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const pc = run.payrollClient;
    return inFirm(this.database, businessId, async (tx) => {
      const same = {
        payrollClientId: pc.id,
        kind: 'REGISTER' as const,
        periodStart: run.periodStart,
        periodEnd: run.periodEnd,
      };
      const last = await tx.payrollReport.aggregate({
        where: { businessId, ...same },
        _max: { version: true },
      });
      const version = (last._max.version ?? 0) + 1;
      const doc = await tx.document.create({
        data: {
          businessId,
          clientId: pc.clientId,
          engagementId: pc.engagementId,
          // The firm's until published (Publish Report to Client shares it).
          direction: 'INTERNAL',
          fileName: reportFileName(run, version),
          contentType: 'application/pdf',
          sizeBytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          s3Key: key,
          uploadedByUserId: actor.userId,
        },
        select: { id: true },
      });
      // A new document starts PENDING (the database insists); local mode scans it at once, as
      // an upload (GuardDuty scans the stored object otherwise).
      if (this.documents.scanMode === 'local') {
        await tx.document.update({
          where: { id: doc.id },
          data: { scanStatus: 'CLEAN', scannedAt: generatedAt },
        });
      }
      let row;
      try {
        row = await tx.payrollReport.create({
          data: {
            businessId,
            ...same,
            version,
            runId: run.id,
            documentId: doc.id,
            source: 'generated',
            pulledAt: generatedAt,
            requestedByUserId: actor.userId,
            generatedAt,
            generatedByUserId: actor.userId,
          },
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw errors.duplicate('This report was just generated. Reload and try again.');
        throw e;
      }
      await this.audit.logIn(
        tx,
        'payroll.report.generated',
        { type: 'payroll_report', id: row.id },
        {
          payrollClientId: pc.id,
          clientId: pc.clientId,
          runId: run.id,
          documentId: doc.id,
          kind: row.kind,
          version: row.version,
          lines: lines.length,
        },
      );
      return toReport(
        row,
        await memberNames(tx, businessId, [actor.userId]),
        await fileNames(tx, businessId, [doc.id]),
      );
    }).catch(mapPayrollDbError);
  }

  /**
   * Payroll Review 3 Flow-N8, Publish Report to Client: DRAFT to PUBLISHED once (409
   * REPORT_PUBLISHED after; the database allows only that change), its file shared with the
   * client so the portal's documents show it, then one notice to the client's portal login: a
   * bell item and one email with a secure portal link only (no amounts, no worker names, no
   * attachment; once per report by its event key). A failed notice never undoes the publish.
   * Audited, with ids only.
   * Flow-N4: in EMPLOYER mode the company publishes to its own team only (the members who may
   * open this payroll): the file stays firm-only, no client portal shows it and no email is sent.
   */
  async publishReport(
    businessId: string,
    actor: PayrollActor,
    id: string,
  ): Promise<PayrollReportPublished> {
    const { report, documentId, clientId, internalOnly } = await inFirm(
      this.database,
      businessId,
      async (tx) => {
        const row = await tx.payrollReport.findFirst({
          where: { AND: [{ businessId, id }, { payrollClient: reachWhere(actor) }] },
          include: { payrollClient: { select: { clientId: true, status: true } } },
        });
        if (!row) throw errors.notFound();
        if (row.status === 'PUBLISHED') throw errors.reportPublished();
        if (row.payrollClient.status === 'ARCHIVED')
          throw errors.clientState('This payroll client is archived');
        const clientId = row.payrollClient.clientId;
        const doc = row.documentId
          ? await tx.document.findFirst({
              where: { businessId, id: row.documentId, clientId, ...LIVE_DOCUMENT },
              select: {
                id: true,
                direction: true,
                scanStatus: true,
                folder: { select: { scope: true } },
              },
            })
          : null;
        if (!doc) throw errors.reportNoFile('This report has no file to publish');
        if (doc.scanStatus !== 'CLEAN')
          throw errors.reportNoFile(
            doc.scanStatus === 'PENDING'
              ? 'The report file is still being checked. Try again in a minute.'
              : 'The report file could not be checked, so it cannot be published',
          );
        const settings = await tx.payrollSettings.findUnique({
          where: { businessId },
          select: { mode: true },
        });
        const internalOnly = settings?.mode === 'EMPLOYER';
        if (!internalOnly && doc.direction === 'INTERNAL' && doc.folder?.scope === 'FIRM')
          throw errors.reportNoFile(
            'Move the report file out of the firm folder before publishing',
          );
        const now = new Date();
        // Once: a publish racing this one finds the report published and stops here.
        const changed = await tx.payrollReport.updateMany({
          where: { businessId, id, status: 'DRAFT' },
          data: { status: 'PUBLISHED', publishedAt: now, publishedByUserId: actor.userId },
        });
        if (changed.count !== 1) throw errors.reportPublished();
        const shared = !internalOnly && doc.direction === 'INTERNAL';
        if (shared) {
          await tx.document.update({
            where: { id: doc.id },
            data: { direction: 'FIRM_TO_CLIENT' },
          });
          await this.audit.logIn(
            tx,
            'document.visibility_changed',
            { type: 'document', id: doc.id },
            { clientId, from: 'INTERNAL', to: 'FIRM_TO_CLIENT' },
            { businessId },
          );
        }
        await this.audit.logIn(
          tx,
          'payroll.report.published',
          { type: 'payroll_report', id },
          {
            payrollClientId: row.payrollClientId,
            clientId,
            documentId: doc.id,
            kind: row.kind,
            version: row.version,
            shared,
            ...(internalOnly ? { internalOnly: true } : {}),
          },
        );
        const fresh = await tx.payrollReport.findUniqueOrThrow({ where: { id } });
        return {
          report: toReport(
            fresh,
            await memberNames(tx, businessId, peopleOf([fresh])),
            await fileNames(tx, businessId, [doc.id]),
          ),
          documentId: doc.id,
          clientId,
          internalOnly,
        };
      },
    ).catch(mapPayrollDbError);
    if (internalOnly) return { report, emailed: false, internalOnly: true };
    const emailed = await this.tellClient(businessId, actor, id, documentId, clientId);
    return { report, emailed };
  }

  /**
   * The client's notice of a published report: a bell item and one email to the client's ACTIVE
   * PRIMARY portal login (the Notifier's rule for a client event), with the portal link only.
   * Once per report (its event key). Whether it reached anyone is audited, never what it said.
   */
  private async tellClient(
    businessId: string,
    actor: PayrollActor,
    reportId: string,
    documentId: string,
    clientId: string,
  ): Promise<boolean> {
    try {
      const result = await this.notifier.notify({
        businessId,
        event: 'payroll-report.published',
        recordId: documentId,
        eventKey: `payroll-report.published:${reportId}`,
        actorUserId: actor.userId,
        channels: { inApp: true, email: true, sms: false },
      });
      const emailed = result.written > 0 && !result.failed;
      await this.audit.log(
        'payroll.report.client_notified',
        { type: 'payroll_report', id: reportId },
        {
          clientId,
          documentId,
          channels: emailed ? ['EMAIL', 'PORTAL'] : [],
          written: result.written,
          ...(result.failed ? { failed: true } : {}),
        },
      );
      return emailed;
    } catch (error) {
      this.logger.warn(
        `payroll-report.published for report ${reportId} not sent (${errorName(error)})`,
      );
      return false;
    }
  }

  /**
   * Flow-N8: a report's run lines and totals as a CSV (Export CSV on the Reports tab). Only a
   * report of a run (409 REPORT_NO_RUN otherwise). Holds pay: audited.
   */
  async exportReport(businessId: string, actor: PayrollActor, id: string): Promise<string> {
    const { run, lines } = await inFirm(this.database, businessId, async (tx) => {
      const row = await tx.payrollReport.findFirst({
        where: { AND: [{ businessId, id }, { payrollClient: reachWhere(actor) }] },
        select: {
          runId: true,
          payrollClientId: true,
          payrollClient: { select: { clientId: true } },
        },
      });
      if (!row) throw errors.notFound();
      if (!row.runId) throw errors.reportNoRun();
      const run = await tx.payrollRun.findFirstOrThrow({
        where: { businessId, id: row.runId },
        select: REPORT_RUN_SELECT,
      });
      const lines = await tx.payrollRunLine.findMany({
        where: { businessId, runId: row.runId, status: { not: 'EXCLUDED' } },
        select: REPORT_LINE_SELECT,
        orderBy: [{ worker: { displayName: 'asc' } }, { id: 'asc' }],
      });
      await this.audit.logIn(
        tx,
        'payroll.report.exported',
        { type: 'payroll_report', id },
        {
          payrollClientId: row.payrollClientId,
          clientId: row.payrollClient.clientId,
          count: lines.length,
        },
      );
      return { run, lines };
    });
    return reportCsv(run, lines);
  }

  async yearEnd(
    businessId: string,
    actor: PayrollActor,
    id: string,
    q: z.output<typeof PayrollYearEndQuery>,
  ): Promise<PayrollYearEnd> {
    const taxYear = q.taxYear ?? new Date().getUTCFullYear() - 1;
    const { row, names } = await inFirm(this.database, businessId, async (tx) => {
      await findPayrollClient(tx, businessId, actor, id);
      const row = await tx.payrollYearEnd.findUnique({
        where: { payrollClientId_taxYear: { payrollClientId: id, taxYear } },
      });
      return { row, names: await memberNames(tx, businessId, [row?.deliveredByUserId ?? null]) };
    });
    await this.audit.log('payroll.year_end.viewed', { type: 'payroll_client', id }, { taxYear });
    return this.toYearEnd(taxYear, row, names);
  }

  private toYearEnd(
    taxYear: number,
    row: Prisma.PayrollYearEndGetPayload<object> | null,
    names: Map<string, string>,
  ): PayrollYearEnd {
    return {
      taxYear,
      status: row?.status ?? 'NOT_STARTED',
      items: checklist(row?.items),
      exceptionsNote: row?.exceptionsNote ?? null,
      reconciledAt: iso(row?.reconciledAt ?? null),
      deliveredAt: iso(row?.deliveredAt ?? null),
      deliveredBy: memberRefOf(names, row?.deliveredByUserId ?? null),
      updatedAt: iso(row?.updatedAt ?? null),
    };
  }

  /** Sets year-end steps; the status follows (reconciled, then delivered; delivery needs reconciliation). */
  async saveYearEnd(
    businessId: string,
    actor: PayrollActor,
    id: string,
    taxYear: number,
    body: z.output<typeof SavePayrollYearEndRequest>,
  ): Promise<PayrollYearEnd> {
    const { row, names } = await inFirm(this.database, businessId, async (tx) => {
      const pc = await findPayrollClient(tx, businessId, actor, id);
      if (pc.status === 'ARCHIVED') throw errors.clientState('This payroll client is archived');
      const current = await tx.payrollYearEnd.findUnique({
        where: { payrollClientId_taxYear: { payrollClientId: id, taxYear } },
      });
      const state = new Map(checklist(current?.items).map((i) => [i.step, i.state]));
      for (const item of body.items ?? []) state.set(item.step, item.state);
      const reconciled = state.get('RECONCILIATION') === 'DONE';
      const delivered = state.get('CLIENT_DELIVERY') === 'DONE';
      if (delivered && !reconciled) {
        throw errors.invalid('items', 'Reconcile the year before delivering it to the client');
      }
      const started = [...state.values()].some((s) => s !== 'NOT_STARTED');
      const status = delivered
        ? 'DELIVERED'
        : reconciled
          ? 'RECONCILED'
          : started
            ? 'IN_PROGRESS'
            : 'NOT_STARTED';
      const now = new Date();
      const items = Object.fromEntries(state);
      const data = {
        status,
        items,
        ...(body.exceptionsNote !== undefined ? { exceptionsNote: body.exceptionsNote } : {}),
        reconciledAt: reconciled ? (current?.reconciledAt ?? now) : null,
        deliveredAt: delivered ? (current?.deliveredAt ?? now) : null,
        deliveredByUserId: delivered ? (current?.deliveredByUserId ?? actor.userId) : null,
      } as const;
      const row = await tx.payrollYearEnd.upsert({
        where: { payrollClientId_taxYear: { payrollClientId: id, taxYear } },
        create: { businessId, payrollClientId: id, taxYear, ...data },
        update: data,
      });
      await this.audit.logIn(
        tx,
        'payroll.year_end.saved',
        { type: 'payroll_client', id },
        {
          clientId: pc.clientId,
          taxYear,
          status,
        },
      );
      return { row, names: await memberNames(tx, businessId, [row.deliveredByUserId]) };
    }).catch(mapPayrollDbError);
    return this.toYearEnd(taxYear, row, names);
  }
}
