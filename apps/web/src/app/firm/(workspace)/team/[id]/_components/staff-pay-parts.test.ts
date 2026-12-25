import { describe, expect, it } from 'vitest';
import { fromPay, money, payErrors, payInput } from './staff-pay-parts';

// Staff Review 3 R03: pay is saved on its own, in cents, and an empty field is sent as removed.
describe('pay form', () => {
  const saved = {
    payType: 'SALARY' as const,
    rateCents: 6_200_000,
    payFrequency: 'BIWEEKLY' as const,
    commission: null,
    payrollId: 'PR006',
    updatedAt: '2026-10-01T12:00:00.000Z',
  };

  it('opens with the saved pay in dollars and sends it back unchanged in cents', () => {
    const form = fromPay(saved);
    expect(form).toEqual({
      payType: 'SALARY',
      rate: '62000.00',
      payFrequency: 'BIWEEKLY',
      commission: '',
      payrollId: 'PR006',
    });
    expect(payInput(form)).toEqual({
      payType: 'SALARY',
      rateCents: 6_200_000,
      payFrequency: 'BIWEEKLY',
      commission: null,
      payrollId: 'PR006',
    });
    expect(payErrors(form)).toEqual({});
  });

  it('sends every emptied field as null, so a cleared value stays cleared', () => {
    expect(
      payInput({ payType: '', rate: ' ', payFrequency: '', commission: '  ', payrollId: '' }),
    ).toEqual({
      payType: null,
      rateCents: null,
      payFrequency: null,
      commission: null,
      payrollId: null,
    });
  });

  it('rounds a typed amount to whole cents', () => {
    expect(payInput({ ...fromPay(saved), rate: '35.555' }).rateCents).toBe(3556);
    expect(payInput({ ...fromPay(saved), rate: '65000' }).rateCents).toBe(6_500_000);
  });

  it('names an amount that is not a number or is negative, and sends nothing wrong', () => {
    expect(payErrors({ ...fromPay(saved), rate: 'a lot' })).toEqual({
      rateCents: 'Enter an amount like 55000.00.',
    });
    expect(payErrors({ ...fromPay(saved), rate: '-5' })).toEqual({
      rateCents: 'Enter an amount like 55000.00.',
    });
    expect(payErrors({ ...fromPay(saved), payrollId: 'x'.repeat(41) })).toEqual({
      payrollId: 'Use up to 40 characters.',
    });
  });

  it('shows cents as US dollars', () => {
    expect(money(6_200_000)).toBe('$62,000.00');
    expect(money(3_500)).toBe('$35.00');
  });
});
