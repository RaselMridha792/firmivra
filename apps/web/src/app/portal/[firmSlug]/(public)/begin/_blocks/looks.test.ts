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
      'Selected Services',
      'Business Details',
      'Additional Information',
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
      'Selected Services',
      'Questions From Your Firm',
      'Additional Information',
      'Business Details',
    ]);
  });
});
