// What a payroll provider's completed payroll looks like once its adapter has read it: the same
// shape for every provider, so the importer, the preview and the comparison never see a provider's
// own fields. No SSN, bank detail, address or date of birth is ever part of it.

import type { PayrollFrequency, PayrollWorkerStatus } from '@firmivra/types';

export interface ProviderWorker {
  /** The provider's id of the worker. */
  externalId: string;
  displayName: string;
  /** Null when the provider did not say (a worker known only from a pay statement). */
  status: PayrollWorkerStatus | null;
  jobTitle: string | null;
  /** YYYY-MM-DD. */
  startedOn: string | null;
}

export interface ProviderRunLine {
  workerExternalId: string;
  hours: number;
  /** Where the provider says the hours came from, when it does. */
  hoursSource: string | null;
  regularPayCents: number;
  overtimePayCents: number;
  otherEarningsCents: number;
  deductionsCents: number;
}

/** A run's totals as the provider reports them; null where it did not give one. */
export interface ProviderRunFigures {
  grossCents: number;
  employeeTaxesCents: number | null;
  deductionsCents: number | null;
  netCents: number | null;
  employerTaxesCents: number | null;
  employerBenefitsCents: number | null;
}

export interface ProviderRun {
  /** The provider's id of the payroll run. */
  externalId: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  /** Null when the provider gives no pay schedule: the payroll client's own frequency is used. */
  frequency: PayrollFrequency | null;
  /** When the provider approved it. Only approved payrolls are given to the importer. */
  approvedAt: Date;
  figures: ProviderRunFigures;
  lines: ProviderRunLine[];
}

/** A record the provider gave that cannot be used (a value missing, or one that makes no sense). */
export interface UnusableRecord {
  kind: ProviderRecordKind;
  externalId: string;
}

export interface ProviderPayroll {
  workers: ProviderWorker[];
  runs: ProviderRun[];
  unusable: UnusableRecord[];
}

/**
 * One sync carries workers and runs, and a provider may number both from 1, so a record's id in
 * the sync history says which it is: `employee:12`, `run:98`.
 */
export type ProviderRecordKind = 'employee' | 'run';
export const recordRef = (kind: ProviderRecordKind, externalId: string) => `${kind}:${externalId}`;
export function parseRecordRef(
  ref: string | null,
): { kind: ProviderRecordKind; externalId: string } | null {
  const m = /^(employee|run):(.+)$/.exec(ref ?? '');
  return m ? { kind: m[1] as ProviderRecordKind, externalId: m[2]! } : null;
}
