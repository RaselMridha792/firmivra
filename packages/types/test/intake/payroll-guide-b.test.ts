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

describe('PS-01.2 nothing is asked twice', () => {
  const all = form.steps.flatMap((s) => intakeStepFields(s));

  it('has one question for the pay frequency and one for the pay day, on Step 2 only', () => {
    const about = (words: RegExp) => all.filter((f) => words.test(f.label)).map((f) => f.key);
    expect(about(/frequency|how often/i)).toEqual(['payFrequency']);
    expect(about(/pay ?day/i)).toEqual(['payDay']);
    const elsewhere = form.steps.filter((s) => s.key !== 'payroll').flatMap(intakeStepFields);
    expect(elsewhere.map((f) => f.key)).not.toContain('payFrequency');
    expect(elsewhere.map((f) => f.key)).not.toContain('payDay');
  });

  it('repeats no question on any step', () => {
    // The "Other" boxes share one label: each belongs to the question above it.
    const labels = all.map((f) => f.label).filter((label) => label !== 'Please specify');
    expect(labels.filter((label, i) => labels.indexOf(label) !== i)).toEqual([]);
  });
});
