import {
  ANNUAL_TAX_FORM,
  INTAKE_FORMS,
  ApiRequestError,
  QUARTERLY_TAX_FORM,
  shownIntakeKeys,
} from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import type { IntakeFormDefinition, IntakeStep } from '@firmivra/types';
import {
  ADDED_REVIEW_KEY,
  checkFirmFileSize,
  firmFileSize,
  allAnswers,
  isAddedReview,
  resumeStep,
  screenValues,
  shownRowValues,
  shownTaxYear,
  stepAnswers,
  withoutSigning,
  withReviewStep,
} from './intake-values';

const MB = 1024 * 1024;

describe("the firm's file size limit on Begin Online's upload fields (I10)", () => {
  it("names the firm's own limit, held to the platform's 100 MB", () => {
    expect(firmFileSize(10)).toBe('10 MB');
    expect(firmFileSize(50)).toBe('50 MB');
    expect(firmFileSize(500)).toBe('100 MB');
  });

  it('lets a file up to the limit through', () => {
    expect(() => checkFirmFileSize({ size: 10 * MB }, 10)).not.toThrow();
    expect(() => checkFirmFileSize({ size: 40 * MB }, 50)).not.toThrow();
  });

  it("refuses a larger one before sending, in the upload ticket's words", () => {
    let caught: unknown;
    try {
      checkFirmFileSize({ size: 10 * MB + 1 }, 10);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiRequestError);
    expect(caught).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      details: [{ path: 'sizeBytes', message: 'Files can be at most 10 MB' }],
    });
    expect(() => checkFirmFileSize({ size: 3 * MB }, 2)).toThrow('Files can be at most 2 MB');
  });
});

describe('a form with no review step of its own (Client Portal Review 3 R03)', () => {
  const step = (key: string, review: boolean): IntakeStep =>
    ({
      key,
      title: key,
      review,
      sections: [
        {
          key: `${key}Part`,
          title: 'Part',
          fields: [{ type: 'text', key: `${key}Name`, label: 'Name' }],
        },
      ],
    }) as IntakeStep;
  const form = (steps: IntakeStep[]) =>
    ({ key: 'PAYROLL', version: 1, title: 'Form', steps }) as IntakeFormDefinition;

  it('gets a Review and Submit step at the end, so Continue reaches Submit', () => {
    const out = withReviewStep(form([step('about', false)]));
    expect(out.steps.map((s) => [s.key, s.review])).toEqual([
      ['about', false],
      [ADDED_REVIEW_KEY, true],
    ]);
    expect(out.steps.at(-1)?.title).toBe('Review and Submit');
    expect(isAddedReview(out.steps.at(-1))).toBe(true);
    expect(isAddedReview(out.steps[0])).toBe(false);
  });

  it('leaves a form that ends on its own review step as it is', () => {
    const own = form([step('about', false), step('review', true)]);
    expect(withReviewStep(own)).toBe(own);
  });
});

describe("a state's payments only for the quarters chosen on Step 1 (Intake guide A QT-02.2)", () => {
  const form = QUARTERLY_TAX_FORM;
  const taxes = form.steps[1]!;
  const row = { id: 'r1', state: 'GA', q1Amount: '300', q2Amount: '320', q3Amount: '330' };
  const values = {
    ...screenValues(form, {}),
    quarters: ['Q1', 'Q2'],
    // QT-02.4: the state rows follow the states chosen on Step 1.
    jurisdictions: ['STATE'],
    jurisdictionStates: ['GA'],
    estimatedPaidTo: ['STATE'],
    statePayments: [row],
  };
  const shown = shownIntakeKeys(form, allAnswers(form, values)).fields;

  it('saves a chosen quarter, and not one left on screen after Step 1 changed', () => {
    const saved = stepAnswers(taxes, values, shown)['statePayments'];
    expect(saved).toEqual([{ id: 'r1', state: 'GA', q1Amount: 30_000, q2Amount: 32_000 }]);
  });

  it('lists only the chosen quarters on the review', () => {
    const listed = shownRowValues(form, values, shown)['statePayments'] as Record<
      string,
      unknown
    >[];
    expect(listed[0]).toMatchObject({ q1Amount: '300', q2Amount: '320', q3Amount: '' });
    // Ticking Q3 on Step 1 brings it back.
    const more = { ...values, quarters: ['Q1', 'Q2', 'Q3'] };
    const again = shownRowValues(form, more, shown)['statePayments'] as Record<string, unknown>[];
    expect(again[0]).toMatchObject({ q3Amount: '330' });
  });
});

describe('the payments follow Step 1 (Intake guide A QT-02.4)', () => {
  const form = QUARTERLY_TAX_FORM;
  const taxes = form.steps[1]!;
  const ga = { id: 'r1', state: 'GA', q1Amount: '300' };
  const fl = { id: 'r2', state: 'FL', q1Amount: '100' };
  const values = {
    ...screenValues(form, {}),
    quarters: ['Q1'],
    jurisdictions: ['STATE'],
    jurisdictionStates: ['TX', 'GA'],
    estimatedPaidTo: ['STATE', 'FEDERAL'],
    statePayments: [fl, ga],
  };
  const shown = shownIntakeKeys(form, allAnswers(form, values)).fields;
  const saved = stepAnswers(taxes, values, shown);

  it('saves one row per state chosen, in that order, dropping a state no longer chosen', () => {
    const rows = saved['statePayments'] as { id: string; state: string }[];
    expect(rows.map((r) => r.state)).toEqual(['TX', 'GA']);
    expect(rows[1]).toEqual({ id: 'r1', state: 'GA', q1Amount: 30_000 });
  });

  it('does not save a payment answer Step 1 no longer offers', () => {
    const step1 = stepAnswers(form.steps[0]!, values, shown);
    expect(step1['estimatedPaidTo']).toEqual(['STATE']);
    const listed = shownRowValues(form, values, shown);
    expect(listed['estimatedPaidTo']).toEqual(['STATE']);
  });
});

describe('the tax year the form says (Intake guide A AT-06.3)', () => {
  it('names no year the person did not choose', () => {
    expect(shownTaxYear(ANNUAL_TAX_FORM, screenValues(ANNUAL_TAX_FORM, {}), 2026)).toBe(
      'the tax year',
    );
    expect(shownTaxYear(ANNUAL_TAX_FORM, { taxYear: '20' }, 2026)).toBe('the tax year');
    expect(shownTaxYear(ANNUAL_TAX_FORM, { taxYear: '2023' }, 2026)).toBe(2023);
  });

  it("a form that does not ask the year says the firm's", () => {
    const form = { ...ANNUAL_TAX_FORM, steps: ANNUAL_TAX_FORM.steps.slice(1) };
    expect(shownTaxYear(form, {}, 2026)).toBe(2026);
  });
});

describe('the last step when nothing is signed (Intake guide A SH-04.2)', () => {
  it('names no signature on any of the six forms, and changes nothing else', () => {
    const forms = Object.values(INTAKE_FORMS);
    expect(forms).toHaveLength(6);
    for (const form of forms) {
      const out = withoutSigning(form);
      const last = out.steps.at(-1)!;
      expect(last.title).toMatch(/^Review (&|and) Submit$/);
      expect(last.subtitle ?? '').not.toMatch(/\bsign/i);
      expect(last.sections).toEqual(form.steps.at(-1)!.sections);
      expect(out.steps.slice(0, -1)).toEqual(form.steps.slice(0, -1));
    }
  });
});

describe('where a form left earlier opens again (Intake release QA-01)', () => {
  const step = (key: string): IntakeStep =>
    ({
      key,
      title: key,
      sections: [
        {
          key,
          title: key,
          fields: [{ key: `${key}Name`, type: 'text', label: key, required: true, maxLength: 50 }],
        },
      ],
    }) as unknown as IntakeStep;
  const steps = [step('a'), step('b'), step('c')];
  const form = { ...ANNUAL_TAX_FORM, steps } as IntakeFormDefinition;
  const at = (saved: string[], values: Record<string, string>) =>
    resumeStep(form, steps, saved, values, []);

  it('opens at the first step not saved', () => {
    expect(at([], {})).toBe('a');
    expect(at(['a'], { aName: 'Fake' })).toBe('b');
  });

  it('stays on a step saved half done, by Back or Save and Continue Later', () => {
    expect(at(['a', 'b'], { aName: 'Fake' })).toBe('b');
    expect(at(['a', 'b', 'c'], { bName: 'Fake', cName: 'Fake' })).toBe('a');
  });

  it('opens on the last step when nothing is missing', () => {
    expect(at(['a', 'b', 'c'], { aName: 'Fake', bName: 'Fake', cName: 'Fake' })).toBe('c');
  });
});
