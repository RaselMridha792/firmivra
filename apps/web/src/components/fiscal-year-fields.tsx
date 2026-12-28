'use client';

import { Input, Select } from '@firmivra/ui';
import {
  FISCAL_MONTH_OPTIONS,
  type FiscalYearErrors,
  type FiscalYearForm,
} from '../lib/fiscal-year';

/**
 * Compliance Review 3, D02: the fiscal year-end and prior-year liability tax year fields, the
 * same in the firm's Compliance and the client's My Profile. The liability year is only for a
 * client whose firm recorded a prior-year liability amount.
 */
export function FiscalYearFields({
  form,
  errors,
  disabled,
  hasLiability,
  onChange,
}: {
  form: FiscalYearForm;
  errors: FiscalYearErrors;
  disabled: boolean;
  hasLiability: boolean;
  onChange: (form: FiscalYearForm) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select
        label="Fiscal year ends in"
        options={FISCAL_MONTH_OPTIONS}
        value={form.month}
        disabled={disabled}
        error={errors.month}
        onChange={(e) => onChange({ ...form, month: e.target.value, day: '' })}
      />
      <Input
        label="Day"
        inputMode="numeric"
        hint="Left empty: the month's last day"
        value={form.day}
        disabled={disabled || form.month === ''}
        error={errors.day}
        onChange={(e) => onChange({ ...form, day: e.target.value })}
      />
      <div className="sm:col-span-2">
        <Input
          label="Prior-year liability tax year"
          inputMode="numeric"
          placeholder="YYYY"
          hint={
            hasLiability
              ? 'The tax year the prior-year liability on file is for'
              : 'Set once a prior-year liability amount is on file'
          }
          value={form.year}
          disabled={disabled || !hasLiability}
          error={errors.year}
          onChange={(e) => onChange({ ...form, year: e.target.value })}
        />
      </div>
    </div>
  );
}
