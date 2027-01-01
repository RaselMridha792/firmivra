import { describe, expect, it } from 'vitest';
import {
  checkIntakeAnswers,
  flaggedAnswers,
  intakeFields,
  IntakeFormDefinition,
  intakeRowConditionHolds,
  intakeRowConditionReadsForm,
  QUARTERLY_TAX_FORM,
  shownIntakeAnswers,
  shownIntakeKeys,
} from '../../src/index.js';

// Intake guide A: Quarterly Tax rows QT-00 to QT-02 (steps, carryover, scope, payments).

const form = QUARTERLY_TAX_FORM;
const today = '2026-10-08';
const base = {
  businessName: 'Example Cleaning LLC',
  fullName: 'Morgan Example',
  ein: '12-3456789',
  phone: '404-555-0100',
  email: 'owner@example.test',
  street: '1 Example St',
  city: 'Atlanta',
  state: 'GA',
  zip: '30301',
  businessStructure: 'LLC_SINGLE_MEMBER',
  hasPartners: false,
  productsOrServices: 'Office cleaning',
  taxYear: 2026,
  quarters: ['Q1', 'Q3'],
  firstTimeQuarterly: false,
  serviceScope: ['PREPARATION', 'ESTIMATED_PAYMENT'],
  jurisdictions: ['FEDERAL'],
  estimatedPaidTo: ['FEDERAL'],
  filedBefore: true,
  expectedIncome: 5_000_000,
  expectsChanges: false,
  trackingMethod: 'Spreadsheets',
  recordsOrganized: 'YES',
  multipleLocations: false,
  multipleStates: false,
  calendarYear: 'CALENDAR',
  multipleStreams: false,
  lastYearKnown: 'KNOWN',
  lastYearIncome: 4_000_000,
  lastYearLiability: 600_000,
  filedLastYear: true,
};
const submit = (answers: Record<string, unknown>) =>
  checkIntakeAnswers(form, answers, { mode: 'submit', today });
const shown = (answers: Record<string, unknown>) => shownIntakeKeys(form, answers).fields;
const paths = (r: { issues: { path: unknown[] }[] }) => r.issues.map((i) => i.path.join('.'));

describe('QT-00 the four steps', () => {
  it('has the exact step names the headings use', () => {
    expect(form.steps.map((s) => s.title)).toEqual([
      'Business Information',
      'Taxes and Income',
      'Business Expenses',
      'Review and Submit',
    ]);
  });
});

describe('QT-01 tax year, quarters and scope on Step 1, asked once', () => {
  it('asks the year, quarters, service and agencies on Step 1', () => {
    const step1 = form.steps[0]!.sections.flatMap((s) => s.fields.map((f) => f.key));
    for (const key of ['taxYear', 'quarters', 'serviceScope', 'jurisdictions', 'estimatedPaidTo']) {
      expect(step1, key).toContain(key);
    }
  });

  it('never asks the tax year or the quarters again (QT-01.1, QT-01.4, QT-02.4)', () => {
    const labels = intakeFields(form).map((f) => `${f.key}: ${f.label}`);
    expect(labels.filter((l) => /quarter\(s\) are you filing/i.test(l))).toHaveLength(1);
    expect(labels.filter((l) => /^taxYear/.test(l))).toEqual(['taxYear: Tax Year']);
    expect(labels.some((l) => /taxYearStart|taxYearEnd|estimatedDetails/.test(l))).toBe(false);
    const period = form.steps[1]!.sections.find((s) => s.key === 'filingPeriod')!;
    expect(period.title).toBe('Filing Period for {taxYear}');
  });

  it('submits with the carried-over answers kept for the saved record', () => {
    const result = submit({ ...base, q1FederalAmount: 250_000, q1FederalDate: '2026-04-15' });
    expect(result.issues).toEqual([]);
    expect(result.answers).toMatchObject({
      taxYear: 2026,
      quarters: ['Q1', 'Q3'],
      serviceScope: ['PREPARATION', 'ESTIMATED_PAYMENT'],
      jurisdictions: ['FEDERAL'],
    });
  });
});

describe('QT-02 agencies, payments and earlier data', () => {
  it('asks the states and the local agency only when chosen', () => {
    expect(shown(base).has('jurisdictionStates')).toBe(false);
    expect(shown(base).has('localAgency')).toBe(false);
    // No federal agency now, so "Yes, to the IRS" is no longer offered (QT-02.4).
    const both = submit({ ...base, jurisdictions: ['STATE', 'LOCAL'], estimatedPaidTo: ['NONE'] });
    expect(paths(both)).toEqual(['jurisdictionStates', 'localAgency']);
    expect(paths(submit({ ...base, serviceScope: ['OTHER'] }))).toEqual(['serviceScopeOther']);
  });

  it('shows federal payment fields only for the quarters chosen (QT-01.4, QT-02.2)', () => {
    const keys = [...shown(base)].filter((k) => k.endsWith('Federal' + 'Amount'));
    expect(keys).toEqual(['q1FederalAmount', 'q3FederalAmount']);
    const none = shown({ ...base, estimatedPaidTo: ['NONE'] });
    expect([...none].some((k) => k.includes('Federal'))).toBe(false);
    // An answer for a quarter not chosen is dropped on submit.
    const result = submit({ ...base, q2FederalAmount: 100 });
    expect(result.answers).not.toHaveProperty('q2FederalAmount');
  });

  it("keeps a state's payments to the quarters chosen (QT-02.2)", () => {
    const paidState = {
      ...base,
      jurisdictions: ['FEDERAL', 'STATE'],
      jurisdictionStates: ['GA'],
      estimatedPaidTo: ['FEDERAL', 'STATE'],
    };
    const row = {
      id: 'r1',
      state: 'GA',
      q1Amount: 30_000,
      q1Date: '2026-04-15',
      q2Amount: 31_000,
      q3Amount: 32_000,
      q3Date: '2026-09-15',
    };
    const result = submit({ ...paidState, statePayments: [row] });
    expect(result.issues).toEqual([]);
    // Q1 and Q3 were chosen; the Q2 amount a stale screen left is dropped, not stored.
    expect(result.answers['statePayments']).toEqual([
      {
        id: 'r1',
        state: 'GA',
        q1Amount: 30_000,
        q1Date: '2026-04-15',
        q3Amount: 32_000,
        q3Date: '2026-09-15',
      },
    ]);
    const group = intakeFields(form).find((f) => f.key === 'statePayments');
    if (group?.type !== 'group') throw new Error('statePayments is a group');
    const earlier = shownIntakeAnswers(form, paidState);
    const showsQuarter = (key: string) =>
      intakeRowConditionHolds(
        group,
        group.fields.find((f) => f.key === key)!,
        row,
        earlier,
      );
    expect(['q1Amount', 'q2Amount', 'q3Amount', 'q4Date'].map(showsQuarter)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    // The row's own State field never depends on the quarters.
    expect(intakeRowConditionReadsForm(group, group.fields[0]!)).toBe(false);
    expect(intakeRowConditionReadsForm(group, group.fields[1]!)).toBe(true);
  });

  it("lets a row's condition read an earlier field of the form, never an unknown one", () => {
    const withCondition = (field: string) => {
      const copy = structuredClone(form);
      const group = copy.steps
        .flatMap((s) => s.sections.flatMap((c) => c.fields))
        .find((f) => f.key === 'statePayments');
      if (group?.type !== 'group') throw new Error('statePayments is a group');
      group.fields[1]!.showIf = { field, includesAny: ['Q1'] };
      return IntakeFormDefinition.safeParse(copy).success;
    };
    expect(withCondition('quarters')).toBe(true);
    expect(withCondition('nowhere')).toBe(false);
  });

  it('asks state and local payments only when paid there', () => {
    expect(shown(base).has('statePayments')).toBe(false);
    expect(shown(base).has('localPayments')).toBe(false);
    const local = submit({
      ...base,
      jurisdictions: ['LOCAL'],
      localAgency: 'City of Example',
      estimatedPaidTo: ['LOCAL'],
    });
    // Intake guide A (#74): local payments per quarter chosen, as federal and state ones.
    expect(local.issues).toEqual([]);
    const localKeys = [...shown({ ...base, jurisdictions: ['LOCAL'], estimatedPaidTo: ['LOCAL'] })];
    expect(localKeys.filter((k) => k.includes('Local'))).toEqual([
      'q1LocalAmount',
      'q1LocalDate',
      'q3LocalAmount',
      'q3LocalDate',
    ]);
  });

  it('takes Not applicable or Not sure for last year, and flags Not sure (QT-02.3)', () => {
    const { lastYearIncome: _i, lastYearLiability: _l, ...noNumbers } = base;
    expect(submit({ ...noNumbers, lastYearKnown: 'NOT_APPLICABLE' }).issues).toEqual([]);
    const unsure = { ...noNumbers, lastYearKnown: 'NOT_SURE', jurisdictions: ['NOT_SURE'] };
    expect(submit(unsure).issues).toEqual([]);
    expect(flaggedAnswers(form, unsure).map((f) => f.path[0])).toEqual([
      'jurisdictions',
      'lastYearKnown',
    ]);
    expect(paths(submit({ ...noNumbers, lastYearKnown: 'KNOWN' }))).toEqual([
      'lastYearIncome',
      'lastYearLiability',
    ]);
  });
});
