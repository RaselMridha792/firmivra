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
