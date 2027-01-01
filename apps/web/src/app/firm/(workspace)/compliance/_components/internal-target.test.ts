import type { ComplianceInternalTarget } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { targetBasis, targetText } from './internal-target';

const target = (over: Partial<ComplianceInternalTarget> = {}): ComplianceInternalTarget => ({
  on: '2027-01-13',
  officialOn: '2027-01-15',
  basis: 'TAX_PAYMENT_LEAD_TIME',
  leadBusinessDays: 2,
  cutoffTime: null,
  passed: false,
  ...over,
});

describe('the internal target in words', () => {
  it('gives the day, and the cut-off when there is one', () => {
    expect(targetText(target())).toBe('Jan 13, 2027');
    expect(targetText(target({ cutoffTime: '15:00' }))).toBe('Jan 13, 2027 by 3:00 PM');
    expect(targetText(target({ cutoffTime: '00:30' }))).toBe('Jan 13, 2027 by 12:30 AM');
  });

  it('says where it comes from and when it has passed', () => {
    expect(targetBasis(target())).toBe(
      '2 business days before the official date, from Tax Payment Settings.',
    );
    expect(targetBasis(target({ basis: 'PAYROLL_LEAD_TIME', leadBusinessDays: 1 }))).toBe(
      '1 business day before the official date, from Payroll Settings.',
    );
    expect(targetBasis(target({ leadBusinessDays: 0, passed: true }))).toBe(
      'The official day itself, from Tax Payment Settings. This target has passed.',
    );
    expect(targetBasis(target({ basis: 'FIRM_DATE', leadBusinessDays: null }))).toBe(
      'The due date your firm set on this deadline.',
    );
    expect(targetBasis(target({ basis: 'PORTAL', leadBusinessDays: null, passed: true }))).toBe(
      "Client's portal preference. This target has passed.",
    );
  });
});
