import { describe, expect, it } from 'vitest';
import {
  ANNUAL_TAX_FORM,
  asksTaxYear,
  checkIntakeAnswers,
  fillIntakeText,
  IntakeFormDefinition,
  intakeConditionHolds,
  intakeFields,
  intakeRowsFrom,
  QUARTERLY_TAX_FORM,
  shownIntakeKeys,
  shownIntakeOptions,
  UNCHOSEN_TAX_YEAR,
  type IntakeField,
} from '../../src/index.js';

// Intake guide A, the lead's Dec 16 list on the Intake A issue: QT-02.4 (state rows and the
// payment answer follow Step 1), "No payments yet" alone, AT-06.3 (credit questions by tax year).

const today = '2026-10-08';
const field = (form: IntakeFormDefinition, key: string) =>
  intakeFields(form).find((f) => f.key === key)!;
const options = (f: IntakeField) => ('options' in f ? f.options : []);

/** A one-step form around the given fields, parsed (and so checked) as a definition. */
const formOf = (fields: unknown[]) =>
  IntakeFormDefinition.safeParse({
    key: 'PAYROLL',
    version: 1,
    title: 'Test',
    steps: [
      {
        key: 'one',
        title: 'One',
        review: false,
        sections: [{ key: 'one', title: 'One', fields }],
      },
    ],
  });
const year = { key: 'taxYear', type: 'year', label: 'Tax Year', required: true };
const states = {
  key: 'states',
  type: 'state',
  label: 'States',
  required: true,
  multiple: true,
};

describe('yearIn conditions (AT-06.3)', () => {
  it('holds for a year field answer within the range, both ends included', () => {
    const from2025 = { field: 'taxYear', yearIn: { from: 2025 } };
    const only2021 = { field: 'taxYear', yearIn: { from: 2021, to: 2021 } };
    expect(intakeConditionHolds(from2025, { taxYear: 2025 })).toBe(true);
    expect(intakeConditionHolds(from2025, { taxYear: 2024 })).toBe(false);
    expect(intakeConditionHolds(only2021, { taxYear: 2021 })).toBe(true);
    expect(intakeConditionHolds(only2021, { taxYear: 2022 })).toBe(false);
    expect(intakeConditionHolds(from2025, {})).toBe(false);
  });

  it('reads only a year field, with at least one end, in order', () => {
    const shown = (yearIn: unknown, target: unknown = year) =>
      formOf([
        target,
        {
          key: 'x',
          type: 'yesNo',
          label: 'X',
          required: false,
          showIf: { field: 'taxYear', yearIn },
        },
      ]).success;
    expect(shown({ from: 2025 })).toBe(true);
    expect(shown({})).toBe(false);
    expect(shown({ from: 2025, to: 2021 })).toBe(false);
    expect(shown({ from: 2025 }, { ...year, type: 'number', min: 0, max: 3000 })).toBe(false);
  });
});

describe('AT-06.3: the Child Tax Credit questions follow the tax year', () => {
  const keysFor = (taxYear: number) =>
    [...shownIntakeKeys(ANNUAL_TAX_FORM, { taxYear, hasDependents: true }).fields].filter(
      (k) =>
        k.startsWith('childTaxCredit') ||
        k === 'advanceChildTaxCredit2021' ||
        k === 'ssnValidForEmployment',
    );

  it('asks each year only its own rules', () => {
    expect(keysFor(2017)).toEqual(['childTaxCreditBefore2018']);
    expect(keysFor(2018)).toEqual(['childTaxCreditBefore2021']);
    expect(keysFor(2020)).toEqual(['childTaxCreditBefore2021']);
    expect(keysFor(2021)).toEqual(['childTaxCredit2021', 'advanceChildTaxCredit2021']);
    expect(keysFor(2023)).toEqual(['childTaxCredit2022']);
    expect(keysFor(2025)).toEqual(['childTaxCredit2025', 'ssnValidForEmployment']);
    expect(keysFor(2026)).toEqual(['childTaxCredit2025', 'ssnValidForEmployment']);
  });

  it('knows which forms ask their own tax year, and says it in words until it is given', () => {
    expect(asksTaxYear(ANNUAL_TAX_FORM)).toBe(true);
    expect(asksTaxYear(QUARTERLY_TAX_FORM)).toBe(true);
    expect(asksTaxYear({ ...ANNUAL_TAX_FORM, steps: ANNUAL_TAX_FORM.steps.slice(1) })).toBe(false);
    expect(fillIntakeText('income in {taxYear}', { taxYear: UNCHOSEN_TAX_YEAR })).toBe(
      'income in the tax year',
    );
  });

  it('asks nothing of it without dependents', () => {
    const shown = shownIntakeKeys(ANNUAL_TAX_FORM, { taxYear: 2025, hasDependents: false });
    expect(shown.fields.has('ssnValidForEmployment')).toBe(false);
  });

  it('flags the unsure answers for the preparer, never refusing them', () => {
    const flagged = (key: string) =>
      options(field(ANNUAL_TAX_FORM, key))
        .filter((o) => o.flag)
        .map((o) => o.value);
    expect(flagged('advanceChildTaxCredit2021')).toEqual(['NOT_SURE']);
    expect(flagged('ssnValidForEmployment')).toEqual(['NO', 'NOT_SURE']);
  });
});

describe('options with a condition (QT-02.4)', () => {
  const paidTo = field(QUARTERLY_TAX_FORM, 'estimatedPaidTo');
  const offered = (jurisdictions: string[]) =>
    shownIntakeOptions(options(paidTo), { jurisdictions }).map((o) => o.value);

  it('offers a "Yes" only for the agencies chosen on Step 1', () => {
    expect(offered(['FEDERAL'])).toEqual(['FEDERAL', 'NONE', 'NOT_SURE']);
    expect(offered(['STATE'])).toEqual(['STATE', 'NONE', 'NOT_SURE']);
    expect(offered(['STATE', 'LOCAL'])).toEqual(['STATE', 'LOCAL', 'NONE', 'NOT_SURE']);
    // Not sure keeps the IRS: it needs nothing more from Step 1.
    expect(offered(['NOT_SURE'])).toEqual(['FEDERAL', 'NONE', 'NOT_SURE']);
  });

  it('refuses on submit a "Yes, to a state" with no state agency', () => {
    const answers = {
      taxYear: 2026,
      quarters: ['Q1'],
      jurisdictions: ['FEDERAL'],
      estimatedPaidTo: ['STATE'],
    };
    const result = checkIntakeAnswers(QUARTERLY_TAX_FORM, answers, { mode: 'submit', today });
    expect(result.issues.filter((i) => i.path[0] === 'estimatedPaidTo')).toEqual([
      {
        step: 'business',
        path: ['estimatedPaidTo'],
        label: paidTo.label,
        message: '"Yes, to a state" doesn\'t match your earlier answers',
      },
    ]);
  });

  it('is not allowed on a group row field', () => {
    const conditional = {
      key: 'choice',
      type: 'radio',
      label: 'Choice',
      required: false,
      options: [
        { value: 'A', label: 'A', showIf: { field: 'taxYear', yearIn: { from: 2025 } } },
        { value: 'B', label: 'B' },
      ],
    };
    expect(formOf([year, conditional]).success).toBe(true);
    const group = {
      key: 'rows',
      type: 'group',
      label: 'Rows',
      required: false,
      minItems: 0,
      maxItems: 5,
      itemLabel: 'Row',
      addLabel: 'Add',
      fields: [conditional],
    };
    expect(formOf([year, group]).success).toBe(false);
  });
});

describe('"No payments yet" alone', () => {
  it('is never ticked with a "Yes", on save and on submit', () => {
    const answers = { jurisdictions: ['FEDERAL'], estimatedPaidTo: ['NONE', 'FEDERAL'] };
    const saved = checkIntakeAnswers(QUARTERLY_TAX_FORM, answers, {
      mode: 'save',
      step: 'business',
      today,
    });
    expect(saved.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['estimatedPaidTo', '"No payments yet" can\'t be chosen with another answer'],
    ]);
    const alone = checkIntakeAnswers(
      QUARTERLY_TAX_FORM,
      { jurisdictions: ['FEDERAL'], estimatedPaidTo: ['NONE'] },
      { mode: 'save', step: 'business', today },
    );
    expect(alone.issues).toEqual([]);
  });

  it('is only for a multiple choice', () => {
    const radio = {
      key: 'one',
      type: 'radio',
      label: 'One',
      required: false,
      options: [
        { value: 'A', label: 'A', exclusive: true },
        { value: 'B', label: 'B' },
      ],
    };
    expect(formOf([radio]).success).toBe(false);
  });
});

describe('group rows from an earlier states answer (QT-02.4)', () => {
  const group = {
    key: 'payments',
    type: 'group',
    label: 'Payments',
    required: true,
    minItems: 0,
    maxItems: 50,
    itemLabel: 'State',
    addLabel: 'Add',
    rowsFrom: { field: 'states', key: 'state' },
    fields: [
      { key: 'state', type: 'state', label: 'State', required: true, multiple: false },
      { key: 'amount', type: 'currency', label: 'Amount', required: false, min: 0, max: 100_000 },
    ],
  };

  it('needs an earlier multiple state field and a single state field of the row', () => {
    expect(formOf([states, group]).success).toBe(true);
    expect(formOf([group]).success).toBe(false);
    expect(formOf([{ ...states, multiple: false }, group]).success).toBe(false);
    const typed = { ...group, fields: [{ ...group.fields[0], type: 'text', maxLength: 20 }] };
    expect(formOf([states, typed]).success).toBe(false);
  });

  it('keeps one row per state chosen, in that order, adding new ones and dropping old ones', () => {
    const rows = [
      { id: 'a', state: 'FL', amount: 100 },
      { id: 'b', state: 'GA', amount: 200 },
    ];
    let n = 0;
    const synced = intakeRowsFrom(group, rows, { states: ['GA', 'TX'] }, (state) => ({
      id: `new${String((n += 1))}`,
      state,
    }));
    expect(synced).toEqual([
      { id: 'b', state: 'GA', amount: 200 },
      { id: 'new1', state: 'TX' },
    ]);
  });

  it('the Quarterly state payments take their rows from "Which state(s)?"', () => {
    const payments = field(QUARTERLY_TAX_FORM, 'statePayments');
    expect(payments.type === 'group' && payments.rowsFrom).toEqual({
      field: 'jurisdictionStates',
      key: 'state',
    });
  });
});
