// QA seed, part 6 (lead, Dec 12; Payroll Review 3 F04 and F06; Rasel's DB approval of Dec 12, dev
// only, after an RDS snapshot): LVP's payroll test records. Synthetic, nothing sendable: the
// clients' emails are @example.test, no provider is connected and no payroll job acts on these
// dates. Rows anyone else made are never read or changed: every row here has a fixed id of its own.
//
// F04: "QA Payroll Client (synthetic)" with three workers and one saved pay period in progress
// (Jan 4 to Jan 17, 2027, paid Jan 22), so the client's header and Payroll Runs show a period
// instead of "No period yet", and the same period is there when the run is reopened.
// F06: four payroll clients whose next payroll and saved run fall on the day before, the first day,
// the last day and the day after January 2027. A Next Payroll filter of Jan 1 to Jan 31, 2027 must
// list the first-day and last-day clients and leave out the other two; the runs' pay-date filter
// the same.
import { runInScope, type createPrismaClient, type TxClient } from '../src/client.js';

type PrismaClient = ReturnType<typeof createPrismaClient>;

/** Part 6's fixed ids: 00000000-0000-4a28-8006-<n> (LVP only). */
export const qaPayrollId = (n: number) => `00000000-0000-4a28-8006-${String(n).padStart(12, '0')}`;
const id = qaPayrollId;

const PAST = new Date('2026-09-01T12:00:00Z');
const day = (d: string) => new Date(`${d}T00:00:00Z`);

/** F04's saved period. */
export const QA_PAYROLL_PERIOD = {
  periodStart: '2027-01-04',
  periodEnd: '2027-01-17',
  payDate: '2027-01-22',
} as const;

/** F06: the period whose ends are checked, and the four dates around it. */
export const QA_PAYROLL_BOUNDARY = {
  from: '2027-01-01',
  to: '2027-01-31',
  dates: [
    { n: 1, date: '2026-12-31', label: 'day before' },
    { n: 2, date: '2027-01-01', label: 'first day' },
    { n: 3, date: '2027-01-31', label: 'last day' },
    { n: 4, date: '2027-02-01', label: 'day after' },
  ],
} as const;

const WORKERS = [
  {
    n: 4,
    name: 'QA Worker One (synthetic)',
    type: 'FULL_TIME',
    pay: 'HOURLY',
    rate: 2500,
    hours: 80,
  },
  {
    n: 5,
    name: 'QA Worker Two (synthetic)',
    type: 'FULL_TIME',
    pay: 'SALARY',
    rate: 5200000,
    hours: 0,
  },
  {
    n: 6,
    name: 'QA Contractor (synthetic)',
    type: 'CONTRACTOR',
    pay: 'HOURLY',
    rate: 4000,
    hours: 12,
  },
] as const;

export type QaPayrollResult = 'seeded' | 'already' | 'missing' | 'no-payroll-service';

export async function seedQaPayroll(owner: PrismaClient): Promise<QaPayrollResult> {
  const firm = await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.business.findUnique({ where: { slug: 'lvp' }, select: { id: true } }),
  );
  if (!firm) return 'missing';
  const businessId = firm.id;
  return runInScope(owner, { kind: 'business', businessId }, async (tx) => {
    // Already seeded: F04's payroll client exists.
    if (await tx.payrollClient.findUnique({ where: { id: id(3) } })) return 'already';
    const service = await tx.service.findFirst({
      where: { businessId, kind: 'PAYROLL', status: 'ACTIVE', archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    // LVP's own service list is not changed: without a Payroll service nothing is seeded.
    if (!service) return 'no-payroll-service';
    await seedPeriodClient(tx, businessId, service.id);
    for (const b of QA_PAYROLL_BOUNDARY.dates) {
      await seedBoundaryClient(tx, businessId, service.id, b.n, b.date, b.label);
    }
    return 'seeded';
  });
}

async function payrollClient(
  tx: TxClient,
  businessId: string,
  serviceId: string,
  ids: { client: string; engagement: string; payrollClient: string },
  name: string,
  email: string,
  nextPayrollOn: string,
  frequency: 'BIWEEKLY' | 'MONTHLY',
) {
  await tx.client.create({
    data: {
      id: ids.client,
      businessId,
      accountType: 'BUSINESS',
      displayName: name,
      email,
      // In the past, so no client.created automation rule ever matches it.
      createdAt: PAST,
    },
  });
  await tx.engagement.create({
    data: {
      id: ids.engagement,
      businessId,
      clientId: ids.client,
      serviceId,
      title: 'Payroll',
      createdAt: PAST,
    },
  });
  await tx.payrollClient.create({
    data: {
      id: ids.payrollClient,
      businessId,
      clientId: ids.client,
      engagementId: ids.engagement,
      status: 'ON_TRACK',
      frequency,
      nextPayrollOn: day(nextPayrollOn),
      nextPayrollSource: 'schedule',
      serviceSince: day('2026-09-01'),
      createdAt: PAST,
    },
  });
}

async function seedPeriodClient(tx: TxClient, businessId: string, serviceId: string) {
  const payrollClientId = id(3);
  await payrollClient(
    tx,
    businessId,
    serviceId,
    { client: id(1), engagement: id(2), payrollClient: payrollClientId },
    'QA Payroll Client (synthetic)',
    'qa-payroll-client@example.test',
    QA_PAYROLL_PERIOD.payDate,
    'BIWEEKLY',
  );
  for (const w of WORKERS) {
    await tx.payrollWorker.create({
      data: {
        id: id(w.n),
        businessId,
        payrollClientId,
        displayName: w.name,
        workerType: w.type,
        payType: w.pay,
        rateCents: w.rate,
        startedOn: day('2026-09-01'),
        source: 'manual',
      },
    });
  }
  await tx.payrollRun.create({
    data: {
      id: id(7),
      businessId,
      payrollClientId,
      periodStart: day(QA_PAYROLL_PERIOD.periodStart),
      periodEnd: day(QA_PAYROLL_PERIOD.periodEnd),
      payDate: day(QA_PAYROLL_PERIOD.payDate),
      frequency: 'BIWEEKLY',
      status: 'IN_PROGRESS',
    },
  });
  for (const [i, w] of WORKERS.entries()) {
    await tx.payrollRunLine.create({
      data: {
        id: id(8 + i),
        businessId,
        runId: id(7),
        workerId: id(w.n),
        hours: w.hours,
        note: 'Synthetic QA hours',
      },
    });
  }
}

async function seedBoundaryClient(
  tx: TxClient,
  businessId: string,
  serviceId: string,
  n: number,
  date: string,
  label: string,
) {
  const base = 100 + n * 10;
  const payrollClientId = id(base + 2);
  await payrollClient(
    tx,
    businessId,
    serviceId,
    { client: id(base), engagement: id(base + 1), payrollClient: payrollClientId },
    `QA Payroll Boundary ${n}: ${date} (${label}, synthetic)`,
    `qa-payroll-boundary-${n}@example.test`,
    date,
    'MONTHLY',
  );
  // One saved run paid on that date: the month before it.
  const pay = day(date);
  const end = new Date(pay.getTime() - 86_400_000);
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  await tx.payrollRun.create({
    data: {
      id: id(base + 3),
      businessId,
      payrollClientId,
      periodStart: start,
      periodEnd: end,
      payDate: pay,
      frequency: 'MONTHLY',
      status: 'NOT_STARTED',
    },
  });
}
