import { z } from 'zod';
import type { PayrollFrequency, PayrollWorkerStatus } from '@firmivra/types';
import type {
  ProviderPayroll,
  ProviderRun,
  ProviderRunLine,
  ProviderWorker,
  UnusableRecord,
} from '../provider-import/provider-payroll.js';

// QuickBooks Payroll's employees and payslips (Intuit's Workforce GraphQL API) as Firmivra's
// provider-neutral workers and runs. Field names are the ones of Intuit's GraphQL reference:
// https://developer.intuit.com/app/developer/gql/docs/api/qbexternal/objects/WorkerManagement_Employee
// https://developer.intuit.com/app/developer/gql/docs/api/qbexternal/objects/Payroll_Payslip
// Only what Firmivra keeps is asked for: no tax identifier, birth date, address or bank detail.

export const EMPLOYEES_QUERY = `query Employees($first: Int, $after: String, $filter: WorkerManagement_EmployeeConnectionFilter) {
  workerManagementEmployees(first: $first, after: $after, filter: $filter) {
    edges {
      node {
        id
        firstName
        middleName
        lastName
        employmentStatus { active detailedStatus }
        employmentDetail { hireDate jobTitle }
        payrollEmployeeDetails { paySchedule { frequency } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** Which payrolls changed: the payslips' run ids only. */
export const CHANGED_PAYSLIPS_QUERY = `query ChangedPayslips($first: Int, $after: String, $filter: Payroll_PayslipsFilter) {
  payrollPayslips(first: $first, after: $after, filter: $filter) {
    edges { node { id sourceId } }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const PAYSLIPS_QUERY = `query Payslips($first: Int, $after: String, $filter: Payroll_PayslipsFilter) {
  payrollPayslips(first: $first, after: $after, filter: $filter) {
    edges {
      node {
        id
        sourceId
        approvedDateTime
        payDate
        payPeriod { beginDate endDate }
        employee { id firstName middleName lastName }
        grossPay { currentAmount }
        netPay { value currency }
        employeeTaxes { accumulationAmount { currentAmount { value } } }
        employerTaxes { accumulationAmount { currentAmount { value } } }
        deductions {
          employeeContributionAccumulationAmount { currentAmount { value } }
          employerContributionAccumulationAmount { currentAmount { value } }
        }
        compensations {
          employeeCompensation { employerCompensation { name } }
          calculatedCompensationAccumulationAmount { currentAmount { value } }
          calculatedCompensationDetail { hours source }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const COMPANY_QUERY = `query Company {
  payrollEmployerInfo {
    intuitAccountId
    businessInfo { displayName name { legalName } }
  }
}`;

// ---------- What Intuit answers ----------

const Id = z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1).max(90));
/** Decimals arrive as text ("2500") or numbers. */
const Decimal = z.union([z.string().regex(/^-?\d+(\.\d+)?$/), z.number()]).transform(Number);
/** Whole cents, within what a run can hold. */
const Money = Decimal.transform((v) => Math.round(v * 100)).pipe(
  z.number().int().min(-2_000_000_000).max(2_000_000_000),
);
const Hours = Decimal.pipe(z.number().min(0));
/** A date, or a date-time at midnight ("2024-05-23T00:00:00.000Z"): the day. */
const Day = z
  .string()
  .transform((v) => v.slice(0, 10))
  .pipe(z.iso.date());
const Text = z.string().nullish();

const Page = z.object({
  edges: z.array(z.object({ node: z.unknown() })).nullable(),
  pageInfo: z.object({ hasNextPage: z.boolean().nullish(), endCursor: z.string().nullish() }),
});
export const EmployeesPage = z
  .object({ workerManagementEmployees: Page })
  .transform((d) => d.workerManagementEmployees);
export const PayslipsPage = z.object({ payrollPayslips: Page }).transform((d) => d.payrollPayslips);
export type RecordsPage = z.output<typeof Page>;

export const Company = z
  .object({
    payrollEmployerInfo: z.object({
      intuitAccountId: Id,
      businessInfo: z
        .object({ displayName: Text, name: z.object({ legalName: Text }).nullish() })
        .nullish(),
    }),
  })
  .transform(({ payrollEmployerInfo: e }) => ({
    id: e.intuitAccountId,
    name: e.businessInfo?.displayName || e.businessInfo?.name?.legalName || null,
  }));

const Name = { firstName: Text, middleName: Text, lastName: Text };
const Employee = z.object({
  id: Id,
  ...Name,
  employmentStatus: z.object({ active: z.boolean().nullish(), detailedStatus: Text }).nullish(),
  employmentDetail: z.object({ hireDate: Day.nullish(), jobTitle: Text }).nullish(),
  payrollEmployeeDetails: z
    .object({ paySchedule: z.object({ frequency: Text }).nullish() })
    .nullish(),
});

const Amount = z.object({ currentAmount: z.object({ value: Money }) });
const Tax = z.object({ accumulationAmount: Amount });
const Payslip = z.object({
  id: Id,
  sourceId: Id,
  approvedDateTime: z.string().nullish(),
  payDate: Day,
  payPeriod: z.object({ beginDate: Day, endDate: Day }),
  employee: z.object({ id: Id, ...Name }),
  grossPay: z.object({ currentAmount: Money }),
  netPay: z.object({ value: Money, currency: Text }).nullish(),
  employeeTaxes: z.array(Tax).nullish(),
  employerTaxes: z.array(Tax).nullish(),
  deductions: z
    .array(
      z.object({
        employeeContributionAccumulationAmount: Amount.nullish(),
        employerContributionAccumulationAmount: Amount.nullish(),
      }),
    )
    .nullish(),
  compensations: z
    .array(
      z.object({
        employeeCompensation: z
          .object({ employerCompensation: z.object({ name: Text }).nullish() })
          .nullish(),
        calculatedCompensationAccumulationAmount: Amount.nullish(),
        calculatedCompensationDetail: z.object({ hours: Hours.nullish(), source: Text }).nullish(),
      }),
    )
    .nullish(),
});
type Payslip = z.output<typeof Payslip>;

/** A payslip as the changed-payslips query gives it; one of no run answers null. */
export const runIdOf = (node: unknown): string | null =>
  z.object({ sourceId: Id }).safeParse(node).data?.sourceId ?? null;

// ---------- Employees ----------

const plain = (text: string | null | undefined, max: number): string | null =>
  (text ?? '').replace(/\p{C}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() || null;

const nameOf = (e: {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
}) => plain([e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '), 200);

/** Intuit's documented words: Active, Paid Leave, Unpaid Leave, Not On Payroll, Terminated, Deceased. */
function statusOf(s: z.output<typeof Employee>['employmentStatus']): PayrollWorkerStatus | null {
  const word = (s?.detailedStatus ?? '').toUpperCase().replace(/[\s-]+/g, '_');
  if (word === 'PAID_LEAVE' || word === 'UNPAID_LEAVE') return 'ON_LEAVE';
  if (['NOT_ON_PAYROLL', 'TERMINATED', 'DECEASED'].includes(word)) return 'INACTIVE';
  if (s?.active === true) return 'ACTIVE';
  return s?.active === false ? 'INACTIVE' : null;
}

const FREQUENCIES: Record<string, PayrollFrequency | undefined> = {
  EVERY_WEEK: 'WEEKLY',
  EVERY_OTHER_WEEK: 'BIWEEKLY',
  TWICE_A_MONTH: 'SEMI_MONTHLY',
  EVERY_MONTH: 'MONTHLY',
};

export interface MappedEmployees {
  workers: ProviderWorker[];
  /** Each employee's pay schedule, by employee id. */
  schedules: Map<string, PayrollFrequency>;
  unusable: UnusableRecord[];
}

const idOf = (node: unknown): string | null =>
  z.object({ id: Id }).safeParse(node).data?.id ?? null;

export function mapEmployees(nodes: readonly unknown[]): MappedEmployees {
  const out: MappedEmployees = { workers: [], schedules: new Map(), unusable: [] };
  const seen = new Set<string>();
  for (const node of nodes) {
    const e = Employee.safeParse(node).data;
    const displayName = e ? nameOf(e) : null;
    const id = e?.id ?? idOf(node);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    if (!e || !displayName) {
      out.unusable.push({ kind: 'employee', externalId: id });
      continue;
    }
    out.workers.push({
      externalId: id,
      displayName,
      status: statusOf(e.employmentStatus),
      jobTitle: plain(e.employmentDetail?.jobTitle, 100),
      startedOn: e.employmentDetail?.hireDate ?? null,
    });
    const frequency = FREQUENCIES[e.payrollEmployeeDetails?.paySchedule?.frequency ?? ''];
    if (frequency) out.schedules.set(id, frequency);
  }
  return out;
}

// ---------- Payrolls ----------

/**
 * Intuit names each pay item ("Regular Pay", "Overtime Pay") but documents no fixed list of types,
 * and a company can rename them. Only a name that plainly says overtime or regular pay is counted
 * as such; every other item is other earnings. The gross pay is always Intuit's own.
 */
export function payKind(name: string | null | undefined): 'regular' | 'overtime' | 'other' {
  const n = (name ?? '').toLowerCase();
  if (/\b(overtime|double[\s-]?time)\b/.test(n)) return 'overtime';
  return /^(regular|salary|hourly)\b/.test(n) ? 'regular' : 'other';
}

const total = <T>(items: readonly T[], pick: (item: T) => number) =>
  items.reduce((n, item) => n + pick(item), 0);
const cents = (a: z.output<typeof Amount> | null | undefined) => a?.currentAmount.value ?? 0;

/** The sum over the payslips, or null when one of them does not carry the list at all. */
function totalOf<T>(
  payslips: readonly Payslip[],
  list: (p: Payslip) => readonly T[] | null | undefined,
  pick: (item: T) => number,
): number | null {
  let sum = 0;
  for (const p of payslips) {
    const items = list(p);
    if (!items) return null;
    sum += total(items, pick);
  }
  return sum;
}

/** One employee's line: their payslips of the run together (Firmivra holds one line a worker). */
function lineOf(workerExternalId: string, payslips: readonly Payslip[]): ProviderRunLine | null {
  const items = payslips.flatMap((p) => p.compensations ?? []);
  const paid = (kind: 'regular' | 'overtime') =>
    total(
      items.filter((c) => payKind(c.employeeCompensation?.employerCompensation?.name) === kind),
      (c) => cents(c.calculatedCompensationAccumulationAmount),
    );
  const regularPayCents = paid('regular');
  const overtimePayCents = paid('overtime');
  const line = {
    workerExternalId,
    hours: Math.round(total(items, (c) => c.calculatedCompensationDetail?.hours ?? 0) * 100) / 100,
    hoursSource: plain(
      [
        ...new Set(
          items
            .filter((c) => c.calculatedCompensationDetail?.hours)
            .map((c) => plain(c.calculatedCompensationDetail?.source, 60))
            .filter((s) => s !== null),
        ),
      ].join(', '),
      200,
    ),
    regularPayCents,
    overtimePayCents,
    otherEarningsCents:
      total(payslips, (p) => p.grossPay.currentAmount) - regularPayCents - overtimePayCents,
    deductionsCents: total(
      payslips.flatMap((p) => p.deductions ?? []),
      (d) => cents(d.employeeContributionAccumulationAmount),
    ),
  };
  // A negative amount (a voided or corrected payslip) or pay items beyond the gross: not a line
  // Firmivra can hold truthfully.
  const amounts = [
    line.regularPayCents,
    line.overtimePayCents,
    line.otherEarningsCents,
    line.deductionsCents,
  ];
  return amounts.every((n) => n >= 0) && line.hours < 1000 ? line : null;
}

function runOf(payslips: readonly Payslip[], schedules: Map<string, PayrollFrequency>) {
  const first = payslips[0]!;
  const approvals = payslips.map((p) => new Date(p.approvedDateTime ?? NaN));
  if (
    approvals.some((d) => Number.isNaN(d.getTime())) ||
    first.payPeriod.endDate < first.payPeriod.beginDate ||
    payslips.some(
      (p) =>
        p.payDate !== first.payDate ||
        p.payPeriod.beginDate !== first.payPeriod.beginDate ||
        p.payPeriod.endDate !== first.payPeriod.endDate ||
        (p.netPay?.currency ?? 'USD') !== 'USD',
    )
  )
    return null;
  const byEmployee = new Map<string, Payslip[]>();
  for (const p of payslips)
    byEmployee.set(p.employee.id, [...(byEmployee.get(p.employee.id) ?? []), p]);
  const lines = [...byEmployee].map(([id, own]) => lineOf(id, own));
  const run: ProviderRun = {
    externalId: first.sourceId,
    periodStart: first.payPeriod.beginDate,
    periodEnd: first.payPeriod.endDate,
    payDate: first.payDate,
    frequency: payslips.map((p) => schedules.get(p.employee.id)).find((f) => f) ?? null,
    approvedAt: new Date(Math.max(...approvals.map((d) => d.getTime()))),
    figures: {
      grossCents: total(payslips, (p) => p.grossPay.currentAmount),
      employeeTaxesCents: totalOf(
        payslips,
        (p) => p.employeeTaxes,
        (t) => cents(t.accumulationAmount),
      ),
      deductionsCents: totalOf(
        payslips,
        (p) => p.deductions,
        (d) => cents(d.employeeContributionAccumulationAmount),
      ),
      netCents: payslips.every((p) => p.netPay) ? total(payslips, (p) => p.netPay!.value) : null,
      employerTaxesCents: totalOf(
        payslips,
        (p) => p.employerTaxes,
        (t) => cents(t.accumulationAmount),
      ),
      employerBenefitsCents: totalOf(
        payslips,
        (p) => p.deductions,
        (d) => cents(d.employerContributionAccumulationAmount),
      ),
    },
    lines: lines.filter((l) => l !== null),
  };
  const whole =
    run.lines.length === lines.length &&
    Object.values(run.figures).every((n: number | null) => n === null || n >= 0);
  return whole ? run : null;
}

/**
 * The payslips grouped into the payrolls that made them (`sourceId`). A payroll with a payslip not
 * approved yet is not completed: it is left out and comes with a later sync. One with a payslip
 * that cannot be read is unusable as a whole, never imported short.
 */
export function mapPayrolls(
  nodes: readonly unknown[],
  schedules: Map<string, PayrollFrequency>,
): Pick<ProviderPayroll, 'runs' | 'unusable'> & { workers: ProviderWorker[] } {
  const groups = new Map<string, unknown[]>();
  const unusable: UnusableRecord[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    const id = idOf(node);
    if (id !== null && seen.has(id)) continue;
    if (id !== null) seen.add(id);
    const run = runIdOf(node);
    if (run !== null) groups.set(run, [...(groups.get(run) ?? []), node]);
    // A payslip of no payroll run: Firmivra has no run to put it in.
    else if (id !== null) unusable.push({ kind: 'run', externalId: `payslip-${id}` });
  }
  const runs: ProviderRun[] = [];
  const workers = new Map<string, ProviderWorker>();
  for (const [externalId, own] of groups) {
    const approval = z.object({ approvedDateTime: z.string().min(1) });
    if (own.some((n) => !approval.safeParse(n).success)) continue;
    const payslips = own.map((n) => Payslip.safeParse(n).data);
    const run = payslips.every((p) => p !== undefined) ? runOf(payslips, schedules) : null;
    if (!run) {
      unusable.push({ kind: 'run', externalId });
      continue;
    }
    runs.push(run);
    for (const p of payslips as Payslip[]) {
      const displayName = nameOf(p.employee);
      if (displayName)
        workers.set(p.employee.id, {
          externalId: p.employee.id,
          displayName,
          status: null,
          jobTitle: null,
          startedOn: null,
        });
    }
  }
  runs.sort((a, b) => a.payDate.localeCompare(b.payDate));
  return { runs, unusable, workers: [...workers.values()] };
}
