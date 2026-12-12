// QA seed part 6 (lead, Dec 12; Payroll Review 3 F04 and F06): LVP gets one payroll client with a
// saved pay period and four clients dated around January 2027. Runs twice without a second row,
// needs LVP's own Payroll service (none: nothing seeded), and another firm sees none of it. Seeds
// the test database as the owner role.
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { runInScope } from '../src/client.js';
import {
  QA_PAYROLL_BOUNDARY,
  QA_PAYROLL_PERIOD,
  qaPayrollId,
  seedQaPayroll,
} from '../prisma/seed-qa-payroll.js';
import { connect } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let lvp = '';
let other = '';
const ids = Array.from({ length: 160 }, (_, n) => qaPayrollId(n));

const firm = (slug: string) =>
  runInScope(owner, { kind: 'platform' }, async (tx) => {
    const found = await tx.business.findUnique({ where: { slug }, select: { id: true } });
    return (
      found ??
      (await tx.business.create({
        data: { slug, name: `${slug} (test)`, status: 'ACTIVE' },
        select: { id: true },
      }))
    ).id;
  });

beforeAll(async () => {
  lvp = await firm('lvp');
  other = await firm('test-firm-b');
  await runInScope(owner, { kind: 'business', businessId: lvp }, async (tx) => {
    const service = await tx.service.findFirst({
      where: { businessId: lvp, kind: 'PAYROLL', status: 'ACTIVE', archivedAt: null },
    });
    if (!service) {
      await tx.service.create({ data: { businessId: lvp, kind: 'PAYROLL', name: 'Payroll' } });
    }
  });
});

const day = (d: Date) => d.toISOString().slice(0, 10);

describe('QA seed part 6', () => {
  it('seeds LVP once; a second run adds nothing', async () => {
    expect(['seeded', 'already']).toContain(await seedQaPayroll(owner));
    expect(await seedQaPayroll(owner)).toBe('already');
    const t = db.forBusiness(lvp);
    expect(await t.payrollClient.count({ where: { id: { in: ids } } })).toBe(5);
    expect(await t.payrollRun.count({ where: { id: { in: ids } } })).toBe(5);
  });

  it('F04: the QA client has one saved period in progress with its three workers', async () => {
    const t = db.forBusiness(lvp);
    const run = await t.payrollRun.findUniqueOrThrow({
      where: { id: qaPayrollId(7) },
      include: { lines: true },
    });
    expect(run.status).toBe('IN_PROGRESS');
    expect(day(run.periodStart)).toBe(QA_PAYROLL_PERIOD.periodStart);
    expect(day(run.periodEnd)).toBe(QA_PAYROLL_PERIOD.periodEnd);
    expect(day(run.payDate)).toBe(QA_PAYROLL_PERIOD.payDate);
    expect(run.lines).toHaveLength(3);
    const pc = await t.payrollClient.findUniqueOrThrow({ where: { id: qaPayrollId(3) } });
    expect(day(pc.nextPayrollOn!)).toBe(QA_PAYROLL_PERIOD.payDate);
    expect(pc.connectionId).toBeNull();
  });

  it('F06: a Jan 1 to Jan 31, 2027 filter keeps both ends and leaves out the days outside', async () => {
    const t = db.forBusiness(lvp);
    const boundary = QA_PAYROLL_BOUNDARY.dates.map((b) => qaPayrollId(100 + b.n * 10 + 2));
    const range = {
      gte: new Date(`${QA_PAYROLL_BOUNDARY.from}T00:00:00Z`),
      lte: new Date(`${QA_PAYROLL_BOUNDARY.to}T00:00:00Z`),
    };
    const clients = await t.payrollClient.findMany({
      where: { id: { in: boundary }, nextPayrollOn: range },
      select: { nextPayrollOn: true },
    });
    expect(clients.map((c) => day(c.nextPayrollOn!)).sort()).toEqual(['2027-01-01', '2027-01-31']);
    const runs = await t.payrollRun.findMany({
      where: { payrollClientId: { in: boundary }, payDate: range },
      select: { payDate: true },
    });
    expect(runs.map((r) => day(r.payDate)).sort()).toEqual(['2027-01-01', '2027-01-31']);
  });

  it('leaves nothing sendable', async () => {
    const t = db.forBusiness(lvp);
    const clients = await t.client.findMany({
      where: { id: { in: ids } },
      select: { email: true },
    });
    expect(clients).toHaveLength(5);
    for (const c of clients) expect(c.email).toMatch(/@example\.test$/);
  });

  it("another firm never sees LVP's part-6 rows", async () => {
    const t = db.forBusiness(other);
    expect(await t.payrollClient.count({ where: { id: { in: ids } } })).toBe(0);
    expect(await t.client.count({ where: { id: { in: ids } } })).toBe(0);
  });
});
