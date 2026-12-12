import { describe, expect, it } from 'vitest';
import { legacyIntakeTarget } from './legacy-target';

const item = (id: string, form: 'ANNUAL_TAX' | 'BOOKKEEPING', status: string) =>
  ({ id, form, status }) as Parameters<typeof legacyIntakeTarget>[2][number];

describe('legacyIntakeTarget (R03, duplicate intake routes retired)', () => {
  it("opens the client's open form of that kind", () => {
    const items = [
      item('done', 'ANNUAL_TAX', 'SUBMITTED'),
      item('books', 'BOOKKEEPING', 'IN_PROGRESS'),
      item('open', 'ANNUAL_TAX', 'SENT'),
    ];
    expect(legacyIntakeTarget('acme', 'annual-tax', items)).toBe('/acme/intake/open');
    expect(legacyIntakeTarget('acme', 'bookkeeping', items)).toBe('/acme/intake/books');
  });

  it('goes to the Intake Forms list when none is open, and knows no other address', () => {
    expect(
      legacyIntakeTarget('acme', 'annual-tax', [item('done', 'ANNUAL_TAX', 'COMPLETED')]),
    ).toBe('/acme/intake');
    expect(legacyIntakeTarget('acme', 'payroll', [])).toBe('/acme/intake');
    expect(legacyIntakeTarget('acme', 'not-a-form', [])).toBeNull();
  });
});
