import { describe, expect, it } from 'vitest';
import {
  checkIntakeAnswers,
  IntakeFormDefinition,
  intakeStepFields,
  PAYROLL_FORM,
  shownIntakeKeys,
} from '../../src/index.js';

// Intake guide B: Payroll rows (PS). Synthetic answers only.

const form = PAYROLL_FORM;
const stepOf = (key: string) => form.steps.find((s) => s.key === key)!;
const payroll = intakeStepFields(stepOf('payroll'));

describe('PS-01.1 Step 2 keeps its fields', () => {
  it('asks everything it asked before the review', () => {
    expect(payroll.map((f) => f.key)).toEqual(
      expect.arrayContaining([
        // Employee Information
        ...['totalEmployees', 'fullTimeEmployees', 'partTimeEmployees', 'contractors'],
        ...['seasonalEmployees', 'seasonalDetails'],
        // Payroll Schedule & Timing
        ...['payFrequency', 'payDay', 'startDate', 'processesPayroll', 'lastPayrollDate'],
        ...['caughtUp', 'specialPayrolls', 'specialPayrollDetails'],
        // Current Payroll Setup
        ...['usesPayrollSystem', 'payrollSystem', 'payrollSystemOther', 'transitioning'],
        ...['previousProvider', 'changeReason'],
        // Payment & Tax Information
        ...['funding', 'payrollTaxes', 'registrationHelp', 'registrationHelpOther'],
        // Employee Pay & Deductions
        ...['payMethods', 'payMethodsOther', 'benefits', 'benefitsOther'],
        // Additional Payroll Information, and the documents
        ...['multiplePayRates', 'tracksTime', 'assistance', 'assistanceOther'],
        ...['payrollComments', 'payrollDocuments'],
      ]),
    );
  });

  it('asks the pay frequency and the preferred pay day, both required', () => {
    const asked = payroll.filter((f) => ['payFrequency', 'payDay'].includes(f.key));
    expect(asked.map((f) => [f.label, f.type, f.required])).toEqual([
      ['Payroll frequency', 'select', true],
      ['Preferred pay day', 'select', true],
    ]);
  });
});

describe('PS-01.2 nothing is asked twice', () => {
  const all = form.steps.flatMap((s) => intakeStepFields(s));

  it('has one question for the pay frequency and one for the pay day, on Step 2 only', () => {
    const about = (words: RegExp) => all.filter((f) => words.test(f.label)).map((f) => f.key);
    expect(about(/frequency|how often.*pa(y|id)/i)).toEqual(['payFrequency']);
    expect(about(/pay ?day/i)).toEqual(['payDay']);
    const elsewhere = form.steps.filter((s) => s.key !== 'payroll').flatMap(intakeStepFields);
    expect(elsewhere.map((f) => f.key)).not.toContain('payFrequency');
    expect(elsewhere.map((f) => f.key)).not.toContain('payDay');
  });

  it('repeats no question on any step', () => {
    // The "Other" boxes share one label: each belongs to the question above it.
    const labels = all.map((f) => f.label).filter((label) => label !== 'Please specify');
    expect(labels.filter((label, i) => labels.indexOf(label) !== i)).toEqual([]);
  });
});

describe('PS-02.1 where employees actually work', () => {
  const keys = ['workStates', 'workLocations', 'multiStateEmployees', 'multiStateDetails'];
  /** The problems with the work location answers alone. */
  const check = (answers: Record<string, unknown>) => {
    const result = checkIntakeAnswers(form, answers, { mode: 'submit', today: '2026-10-08' });
    const issues = result.issues
      .map((i) => i.path.join('.'))
      .filter((path) => keys.includes(path.split('.')[0]!));
    return { issues, answers: result.answers };
  };
  const ga = {
    id: 'r1',
    state: 'GA',
    workTypes: ['ON_SITE', 'REMOTE'],
    localities: 'Atlanta, Gwinnett County',
  };
  const al = { id: 'r2', state: 'AL', workTypes: ['REMOTE'] };

  it('is a valid definition', () => {
    expect(IntakeFormDefinition.safeParse(form).success).toBe(true);
  });

  it('needs the states, and how employees work in each one', () => {
    expect(check({}).issues).toEqual(expect.arrayContaining(['workStates', 'multiStateEmployees']));
    const noType = check({
      workStates: ['GA'],
      workLocations: [{ id: 'r1', state: 'GA', workTypes: [] }],
      multiStateEmployees: 'NO',
    });
    expect(noType.issues).toEqual(['workLocations.0.workTypes']);
  });

  it('takes on-site and remote work in several states, with the cities or counties if known', () => {
    const result = check({
      workStates: ['GA', 'AL'],
      workLocations: [ga, al],
      multiStateEmployees: 'NOT_SURE',
    });
    expect(result.issues).toEqual([]);
    expect(result.answers['workLocations']).toMatchObject([ga, al]);
  });

  it('asks for the details only when an employee works in more than one state', () => {
    const answers = { workStates: ['GA'], workLocations: [ga], multiStateEmployees: 'YES' };
    expect(check(answers).issues).toEqual(['multiStateDetails']);
    expect(check({ ...answers, multiStateDetails: 'Two days a week in Alabama' }).issues).toEqual(
      [],
    );
    for (const answer of ['NO', 'NOT_SURE']) {
      const shown = shownIntakeKeys(form, { ...answers, multiStateEmployees: answer }).fields;
      expect(shown.has('multiStateDetails')).toBe(false);
    }
  });
});

describe('PS-02.2 the work locations are separate from the business address', () => {
  const address = ['street', 'city', 'state', 'zip'];

  it('asks the business address on Step 1 and the work locations on Step 2', () => {
    const business = intakeStepFields(stepOf('business')).map((f) => f.key);
    expect(business).toEqual(expect.arrayContaining(address));
    expect(business).not.toContain('workStates');
    const step2 = payroll.map((f) => f.key);
    expect(step2).toEqual(expect.arrayContaining(['workStates', 'workLocations']));
    expect(step2.filter((key) => address.includes(key))).toEqual([]);
  });

  it('never takes the business address as a work location, and keeps both when they differ', () => {
    const mailing = { street: '100 Example Way', city: 'Auburn', state: 'GA', zip: '30011' };
    const check = (answers: Record<string, unknown>) =>
      checkIntakeAnswers(form, answers, { mode: 'submit', today: '2026-10-08' });
    // A business address alone does not answer the question.
    const missing = check(mailing).issues.map((i) => i.path.join('.'));
    expect(missing).toContain('workStates');
    const both = check({
      ...mailing,
      workStates: ['TX'],
      workLocations: [{ id: 'r1', state: 'TX', workTypes: ['REMOTE'] }],
      multiStateEmployees: 'NO',
    });
    expect(both.answers).toMatchObject({ ...mailing, workStates: ['TX'] });
  });
});

describe('PS-02.3 the first pay date and who approves payroll', () => {
  const keys = ['startDate', 'firstPayDate', 'payrollApprover', 'approverName', 'approverEmail'];
  const issues = (answers: Record<string, unknown>) =>
    checkIntakeAnswers(form, answers, { mode: 'submit', today: '2026-10-08' })
      .issues.map((i) => i.path.join('.'))
      .filter((path) => keys.includes(path));

  it('asks the first pay date apart from the service start date', () => {
    const base = { payrollApprover: 'PRIMARY_CONTACT' };
    expect(issues({ ...base, startDate: '2026-11-01' })).toEqual(['firstPayDate']);
    expect(issues({ ...base, firstPayDate: '2026-11-13' })).toEqual(['startDate']);
    const both = { ...base, startDate: '2026-11-01', firstPayDate: '2026-11-13' };
    expect(issues(both)).toEqual([]);
  });

  it("asks for the approver's name and email only when it is not the primary contact", () => {
    const dates = { startDate: '2026-11-01', firstPayDate: '2026-11-13' };
    expect(issues(dates)).toEqual(['payrollApprover']);
    const other = { ...dates, payrollApprover: 'SOMEONE_ELSE' };
    expect(issues(other)).toEqual(['approverName', 'approverEmail']);
    expect(
      issues({ ...other, approverName: 'Riley Example', approverEmail: 'riley@example.test' }),
    ).toEqual([]);
    const contact = shownIntakeKeys(form, { payrollApprover: 'PRIMARY_CONTACT' }).fields;
    expect(contact.has('approverName')).toBe(false);
  });
});
