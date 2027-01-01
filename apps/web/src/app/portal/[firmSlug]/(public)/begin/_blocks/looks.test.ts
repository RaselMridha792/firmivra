import { INTAKE_FORMS } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { formLook } from './looks';
import { reviewGroups } from './review-groups';

describe('Business Development look', () => {
  const look = formLook('BUSINESS_DEVELOPMENT');

  it('BD-01.1: no tagline takes the place of the step label', () => {
    expect(look.hero).toBeUndefined();
    expect(look.stepLine).toBe(true);
    expect(JSON.stringify(look)).not.toMatch(/almost done/i);
    expect(JSON.stringify(INTAKE_FORMS.BUSINESS_DEVELOPMENT)).not.toMatch(/almost done/i);
  });

  const steps = INTAKE_FORMS.BUSINESS_DEVELOPMENT!.steps.filter((s) => !s.review);
  const shown = new Set(
    steps.flatMap((s) => s.sections.flatMap((x) => x.fields.map((f) => f.key))),
  );

  it("BD-01.2: the review lists every section once, in the form's order, with no own numbers", () => {
    const groups = reviewGroups(steps, look.review!, shown);
    expect(groups.map((g) => g.title)).toEqual([
      'Personal & Business Information',
      'Authorized Requester',
      'Business Development Services',
      'Business Details',
      'Additional Information',
      'Your Preferred Schedule (Optional)',
    ]);
    expect(groups.flatMap((g) => g.sections)).toEqual(
      steps.flatMap((s) => s.sections.map((x) => x.key)),
    );
  });

  it('BD-01.2: a form with its steps moved, or a section added, keeps its own order', () => {
    const [services, details, more] = steps;
    const added = {
      ...services!.sections[0]!,
      key: 'firmQuestions',
      title: 'Questions From Your Firm',
    };
    const moved = [{ ...services!, sections: [...services!.sections, added] }, more!, details!];
    expect(reviewGroups(moved, look.review!, shown).map((g) => g.title)).toEqual([
      'Personal & Business Information',
      'Authorized Requester',
      'Business Development Services',
      'Questions From Your Firm',
      'Additional Information',
      'Your Preferred Schedule (Optional)',
      'Business Details',
    ]);
  });

  it("BD-02.3: each review row has the form's own title, which the firm's record shows", () => {
    for (const row of look.review!.rows!) {
      const step = steps.find((s) => s.sections.some((x) => row.sections.includes(x.key)))!;
      const own =
        row.sections.length === 1
          ? step.sections.find((x) => x.key === row.sections[0])!.title
          : step.title;
      expect(row.title).toBe(own);
    }
  });
});

describe('Tax Planning look', () => {
  it('TP-01.1: "Review. Sign. Submit." is said on the last step only', () => {
    const look = formLook('TAX_PLANNING');
    expect(look.hero).toBeUndefined();
    expect(JSON.stringify(look)).not.toContain('Review. Sign. Submit.');
    const form = INTAKE_FORMS.TAX_PLANNING!;
    const said = form.steps.filter((s) => JSON.stringify(s).includes('Review. Sign. Submit.'));
    expect(said.map((s) => s.key)).toEqual([form.steps.at(-1)!.key]);
    expect(`${form.title} ${form.subtitle ?? ''}`).not.toContain('Review. Sign. Submit.');
  });

  it('TP-03.1: its agreement can be opened in full', () => {
    expect(formLook('TAX_PLANNING').viewFullAgreement).toBe(true);
    expect(formLook('PAYROLL').viewFullAgreement).toBeUndefined();
  });
});
