// The Reports module's dates, money and choices in words: no markup, so unit tests can use them.

export const PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'last_7_days', label: 'Last 7 Days' },
  { value: 'last_30_days', label: 'Last 30 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'this_quarter', label: 'This Quarter' },
  { value: 'last_quarter', label: 'Last Quarter' },
  { value: 'this_year', label: 'This Year' },
  { value: 'last_year', label: 'Last Year' },
] as const;
export const COMPARE = [
  { value: 'NONE', label: 'No Comparison' },
  { value: 'PREVIOUS_PERIOD', label: 'Previous Period' },
  { value: 'SAME_PERIOD_LAST_YEAR', label: 'Same Period Last Year' },
] as const;

export const dayText = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
export const rangeText = (r: { from: string; to: string }) =>
  `${dayText(r.from)} – ${dayText(r.to)}`;
/** A time in the firm's zone, with its name; the browser's zone only while the firm's loads. */
export const dateTimeText = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleString('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });

export const money = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const moneyWhole = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;

/** A value as its field type shows it: money in cents, a percent, a day, a number or text. */
export function formatCell(v: string | number | boolean | null | undefined, type: string): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (type === 'MONEY' && typeof v === 'number') return money(v);
  if (type === 'PERCENT' && typeof v === 'number') return `${v}%`;
  if (type === 'DATE' && typeof v === 'string') return dayText(v.slice(0, 10));
  if (typeof v === 'number') return v.toLocaleString('en-US');
  return v;
}
