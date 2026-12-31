// QuickBooks Payroll (Payroll Review 3, F01/B03 and F09/B02/B03) without a database: Intuit's
// answers become workers and runs, what cannot be read is said so, what the importer decides for
// each record, and what the Intuit client does with a refusal. Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { ProviderHttp } from '../../src/integrations/safe-http.js';
import {
  decideRun,
  decideWorker,
  type HeldRun,
  type HeldWorker,
  netThatAddsUp,
} from '../../src/payroll/provider-import/import-decisions.js';
import { companyLinkOf, withCompanyLink } from '../../src/payroll/provider-import/company-link.js';
import {
  parseRecordRef,
  type ProviderRun,
  type ProviderWorker,
  recordRef,
} from '../../src/payroll/provider-import/provider-payroll.js';
import { IntuitClient, parseTokens } from '../../src/payroll/quickbooks/intuit-client.js';
import {
  mapEmployees,
  mapPayrolls,
  payKind,
} from '../../src/payroll/quickbooks/quickbooks-payroll.map.js';
import { quickBooksPayrollAdapters } from '../../src/payroll/quickbooks/quickbooks-payroll.setup.js';

const amount = (value: string) => ({ currentAmount: { value } });
/** A payslip in the shape of Intuit's documentation. */
const payslip = (id: string, more: object = {}) => ({
  id,
  sourceId: '900',
  approvedDateTime: '2026-03-18T10:00:00.000Z',
  payDate: '2026-03-20',
  payPeriod: { beginDate: '2026-03-02T00:00:00.000Z', endDate: '2026-03-15T00:00:00.000Z' },
  employee: { id: `e${id}`, firstName: 'Fake', middleName: null, lastName: `Person ${id}` },
  grossPay: { currentAmount: '2500' },
  netPay: { value: '1969.10', currency: 'USD' },
  employeeTaxes: [
    { accumulationAmount: amount('400.10') },
    { accumulationAmount: amount('99.80') },
  ],
  employerTaxes: [{ accumulationAmount: amount('191.25') }],
  deductions: [
    {
      employeeContributionAccumulationAmount: amount('31'),
      employerContributionAccumulationAmount: amount('41'),
    },
  ],
  compensations: [
    {
      employeeCompensation: { employerCompensation: { name: 'Regular Pay' } },
      calculatedCompensationAccumulationAmount: amount('2200'),
      calculatedCompensationDetail: { hours: '80', source: 'TimeSheet' },
    },
    {
      employeeCompensation: { employerCompensation: { name: 'Overtime Pay' } },
      calculatedCompensationAccumulationAmount: amount('100.50'),
      calculatedCompensationDetail: { hours: 2.25, source: 'TimeSheet' },
    },
    {
      employeeCompensation: { employerCompensation: { name: 'Tips' } },
      calculatedCompensationAccumulationAmount: amount('199.50'),
      calculatedCompensationDetail: null,
    },
  ],
  ...more,
});

describe("Intuit's payslips as payroll runs", () => {
  it('groups them by payroll run with exact cents', () => {
    const { runs, unusable, workers } = mapPayrolls(
      [payslip('1'), payslip('2'), payslip('3', { sourceId: '901' })],
      new Map([['e2', 'BIWEEKLY']]),
    );
    expect(unusable).toEqual([]);
    expect(workers.map((w) => w.displayName)).toEqual([
      'Fake Person 1',
      'Fake Person 2',
      'Fake Person 3',
    ]);
    expect(runs.map((r) => [r.externalId, r.lines.length, r.frequency])).toEqual([
      ['900', 2, 'BIWEEKLY'],
      ['901', 1, null],
    ]);
    expect(runs[0]).toMatchObject({
      periodStart: '2026-03-02',
      periodEnd: '2026-03-15',
      payDate: '2026-03-20',
      figures: {
        grossCents: 500_000,
        employeeTaxesCents: 99_980,
        deductionsCents: 6_200,
        netCents: 393_820,
        employerTaxesCents: 38_250,
        employerBenefitsCents: 8_200,
      },
    });
    expect(runs[0]!.lines[0]).toEqual({
      workerExternalId: 'e1',
      hours: 82.25,
      hoursSource: 'TimeSheet',
      regularPayCents: 220_000,
      overtimePayCents: 10_050,
      otherEarningsCents: 19_950,
      deductionsCents: 3_100,
    });
  });

  it("adds up one employee's two payslips of a run, and counts a repeated payslip once", () => {
    const same = { employee: { id: 'e1', firstName: 'Fake', lastName: 'Person' } };
    const { runs } = mapPayrolls(
      [payslip('1', same), payslip('2', same), payslip('2', same)],
      new Map(),
    );
    expect(runs[0]!.lines).toHaveLength(1);
    expect(runs[0]!.lines[0]).toMatchObject({ hours: 164.5, regularPayCents: 440_000 });
    expect(runs[0]!.figures.grossCents).toBe(500_000);
  });

  it('leaves a payroll with an unapproved payslip for later', () => {
    const out = mapPayrolls([payslip('1'), payslip('2', { approvedDateTime: null })], new Map());
    expect(out.runs).toEqual([]);
    expect(out.unusable).toEqual([]);
  });

  it.each([
    ['no gross pay', { grossPay: null }],
    ['an amount that is no number', { grossPay: { currentAmount: 'n/a' } }],
    ['a voided (negative) payslip', { grossPay: { currentAmount: '-2500' } }],
    ['pay items beyond the gross', { grossPay: { currentAmount: '100' } }],
    ['another pay date', { payDate: '2026-03-21' }],
    ['another currency', { netPay: { value: '1', currency: 'CAD' } }],
    ['no employee', { employee: null }],
  ])('a payroll with %s is unusable as a whole', (_what, more) => {
    const out = mapPayrolls([payslip('1'), payslip('2', more)], new Map());
    expect(out.runs).toEqual([]);
    expect(out.unusable).toEqual([{ kind: 'run', externalId: '900' }]);
  });

  it('a list QuickBooks leaves out is unknown, not zero; an empty one is zero', () => {
    const { runs } = mapPayrolls(
      [payslip('1', { employerTaxes: null, deductions: [] })],
      new Map(),
    );
    expect(runs[0]!.figures).toMatchObject({
      employerTaxesCents: null,
      deductionsCents: 0,
      employerBenefitsCents: 0,
    });
  });

  it('counts only plainly named pay as regular or overtime', () => {
    expect(['Regular Pay', 'Salary', 'Hourly 2'].map(payKind)).toEqual(Array(3).fill('regular'));
    expect(['Overtime Pay', 'Double Overtime', 'Double-time'].map(payKind)).toEqual(
      Array(3).fill('overtime'),
    );
    expect(['Bonus', 'Irregular', 'Tips', '', null].map(payKind)).toEqual(Array(5).fill('other'));
  });
});

describe("Intuit's employees as workers", () => {
  const status = (active: boolean | null, detailedStatus: string | null) =>
    mapEmployees([
      {
        id: 1,
        firstName: 'Fake',
        lastName: 'Person',
        employmentStatus: { active, detailedStatus },
      },
    ]).workers[0]!.status;

  it('reads the documented statuses, in either spelling', () => {
    expect(status(true, 'ACTIVE')).toBe('ACTIVE');
    expect(status(true, 'Paid Leave')).toBe('ON_LEAVE');
    expect(status(true, 'UNPAID_LEAVE')).toBe('ON_LEAVE');
    expect(status(false, 'Terminated')).toBe('INACTIVE');
    expect(status(true, 'Not On Payroll')).toBe('INACTIVE');
    expect(status(false, null)).toBe('INACTIVE');
    expect(status(null, null)).toBeNull();
  });

  it('cleans names and reports an employee with none', () => {
    const out = mapEmployees([
      {
        id: '7',
        firstName: ' Fake\u0007 ',
        middleName: 'Q',
        lastName: 'Person',
        employmentDetail: { hireDate: '2024-06-01', jobTitle: '  ' },
      },
      { id: '8', firstName: null, lastName: '' },
      { id: '7', firstName: 'Again', lastName: 'Person' },
    ]);
    expect(out.workers).toEqual([
      {
        externalId: '7',
        displayName: 'Fake Q Person',
        status: null,
        jobTitle: null,
        startedOn: '2024-06-01',
      },
    ]);
    expect(out.unusable).toEqual([{ kind: 'employee', externalId: '8' }]);
  });
});

describe('what the importer decides', () => {
  const synced = new Date('2026-03-01T00:00:00Z');
  const given: ProviderWorker = {
    externalId: '1',
    displayName: 'Fake Person',
    status: 'ACTIVE',
    jobTitle: null,
    startedOn: null,
  };
  const worker = (more: Partial<HeldWorker> = {}): HeldWorker => ({
    id: 'w1',
    externalId: '1',
    displayName: 'Fake Person',
    status: 'ACTIVE',
    jobTitle: 'Baker',
    startedOn: null,
    sourceSyncedAt: synced,
    lastChangeAt: synced,
    ...more,
  });

  it('matches a worker by the provider id only', () => {
    expect(decideWorker([], given)).toEqual({ do: 'add' });
    // A title QuickBooks leaves out never clears the one Firmivra has.
    expect(decideWorker([worker()], given)).toEqual({ do: 'skip', id: 'w1' });
    expect(decideWorker([worker({ status: 'INACTIVE' })], given).do).toBe('update');
    expect(
      decideWorker([worker({ externalId: null, displayName: 'fake  person' })], given).do,
    ).toBe('conflict');
    expect(decideWorker([worker({ externalId: null, status: 'INACTIVE' })], given).do).toBe('add');
    expect(decideWorker([worker({ externalId: '2' })], given).do).toBe('add');
  });

  it("never undoes staff's later edit by itself", () => {
    const edited = worker({
      displayName: 'Fake P. Person',
      lastChangeAt: new Date('2026-03-02T00:00:00Z'),
    });
    expect(decideWorker([edited], given)).toEqual({ do: 'conflict', id: 'w1' });
    expect(
      decideWorker([{ ...edited, sourceSyncedAt: new Date('2026-03-03T00:00:00Z') }], given).do,
    ).toBe('update');
  });

  const line = {
    workerExternalId: '1',
    hours: 80,
    regularPayCents: 1000,
    overtimePayCents: 0,
    otherEarningsCents: 0,
    deductionsCents: 100,
  };
  const figures = {
    grossCents: 1000,
    employeeTaxesCents: 200,
    deductionsCents: 100,
    netCents: 700,
    employerTaxesCents: 80,
    employerBenefitsCents: 0,
  };
  const theirs: ProviderRun = {
    externalId: '900',
    periodStart: '2026-03-02',
    periodEnd: '2026-03-15',
    payDate: '2026-03-20',
    frequency: null,
    approvedAt: synced,
    figures,
    lines: [{ ...line, hoursSource: null }],
  };
  const held = (more: Partial<HeldRun> = {}): HeldRun => ({
    id: 'r1',
    providerRunId: '900',
    source: 'provider',
    status: 'READY_FOR_REVIEW',
    figuresConfirmed: true,
    periodStart: '2026-03-02',
    periodEnd: '2026-03-15',
    payDate: '2026-03-20',
    employeeCount: 1,
    figures,
    lines: [line],
    ...more,
  });
  const other = { ...figures, grossCents: 1100, netCents: 800 };
  const byHand = { providerRunId: null, source: 'manual', figuresConfirmed: false, lines: [] };

  it.each<[string, Partial<HeldRun>[], string]>([
    ['nothing held', [], 'add'],
    [
      'another period',
      [{ providerRunId: '1', periodStart: '2026-02-16', periodEnd: '2026-03-01' }],
      'add',
    ],
    ['the same run', [{}], 'skip'],
    ['the provider corrected it', [{ figures: other }], 'update'],
    ['a line changed only', [{ lines: [{ ...line, hours: 79 }] }], 'update'],
    [
      'staff reopened and changed it',
      [{ figures: other, status: 'IN_PROGRESS', figuresConfirmed: false }],
      'conflict',
    ],
    ['reopened, unchanged, ready again', [{ figuresConfirmed: false }], 'update'],
    ['completed with other figures', [{ figures: other, status: 'COMPLETED' }], 'conflict'],
    ['another provider run in the period', [{ providerRunId: '899' }], 'conflict'],
    ["staff's draft, same figures", [{ ...byHand, status: 'DRAFT' }], 'conflict'],
    ["staff's submitted run, same figures", [{ ...byHand, status: 'SUBMITTED' }], 'confirm'],
    [
      "staff's submitted run, other figures",
      [{ ...byHand, status: 'SUBMITTED', figures: other }],
      'conflict',
    ],
    [
      "staff's submitted run, one worker short",
      [{ ...byHand, status: 'SUBMITTED', employeeCount: 0 }],
      'conflict',
    ],
    ["staff's completed run, same figures", [{ ...byHand, status: 'COMPLETED' }], 'skip'],
    [
      'confirmed by an earlier sync',
      [{ ...byHand, providerRunId: '900', status: 'COMPLETED' }],
      'skip',
    ],
  ])('a run: %s', (_what, runs, decision) => {
    expect(decideRun(runs.map(held), theirs).do).toBe(decision);
  });

  it('keeps a net pay only when it adds up', () => {
    expect(netThatAddsUp(figures)).toBe(700);
    expect(netThatAddsUp({ ...figures, netCents: 730 })).toBeNull();
    expect(netThatAddsUp({ ...figures, employeeTaxesCents: null })).toBe(700);
  });

  it('names records and companies in ways it can read back', () => {
    expect(parseRecordRef(recordRef('run', 'a:b'))).toEqual({ kind: 'run', externalId: 'a:b' });
    expect(parseRecordRef('A-1')).toBeNull();
    const link = {
      connectionId: '0199c0f0-9c00-7000-8000-000000000001',
      company: null,
      changesThrough: null,
    };
    const settings = withCompanyLink({ kept: true }, link);
    expect(settings).toMatchObject({ kept: true });
    expect(companyLinkOf(settings)).toEqual(link);
    expect(companyLinkOf({ providerCompany: { connectionId: 'x' } })).toBeNull();
    expect(companyLinkOf(null)).toBeNull();
  });
});

describe('the Intuit client', () => {
  const answering = (status: number | null, body: unknown): ProviderHttp => ({
    exchange: () =>
      Promise.resolve({
        status,
        body: JSON.stringify(body),
        failure: status === null ? ('timeout' as const) : null,
      }),
  });
  const client = (status: number | null, body: unknown) =>
    new IntuitClient(answering(status, body), { clientId: 'fake-id', clientSecret: 'fake-secret' });

  it.each([
    [null, {}, 'provider_outage'],
    [502, {}, 'provider_outage'],
    [429, {}, 'rate_limited'],
    [401, {}, 'authorization_expired'],
    [403, {}, 'permission_missing'],
    [400, {}, 'sync_failed'],
    [200, { errors: [{ extensions: { code: 'AUTHORIZATION_ERROR' } }] }, 'permission_missing'],
    [200, { data: { some: 1 }, errors: [{ message: 'fake' }] }, 'sync_failed'],
    [200, 'not an answer', 'sync_failed'],
  ])('answer %s %o is %s', async (status, body, code) => {
    await expect(client(status, body).query('fake-token', 'query')).rejects.toMatchObject({ code });
  });

  it('tells an ended grant from a refused app', async () => {
    await expect(
      client(400, { error: 'invalid_grant' }).exchangeCode('c', 'https://x.test'),
    ).rejects.toMatchObject({ code: 'authorization_expired' });
    await expect(
      client(401, { error: 'invalid_client' }).exchangeCode('c', 'https://x.test'),
    ).rejects.toMatchObject({ code: 'sync_failed' });
    expect(() => parseTokens(null)).toThrow('authorization_expired');
    expect(() => parseTokens('not json')).toThrow('authorization_expired');
  });

  it('exists only with both the client id and the secret', () => {
    const make = (id?: string, secret?: string) =>
      quickBooksPayrollAdapters(
        { QUICKBOOKS_PAYROLL_CLIENT_ID: id, QUICKBOOKS_PAYROLL_CLIENT_SECRET: secret },
        answering(200, {}),
        null as never,
        null as never,
        null as never,
      ).map((a) => a.provider);
    expect(make()).toEqual([]);
    expect(make('fake-id')).toEqual([]);
    expect(make(undefined, 'fake-secret')).toEqual([]);
    expect(make('fake-id', 'fake-secret')).toEqual(['quickbooks_payroll']);
  });
});
