import {
  type StaffCompensation,
  StaffCompensationInput,
  type StaffPayFrequency,
  type StaffPayType,
} from '@firmivra/types';

// Staff Review 3 R03: the Pay block's own form (Edit Staff, Employment & Workload), apart from the
// everyday fields. Money is typed in dollars and sent in cents.

export interface PayForm {
  payType: StaffPayType | '';
  rate: string;
  payFrequency: StaffPayFrequency | '';
  commission: string;
  payrollId: string;
}

export const fromPay = (c: StaffCompensation): PayForm => ({
  payType: c.payType ?? '',
  rate: c.rateCents == null ? '' : (c.rateCents / 100).toFixed(2),
  payFrequency: c.payFrequency ?? '',
  commission: c.commission ?? '',
  payrollId: c.payrollId ?? '',
});

/** What Save Pay sends: cents for the rate, null for anything left empty. */
export function payInput(f: PayForm) {
  return {
    payType: f.payType || null,
    rateCents: f.rate.trim() ? Math.round(Number(f.rate) * 100) : null,
    payFrequency: f.payFrequency || null,
    commission: f.commission.trim() || null,
    payrollId: f.payrollId.trim() || null,
  };
}

const PAY_ERRORS: Record<string, string> = {
  rateCents: 'Enter an amount like 55000.00.',
  payrollId: 'Use up to 40 characters.',
  commission: 'Use up to 200 characters.',
};

/** The fields Save Pay would refuse, each with its message. */
export function payErrors(f: PayForm): Record<string, string> {
  const errors: Record<string, string> = {};
  if (f.rate.trim() && !Number.isFinite(Number(f.rate))) errors.rateCents = PAY_ERRORS.rateCents!;
  const result = StaffCompensationInput.safeParse(payInput(f));
  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = String(issue.path[0] ?? '');
      if (field && !errors[field]) errors[field] = PAY_ERRORS[field] ?? issue.message;
    }
  }
  return errors;
}

export const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
