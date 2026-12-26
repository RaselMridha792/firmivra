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

describe('BD-03.1 business profile', () => {
  it('keeps the startup or registered status and the primary operating state, both required', () => {
    expect(question('currentStatus')).toEqual({
      label: 'What best describes your current status?',
      required: true,
      options: [
        'I am starting a new business',
        'I already have a registered business',
        'I am expanding an existing business',
        'I am rebranding or restructuring an existing business',
      ],
    });
    expect(question('primaryState')).toMatchObject({
      label: 'In which state will you primarily operate your business?',
      required: true,
    });
    const paths = check({}).paths;
    expect(paths).toContain('currentStatus');
    expect(paths).toContain('primaryState');
    expect(check({ currentStatus: 'REGISTERED', primaryState: 'GA' }).answers).toMatchObject({
      currentStatus: 'REGISTERED',
      primaryState: 'GA',
    });
  });
});

describe('BD-03.2 jurisdiction and requester', () => {
  const formation = (answers: Record<string, unknown>) =>
    check(answers).paths.filter((p) => /formation/i.test(p));

  it('asks where it is formed or registered apart from where it operates', () => {
    expect(formation({ primaryState: 'GA' })).toEqual(['formationPlace']);
    expect(formation({ formationPlace: 'ANOTHER_STATE' })).toEqual(['formationState']);
    expect(formation({ formationPlace: 'ELSEWHERE' })).toEqual(['formationElsewhere']);
    for (const formationPlace of ['SAME_STATE', 'NOT_SURE']) {
      expect(formation({ formationPlace })).toEqual([]);
    }
    const both = check({
      primaryState: 'GA',
      formationPlace: 'ANOTHER_STATE',
      formationState: 'DE',
    }).answers;
    expect(both).toMatchObject({ primaryState: 'GA', formationState: 'DE' });
  });

  it('takes "not yet" with an optional planned state, never from a registered business', () => {
    const starting = { currentStatus: 'STARTING', formationPlace: 'NOT_YET' };
    expect(formation(starting)).toEqual([]);
    expect(check({ ...starting, plannedFormationState: 'GA' }).answers).toMatchObject({
      plannedFormationState: 'GA',
    });
    expect(formation({ ...starting, currentStatus: 'REGISTERED' })).toEqual(['formationPlace']);
  });

  it('asks who is authorized to request the service, and how to reach someone else', () => {
    const who = (answers: Record<string, unknown>) =>
      check(answers).paths.filter((p) => /^(authorized|requester)/.test(p));
    expect(who({})).toEqual(['authorizedRequester']);
    expect(who({ authorizedRequester: 'ME' })).toEqual([]);
    expect(who({ authorizedRequester: 'SOMEONE_ELSE' })).toEqual([
      'authorizedName',
      'authorizedEmail',
    ]);
    const me = check({ authorizedRequester: 'ME', authorizedName: 'Riley Example' }).answers;
    expect(me).not.toHaveProperty('authorizedName');
  });
});

describe('BD-03.3 business name and identifiers', () => {
  const start = { currentStatus: 'STARTING', formationPlace: 'NOT_YET' };
  const names = (answers: Record<string, unknown>) =>
    check({ ...start, ...answers }).paths.filter((p) => /name/i.test(p) && p !== 'fullName');

  it('never requires a business name, not even with one in mind', () => {
    expect(names({ hasNameInMind: false })).toEqual([]);
    expect(names({ hasNameInMind: true })).toEqual([]);
    expect(
      check({ ...start, hasNameInMind: true, proposedName: 'Bean Cart' }).answers,
    ).toMatchObject({ proposedName: 'Bean Cart' });
    expect(question('businessName').required).toBe(false);
  });

  it('asks for no EIN, SSN or other identifier', () => {
    const fields = intakeFields(form);
    expect(fields.filter((f) => f.type === 'ein' || f.type === 'ssn')).toEqual([]);
    const required = fields.filter((f) => f.required).map((f) => f.label);
    expect(required.filter((l) => /\bEIN\b|tax id|identification number/i.test(l))).toEqual([]);
  });
});
