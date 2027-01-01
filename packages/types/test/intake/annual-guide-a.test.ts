import { describe, expect, it } from 'vitest';
import {
  ANNUAL_TAX_FORM,
  checkIntakeAnswers,
  flaggedAnswers,
  IntakeFormDefinition,
  intakeFields,
  type IntakeField,
} from '../../src/index.js';

// Intake guide A: Annual Tax rows AT-02 to AT-07 (residency, dependents, help, certification).

const annual = ANNUAL_TAX_FORM;
const today = '2026-10-08';
const field = (key: string) => intakeFields(annual).find((f) => f.key === key)!;
const dependentField = (key: string) => {
  const group = field('dependents') as Extract<IntakeField, { type: 'group' }>;
  return group.fields.find((f) => f.key === key)!;
};
const optionLabels = (f: IntakeField) =>
  'options' in f ? f.options.map((o) => [o.value, o.label, o.flag === true]) : [];

const base = {
  taxYear: 2025,
  firstName: 'Avery',
  lastName: 'Example',
  dateOfBirth: '1985-04-12',
  phone: '(404) 555-0123',
  email: 'avery@example.test',
  ssn: '900-12-3456',
  street: '100 Example Way',
  city: 'Atlanta',
  state: 'GA',
  zip: '30301',
  filingStatus: 'SINGLE',
  claimedAsDependent: false,
  returnTypes: ['PERSONAL'],
  legalStatus: 'US_CITIZEN',
  armedForces: false,
  hasDependents: true,
  // AT-06.3: from 2025 the credit asks about an SSN valid for employment.
  ssnValidForEmployment: 'YES',
  dependentDocuments: { notAvailable: true, reason: 'Ordering a birth certificate.' },
  socialSecurityCard: { notAvailable: true, reason: 'Ordered a replacement card.' },
  certifyDocuments: true,
  documentsAccountedFor: true,
  paymentPreference: 'PAY_AFTER',
};
const child = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  firstName: 'Jordan',
  lastName: 'Example',
  dateOfBirth: '2015-06-01',
  relationship: 'SON',
  monthsLivedWithYou: '12',
  otherCanClaim: 'NO',
  childTaxCreditAnswer: 'YES',
  ...over,
});
const submit = (answers: Record<string, unknown>) =>
  checkIntakeAnswers(annual, answers, { mode: 'submit', uploads: { governmentId: 1 }, today });
const messages = (result: { issues: { path: unknown[]; message: string }[] }) =>
  result.issues.map((i) => [i.path.join('.'), i.message]);

describe('AT-02 tax residency', () => {
  it('asks for tax residency for the tax year, each status distinct, Not sure flagged', () => {
    const f = field('legalStatus');
    expect(f.label).toBe('What was your U.S. tax residency status for the tax year?');
    expect(optionLabels(f)).toEqual([
      ['US_CITIZEN', 'U.S. citizen', false],
      ['PERMANENT_RESIDENT', 'Green card holder (lawful permanent resident)', false],
      [
        'US_RESIDENT_FOR_TAX',
        'U.S. resident for tax purposes (I meet the substantial presence test)',
        false,
      ],
      ['NON_RESIDENT_ALIEN', 'Nonresident alien', false],
      ['NOT_SURE', 'Not sure, please review my tax residency', true],
    ]);
    expect('help' in f ? f.help : undefined).toContain(
      'A work permit or visa does not by itself decide tax residency',
    );
  });

  it('routes Not sure to the preparer and lets the client submit', () => {
    const answers = { ...base, hasDependents: false, legalStatus: 'NOT_SURE' };
    expect(submit(answers).issues).toEqual([]);
    expect(flaggedAnswers(annual, answers)).toEqual([
      {
        step: 'personal',
        path: ['legalStatus'],
        item: null,
        label: 'What was your U.S. tax residency status for the tax year?',
        answer: ['Not sure, please review my tax residency'],
      },
    ]);
  });
});

describe('AT-03 and AT-05 dependents', () => {
  it('asks the months, 0 to 12 and Not sure, with near half a year flagged', () => {
    const f = dependentField('monthsLivedWithYou');
    expect(f.label).toBe('During the tax year, how many months did this dependent live with you?');
    expect(optionLabels(f).map(([v]) => v)).toEqual([
      ...Array.from({ length: 13 }, (_, n) => String(n)),
      'NOT_SURE',
    ]);
    expect(
      optionLabels(f)
        .filter(([, , flag]) => flag)
        .map(([v]) => v),
    ).toEqual(['6', '7', 'NOT_SURE']);
    expect(dependentField('otherCanClaim').label).toBe(
      'Could anyone else claim this person for this tax year?',
    );
    expect(dependentField('childTaxCreditAnswer').label).toBe(
      'Based on this information, do you believe this dependent qualifies for the Child Tax Credit for {taxYear}?',
    );
  });

  it('a whole year with no one else asks nothing more and flags nothing', () => {
    const answers = { ...base, dependents: [child()] };
    const result = submit(answers);
    expect(result.issues).toEqual([]);
    expect(result.answers['dependents']).toEqual([child()]);
    expect(flaggedAnswers(annual, result.answers)).toEqual([]);
  });

  it('near half a year asks more than half, absences and special rules (AT-03.2, AT-03.3)', () => {
    expect(messages(submit({ ...base, dependents: [child({ monthsLivedWithYou: '6' })] }))).toEqual(
      [
        ['dependents.0.livedMoreThanHalf', 'This is required'],
        ['dependents.0.temporaryAbsence', 'This is required'],
        ['dependents.0.specialSituation', 'This is required'],
      ],
    );
    // Three months: no "more than half" question, but absences and special rules are asked.
    expect(messages(submit({ ...base, dependents: [child({ monthsLivedWithYou: '3' })] }))).toEqual(
      [
        ['dependents.0.temporaryAbsence', 'This is required'],
        ['dependents.0.specialSituation', 'This is required'],
      ],
    );
  });

  it('flags borderline, absent, special, competing and unsure answers per dependent', () => {
    const answers = {
      ...base,
      taxYear: 2024,
      dependents: [
        child(),
        child({
          id: 'd2',
          firstName: 'Riley',
          monthsLivedWithYou: '7',
          livedMoreThanHalf: 'NOT_SURE',
          temporaryAbsence: 'YES',
          specialSituation: 'NO',
          otherCanClaim: 'NOT_SURE',
          childTaxCreditAnswer: 'NOT_SURE',
        }),
      ],
    };
    const result = submit(answers);
    expect(result.issues).toEqual([]);
    expect(
      flaggedAnswers(annual, result.answers).map((f) => [f.item, f.path.at(-1), f.answer]),
    ).toEqual([
      ['Dependent 2', 'monthsLivedWithYou', ['7']],
      ['Dependent 2', 'livedMoreThanHalf', ['Not sure']],
      ['Dependent 2', 'temporaryAbsence', ['Yes']],
      ['Dependent 2', 'otherCanClaim', ['Not sure']],
      ['Dependent 2', 'childTaxCreditAnswer', ['Not sure']],
    ]);
    // AT-03.5: Yes is flagged too.
    expect(
      flaggedAnswers(annual, { ...answers, dependents: [child({ otherCanClaim: 'YES' })] }),
    ).toHaveLength(1);
  });

  it('a hidden dependents list is never flagged', () => {
    const answers = {
      ...base,
      hasDependents: false,
      dependents: [child({ otherCanClaim: 'YES' })],
    };
    expect(flaggedAnswers(annual, answers)).toEqual([]);
  });
});

describe('AT-04 another dependent', () => {
  it('asks about other dependents above the add button', () => {
    const group = field('dependents') as Extract<IntakeField, { type: 'group' }>;
    expect(group.addPrompt).toBe(
      'Do you have any other dependents to report, such as an older child, a parent, or another person you support?',
    );
    expect(group.fields.some((f) => f.key === 'livesWithYou' || f.key === 'childTaxCredit')).toBe(
      false,
    );
  });

  it('refuses the same dependent twice (name and date of birth), not two people', () => {
    const twice = submit({
      ...base,
      dependents: [child(), child({ id: 'd2', firstName: ' jordan ', lastName: 'EXAMPLE' })],
    });
    expect(messages(twice)).toEqual([
      ['dependents.1', 'This dependent is already listed as Dependent 1'],
    ]);
    const twins = submit({
      ...base,
      dependents: [child(), child({ id: 'd2', firstName: 'Riley' })],
    });
    expect(twins.issues).toEqual([]);
  });

  it('autosave does not refuse a duplicate the client is still typing', () => {
    const saved = checkIntakeAnswers(
      annual,
      { hasDependents: true, dependents: [child(), child({ id: 'd2' })] },
      { mode: 'save', step: 'personal', today },
    );
    expect(saved.issues).toEqual([]);
  });

  it('a uniqueBy naming a field the row does not have is refused', () => {
    const bad = {
      ...annual,
      steps: annual.steps.map((s) => ({
        ...s,
        sections: s.sections.map((c) => ({
          ...c,
          fields: c.fields.map((f) => (f.key === 'dependents' ? { ...f, uniqueBy: ['nope'] } : f)),
        })),
      })),
    };
    expect(IntakeFormDefinition.safeParse(bad).success).toBe(false);
  });
});

describe('AT-05 and AT-06 help', () => {
  it('has a closed "Who qualifies as a dependent?" panel with the year-specific IRS rules', () => {
    const help = field('dependentsHelp');
    expect(help).toMatchObject({
      type: 'info',
      label: 'Who qualifies as a dependent?',
      collapsed: true,
    });
    if (help.type !== 'info') throw new Error('info');
    const text = [help.text, ...(help.points ?? [])].join(' ');
    // AT-05.2 and AT-06.2: the two kinds apart from the credits, and each requirement.
    for (const word of [
      'Qualifying child',
      'Qualifying relative',
      'Age',
      'Residency',
      'Support',
      'U.S. citizen',
      'joint return',
      'SSN, ITIN or ATIN',
      'Child Tax Credit',
      'Credit for Other Dependents',
      'change by year',
    ]) {
      expect(text).toContain(word);
    }
    // AT-06.1: the current edition always; a year's own PDF only for a past year (the IRS has no
    // PDF for the current year until that edition is out).
    expect(help.links?.map((l) => [l.href, l.pastYearOnly === true])).toEqual([
      ['https://www.irs.gov/publications/p501', false],
      ['https://www.irs.gov/pub/irs-prior/p501--{taxYear}.pdf', true],
      ['https://www.irs.gov/instructions/i1040s8', false],
      ['https://www.irs.gov/pub/irs-prior/i1040s8--{taxYear}.pdf', true],
      ['https://www.irs.gov/credits-deductions/individuals/child-tax-credit', false],
    ]);
  });

  it('refuses a link that is not https', () => {
    const bad = {
      ...annual,
      steps: annual.steps.map((s) => ({
        ...s,
        sections: s.sections.map((c) => ({
          ...c,
          fields: c.fields.map((f) =>
            f.key === 'dependentsHelp'
              ? { ...f, links: [{ label: 'x', href: 'javascript:alert(1)' }] }
              : f,
          ),
        })),
      })),
    };
    expect(IntakeFormDefinition.safeParse(bad).success).toBe(false);
  });
});

describe('AT-07 missing documents', () => {
  it('certifies the answers without claiming every document was uploaded', () => {
    expect(field('certifyDocuments').label).not.toContain('uploaded all required documents');
    expect(field('documentsAccountedFor').label).toBe(
      'I uploaded the requested documents or identified the missing items and explained why.',
    );
    // A client who explained a missing document can tick both and submit.
    expect(submit({ ...base, hasDependents: false }).issues).toEqual([]);
  });
});
