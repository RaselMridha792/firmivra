import { INTAKE_FORMS } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { formLook } from './looks';

describe('Business Development look', () => {
  const look = formLook('BUSINESS_DEVELOPMENT');

  it('BD-01.1: no tagline takes the place of the step label', () => {
    expect(look.hero).toBeUndefined();
    expect(look.stepLine).toBe(true);
    expect(JSON.stringify(look)).not.toMatch(/almost done/i);
    expect(JSON.stringify(INTAKE_FORMS.BUSINESS_DEVELOPMENT)).not.toMatch(/almost done/i);
  });
});
