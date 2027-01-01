import { randomUUID } from 'node:crypto';
import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Database, Prisma } from '@firmivra/db';
import type {
  AutomationLogExport,
  AutomationRunDetail,
  AutomationRunPage,
  AutomationRunsSummary,
  ReportKpi,
} from '@firmivra/types';
import type { z } from 'zod';
import { zonedInstant } from '../appointments/calendar.js';
import { AuditService } from '../audit/audit.service.js';
import { likeEscape } from '../clients/clients.service.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { memberNames, memberRef, notFound } from '../workspaces/common.js';
import { AUTOMATION_FILES, type AutomationFiles } from './automation-files.js';
import { autoErrors, iso } from './automations.common.js';
import { type AutoCtx, AutomationsReadService, runInclude } from './automations-read.service.js';
import type { ExportBody, RerunBody, RunsQuery } from './automations-input.js';
import { toPdf } from '../reports/report-formats.js';
import { actionOf, MODULES } from './catalog.js';
import { AutomationEngine, occurrenceOf } from './engine.service.js';
import { currentActionType, matches, viewOf } from './logic.js';
import { loadCandidates } from './matching.js';

type Out<S extends z.ZodType> = z.output<S>;

const MAX_EXPORT_ROWS = 50_000;
const BOM = String.fromCharCode(0xfeff);
const URL_SECONDS = 300;
/**
 * Automations Review Two R06: a run where some actions failed (PARTIAL_SUCCESS) is never shown as
 * successful: it is under Failed, in the Failed count and in a Failed export, with its "Partial"
 * status on the row. Successful is only a run where everything that ran succeeded.
 */
const TABS: Record<string, Prisma.AutomationRunWhereInput> = {
  all: {},
  success: { status: 'SUCCESS' },
  failed: { status: { in: ['FAILED', 'PARTIAL_SUCCESS'] } },
  skipped: { status: 'SKIPPED' },
  pending: { status: { in: ['PENDING', 'RUNNING'] } },
};

/** R07: "The client (trigger)", "Task created": a record kind in words, never a code. */
const KIND_WORDS: Record<string, string> = {
  client: 'Client',
  lead: 'Lead',
  task: 'Task',
  note: 'Note',
  invoice: 'Invoice',
  intake: 'Intake form',
  document: 'Document',
  document_request: 'Document request',
  tax_return: 'Tax return',
  tax_plan: 'Tax plan',
  appointment: 'Appointment',
  deadline: 'Deadline',
  membership: 'Team member',
  communication: 'Communication',
};

/** Automations Review 3 R25: a run's status as the logs page shows it. */
const STATUS_WORDS: Record<string, string> = {
  SUCCESS: 'Success',
  PARTIAL_SUCCESS: 'Partial',
  FAILED: 'Failed',
  SKIPPED: 'Skipped',
  PENDING: 'Pending',
  RUNNING: 'Running',
};

/** R25: the columns of a log export, in CSV and PDF alike. */
const EXPORT_COLUMNS = [
  { key: 'rule', label: 'Rule', type: 'TEXT' },
  { key: 'version', label: 'Version', type: 'NUMBER' },
  { key: 'status', label: 'Status', type: 'TEXT' },
  { key: 'module', label: 'Module', type: 'TEXT' },
  { key: 'record', label: 'Record', type: 'TEXT' },
  { key: 'client', label: 'Client', type: 'TEXT' },
  { key: 'actions', label: 'Actions', type: 'NUMBER' },
  { key: 'succeeded', label: 'Succeeded', type: 'NUMBER' },
  { key: 'failed', label: 'Failed', type: 'NUMBER' },
  { key: 'error', label: 'Error', type: 'TEXT' },
  { key: 'started', label: 'Started', type: 'TEXT' },
  { key: 'created', label: 'Created', type: 'TEXT' },
  { key: 'run', label: 'Run ID', type: 'TEXT' },
] as const;
type ExportKey = (typeof EXPORT_COLUMNS)[number]['key'];
const PDF_COLUMNS = EXPORT_COLUMNS.filter((c) =>
  (['rule', 'status', 'client', 'error', 'started'] as string[]).includes(c.key),
);

/** "2026-12-16 09:05" in the firm's zone. */
function localTime(d: Date, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  return `${p['year']}-${p['month']}-${p['day']} ${p['hour']}:${p['minute']}`;
}
const ymd = (d: Date, timeZone: string) => localTime(d, timeZone).slice(0, 10);

const TAB_WORDS: Record<string, string> = {
  all: 'All runs',
  success: 'Successful runs',
  failed: 'Failed and Partial runs',
  skipped: 'Skipped runs',
  pending: 'Pending runs',
};

/** R25: the filters an export was made with, in words, for the PDF's heading. */
function filterWords(f: Omit<Out<typeof RunsQuery>, 'page' | 'pageSize'>): string {
  return [
    TAB_WORDS[f.tab] ?? f.tab,
    f.module ? `module ${MODULES[f.module]?.label ?? f.module}` : '',
    f.search ? `search "${f.search}"` : '',
    f.ruleId ? 'one rule' : '',
    f.clientId ? 'one client' : '',
    f.dryRun ? 'test runs' : '',
  ]
    .filter(Boolean)
    .join(', ');
}

const kpi = (key: string, label: string, value: number): ReportKpi => ({
  key,
  label,
  type: 'NUMBER',
  value,
  previous: null,
  deltaPercent: null,
  definition: null,
});
const recordLabel = (kind: string, trigger: boolean) => {
  const word = KIND_WORDS[kind] ?? kind.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
  return trigger ? `${word} (what started the run)` : `${word} (from an action)`;
};

const REMEDIATION: Record<string, string> = {
  NO_CONTACT: 'Add an email address to the client, then retry.',
  TEMPLATE_UNAVAILABLE: 'Activate the message template or choose another, then retry.',
  OWNER_UNAVAILABLE: 'Choose a new owner for the rule.',
  NOT_PERMITTED: 'Give the rule’s owner access to the module, or change the owner.',
  NO_CLIENT: 'The record has no client; change the rule’s trigger.',
  CLIENT_ARCHIVED: 'Restore the client, then retry.',
  ACTION_ERROR: 'Try again; if it keeps failing, contact support.',
};

/** The logs: runs with their action log, details, re-run and export. */
@Injectable()
export class RunsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(AUTOMATION_FILES) private readonly files: AutomationFiles,
    private readonly read: AutomationsReadService,
    private readonly audit: AuditService,
    private readonly engine: AutomationEngine,
  ) {}

  private run<T>(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    fn: (ctx: AutoCtx) => Promise<T>,
  ): Promise<T> {
    return this.read.inFirm(businessId, async (tx) =>
      fn(await this.read.ctx(tx, businessId, tenant, userId)),
    );
  }

  private assignedClientScope(ctx: AutoCtx): Prisma.AutomationRunWhereInput {
    // The run history is view-only for Manager and Tax Preparer, who may read the whole firm.
    // Keep the legacy assigned-client boundary only for an actual Staff membership.
    if (ctx.tenant.kind !== 'staff' || ctx.tenant.role !== 'STAFF') return {};
    return { OR: [{ clientId: null }, { client: { assignedUserId: ctx.actor.userId } }] };
  }

  private where(
    ctx: AutoCtx,
    q: Omit<Out<typeof RunsQuery>, 'page' | 'pageSize'>,
    withTab = true,
  ): Prisma.AutomationRunWhereInput {
    const search = q.search ? likeEscape(q.search) : undefined;
    return {
      businessId: ctx.businessId,
      dryRun: q.dryRun ?? false,
      ...(withTab ? (TABS[q.tab] ?? {}) : {}),
      ...(q.ruleId ? { ruleId: q.ruleId } : {}),
      ...(q.module ? { sourceModule: q.module } : {}),
      ...(q.clientId ? { clientId: q.clientId } : {}),
      ...this.assignedClientScope(ctx),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(zonedInstant(ctx.timezone, q.from, 0)) } : {}),
              ...(q.to ? { lt: new Date(zonedInstant(ctx.timezone, q.to, 1_440)) } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            AND: [
              {
                OR: [
                  { rule: { name: { contains: search, mode: 'insensitive' } } },
                  { client: { displayName: { contains: search, mode: 'insensitive' } } },
                ],
              },
            ],
          }
        : {}),
    };
  }

  list(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    q: Out<typeof RunsQuery>,
  ): Promise<AutomationRunPage> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      const where = this.where(ctx, q);
      const [total, rows] = await Promise.all([
        ctx.tx.automationRun.count({ where }),
        ctx.tx.automationRun.findMany({
          where,
          include: runInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]);
      return {
        items: await this.read.runRows(ctx, rows),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  summary(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    q: Out<typeof RunsQuery>,
  ): Promise<AutomationRunsSummary> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      const grouped = await ctx.tx.automationRun.groupBy({
        by: ['status'],
        where: this.where(ctx, q, false),
        _count: { _all: true },
      });
      const n = (...s: string[]) =>
        grouped.filter((g) => s.includes(g.status)).reduce((t, g) => t + g._count._all, 0);
      return {
        total: grouped.reduce((t, g) => t + g._count._all, 0),
        success: n('SUCCESS'),
        failed: n('FAILED', 'PARTIAL_SUCCESS'),
        skipped: n('SKIPPED'),
        pending: n('PENDING', 'RUNNING'),
      };
    });
  }

  private async load(ctx: AutoCtx, id: string) {
    const r = await ctx.tx.automationRun.findFirst({
      where: {
        businessId: ctx.businessId,
        id,
        ...this.assignedClientScope(ctx),
      },
      include: {
        ...runInclude,
        executions: { orderBy: { position: 'asc' } },
        ruleVersion: true,
        rule: { select: { id: true, name: true, currentVersionId: true } },
      },
    });
    if (!r) throw notFound();
    return r;
  }

  private async detailOf(
    ctx: AutoCtx,
    run: Awaited<ReturnType<RunsService['load']>>,
  ): Promise<AutomationRunDetail> {
    const [row] = await this.read.runRows(ctx, [run as never]);
    const names = await memberNames(ctx.tx, ctx.businessId, [run.lastRerunByUserId]);
    const view = viewOf(run.ruleVersion);
    const retryable = run.executions
      .filter((e) => e.status === 'FAILED' && e.retryable)
      .map((e) => e.actionKey);
    return {
      ...(row as NonNullable<typeof row>),
      sourceEventKey: run.sourceEventKey,
      correlationId: run.correlationId,
      depth: run.depth,
      parentRunId: run.parentRunId,
      finishedAt: iso(run.finishedAt),
      error:
        run.errorCode &&
        (run.status === 'FAILED' || run.status === 'PARTIAL_SUCCESS' || run.status === 'SKIPPED')
          ? {
              code: run.errorCode,
              message: run.message ?? 'The run did not finish',
              remediation: REMEDIATION[run.errorCode] ?? null,
            }
          : null,
      actions: run.executions.map((e) => ({
        actionKey: e.actionKey,
        position: e.position,
        type: currentActionType(e.actionType),
        label: actionOf(currentActionType(e.actionType))?.label ?? e.actionType,
        status: e.status,
        attempts: e.attempts,
        retryable: e.retryable,
        errorCode: e.errorCode,
        detail: e.detail,
        scheduledFor: iso(e.scheduledFor),
        result: e.resultKind && e.resultId ? { kind: e.resultKind, id: e.resultId } : null,
        startedAt: iso(e.startedAt),
        finishedAt: iso(e.finishedAt),
      })),
      ruleSnapshot: view,
      ruleChanged: run.rule.currentVersionId !== run.ruleVersionId,
      // Automations Review Two R07: each with a readable label; the page links the ones it can.
      related: [
        ...(run.recordKind && run.recordId
          ? [{ kind: run.recordKind, id: run.recordId, label: recordLabel(run.recordKind, true) }]
          : []),
        ...run.executions
          .filter((e) => e.resultKind && e.resultId)
          .map((e) => ({
            kind: e.resultKind as string,
            id: e.resultId as string,
            label: recordLabel(e.resultKind as string, false),
          })),
      ],
      rerun: {
        count: run.rerunCount,
        lastAt: iso(run.lastRerunAt),
        lastBy: memberRef(names, run.lastRerunByUserId),
        lastReason: run.lastRerunReason,
      },
      retryableActionKeys: retryable,
      canRerun: ctx.perms.write && retryable.length > 0,
    };
  }

  async get(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<AutomationRunDetail> {
    const out = await this.run(businessId, tenant, userId, async (ctx) =>
      this.detailOf(ctx, await this.load(ctx, id)),
    );
    await this.audit.log('automation_run.viewed', { type: 'automation_run', id }, { runId: id });
    return out;
  }

  // ---------- Re-run ----------

  async rerun(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof RerunBody>,
  ): Promise<AutomationRunDetail> {
    const plan = await this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.write) throw autoErrors.forbidden();
      if (body.force && !ctx.perms.manage) throw autoErrors.forbidden();
      const run = await this.load(ctx, id);
      if (run.dryRun) throw autoErrors.rerunNotAllowed('A test run cannot be run again');
      // #81 (Dec 29): the firm's pause holds a run by hand too.
      if (ctx.settings.pausedAt) throw autoErrors.firmPaused();
      const failed = run.executions.filter((e) => e.status === 'FAILED' && e.retryable);
      const keys = body.actionKeys ?? failed.map((e) => e.actionKey);
      if (keys.some((k) => !failed.some((e) => e.actionKey === k)) || keys.length === 0)
        throw autoErrors.rerunNotAllowed('Only failed actions that can be retried are run again');
      if (run.rule.currentVersionId !== run.ruleVersionId && !body.confirmRuleChanged)
        throw autoErrors.rerunNotAllowed(
          'The rule changed since this run; confirm to run it again',
        );
      // The condition has to hold still, unless an Automation Admin forces it.
      let stillMatches = true;
      if (!body.force && run.recordId) {
        const view = viewOf(run.ruleVersion);
        const found = await loadCandidates(
          ctx.tx,
          run.ruleVersion.triggerEvent,
          { timing: 'IMMEDIATE', offsetValue: null, offsetUnit: null },
          {
            businessId,
            now: new Date(),
            today: ctx.today,
            timezone: ctx.timezone,
            since: new Date(0),
            recordId: run.recordId,
            // R32: the event this run is for, not a later one of the same record.
            occurrence: occurrenceOf(run.sourceEventKey),
            limit: 1,
          },
        );
        stillMatches =
          found.length > 0 &&
          matches(
            found[0]!.fields,
            view.matchMode,
            view.conditions.map((c) => ({ ...c, value: c.value ?? undefined })),
            ctx.today,
          );
      }
      if (!stillMatches) {
        const now = new Date();
        for (const e of failed)
          await ctx.tx.automationActionExecution.update({
            where: { id: e.id },
            data: {
              status: 'SKIPPED',
              finishedAt: now,
              errorCode: null,
              detail: 'The record no longer matches the rule',
            },
          });
      }
      await this.audit.logIn(
        ctx.tx,
        'automation_run.rerun',
        { type: 'automation_run', id },
        {
          runId: id,
          ruleId: run.ruleId,
          actionKeys: keys,
          reason: body.reason,
          force: body.force,
          skipped: !stillMatches,
        },
      );
      return { keys, stillMatches };
    });
    if (plan.stillMatches)
      await this.engine.retry(businessId, id, plan.keys, { userId, reason: body.reason });
    else await this.engine.rollup(businessId, id);
    return this.run(businessId, tenant, userId, async (ctx) =>
      this.detailOf(ctx, await this.load(ctx, id)),
    );
  }

  // ---------- Export ----------

  async export(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: Out<typeof ExportBody>,
  ): Promise<AutomationLogExport> {
    const made = await this.run(businessId, tenant, userId, async (ctx) => {
      if (!ctx.perms.export) throw autoErrors.forbidden();
      if (body.filter.ruleId) await this.read.load(ctx, body.filter.ruleId);
      if (body.filter.clientId) {
        const c = await ctx.tx.client.findFirst({
          where: { businessId, id: body.filter.clientId },
          select: { id: true },
        });
        if (!c) throw notFound();
      }
      const where = this.where(ctx, body.filter);
      const total = await ctx.tx.automationRun.count({ where });
      if (total > MAX_EXPORT_ROWS) throw autoErrors.tooManyRows();
      const rows = await ctx.tx.automationRun.findMany({
        where,
        include: runInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      // Automations Review 3 R25: names and words, never ids or codes (the run's id stays last,
      // to find it again), with times in the firm's zone; the same rows in CSV and in PDF.
      const when = (d: Date | null) => (d ? localTime(d, ctx.timezone) : '');
      const table = rows.map((r): Record<ExportKey, string | number> => ({
        rule: r.rule.name,
        version: r.ruleVersion.version,
        status: STATUS_WORDS[r.status] ?? r.status,
        module: MODULES[r.sourceModule]?.label ?? r.sourceModule,
        record: r.recordKind ? (KIND_WORDS[r.recordKind] ?? r.recordKind) : '',
        client: r.client?.displayName ?? '',
        actions: r.executions.length,
        succeeded: r.executions.filter((e) => e.status === 'SUCCESS').length,
        failed: r.executions.filter((e) => e.status === 'FAILED').length,
        error: r.status === 'FAILED' || r.status === 'PARTIAL_SUCCESS' ? (r.message ?? '') : '',
        started: when(r.startedAt),
        created: when(r.createdAt),
        run: r.id,
      }));
      const pdf = body.format === 'PDF';
      const ext = pdf ? 'pdf' : 'csv';
      let file: Buffer;
      if (pdf) {
        const counts = (...st: string[]) => rows.filter((r) => st.includes(r.status)).length;
        const oldest = rows[rows.length - 1];
        file = await toPdf(
          {
            // A page holds fewer columns than a spreadsheet: the ones a reader scans for.
            columns: PDF_COLUMNS.map((c) => ({ ...c, locked: false, sortable: false })),
            all: table.map((cells) => ({
              cells: {
                ...cells,
                status: `${cells.status} (${cells.succeeded} of ${cells.actions} actions)`,
              },
              links: [],
            })),
            totals: null,
          },
          {
            title: 'Automation Logs',
            range: {
              label: filterWords(body.filter),
              from: body.filter.from ?? (oldest ? ymd(oldest.createdAt, ctx.timezone) : ctx.today),
              to: body.filter.to ?? ctx.today,
              timezone: ctx.timezone,
            },
            kpis: [
              kpi('runs', 'Runs', rows.length),
              kpi('success', 'Success', counts('SUCCESS')),
              kpi('partial', 'Partial', counts('PARTIAL_SUCCESS')),
              kpi('failed', 'Failed', counts('FAILED')),
            ],
            generatedAt: new Date(),
          },
        );
      } else {
        const cell = (v: string | number) => {
          let t = String(v);
          if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`;
          return `"${t.replace(/"/g, '""')}"`;
        };
        file = Buffer.from(
          `${BOM}${[
            EXPORT_COLUMNS.map((c) => cell(c.label)).join(','),
            ...table.map((row) => EXPORT_COLUMNS.map((c) => cell(row[c.key])).join(',')),
          ].join('\r\n')}\r\n`,
          'utf8',
        );
      }
      const key = `tenant/${businessId}/automations/exports/${randomUUID()}.${ext}`;
      await this.audit.logIn(
        ctx.tx,
        'automation_logs.exported',
        { type: 'automation_logs' },
        { rows: rows.length, tab: body.filter.tab, format: pdf ? 'PDF' : 'CSV' },
      );
      return {
        key,
        fileName: `automation-logs-${ctx.today}.${ext}`,
        file,
        contentType: pdf ? 'application/pdf' : 'text/csv',
        rowCount: rows.length,
      };
    });
    let url: string;
    try {
      await this.files.put(made.key, made.file, made.contentType);
      url = await this.files.presignDownload({
        key: made.key,
        fileName: made.fileName,
        contentType: made.contentType,
      });
    } catch {
      throw new ServiceUnavailableException({
        code: 'FILE_STORE_UNAVAILABLE',
        message: 'The file could not be saved. Try again shortly.',
      });
    }
    return {
      url,
      expiresAt: new Date(Date.now() + URL_SECONDS * 1_000).toISOString(),
      rowCount: made.rowCount,
      fileName: made.fileName,
    };
  }
}
