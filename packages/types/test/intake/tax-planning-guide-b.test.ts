import { describe, expect, it } from 'vitest';
import {
  checkIntakeAnswers,
  IntakeFormDefinition,
  intakeFields,
  shownIntakeKeys,
  shownIntakeOptions,
  TAX_PLANNING_FORM,
} from '../../src/index.js';

// Intake guide B: Tax Planning rows (TP). Synthetic answers only.

const form = TAX_PLANNING_FORM;
const check = (answers: Record<string, unknown>) => {
  const result = checkIntakeAnswers(form, answers, { mode: 'submit', today: '2026-10-08' });
  return { ...result, paths: result.issues.map((i) => i.path.join('.')) };
};
const offered = (key: string, planningFor: string) => {
  const field = intakeFields(form).find((f) => f.key === key);
  return field && 'options' in field
    ? shownIntakeOptions(field.options, { planningFor }).map((o) => o.value)
    : [];
};
const CHOICES = ['services', 'reasons', 'goals', 'upcomingChanges', 'concerns'];

describe('TP-02.1 client type', () => {
  it('is a valid definition', () => {
    expect(IntakeFormDefinition.safeParse(form).success).toBe(true);
  });

  it('shows an individual-only client no business question, and requires none', () => {
    const { fields } = shownIntakeKeys(form, { planningFor: 'INDIVIDUAL' });
    const business = ['businessName', 'ein', 'businessStructure', 'employees', 'operatingStates'];
    for (const key of [...business, 'accountingMethod', 'businessRevenue', 'totalPayroll']) {
      expect(fields.has(key), key).toBe(false);
      for (const planningFor of ['BUSINESS', 'BOTH'])
        expect(shownIntakeKeys(form, { planningFor }).fields.has(key), key).toBe(true);
    }
    // What an individual has too stays.
    for (const key of ['planningTaxYear', 'hasBookkeeper', 'w2Income', 'multipleStates'])
      expect(fields.has(key), key).toBe(true);
    expect(check({ planningFor: 'INDIVIDUAL' }).paths).not.toContain('accountingMethod');
    expect(check({ planningFor: 'BUSINESS' }).paths).toContain('accountingMethod');
  });

  it('offers an individual-only client no choice about owning a business', () => {
    const only = CHOICES.map((key) => {
      const all = offered(key, 'BOTH');
      expect(offered(key, 'BUSINESS')).toEqual(all);
      const individual = offered(key, 'INDIVIDUAL');
      return [key, all.filter((v) => !individual.includes(v))];
    });
    expect(Object.fromEntries(only)).toEqual({
      services: ['BUSINESS', 'ENTITY', 'S_CORP', 'OWNER_COMP'],
      reasons: ['GROWTH', 'ENTITY', 'SALE'],
      goals: ['STRUCTURE', 'S_CORP', 'OWNER_COMP', 'EXPANSION', 'HIRING', 'BUY_SELL'],
      upcomingChanges: ['HIRING'],
      concerns: ['STRUCTURE'],
    });
  });

  it('drops business answers given before the client chose Individual', () => {
    const { answers } = check({
      planningFor: 'INDIVIDUAL',
      businessName: 'Example LLC',
      accountingMethod: 'CASH',
      businessRevenue: 100_000,
    });
    expect(answers).not.toHaveProperty('businessName');
    expect(answers).not.toHaveProperty('accountingMethod');
    expect(answers).not.toHaveProperty('businessRevenue');
  });
});

describe('TP-02.2 states of residence and work', () => {
  const paths = (answers: Record<string, unknown>) =>
    check({ planningFor: 'INDIVIDUAL', ...answers }).paths.filter((p) =>
      /multipleStates|incomeStates|stateDetails/.test(p),
    );
  const states = (rows: Record<string, unknown>[]) => ({
    multipleStates: true,
    incomeStates: ['GA', 'AL'],
    stateDetails: rows.map((row, i) => ({ id: `r${String(i + 1)}`, ...row })),
  });
  const alabama = { state: 'AL', connections: ['OTHER_INCOME'] };

  it('asks nothing more after "No"', () => {
    expect(paths({ multipleStates: false })).toEqual([]);
    const { fields } = shownIntakeKeys(form, { multipleStates: false });
    expect(fields.has('incomeStates')).toBe(false);
    expect(fields.has('stateDetails')).toBe(false);
  });

  it('asks which states after "Yes", then about each one', () => {
    // No empty panel before a state is listed.
    expect(paths({ multipleStates: true })).toEqual(['incomeStates']);
    expect(paths(states([{ state: 'GA' }, alabama]))).toEqual(['stateDetails.0.connections']);
  });

  it('asks when they lived or worked there only where they did', () => {
    const georgia = { state: 'GA', connections: ['LIVED', 'WORKED'] };
    expect(paths(states([georgia, alabama]))).toEqual([
      'stateDetails.0.residencePeriod',
      'stateDetails.0.workPeriod',
    ]);
    const part = { ...georgia, residencePeriod: 'PART_YEAR', workPeriod: 'FULL_YEAR' };
    expect(paths(states([part, alabama]))).toEqual(['stateDetails.0.residenceFrom']);
    // A leftover "part of the year" asks nothing once they no longer say they lived there.
    const moved = { ...part, connections: ['OTHER_INCOME'] };
    expect(paths(states([moved, alabama]))).toEqual([]);
    // Still living there: no end date is needed.
    expect(paths(states([{ ...part, residenceFrom: '2026-06-01' }, alabama]))).toEqual([]);
  });
});

describe('TP-02.3 the multi-state question is asked once', () => {
  it('keeps the one question, worded as before', () => {
    const asked = intakeFields(form).filter((f) =>
      /multiple states|more than one state|states? of residence/i.test(f.label),
    );
    expect(asked.map((f) => [f.key, f.label])).toEqual([
      ['multipleStates', 'Do you have multiple states of residence or income?'],
    ]);
  });

  it('lists the states once: the rows take theirs from that answer', () => {
    const { fields } = shownIntakeKeys(form, { planningFor: 'INDIVIDUAL', multipleStates: true });
    const lists = intakeFields(form).filter((f) => fields.has(f.key) && f.type === 'state');
    expect(lists.map((f) => f.key)).toEqual(['incomeStates']);
    const rows = intakeFields(form).find((f) => f.key === 'stateDetails');
    expect(rows).toMatchObject({ rowsFrom: { field: 'incomeStates', key: 'state' } });
  });
});
