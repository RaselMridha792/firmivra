import {
  PayrollComparisonQuery,
  type PayrollComparedFigure,
  type PayrollProviderComparison,
} from '@firmivra/types';

/**
 * Payroll Review 3 F09/B02/B03: the choices and words of Compare with Provider. Pure, so the
 * screen and its tests read them the same way.
 */
export interface PayRange {
  payFrom: string;
  payTo: string;
}

const shift = (day: string, years: number, days: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The pay dates offered with one click, from the firm's own day ("2026-12-29"). */
export function rangePresets(today: string): { id: string; label: string; range: PayRange }[] {
  const year = Number(today.slice(0, 4));
  return [
    {
      id: 'last-12-months',
      label: 'Last 12 Months',
      range: { payFrom: shift(today, -1, 1), payTo: today },
    },
    {
      id: 'this-year',
      label: `Year ${year}`,
      range: { payFrom: `${year}-01-01`, payTo: `${year}-12-31` },
    },
    {
      id: 'last-year',
      label: `Year ${year - 1}`,
      range: { payFrom: `${year - 1}-01-01`, payTo: `${year - 1}-12-31` },
    },
  ];
}

/** Why these pay dates cannot be compared, by the contract's own rule; null when they can. */
export function rangeError(range: PayRange): string | null {
  if (!range.payFrom || !range.payTo) return 'Choose the first and the last pay date.';
  const checked = PayrollComparisonQuery.safeParse(range);
  if (checked.success) return null;
  return range.payFrom > range.payTo
    ? 'The last pay date is before the first.'
    : 'Compare at most one year at a time.';
}

export const FIGURE_LABEL: Record<PayrollComparedFigure, string> = {
  grossCents: 'Gross Payroll',
  employeeTaxesCents: 'Employee Taxes',
  deductionsCents: 'Employee Deductions',
  netCents: 'Net Payroll',
  employerTaxesCents: 'Employer Taxes',
  employerBenefitsCents: 'Employer Benefits',
};

/** How one figure compares: the provider's amount less Firmivra's, when both sides have one. */
export function figureGap(f: { firmivraCents: number | null; providerCents: number | null }): {
  same: boolean;
  cents: number | null;
} {
  if (f.firmivraCents === null || f.providerCents === null) {
    return { same: f.firmivraCents === f.providerCents, cents: null };
  }
  const cents = f.providerCents - f.firmivraCents;
  return { same: cents === 0, cents };
}

/** The one-line answer. Nothing on either side is said as that, never as a match. */
export function comparisonSummary(c: PayrollProviderComparison): {
  state: 'NONE' | 'MATCH' | 'DIFFERENT';
  text: string;
} {
  if (c.runs.length === 0 && c.unreadable === 0) {
    return {
      state: 'NONE',
      text: `Neither Firmivra nor ${c.provider} has a completed payroll with a pay date in this range.`,
    };
  }
  if (c.matches) {
    return {
      state: 'MATCH',
      text: `${c.runs.length === 1 ? 'The payroll is' : `All ${c.runs.length} payrolls are`} in Firmivra and ${c.provider} with the same figures.`,
    };
  }
  const off = c.runs.filter((r) => r.result !== 'MATCH').length;
  return {
    state: 'DIFFERENT',
    text:
      off === 0
        ? 'The payrolls that could be read match, but not every payroll could be read.'
        : `${off} of ${c.runs.length} ${c.runs.length === 1 ? 'payroll does' : 'payrolls do'} not match.`,
  };
}
