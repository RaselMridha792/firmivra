// What the importer does with one record, decided from the provider's record and what Firmivra
// holds. Pure, so the first-sync preview counts exactly what the sync then does.

import type { PayrollRunStatus, PayrollWorkerStatus } from '@firmivra/types';
import type { ProviderRun, ProviderRunFigures, ProviderWorker } from './provider-payroll.js';

export type Decision =
  | { do: 'add' }
  | { do: 'update'; id: string }
  | { do: 'skip'; id: string }
  /** Firmivra already holds something else here: nothing is changed, staff decide. */
  | { do: 'conflict'; id: string };

// ---------- Workers ----------

export interface HeldWorker {
  id: string;
  externalId: string | null;
  displayName: string;
  status: PayrollWorkerStatus;
  jobTitle: string | null;
  startedOn: string | null;
  sourceSyncedAt: Date | null;
  lastChangeAt: Date | null;
}

export const sameName = (a: string, b: string) => nameKey(a) === nameKey(b);
const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The provider's fields that differ from the worker's (a field the provider left out never does). */
export function workerChanges(held: HeldWorker, given: ProviderWorker) {
  return {
    ...(given.displayName !== held.displayName ? { displayName: given.displayName } : {}),
    ...(given.status !== null && given.status !== held.status ? { status: given.status } : {}),
    ...(given.jobTitle !== null && given.jobTitle !== held.jobTitle
      ? { jobTitle: given.jobTitle }
      : {}),
    ...(given.startedOn !== null && given.startedOn !== held.startedOn
      ? { startedOn: given.startedOn }
      : {}),
  };
}

/**
 * A worker is matched by the provider's id only. One added by hand under the same name is a
 * conflict, not a match: two people can share a name, so staff confirm it. So is a matched worker
 * that staff edited after the last sync and that no longer says what the provider says.
 */
export function decideWorker(held: readonly HeldWorker[], given: ProviderWorker): Decision {
  const matched = held.find((w) => w.externalId === given.externalId);
  if (matched) {
    if (Object.keys(workerChanges(matched, given)).length === 0)
      return { do: 'skip', id: matched.id };
    const edited =
      matched.lastChangeAt !== null &&
      (matched.sourceSyncedAt === null || matched.lastChangeAt > matched.sourceSyncedAt);
    return { do: edited ? 'conflict' : 'update', id: matched.id };
  }
  const namesake = held.find(
    (w) =>
      w.externalId === null &&
      w.status !== 'INACTIVE' &&
      sameName(w.displayName, given.displayName),
  );
  return namesake ? { do: 'conflict', id: namesake.id } : { do: 'add' };
}

// ---------- Runs ----------

export interface HeldRunLine {
  workerExternalId: string | null;
  hours: number;
  regularPayCents: number;
  overtimePayCents: number;
  otherEarningsCents: number;
  deductionsCents: number;
}

export interface HeldRun {
  id: string;
  providerRunId: string | null;
  source: string;
  status: PayrollRunStatus;
  figuresConfirmed: boolean;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  employeeCount: number | null;
  figures: { [K in keyof ProviderRunFigures]: number | null };
  lines: HeldRunLine[];
}

export type RunDecision =
  | Decision
  /** The run staff sent to the provider came back with the same figures: confirm it. */
  | { do: 'confirm'; id: string };

const FIGURES = [
  'grossCents',
  'employeeTaxesCents',
  'deductionsCents',
  'netCents',
  'employerTaxesCents',
  'employerBenefitsCents',
] as const satisfies readonly (keyof ProviderRunFigures)[];

/**
 * The provider's net pay, or null when it is not gross less taxes and deductions (a reimbursement
 * is paid on top of gross pay). Firmivra's runs hold a net that adds up or none.
 */
export function netThatAddsUp(f: ProviderRunFigures): number | null {
  if (f.netCents === null || f.employeeTaxesCents === null || f.deductionsCents === null)
    return f.netCents;
  return f.grossCents - f.employeeTaxesCents - f.deductionsCents === f.netCents ? f.netCents : null;
}

const lineKey = (l: HeldRunLine | ProviderRun['lines'][number]) =>
  [
    l.workerExternalId,
    l.hours.toFixed(2),
    l.regularPayCents,
    l.overtimePayCents,
    l.otherEarningsCents,
    l.deductionsCents,
  ].join('|');

/** Everything the importer writes of a run is what the provider says now. */
export function sameRun(held: HeldRun, given: ProviderRun): boolean {
  const figures = { ...given.figures, netCents: netThatAddsUp(given.figures) };
  return (
    held.payDate === given.payDate &&
    FIGURES.every((k) => held.figures[k] === figures[k]) &&
    held.lines.length === given.lines.length &&
    [...held.lines.map(lineKey)].sort().join() === [...given.lines.map(lineKey)].sort().join()
  );
}

/**
 * A run kept by hand says the same as the provider: the gross pay and the number of workers are
 * equal, and so is every other figure staff entered.
 */
function handRunAgrees(held: HeldRun, given: ProviderRun): boolean {
  const figures = { ...given.figures, netCents: netThatAddsUp(given.figures) };
  return (
    held.figures.grossCents === figures.grossCents &&
    held.employeeCount === given.lines.length &&
    FIGURES.every((k) => held.figures[k] === null || held.figures[k] === figures[k])
  );
}

const SENT: readonly PayrollRunStatus[] = ['SUBMITTED', 'PROCESSING', 'NEEDS_ATTENTION'];

/**
 * A run is matched by the provider's run id, else by its pay period (Firmivra holds one run per
 * period). Nothing staff entered is overwritten: a hand-kept run is confirmed when it was sent to
 * the provider and agrees with it, and is a conflict when it does not.
 */
export function decideRun(held: readonly HeldRun[], given: ProviderRun): RunDecision {
  const matched = held.find((r) => r.providerRunId === given.externalId);
  if (matched) {
    const id = matched.id;
    if (matched.periodStart !== given.periodStart || matched.periodEnd !== given.periodEnd)
      return { do: 'conflict', id };
    // A run kept by hand and confirmed by an earlier sync keeps staff's own lines: its totals say it.
    if (matched.source === 'manual' && matched.status === 'COMPLETED')
      return { do: handRunAgrees(matched, given) ? 'skip' : 'conflict', id };
    if (sameRun(matched, given)) {
      // Reopened and marked ready again with nothing changed: the provider's figures, confirmed.
      return matched.status === 'READY_FOR_REVIEW' && !matched.figuresConfirmed
        ? { do: 'update', id }
        : { do: 'skip', id };
    }
    // Still as the last sync left it (nobody confirmed or reopened it): the provider's correction.
    const untouched = matched.status === 'READY_FOR_REVIEW' && matched.figuresConfirmed;
    return { do: untouched ? 'update' : 'conflict', id };
  }
  const samePeriod = held.find(
    (r) => r.periodStart === given.periodStart && r.periodEnd === given.periodEnd,
  );
  if (!samePeriod) return { do: 'add' };
  const id = samePeriod.id;
  if (samePeriod.providerRunId !== null || !handRunAgrees(samePeriod, given))
    return { do: 'conflict', id };
  if (SENT.includes(samePeriod.status)) return { do: 'confirm', id };
  // A completed run never changes; it already says what the provider says.
  return { do: samePeriod.status === 'COMPLETED' ? 'skip' : 'conflict', id };
}
