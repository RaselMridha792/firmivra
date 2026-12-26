// Compliance Review 3, D02 (firmivra-team #91): a client's fiscal year-end and prior-year
// liability tax year, as the firm (Compliance) and the client (portal My Profile) edit them. The
// form keeps text; the request is the contract's, checked by the same schema the API uses.
import {
  type ClientFiscalYear,
  fiscalMonthDays,
  UpdateClientFiscalYearRequest,
} from '@firmivra/types';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const FISCAL_MONTH_OPTIONS = [
  { value: '', label: 'Not saved' },
  ...MONTHS.map((label, i) => ({ value: String(i + 1), label })),
];

export interface FiscalYearForm {
  month: string;
  day: string;
  year: string;
}
export type FiscalYearErrors = Partial<Record<keyof FiscalYearForm, string>>;

/** "June 30", or what applies when none is saved. */
export function fiscalYearEndText(
  f: Pick<ClientFiscalYear, 'fiscalYearEndMonth' | 'fiscalYearEndDay'>,
) {
  if (f.fiscalYearEndMonth === null) return 'Not saved (the calendar year applies)';
  const day = f.fiscalYearEndDay ?? fiscalMonthDays(f.fiscalYearEndMonth);
  return `${MONTHS[f.fiscalYearEndMonth - 1] ?? ''} ${day}`;
}

/** The liability year as the record has it. */
export function liabilityYearText(
  f: Pick<ClientFiscalYear, 'priorYearTaxYear' | 'hasPriorYearLiability'>,
) {
  return f.hasPriorYearLiability && f.priorYearTaxYear !== null
    ? String(f.priorYearTaxYear)
    : 'No prior-year liability on file';
}

export const fiscalYearForm = (f: ClientFiscalYear): FiscalYearForm => ({
  month: f.fiscalYearEndMonth === null ? '' : String(f.fiscalYearEndMonth),
  day: f.fiscalYearEndDay === null ? '' : String(f.fiscalYearEndDay),
  year: f.priorYearTaxYear === null ? '' : String(f.priorYearTaxYear),
});

const FIELD: Record<string, keyof FiscalYearForm> = {
  fiscalYearEndMonth: 'month',
  fiscalYearEndDay: 'day',
  priorYearTaxYear: 'year',
};
const FALLBACK: Record<keyof FiscalYearForm, string> = {
  month: 'Choose a month',
  day: 'Use a day of the month (1 to 31)',
  year: 'Use a four-digit tax year',
};
/** The contract's own words for a day that does not fit; anything else gets the field's hint. */
const OWN_MESSAGES = new Set(['That month has fewer days', 'Choose the month first']);

const LIABILITY_YEAR_NEEDED = 'The prior-year liability on file needs its tax year';

const numberOrNull = (text: string) => (text.trim() === '' ? null : Number(text.trim()));

/**
 * The request, or the message for each field the contract refuses. A liability on file always
 * keeps its tax year, so the year can be changed but not emptied while `hasLiability`.
 */
export function fiscalYearRequest(
  form: FiscalYearForm,
  hasLiability: boolean,
): { ok: true; body: UpdateClientFiscalYearRequest } | { ok: false; errors: FiscalYearErrors } {
  const body = {
    fiscalYearEndMonth: numberOrNull(form.month),
    fiscalYearEndDay: form.month === '' ? null : numberOrNull(form.day),
    priorYearTaxYear: numberOrNull(form.year),
  };
  const parsed = UpdateClientFiscalYearRequest.safeParse(body);
  const yearNeeded = hasLiability && body.priorYearTaxYear === null;
  if (parsed.success && !yearNeeded) return { ok: true, body };
  const errors: FiscalYearErrors = yearNeeded ? { year: LIABILITY_YEAR_NEEDED } : {};
  if (parsed.success) return { ok: false, errors };
  for (const issue of parsed.error.issues) {
    const key = FIELD[String(issue.path[0])];
    if (key) errors[key] ??= OWN_MESSAGES.has(issue.message) ? issue.message : FALLBACK[key];
  }
  return { ok: false, errors };
}
