/**
 * Bookkeeping Review 3 (Report Setup): a report's From and To dates. The API keeps a report's
 * dates on its close period, so the dialog links the period with exactly these dates, or adds one.
 */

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

export type RangeKind = 'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM';

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, '0');

/** Whether the dates are a whole month, quarter or year (as the API names periods), else CUSTOM. */
export function rangeKind(from: string, to: string): RangeKind {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number];
  if (d !== 1) return 'CUSTOM';
  if (to === `${y}-${pad(m)}-${pad(lastDay(y, m))}`) return 'MONTH';
  if ((m - 1) % 3 === 0 && to === `${y}-${pad(m + 2)}-${pad(lastDay(y, m + 2))}`) return 'QUARTER';
  if (m === 1 && to === `${y}-12-31`) return 'YEAR';
  return 'CUSTOM';
}

const short = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** "November 2026", "Q4 2026", "2026", or "Nov 3 – Nov 20, 2026" (years shown when they differ). */
export function rangeLabel(from: string, to: string): string {
  const y = from.slice(0, 4);
  const m = Number(from.slice(5, 7));
  switch (rangeKind(from, to)) {
    case 'MONTH':
      return `${MONTHS[m - 1]} ${y}`;
    case 'QUARTER':
      return `Q${(m - 1) / 3 + 1} ${y}`;
    case 'YEAR':
      return y;
    default:
      return to.slice(0, 4) === y
        ? `${short(from)} – ${short(to)}, ${y}`
        : `${short(from)}, ${y} – ${short(to)}, ${to.slice(0, 4)}`;
  }
}

/** What is wrong with the dates, or null: both needed, To not before From, Due not past. */
export function reportDatesError(
  from: string,
  to: string,
  due: string,
  today: string,
): { field: 'from' | 'to' | 'due'; message: string } | null {
  if (!from) return { field: 'from', message: 'Choose the first day of the report.' };
  if (!to) return { field: 'to', message: 'Choose the last day of the report.' };
  if (to < from) return { field: 'to', message: 'To cannot be before From.' };
  if (due && due < today) return { field: 'due', message: 'Choose today or a later date.' };
  return null;
}
