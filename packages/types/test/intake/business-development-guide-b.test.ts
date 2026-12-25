import { describe, expect, it } from 'vitest';
import { BUSINESS_DEVELOPMENT_FORM, checkIntakeAnswers, intakeFields } from '../../src/index.js';

// Intake guide B: Business Development rows (BD). Synthetic answers only.

const form = BUSINESS_DEVELOPMENT_FORM;
const check = (answers: Record<string, unknown>) => {
  const result = checkIntakeAnswers(form, answers, { mode: 'submit', today: '2026-10-08' });
  return { ...result, paths: result.issues.map((i) => i.path.join('.')) };
};
const question = (key: string) => {
  const field = intakeFields(form).find((f) => f.key === key);
  return {
    label: field?.label,
    required: field?.required,
    options: field && 'options' in field ? field.options.map((o) => o.label) : [],
  };
};

describe('BD-02.1 tax year', () => {
  it("asks the client's question with the three answers", () => {
    expect(question('businessTaxYear')).toEqual({
      label: 'What tax year does your business use?',
      required: true,
      options: ['Calendar year', 'Fiscal year', 'Not sure'],
    });
    expect(check({}).paths).toContain('businessTaxYear');
  });

  it('asks for the year-end only for a fiscal year', () => {
    expect(check({ businessTaxYear: 'FISCAL' }).paths).toContain('fiscalYearEndMonth');
    for (const businessTaxYear of ['CALENDAR', 'NOT_SURE']) {
      const other = check({ businessTaxYear, fiscalYearEndMonth: 'JUN' });
      expect(other.paths).not.toContain('fiscalYearEndMonth');
      expect(other.answers).not.toHaveProperty('fiscalYearEndMonth');
    }
    const fiscal = check({ businessTaxYear: 'FISCAL', fiscalYearEndMonth: 'JUN' });
    expect(fiscal.answers).toMatchObject({ businessTaxYear: 'FISCAL', fiscalYearEndMonth: 'JUN' });
  });
});

describe('BD-02.2 accounting method', () => {
  it("asks the client's question with the four answers, apart from the tax year", () => {
    expect(question('accountingMethod')).toEqual({
      label: 'What accounting method does your business use?',
      required: true,
      options: ['Cash', 'Accrual', 'Other', 'Not sure'],
    });
    expect(check({ businessTaxYear: 'CALENDAR' }).paths).toContain('accountingMethod');
  });

  it('asks which one only for Other', () => {
    expect(check({ accountingMethod: 'OTHER' }).paths).toContain('accountingMethodOther');
    for (const accountingMethod of ['CASH', 'ACCRUAL', 'NOT_SURE']) {
      const known = check({ accountingMethod, accountingMethodOther: 'Hybrid' });
      expect(known.paths).not.toContain('accountingMethodOther');
      expect(known.answers).not.toHaveProperty('accountingMethodOther');
    }
  });
});
