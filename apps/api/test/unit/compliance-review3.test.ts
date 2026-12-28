// Unit tests of Compliance & Deadlines Review 3 (firmivra-team #91, part 1). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  linkedTaskBlock,
  statusChange,
} from '../../src/compliance/compliance-deadline-actions.service.js';
import {
  fiscalBasisOf,
  fiscalDueDate,
  fiscalReason,
  liabilityYearIssue,
  requiredLiabilityYear,
} from '../../src/compliance/compliance-fiscal.js';
import { decide } from '../../src/compliance/compliance-rules.service.js';

describe('R06: the reopen entry shows the values it kept', () => {
  const completed = {
    status: 'COMPLETED',
    confirmationNumber: 'FAKE-CONF-1001',
    filedOn: new Date('2026-04-10T00:00:00.000Z'),
  };

  it('writes the kept filed-on day and confirmation number with their values', () => {
    const meta = statusChange(completed, {
      status: 'UPCOMING',
      completedAt: null,
      completedByUserId: null,
    });
    expect(meta).toMatchObject({
      from: 'COMPLETED',
      to: 'UPCOMING',
      kept: ['filedOn', 'confirmationNumber'],
      retainedFiledOn: '2026-04-10',
      retainedConfirmationNumber: 'FAKE-CONF-1001',
    });
  });

  it('names only what was there to keep', () => {
    const meta = statusChange(
      { ...completed, confirmationNumber: null },
      { status: 'UPCOMING', completedAt: null, completedByUserId: null },
    );
    expect(meta['kept']).toEqual(['filedOn']);
    expect(meta['retainedFiledOn']).toBe('2026-04-10');
    expect(meta).not.toHaveProperty('retainedConfirmationNumber');
  });

  it('writes no retained values for any other status change', () => {
    const meta = statusChange(
      { status: 'UPCOMING', confirmationNumber: null, filedOn: null },
      { status: 'IN_PROGRESS' },
    );
    expect(meta).not.toHaveProperty('kept');
    expect(meta).not.toHaveProperty('retainedFiledOn');
    expect(meta).not.toHaveProperty('retainedConfirmationNumber');
  });
});

describe('R07: why a linked task cannot move', () => {
  const open = { status: 'OPEN', startOn: null, archivedAt: null };
  const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

  it('lets an open task move', () => {
    expect(linkedTaskBlock(open, '2027-03-01')).toBeNull();
    expect(linkedTaskBlock({ ...open, startOn: day('2027-03-01') }, '2027-03-01')).toBeNull();
  });

  it('keeps a task that would end before it starts, and says what to change', () => {
    expect(linkedTaskBlock({ ...open, startOn: day('2027-03-20') }, '2027-03-01')).toBe(
      'Its start date (Mar 20, 2027) is after the new due date. Change the start date on the task, then retry.',
    );
  });

  it('keeps an archived or finished task', () => {
    expect(linkedTaskBlock({ ...open, archivedAt: day('2026-12-01') }, '2027-03-01')).toMatch(
      /archived/,
    );
    expect(linkedTaskBlock({ ...open, status: 'DONE' }, '2027-03-01')).toMatch(/closed/);
  });
});

describe("R08: a formula date counts from the client's saved fiscal year-end", () => {
  const rule = { monthsAfterYearEnd: 3, day: 15 };
  const facts = (month: number | null, day: number | null = null) => ({
    fiscalYearEndMonth: month,
    fiscalYearEndDay: day,
  });

  it('uses the year-end whose due date falls in the calendar year', () => {
    expect(fiscalDueDate(rule, 2026, facts(6, 30), 'BUSINESS')).toEqual({
      dueOn: '2026-09-15',
      yearEnd: '2026-06-30',
      basis: 'FISCAL_YEAR',
    });
    expect(fiscalDueDate(rule, 2026, facts(9, 30), 'BUSINESS')).toEqual({
      dueOn: '2026-12-15',
      yearEnd: '2026-09-30',
      basis: 'FISCAL_YEAR',
    });
    expect(fiscalDueDate(rule, 2026, facts(12, 31), 'BUSINESS')).toEqual({
      dueOn: '2026-03-15',
      yearEnd: '2025-12-31',
      basis: 'FISCAL_YEAR',
    });
    expect(
      fiscalDueDate({ monthsAfterYearEnd: 4, day: 15 }, 2026, facts(10, 31), 'BUSINESS'),
    ).toMatchObject({ dueOn: '2026-02-15', yearEnd: '2025-10-31' });
  });

  it('takes the last day of a short month', () => {
    expect(
      fiscalDueDate({ monthsAfterYearEnd: 2, day: 31 }, 2026, facts(4, 30), 'BUSINESS').dueOn,
    ).toBe('2026-06-30');
  });

  it('labels the calendar-year fallback and the unknown year', () => {
    const individual = fiscalDueDate(rule, 2026, null, 'INDIVIDUAL');
    expect(individual).toEqual({
      dueOn: '2026-03-15',
      yearEnd: '2025-12-31',
      basis: 'CALENDAR_FALLBACK',
    });
    expect(fiscalReason(individual)).toBe(
      'calendar-year fallback: no fiscal year-end saved, so the year ending Dec 31, 2025 is used, due Mar 15, 2026',
    );
    const business = fiscalDueDate(rule, 2026, facts(null), 'BUSINESS');
    expect(business.basis).toBe('UNKNOWN');
    expect(fiscalReason(business)).toBe(
      'fiscal year-end unknown: none is saved on the client; the calendar-year date Mar 15, 2026 is shown until one is saved',
    );
    expect(fiscalReason(fiscalDueDate(rule, 2026, facts(6, 30), 'BUSINESS'))).toBe(
      'fiscal year-end Jun 30, 2026 (saved on the client), due Sep 15, 2026',
    );
  });
});

describe('R08: how a recorded date was found, read from its reason', () => {
  const facts = (month: number | null) => ({ fiscalYearEndMonth: month, fiscalYearEndDay: null });
  const reasonOf = (month: number | null, accountType: string) =>
    `Rule "Fake" v1 applies; ${fiscalReason(
      fiscalDueDate({ monthsAfterYearEnd: 3, day: 15 }, 2031, facts(month), accountType),
    )}`;
  it('reads back what the generation wrote, and nothing for a given date', () => {
    expect(fiscalBasisOf(reasonOf(6, 'BUSINESS'))).toBe('FISCAL_YEAR');
    expect(fiscalBasisOf(reasonOf(null, 'INDIVIDUAL'))).toBe('CALENDAR_FALLBACK');
    expect(fiscalBasisOf(reasonOf(null, 'BUSINESS'))).toBe('UNKNOWN');
    expect(fiscalBasisOf('Rule "Fake" v1 applies')).toBeNull();
    expect(fiscalBasisOf('Rule "fiscal year-end unknown" v1 applies')).toBeNull();
  });
});

describe('R09: the liability year a rule needs', () => {
  const rule = {
    name: 'Fake estimated tax',
    version: 1,
    entityTypes: [],
    states: [],
    services: [],
    excludeStatuses: [],
    priorYearLiabilityOverCents: 100_000,
    criteria: { liabilityTaxYear: 2025 },
  };
  const client = (cents: number | null, year: number | null) => ({
    id: 'c',
    displayName: 'Fake client',
    clientNumber: 1,
    accountType: 'BUSINESS',
    status: 'ACTIVE',
    profile: null,
    complianceFacts: {
      fiscalYearEndMonth: null,
      fiscalYearEndDay: null,
      priorYearTaxLiabilityCents: cents,
      priorYearTaxYear: year,
    },
    engagements: [],
  });

  it('reads the year from the criteria', () => {
    expect(requiredLiabilityYear({ liabilityTaxYear: 2025 })).toBe(2025);
    expect(requiredLiabilityYear({})).toBeNull();
    expect(liabilityYearIssue(null, 2024)).toBeNull();
    expect(liabilityYearIssue(2025, 2025)).toBeNull();
  });

  it('sends a liability for another year to review, whatever its amount', () => {
    expect(decide(rule, client(500_000, 2024))).toEqual({
      kind: 'REVIEW',
      reason:
        'Rule "Fake estimated tax" v1: the client\'s prior-year liability is for 2024; this rule needs the 2025 liability',
    });
    expect(decide(rule, client(10, 2024)).kind).toBe('REVIEW');
    expect(decide(rule, client(500_000, null))).toMatchObject({ kind: 'REVIEW' });
  });

  it('compares the amount only for the year the rule needs', () => {
    expect(decide(rule, client(500_000, 2025))).toEqual({
      kind: 'MATCH',
      reason:
        'Rule "Fake estimated tax" v1 applies: prior-year liability over $1,000 (2025 liability)',
    });
    expect(decide(rule, client(10, 2025))).toEqual({ kind: 'NO_MATCH' });
    expect(decide({ ...rule, criteria: {} }, client(500_000, 2024)).kind).toBe('MATCH');
  });

  it('names the matched service in words, not its code', () => {
    const planning = {
      ...client(500_000, 2025),
      engagements: [{ service: { kind: 'TAX_PLANNING' } }],
    };
    expect(decide({ ...rule, services: ['TAX_PLANNING'] }, planning)).toMatchObject({
      kind: 'MATCH',
      reason: expect.stringContaining('applies: service Tax Planning, prior-year liability'),
    });
  });
});
