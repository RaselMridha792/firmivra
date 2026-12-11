import { describe, expect, it } from 'vitest';
import { clientFormTitle, INTAKE_FORMS, isPlaceholderFormTitle } from '../../src/index.js';

describe('R03 form titles', () => {
  it('knows the builder placeholders, copies of them and an empty name', () => {
    expect(isPlaceholderFormTitle('Untitled Intake Form')).toBe(true);
    expect(isPlaceholderFormTitle('  untitled form template ')).toBe(true);
    expect(isPlaceholderFormTitle('Copy of Untitled Intake Form')).toBe(true);
    expect(isPlaceholderFormTitle('')).toBe(true);
    expect(isPlaceholderFormTitle(null)).toBe(true);
    expect(isPlaceholderFormTitle('Untitled Intake Form for Payroll')).toBe(false);
    expect(isPlaceholderFormTitle('Small Business Bookkeeping')).toBe(false);
  });

  it("keeps the firm's own name and replaces a placeholder with the built-in title", () => {
    expect(clientFormTitle(' Small Business Bookkeeping ', 'BOOKKEEPING')).toBe(
      'Small Business Bookkeeping',
    );
    expect(clientFormTitle('Untitled Intake Form', 'ANNUAL_TAX')).toBe(
      INTAKE_FORMS.ANNUAL_TAX!.title,
    );
    expect(clientFormTitle('Untitled Intake Form', 'QUARTERLY_TAX')).toBe(
      INTAKE_FORMS.QUARTERLY_TAX!.title,
    );
    expect(clientFormTitle('Untitled Intake Form', 'QUARTERLY_TAX')).not.toMatch(/untitled/i);
  });
});
