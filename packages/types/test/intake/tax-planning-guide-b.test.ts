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
