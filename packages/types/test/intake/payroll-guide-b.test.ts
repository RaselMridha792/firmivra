import { describe, expect, it } from 'vitest';
import { intakeStepFields, PAYROLL_FORM } from '../../src/index.js';

// Intake guide B: Payroll rows (PS). Synthetic answers only.

const form = PAYROLL_FORM;
const stepOf = (key: string) => form.steps.find((s) => s.key === key)!;
const payroll = intakeStepFields(stepOf('payroll'));

describe('PS-01.1 Step 2 keeps its fields', () => {
  it('asks everything it asked before the review', () => {
    expect(payroll.map((f) => f.key)).toEqual(
      expect.arrayContaining([
        // Employee Information
        ...['totalEmployees', 'fullTimeEmployees', 'partTimeEmployees', 'contractors'],
        ...['seasonalEmployees', 'seasonalDetails'],
        // Payroll Schedule & Timing
        ...['payFrequency', 'payDay', 'startDate', 'processesPayroll', 'lastPayrollDate'],
        ...['caughtUp', 'specialPayrolls', 'specialPayrollDetails'],
        // Current Payroll Setup
        ...['usesPayrollSystem', 'payrollSystem', 'payrollSystemOther', 'transitioning'],
        ...['previousProvider', 'changeReason'],
        // Payment & Tax Information
        ...['funding', 'payrollTaxes', 'registrationHelp', 'registrationHelpOther'],
        // Employee Pay & Deductions
        ...['payMethods', 'payMethodsOther', 'benefits', 'benefitsOther'],
        // Additional Payroll Information, and the documents
        ...['multiplePayRates', 'tracksTime', 'assistance', 'assistanceOther'],
        ...['payrollComments', 'payrollDocuments'],
      ]),
    );
  });

  it('asks the pay frequency and the preferred pay day, both required', () => {
    const asked = payroll.filter((f) => ['payFrequency', 'payDay'].includes(f.key));
    expect(asked.map((f) => [f.label, f.type, f.required])).toEqual([
      ['Payroll frequency', 'select', true],
      ['Preferred pay day', 'select', true],
    ]);
  });
});
