// The mock's intakes are checked against their forms on first use, and one that no longer fits
// throws, which empties every portal intake screen in mock mode. A form that gains a required
// question (Intake Review 3 AT: Tax Year, documents checkbox) must update its fixtures too.
import { describe, expect, it } from 'vitest';
import { intakeFixtures } from '../mocks/intake';

describe('mock intake fixtures', () => {
  it('each still fits its form', () => {
    expect(() => intakeFixtures()).not.toThrow();
    expect(intakeFixtures().length).toBeGreaterThan(0);
  });
});
