import { Logger } from '@nestjs/common';
import { type Database, databaseErrorCode, type Prisma, type TxClient } from '@firmivra/db';
import type { PayrollFrequency } from '@firmivra/types';
import type { AuditService } from '../../audit/audit.service.js';
import {
  AdapterError,
  type AdapterPreview,
  type AdapterRecordErrorCode,
  type AdapterRecordResult,
} from '../../integrations/provider-adapter.js';
import { isUniqueViolation } from '../../workspaces/common.js';
import { day, inFirm, linePay, toDay } from '../payroll.shared.js';
import {
  decideRun,
  decideWorker,
  type HeldRun,
  type HeldWorker,
  netThatAddsUp,
  sameRun,
  workerChanges,
} from './import-decisions.js';
import {
  type ProviderPayroll,
  type ProviderRun,
  type ProviderWorker,
  recordRef,
} from './provider-payroll.js';
import { companyLinkOf, withCompanyLink } from './company-link.js';

/** The connection a sync runs for, and the provider's name for the notes staff read. */
export interface ImportSource {
  businessId: string;
  connectionId: string;
  providerName: string;
}

/** The one payroll client a provider company belongs to, and where its last import stopped. */
export interface ImportTarget {
  payrollClientId: string;
  clientId: string;
  /** The client's own pay frequency, for a run whose provider gives none. */
  frequency: PayrollFrequency | null;
  /** The provider's changes up to here are in Firmivra; null before the first full import. */
  since: Date | null;
  /** The service is on hold: nothing is imported until it resumes. */
  onHold: boolean;
}

const lineSelect = {
  hours: true,
  regularPayCents: true,
  overtimePayCents: true,
  otherEarningsCents: true,
  deductionsCents: true,
  worker: { select: { externalId: true } },
} satisfies Prisma.PayrollRunLineSelect;

const runSelect = {
  id: true,
  providerRunId: true,
  source: true,
  status: true,
  figuresConfirmed: true,
  periodStart: true,
  periodEnd: true,
  payDate: true,
  employeeCount: true,
  grossCents: true,
  employeeTaxesCents: true,
  deductionsCents: true,
  netCents: true,
  employerTaxesCents: true,
  employerBenefitsCents: true,
  updatedAt: true,
  lines: { select: lineSelect },
} satisfies Prisma.PayrollRunSelect;
type RunRow = Prisma.PayrollRunGetPayload<{ select: typeof runSelect }>;

const isoDay = (d: Date) => day(d) as string;

export const toHeldRun = (r: RunRow): HeldRun => ({
  id: r.id,
  providerRunId: r.providerRunId,
  source: r.source,
  status: r.status,
  figuresConfirmed: r.figuresConfirmed,
  periodStart: isoDay(r.periodStart),
  periodEnd: isoDay(r.periodEnd),
  payDate: isoDay(r.payDate),
  employeeCount: r.employeeCount,
  figures: {
    grossCents: r.grossCents,
    employeeTaxesCents: r.employeeTaxesCents,
    deductionsCents: r.deductionsCents,
    netCents: r.netCents,
    employerTaxesCents: r.employerTaxesCents,
    employerBenefitsCents: r.employerBenefitsCents,
  },
  lines: r.lines.map(({ worker, hours, ...l }) => ({
    ...l,
    hours: Number(hours),
    workerExternalId: worker.externalId,
  })),
});

/** The run's totals: the provider's, with the two sums Firmivra derives from them. */
function totalsOf({ figures: f }: ProviderRun) {
  const employerCostsCents =
    f.employerTaxesCents === null || f.employerBenefitsCents === null
      ? null
      : f.employerTaxesCents + f.employerBenefitsCents;
  return {
    ...f,
    netCents: netThatAddsUp(f),
    employerCostsCents,
    totalCostCents: employerCostsCents === null ? null : f.grossCents + employerCostsCents,
  };
}

/** A record changed between reading it and writing it (staff saved it meanwhile): left alone. */
class ChangedMeanwhile extends Error {}

/**
 * Brings a provider's workers and completed payrolls into one payroll client (Payroll Review 3,
 * F01/B03 and F09/B02/B03), whatever the provider. Matching is by the provider's ids, so a second
 * sync adds nothing twice. Each record is its own transaction and has its own result: one that
 * fails leaves the others in, and is retried on its own. Nothing staff entered is overwritten:
 * where Firmivra holds something else the record is a conflict and stays as it was. An imported
 * run waits in Ready for Review with the provider's confirmed figures until an Owner or Admin
 * confirms it. Audited with ids only; pay figures and names never reach a log.
 */
export class PayrollImporter {
  private readonly logger = new Logger('PayrollImporter');

  constructor(
    private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  /**
   * The payroll client this connection's company belongs to. A connection is one company, so it
   * serves one payroll client: the one linked to it, or the only one that uses it. Anything else
   * (none, several with none linked, or a client whose records came from another company) is
   * refused: a wrong guess would put one company's pay in another company's records.
   */
  async target(source: ImportSource, company: string): Promise<ImportTarget> {
    return inFirm(this.database, source.businessId, async (tx) => {
      const clients = await tx.payrollClient.findMany({
        where: {
          businessId: source.businessId,
          connectionId: source.connectionId,
          status: { not: 'ARCHIVED' },
        },
        select: { id: true, clientId: true, frequency: true, status: true, settings: true },
      });
      const linked = clients.filter(
        (c) => companyLinkOf(c.settings)?.connectionId === source.connectionId,
      );
      const pc = linked.length === 1 ? linked[0] : clients.length === 1 ? clients[0] : undefined;
      if (!pc) throw new AdapterError('company_not_matched');
      const link = companyLinkOf(pc.settings);
      const sameCompany = link?.company === company;
      if (link?.company && !sameCompany && (await this.hasImported(tx, source.businessId, pc.id)))
        throw new AdapterError('company_not_matched');
      return {
        payrollClientId: pc.id,
        clientId: pc.clientId,
        frequency: pc.frequency,
        since: sameCompany && link.changesThrough ? new Date(link.changesThrough) : null,
        onHold: pc.status === 'ON_HOLD',
      };
    });
  }

  private async hasImported(tx: TxClient, businessId: string, payrollClientId: string) {
    const where = { businessId, payrollClientId };
    const [workers, runs] = await Promise.all([
      tx.payrollWorker.count({ where: { ...where, externalId: { not: null } } }),
      tx.payrollRun.count({ where: { ...where, providerRunId: { not: null } } }),
    ]);
    return workers + runs > 0;
  }

  private async held(source: ImportSource, target: ImportTarget, runs: ProviderRun[]) {
    const where = { businessId: source.businessId, payrollClientId: target.payrollClientId };
    return inFirm(this.database, source.businessId, async (tx) => {
      const workers: HeldWorker[] = (
        await tx.payrollWorker.findMany({
          where,
          select: {
            id: true,
            externalId: true,
            displayName: true,
            status: true,
            jobTitle: true,
            startedOn: true,
            sourceSyncedAt: true,
            lastChangeAt: true,
          },
          orderBy: { id: 'asc' },
        })
      ).map((w) => ({ ...w, startedOn: day(w.startedOn) }));
      const rows = await tx.payrollRun.findMany({
        where: {
          ...where,
          OR: [
            { providerRunId: { in: runs.map((r) => r.externalId) } },
            { periodStart: { in: runs.map((r) => toDay(r.periodStart)) } },
          ],
        },
        select: runSelect,
        orderBy: { id: 'asc' },
      });
      return { workers, runs: rows.map(toHeldRun), read: new Map(rows.map((r) => [r.id, r])) };
    });
  }

  /** What `import` would do with these records, counted; nothing is written. */
  async preview(
    source: ImportSource,
    target: ImportTarget,
    payroll: ProviderPayroll,
  ): Promise<AdapterPreview> {
    const held = await this.held(source, target, payroll.runs);
    const counts = { adds: 0, updates: 0, skips: 0, duplicates: 0 };
    for (const { do: what } of [
      ...payroll.workers.map((w) => decideWorker(held.workers, w)),
      ...payroll.runs.map((r) => decideRun(held.runs, r)),
    ]) {
      if (what === 'add') counts.adds += 1;
      else if (what === 'skip') counts.skips += 1;
      else if (what === 'conflict') counts.duplicates += 1;
      else counts.updates += 1;
    }
    return counts;
  }

  /**
   * Imports the records, workers first (a run's lines name them). `full` is a sync that read
   * everything since the last one: it stamps the client's last sync and, when no record failed,
   * moves the point the next sync reads from, so a failed record is read again until it is in.
   */
  async import(
    source: ImportSource,
    target: ImportTarget,
    payroll: ProviderPayroll,
    sync: { startedAt: Date; company: string; full: boolean },
  ): Promise<AdapterRecordResult[]> {
    const held = await this.held(source, target, payroll.runs);
    const results: AdapterRecordResult[] = payroll.unusable.map((u) => ({
      externalId: recordRef(u.kind, u.externalId),
      action: 'ADD',
      errorCode: 'record_invalid',
    }));
    for (const w of payroll.workers)
      results.push(await this.importWorker(source, target, held.workers, w));
    const workerIds = await this.workerIds(source, target);
    for (const r of payroll.runs)
      results.push(await this.importRun(source, target, held, workerIds, r));
    await this.finish(source, target, payroll, sync, results);
    return results;
  }

  /** One record's write in its own transaction; what went wrong becomes the record's result. */
  private async record(
    source: ImportSource,
    result: AdapterRecordResult,
    write: (tx: TxClient) => Promise<string>,
  ): Promise<AdapterRecordResult> {
    try {
      return { ...result, localId: await inFirm(this.database, source.businessId, write) };
    } catch (error) {
      return { ...result, errorCode: this.codeOf(error, source.connectionId) };
    }
  }

  private codeOf(error: unknown, connectionId: string): AdapterRecordErrorCode {
    // Someone saved the same worker, run or period while the sync ran.
    if (error instanceof ChangedMeanwhile || isUniqueViolation(error)) return 'record_conflict';
    // A value the database refuses (a check, a range).
    if (['23514', '22003', '22001'].includes(databaseErrorCode(error) ?? ''))
      return 'record_invalid';
    this.logger.error(
      `connection ${connectionId}: a record failed (${error instanceof Error ? error.name : 'Error'})`,
    );
    return 'sync_failed';
  }

  private async importWorker(
    source: ImportSource,
    target: ImportTarget,
    held: HeldWorker[],
    given: ProviderWorker,
  ): Promise<AdapterRecordResult> {
    const { businessId } = source;
    const decision = decideWorker(held, given);
    const externalId = recordRef('employee', given.externalId);
    if (decision.do === 'conflict')
      return {
        externalId,
        localId: decision.id,
        action: 'UPDATE',
        errorCode: 'record_conflict',
      };
    const now = new Date();
    const audit = (tx: TxClient, action: string, id: string, more: object = {}) =>
      this.audit.logIn(
        tx,
        action,
        { type: 'payroll_worker', id },
        {
          payrollClientId: target.payrollClientId,
          clientId: target.clientId,
          connectionId: source.connectionId,
          ...more,
        },
        { businessId },
      );
    if (decision.do === 'add')
      return this.record(source, { externalId, action: 'ADD' }, async (tx) => {
        const { id } = await tx.payrollWorker.create({
          data: {
            businessId,
            payrollClientId: target.payrollClientId,
            externalId: given.externalId,
            displayName: given.displayName,
            // Required here and not given by every provider; staff correct it and no sync changes it.
            workerType: 'FULL_TIME',
            status: given.status ?? 'ACTIVE',
            jobTitle: given.jobTitle,
            startedOn: given.startedOn ? toDay(given.startedOn) : null,
            source: 'provider',
            sourceSyncedAt: now,
            lastChangeAt: now,
            lastChangeNote: `Added from ${source.providerName}. Check the worker type: it is set to full-time until you change it`,
          },
          select: { id: true },
        });
        await audit(tx, 'payroll.worker.imported', id);
        return id;
      });
    const current = held.find((w) => w.id === decision.id)!;
    const { startedOn, ...changes } = workerChanges(current, given);
    const fields = [...Object.keys(changes), ...(startedOn ? ['startedOn'] : [])];
    return this.record(
      source,
      { externalId, action: decision.do === 'update' ? 'UPDATE' : 'SKIP' },
      async (tx) => {
        const { count } = await tx.payrollWorker.updateMany({
          where: { businessId, id: current.id, lastChangeAt: current.lastChangeAt },
          data: {
            sourceSyncedAt: now,
            ...(decision.do === 'update'
              ? {
                  ...changes,
                  ...(startedOn ? { startedOn: toDay(startedOn) } : {}),
                  lastChangeAt: now,
                  lastChangeNote: `Updated from ${source.providerName}`,
                }
              : {}),
          },
        });
        if (count === 0) throw new ChangedMeanwhile();
        if (decision.do === 'update')
          await audit(tx, 'payroll.worker.import_updated', current.id, { fields });
        return current.id;
      },
    );
  }

  private async workerIds(source: ImportSource, target: ImportTarget) {
    const rows = await inFirm(this.database, source.businessId, (tx) =>
      tx.payrollWorker.findMany({
        where: {
          businessId: source.businessId,
          payrollClientId: target.payrollClientId,
          externalId: { not: null },
        },
        select: { id: true, externalId: true },
      }),
    );
    return new Map(rows.map((w) => [w.externalId!, w.id]));
  }

  private async importRun(
    source: ImportSource,
    target: ImportTarget,
    held: { runs: HeldRun[]; read: Map<string, RunRow> },
    workerIds: Map<string, string>,
    given: ProviderRun,
  ): Promise<AdapterRecordResult> {
    const { businessId } = source;
    const externalId = recordRef('run', given.externalId);
    const decision = decideRun(held.runs, given);
    if (decision.do === 'skip') return { externalId, localId: decision.id, action: 'SKIP' };
    if (decision.do === 'conflict')
      return { externalId, localId: decision.id, action: 'UPDATE', errorCode: 'record_conflict' };
    const action = decision.do === 'add' ? 'ADD' : 'UPDATE';
    const current = decision.do === 'add' ? undefined : held.read.get(decision.id);
    const localId = current?.id ?? null;
    const frequency = given.frequency ?? target.frequency;
    if (!frequency) return { externalId, localId, action, errorCode: 'record_invalid' };
    // A line whose worker is not in (a conflict still to settle) keeps the whole run out: a run
    // short of a worker would read as complete.
    if (decision.do !== 'confirm' && given.lines.some((l) => !workerIds.has(l.workerExternalId)))
      return { externalId, localId, action, errorCode: 'record_missing' };

    return this.record(source, { externalId, localId, action }, async (tx) => {
      const now = new Date();
      let id: string;
      let done = 'payroll.run.imported';
      if (!current) {
        ({ id } = await tx.payrollRun.create({
          data: {
            businessId,
            payrollClientId: target.payrollClientId,
            periodStart: toDay(given.periodStart),
            periodEnd: toDay(given.periodEnd),
            payDate: toDay(given.payDate),
            frequency,
            providerRunId: given.externalId,
            source: 'provider',
            // The lines go in while the run can still change; `ready` closes it.
            status: 'IN_PROGRESS',
          },
          select: { id: true },
        }));
        await this.writeRun(tx, businessId, id, given, workerIds, now);
      } else {
        id = current.id;
        await tx.$executeRaw`SELECT 1 FROM payroll_runs WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
        const row = await tx.payrollRun.findFirst({
          where: { businessId, id },
          select: { updatedAt: true },
        });
        if (row?.updatedAt.getTime() !== current.updatedAt.getTime()) throw new ChangedMeanwhile();
        if (decision.do === 'confirm') {
          done = 'payroll.run.provider_confirmed';
          await tx.payrollRun.update({
            where: { id },
            data: {
              // What staff entered agrees; what they left empty is the provider's.
              ...totalsOf(given),
              providerRunId: given.externalId,
              providerStatus: 'approved',
              figuresConfirmed: true,
              status: 'COMPLETED',
              completedAt: now,
            },
          });
        } else if (sameRun(toHeldRun(current), given)) {
          done = 'payroll.run.provider_confirmed';
          await tx.payrollRun.update({ where: { id }, data: { figuresConfirmed: true } });
        } else {
          done = 'payroll.run.import_updated';
          await tx.payrollRun.update({
            where: { id },
            data: {
              status: 'IN_PROGRESS',
              reopenedAt: now,
              reopenReason: `${source.providerName} corrected this payroll`,
              payDate: toDay(given.payDate),
              frequency,
            },
          });
          await tx.payrollRunLine.deleteMany({ where: { businessId, runId: id } });
          await this.writeRun(tx, businessId, id, given, workerIds, now);
        }
      }
      await tx.payrollClient.updateMany({
        where: {
          businessId,
          id: target.payrollClientId,
          OR: [{ lastRunOn: null }, { lastRunOn: { lt: toDay(given.payDate) } }],
        },
        data: { lastRunOn: toDay(given.payDate) },
      });
      await this.audit.logIn(
        tx,
        done,
        { type: 'payroll_run', id },
        {
          payrollClientId: target.payrollClientId,
          clientId: target.clientId,
          connectionId: source.connectionId,
          count: given.lines.length,
        },
        { businessId },
      );
      return id;
    });
  }

  /** The run's lines and the provider's totals, then Ready for Review with confirmed figures. */
  private async writeRun(
    tx: TxClient,
    businessId: string,
    runId: string,
    given: ProviderRun,
    workerIds: Map<string, string>,
    now: Date,
  ) {
    await tx.payrollRunLine.createMany({
      data: given.lines.map(({ workerExternalId, hoursSource, ...l }) => ({
        businessId,
        runId,
        workerId: workerIds.get(workerExternalId)!,
        ...l,
        totalPayCents: linePay(l),
        note: hoursSource ? `Hours source: ${hoursSource}` : null,
      })),
    });
    const sum = (pick: (l: ProviderRun['lines'][number]) => number) =>
      given.lines.reduce((n, l) => n + pick(l), 0);
    const totals = totalsOf(given);
    await tx.payrollRun.update({
      where: { id: runId },
      data: {
        ...totals,
        regularPayCents: sum((l) => l.regularPayCents),
        overtimePayCents: sum((l) => l.overtimePayCents),
        otherEarningsCents: sum((l) => l.otherEarningsCents),
        employeeCount: given.lines.length,
        figuresConfirmed: true,
        providerStatus: 'approved',
        submittedAt: given.approvedAt,
        status: 'READY_FOR_REVIEW',
        step: 5,
        readyAt: now,
      },
    });
    if (given.figures.netCents === null || totals.netCents !== null) return;
    const code = 'net_not_reconciled';
    const open = await tx.payrollRunIssue.count({
      where: { businessId, runId, code, resolvedAt: null },
    });
    if (open === 0)
      await tx.payrollRunIssue.create({
        data: {
          businessId,
          runId,
          severity: 'WARNING',
          code,
          message:
            'The provider’s net pay is not gross pay less taxes and deductions (a reimbursement, for example), so net pay is left empty. See the provider’s own report.',
        },
      });
  }

  private async finish(
    source: ImportSource,
    target: ImportTarget,
    payroll: ProviderPayroll,
    sync: { startedAt: Date; company: string; full: boolean },
    results: AdapterRecordResult[],
  ) {
    const { businessId } = source;
    const failed = results.filter((r) => r.errorCode).length;
    await inFirm(this.database, businessId, async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM payroll_clients WHERE business_id = ${businessId}::uuid AND id = ${target.payrollClientId}::uuid FOR NO KEY UPDATE`;
      const pc = await tx.payrollClient.findFirstOrThrow({
        where: { businessId, id: target.payrollClientId },
        select: { settings: true, connectionId: true },
      });
      // Moved to another provider while the sync ran: its new link and sync times are left alone.
      if (pc.connectionId !== source.connectionId) return;
      const through =
        sync.full && failed === 0 ? sync.startedAt.toISOString() : target.since?.toISOString();
      const now = new Date();
      await tx.payrollClient.update({
        where: { id: target.payrollClientId },
        data: {
          settings: withCompanyLink(pc.settings, {
            connectionId: source.connectionId,
            company: sync.company,
            changesThrough: through ?? null,
          }),
          ...(sync.full
            ? {
                lastSyncedAt: now,
                employeeCount: payroll.workers.filter(
                  (w) => w.status === 'ACTIVE' || w.status === 'ON_LEAVE',
                ).length,
                employeeCountAt: now,
              }
            : {}),
        },
      });
      await this.audit.logIn(
        tx,
        'payroll.client.provider_imported',
        { type: 'payroll_client', id: target.payrollClientId },
        {
          clientId: target.clientId,
          connectionId: source.connectionId,
          records: results.length,
          failed,
        },
        { businessId },
      );
    });
  }
}
