import { describe, expect, it } from 'vitest';
import {
  FormColors,
  FormSettingsInput,
  INTAKE_FORMS,
  IntakeFormDefinition,
} from '../../src/index.js';

// Intake guide A SH-02.1: a form's own colours.
describe('FormColors', () => {
  const colors = { main: '#14532d', accent: '#9d174d' };

  it('takes two readable colours, in lower case', () => {
    expect(FormColors.parse({ main: '#14532D', accent: '#9D174D' })).toEqual(colors);
    expect(FormSettingsInput.parse({ colors: null })).toEqual({ colors: null });
  });

  it('refuses a colour white text cannot be read on, or anything not #rrggbb', () => {
    for (const accent of ['#fde68a', '#ffffff', '#777', 'red', 'url(x)', '']) {
      expect(FormColors.safeParse({ ...colors, accent }).success).toBe(false);
    }
    expect(FormColors.safeParse({ main: colors.main }).success).toBe(false);
  });

  it('is optional in a definition', () => {
    const form = INTAKE_FORMS.PAYROLL!;
    expect(IntakeFormDefinition.parse(form)).not.toHaveProperty('colors');
    expect(IntakeFormDefinition.parse({ ...form, colors }).colors).toEqual(colors);
  });

  // SH-02.3: colours and the agreement are the only customization; layout is out of scope.
  it('takes no layout setting for a form', () => {
    expect(FormSettingsInput.safeParse({ colors }).success).toBe(true);
    for (const extra of [{ layout: 'two-columns' }, { font: 'Arial' }, { columns: 2 }]) {
      expect(FormSettingsInput.safeParse({ colors, ...extra }).success).toBe(false);
    }
    expect(FormColors.safeParse({ ...colors, layout: 'wide' }).success).toBe(false);
  });
});
