import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import type {
  MatchPayrollWorkerRequest,
  PayrollComparedFigure,
  PayrollComparisonQuery,
  PayrollProviderComparison,
  PayrollSyncProblem,
  PayrollSyncResult,
  PayrollWorker,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { integrationErrors, reasonInfo } from '../integrations/integrations.common.js';
import { AdapterError } from '../integrations/provider-adapter.js';
import { ProviderRegistry } from '../integrations/provider-registry.js';
import { SECRET_STORE, type SecretStore } from '../integrations/secret-store.js';
import { isUniqueViolation } from '../workspaces/common.js';
import {
  findPayrollClient,
  type PayrollActor,
  type PayrollClientRow,
  toWorker,
  workerSelect,
} from './payroll.mappers.js';
import { day, errors, inFirm, isLiveConnection, providerLabel, toDay } from './payroll.shared.js';
import { companyLinkOf } from './provider-import/company-link.js';
import { netThatAddsUp } from './provider-import/import-decisions.js';
import {
  parseRecordRef,
  type ProviderRecordKind,
  type ProviderRun,
  recordRef,
} from './provider-import/provider-payroll.js';

const FIGURES = [
  'grossCents',
  'employeeTaxesCents',
  'deductionsCents',
  'netCents',
  'employerTaxesCents',
  'employerBenefitsCents',
] as const satisfies readonly PayrollComparedFigure[];
type Figures = Record<PayrollComparedFigure, number | null>;

/** Problems listed at most; a sync with more shows the first ones and its full count. */
const MAX_PROBLEMS = 100;

/** What a failed record means for payroll staff, and what settles it. Never the provider's text. */
function problemMessage(kind: ProviderRecordKind, code: string | null, provider: string): string {
  if (kind === 'employee')
    return code === 'record_conflict'
      ? `Firmivra already has a worker by this name, or staff changed them after the last sync. Nothing was overwritten. If this is the same person, match them to use ${provider}’s details.`
      : code === 'record_invalid'
        ? `${provider} gave no usable name or details for this worker. Correct them there, then sync again.`
        : 'This worker could not be imported. Sync again.';
  switch (code) {
    case 'record_conflict':
      return `Firmivra already has a run for this pay period and it does not say the same as ${provider}. Nothing was overwritten. Compare the two and correct the one that is wrong.`;
    case 'record_missing':
      return 'A worker in this payroll is not matched yet, or the payroll is no longer there. Settle the workers first, then sync again.';
    case 'record_invalid':
      return `${provider} gave figures or dates Firmivra can’t record for this payroll, or no pay frequency is known. Set the client’s frequency, or record the payroll by hand.`;
    default:
      return 'This payroll could not be imported. Sync again.';
  }
}

/**
 * The provider side of a payroll client (Payroll Review 3, F01/B03 and F09/B02/B03): what the last
 * sync brought and could not place, matching a worker staff added by hand to the provider's, and
 * Firmivra's runs beside the provider's own. Staff reach only their assigned clients, and a client
 * sees a sync only when the connected company is its own.
 */
@Injectable()
export class PayrollProviderService {
  private readonly logger = new Logger(PayrollProviderService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(SECRET_STORE) private readonly secrets: SecretStore,
    private readonly registry: ProviderRegistry,
    private readonly audit: AuditService,
  ) {}

  /** Whether the connection's company is this client's, another client's of the firm, or nobody's yet. */
  private async linkOf(tx: TxClient, businessId: string, pc: PayrollClientRow) {
    const connectionId = pc.connectionId;
    if (!connectionId) return { linked: false, linkedToAnother: false };
    if (companyLinkOf(pc.settings)?.connectionId === connectionId)
      return { linked: true, linkedToAnother: false };
    const others = await tx.payrollClient.findMany({
      where: { businessId, connectionId, id: { not: pc.id }, status: { not: 'ARCHIVED' } },
      select: { settings: true },
    });
    return {
      linked: false,
      linkedToAnother: others.some((o) => companyLinkOf(o.settings)?.connectionId === connectionId),
    };
  }

  private lastSync(tx: TxClient, businessId: string, connectionId: string) {
    return tx.integrationSyncRun.findFirst({
      where: { businessId, connectionId, entity: 'payroll' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async syncResult(
    businessId: string,
    actor: PayrollActor,
    id: string,
  ): Promise<PayrollSyncResult> {
    return inFirm(this.database, businessId, async (tx) => {
      const pc = await findPayrollClient(tx, businessId, actor, id);
      const link = await this.linkOf(tx, businessId, pc);
      const run = link.linked ? await this.lastSync(tx, businessId, pc.connectionId!) : null;
      if (!run) return { ...link, lastSync: null, problems: [] };
      return {
        ...link,
        lastSync: {
          runId: run.id,
          status: run.status,
          manual: run.manual,
          at: (run.finishedAt ?? run.startedAt ?? run.createdAt).toISOString(),
          records: run.recordCount ?? 0,
          failed: run.failedCount ?? 0,
          message:
            run.status === 'FAILED' ? (reasonInfo(run.errorCode)?.message ?? 'Sync failed') : null,
        },
        problems: await this.problems(tx, businessId, pc, run.id),
      };
    });
  }

  private async problems(
    tx: TxClient,
    businessId: string,
    pc: PayrollClientRow,
    runId: string,
  ): Promise<PayrollSyncProblem[]> {
    const failed = await tx.integrationSyncRecord.findMany({
      where: { businessId, runId, status: 'FAILED' },
      select: { externalId: true, localId: true, errorCode: true, createdAt: true },
      orderBy: { id: 'asc' },
      take: MAX_PROBLEMS,
    });
    const localIds = failed.flatMap((r) => (r.localId ? [r.localId] : []));
    const mine = { businessId, payrollClientId: pc.id, id: { in: localIds } };
    const [workers, runs] = await Promise.all([
      tx.payrollWorker.findMany({
        where: mine,
        select: { id: true, displayName: true, externalId: true, sourceSyncedAt: true },
      }),
      tx.payrollRun.findMany({
        where: mine,
        select: { id: true, periodStart: true, periodEnd: true },
      }),
    ]);
    const provider = providerLabel(pc.providerKey);
    const problems = failed.flatMap((r) => {
      const ref = parseRecordRef(r.externalId);
      if (!ref) return [];
      const worker = workers.find((w) => w.id === r.localId) ?? null;
      // Staff matched them after that sync: settled, and the next sync brings the details.
      const matched =
        worker?.externalId === ref.externalId &&
        worker.sourceSyncedAt !== null &&
        worker.sourceSyncedAt > r.createdAt;
      const run = runs.find((x) => x.id === r.localId);
      return [
        {
          kind: ref.kind === 'employee' ? ('WORKER' as const) : ('RUN' as const),
          providerId: ref.externalId,
          message: matched
            ? `This worker is matched. Sync again to use ${provider}’s details.`
            : problemMessage(ref.kind, r.errorCode, provider),
          worker: worker && { id: worker.id, displayName: worker.displayName },
          run: run
            ? { id: run.id, periodStart: day(run.periodStart)!, periodEnd: day(run.periodEnd)! }
            : null,
          canMatch: worker !== null && !matched && r.errorCode === 'record_conflict',
        },
      ];
    });
    // Workers first: settling them is what lets their payrolls in.
    return problems.sort(
      (a, b) =>
        Number(a.kind === 'RUN') - Number(b.kind === 'RUN') ||
        a.providerId.localeCompare(b.providerId, 'en', { numeric: true }),
    );
  }

  /**
   * Staff confirm that a worker is the provider's one. Only the pair the last sync reported can be
   * matched, so no other provider id is ever typed in. The worker then follows the provider at the
   * next sync; pay type, rate, worker type, department and location stay as staff set them.
   */
  async matchWorker(
    businessId: string,
    actor: PayrollActor,
    id: string,
    workerId: string,
    body: z.output<typeof MatchPayrollWorkerRequest>,
  ): Promise<PayrollWorker> {
    try {
      return await inFirm(this.database, businessId, async (tx) => {
        const pc = await findPayrollClient(tx, businessId, actor, id);
        const worker = await tx.payrollWorker.findFirst({
          where: { businessId, payrollClientId: id, id: workerId },
          select: { externalId: true },
        });
        if (!worker) throw errors.notFound();
        const { linked } = await this.linkOf(tx, businessId, pc);
        const run = linked ? await this.lastSync(tx, businessId, pc.connectionId!) : null;
        const reported =
          run &&
          (await tx.integrationSyncRecord.count({
            where: {
              businessId,
              runId: run.id,
              status: 'FAILED',
              errorCode: 'record_conflict',
              externalId: recordRef('employee', body.providerId),
              localId: workerId,
            },
          }));
        if (!reported || (worker.externalId !== null && worker.externalId !== body.providerId))
          throw errors.workerNotMatchable();
        const row = await tx.payrollWorker.update({
          where: { id: workerId },
          // Synced "now", so the next sync takes the provider's details over the earlier edit.
          data: { externalId: body.providerId, source: 'provider', sourceSyncedAt: new Date() },
          select: workerSelect,
        });
        await this.audit.logIn(
          tx,
          'payroll.worker.matched',
          { type: 'payroll_worker', id: workerId },
          { payrollClientId: id, clientId: pc.clientId, connectionId: pc.connectionId },
        );
        return toWorker(row);
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw errors.duplicate('Another worker is already matched to this provider worker');
      throw error;
    }
  }

  /** Firmivra's runs and the provider's, paid in one period, side by side. Reads both; saves nothing. */
  async compare(
    businessId: string,
    actor: PayrollActor,
    id: string,
    q: z.output<typeof PayrollComparisonQuery>,
  ): Promise<PayrollProviderComparison> {
    const { pc, connection, ours } = await inFirm(this.database, businessId, async (tx) => {
      const pc = await findPayrollClient(tx, businessId, actor, id);
      if (!pc.connectionId || !isLiveConnection(pc.connection)) throw errors.providerNotConnected();
      if ((await this.linkOf(tx, businessId, pc)).linkedToAnother)
        throw errors.providerCompanyInUse();
      const connection = await tx.integrationConnection.findFirstOrThrow({
        where: { businessId, id: pc.connectionId },
      });
      const ours = await tx.payrollRun.findMany({
        where: {
          businessId,
          payrollClientId: id,
          payDate: { gte: toDay(q.payFrom), lte: toDay(q.payTo) },
        },
        orderBy: [{ payDate: 'asc' }, { id: 'asc' }],
      });
      return { pc, connection, ours };
    });
    const adapter = this.registry.adapter(connection.provider);
    const provider = providerLabel(pc.providerKey);
    if (!adapter?.completedPayrolls)
      throw integrationErrors.notSupported(`${provider} cannot be compared yet`);
    let theirs;
    try {
      theirs = await adapter.completedPayrolls({
        secret: connection.secretRef ? await this.secrets.get(connection.secretRef) : null,
        connection: {
          id: connection.id,
          businessId,
          provider: connection.provider,
          environment: connection.environment,
          settings: {},
          entities: connection.entities,
        },
        ...q,
      });
    } catch (error) {
      const code = error instanceof AdapterError ? error.code : 'sync_failed';
      this.logger.warn(`connection ${connection.id}: comparison failed (${code})`);
      if (code === 'company_not_matched') throw errors.providerCompanyInUse();
      if (['authorization_expired', 'authorization_revoked', 'permission_missing'].includes(code))
        throw integrationErrors.notConnected();
      throw integrationErrors.providerUnavailable();
    }

    const figuresOf = (r: ProviderRun): Figures => ({
      ...r.figures,
      netCents: netThatAddsUp(r.figures),
    });
    const left = new Set(ours);
    const runs: PayrollProviderComparison['runs'] = [];
    const counted: Figures[] = [];
    for (const r of theirs.runs) {
      const given = figuresOf(r);
      const mine =
        [...left].find((x) => x.providerRunId === r.externalId) ??
        [...left].find(
          (x) =>
            x.providerRunId === null &&
            day(x.periodStart) === r.periodStart &&
            day(x.periodEnd) === r.periodEnd,
        );
      if (mine) {
        left.delete(mine);
        counted.push(mine);
      }
      const differences = mine
        ? FIGURES.filter((f) => mine[f] !== given[f]).map((figure) => ({
            figure,
            firmivraCents: mine[figure],
            providerCents: given[figure],
          }))
        : [];
      runs.push({
        runId: mine?.id ?? null,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
        payDate: r.payDate,
        result: !mine ? 'ONLY_PROVIDER' : differences.length > 0 ? 'DIFFERENT' : 'MATCH',
        differences,
      });
    }
    // A run staff are still preparing is not something the provider should have.
    for (const x of left) {
      if (!['SUBMITTED', 'PROCESSING', 'COMPLETED'].includes(x.status)) continue;
      counted.push(x);
      runs.push({
        runId: x.id,
        periodStart: day(x.periodStart)!,
        periodEnd: day(x.periodEnd)!,
        payDate: day(x.payDate)!,
        result: 'ONLY_FIRMIVRA',
        differences: [],
      });
    }
    runs.sort((a, b) => a.payDate.localeCompare(b.payDate));

    // A figure one of the runs leaves empty has no total: a partial sum would read as the whole.
    const sum = (rows: readonly Figures[], figure: PayrollComparedFigure) =>
      rows.reduce<number | null>((n, r) => {
        const value = r[figure];
        return n === null || value === null ? null : n + value;
      }, 0);
    const given = theirs.runs.map(figuresOf);
    const unreadable = theirs.unusable.filter((u) => u.kind === 'run').length;
    await this.audit.log(
      'payroll.client.provider_compared',
      { type: 'payroll_client', id },
      { clientId: pc.clientId, connectionId: connection.id, count: runs.length },
    );
    return {
      provider,
      payFrom: q.payFrom,
      payTo: q.payTo,
      checkedAt: new Date().toISOString(),
      matches: unreadable === 0 && runs.every((r) => r.result === 'MATCH'),
      totals: FIGURES.map((figure) => ({
        figure,
        firmivraCents: sum(counted, figure),
        providerCents: sum(given, figure),
      })),
      runs,
      unreadable,
    };
  }
}
