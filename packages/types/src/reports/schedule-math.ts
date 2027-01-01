// When a scheduled report next runs, in the firm's time zone (shared: the API's schedules and, RP-F19,
// the Schedule dialog's Next Run preview use the same rules). A run time is a wall-clock time in the
// zone (08:00 in New York is 12:00 or 13:00 UTC by the season), a monthly day past the month's end
// is the last day, and a quarterly schedule runs in the first month of each quarter. A custom one
// (Reports Review 3 row 17) counts its days, weeks or months from its start date.

export type ScheduleFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'CUSTOM';
export type ScheduleIntervalUnit = 'DAY' | 'WEEK' | 'MONTH';

export interface ScheduleRule {
  frequency: ScheduleFrequency;
  weekday: number | null;
  dayOfMonth: number | null;
  monthOfYear: number | null;
  /** CUSTOM: every `intervalCount` units, counted from `startsOn` (YYYY-MM-DD), itself the first. */
  intervalCount?: number | null;
  intervalUnit?: ScheduleIntervalUnit | null;
  startsOn?: string | null;
  /** HH:mm (or HH:mm:ss) in the firm's zone. */
  runTime: string;
}

/** The instant a wall-clock day and time in `timezone` is (the offset by the zone's rules that day). */
export function zonedInstant(day: string, time: string, timezone: string): Date {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const guess = Date.parse(
    `${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`,
  );
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(ms));
    const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - ms;
  };
  // Two passes settle the offset around a daylight-saving change.
  const first = guess - offsetAt(guess);
  const settled = guess - offsetAt(first);
  // A time the clocks skip in spring does not exist that day: it moves forward, never back.
  return new Date(offsetAt(settled) === offsetAt(first) ? settled : Math.max(first, settled));
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

const DAY_MS = 86_400_000;
/** The `k`th day of a custom schedule. Months count from the start, so a 31st stays a 31st. */
function customDay(rule: ScheduleRule, k: number): string {
  const [y, m, d] = rule.startsOn!.split('-').map(Number) as [number, number, number];
  const n = k * rule.intervalCount!;
  if (rule.intervalUnit === 'MONTH') {
    const month0 = m - 1 + n;
    const [yy, mm] = [y + Math.floor(month0 / 12), (month0 % 12) + 1];
    return ymd(yy, mm, Math.min(d, lastDay(yy, mm)));
  }
  const days = rule.intervalUnit === 'WEEK' ? n * 7 : n;
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The first run strictly after `after` (default now). */
export function nextRun(rule: ScheduleRule, timezone: string, after = new Date()): Date {
  const time = rule.runTime.slice(0, 5);
  const localToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(after);
  const [y0, m0, d0] = localToday.split('-').map(Number) as [number, number, number];
  const candidates: string[] = [];
  if (rule.frequency === 'DAILY') {
    for (let i = 0; i < 3; i++)
      candidates.push(new Date(Date.UTC(y0, m0 - 1, d0 + i)).toISOString().slice(0, 10));
  } else if (rule.frequency === 'WEEKLY') {
    for (let i = 0; i < 9; i++) {
      const d = new Date(Date.UTC(y0, m0 - 1, d0 + i));
      if (d.getUTCDay() === rule.weekday) candidates.push(d.toISOString().slice(0, 10));
    }
  } else if (rule.frequency === 'CUSTOM') {
    if (!rule.startsOn || !rule.intervalCount || !rule.intervalUnit)
      throw new Error('a custom schedule needs its interval and start date');
    const [y, m, d] = rule.startsOn.split('-').map(Number) as [number, number, number];
    const elapsed =
      rule.intervalUnit === 'MONTH'
        ? (y0 - y) * 12 + (m0 - m)
        : Math.floor(
            (Date.UTC(y0, m0 - 1, d0) - Date.UTC(y, m - 1, d)) /
              (rule.intervalUnit === 'WEEK' ? 7 * DAY_MS : DAY_MS),
          );
    // The occurrence on or before today, then the next two: one of them is after now.
    const k = Math.max(0, Math.floor(elapsed / rule.intervalCount));
    for (let i = 0; i < 3; i++) candidates.push(customDay(rule, k + i));
  } else {
    // Monthly: every month; quarterly: Jan, Apr, Jul, Oct; annual: one month a year.
    for (let i = 0; i < 40; i++) {
      const month0 = m0 - 1 + i;
      const y = y0 + Math.floor(month0 / 12);
      const m = (month0 % 12) + 1;
      if (rule.frequency === 'QUARTERLY' && (m - 1) % 3 !== 0) continue;
      if (rule.frequency === 'ANNUAL' && m !== rule.monthOfYear) continue;
      candidates.push(ymd(y, m, Math.min(rule.dayOfMonth ?? 1, lastDay(y, m))));
    }
  }
  for (const day of candidates) {
    const at = zonedInstant(day, time, timezone);
    if (at.getTime() > after.getTime()) return at;
  }
  throw new Error('no next run found');
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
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

/** "Every 2 weeks on Monday", "Every 10 days", "Every month on the 31st". */
function describeInterval(rule: ScheduleRule): string {
  const [y, m, d] = (rule.startsOn ?? '1970-01-01').split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const n = rule.intervalCount ?? 1;
  const unit = (rule.intervalUnit ?? 'DAY').toLowerCase();
  const on =
    unit === 'week'
      ? ` on ${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}`
      : unit === 'month'
        ? ` on the ${ordinal(d)}`
        : '';
  return `Every ${n === 1 ? unit : `${n} ${unit}s`}${on}`;
}

/** "Every Monday at 8:00 AM", "Monthly on the 1st at 6:30 PM". */
export function describeSchedule(rule: ScheduleRule): string {
  const [h, m] = rule.runTime.split(':').map(Number) as [number, number];
  const at = `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
  switch (rule.frequency) {
    case 'DAILY':
      return `Every day at ${at}`;
    case 'WEEKLY':
      return `Every ${WEEKDAYS[rule.weekday ?? 0]} at ${at}`;
    case 'MONTHLY':
      return `Monthly on the ${ordinal(rule.dayOfMonth ?? 1)} at ${at}`;
    case 'QUARTERLY':
      return `Quarterly on the ${ordinal(rule.dayOfMonth ?? 1)} at ${at}`;
    case 'CUSTOM':
      return `${describeInterval(rule)} at ${at}`;
    case 'ANNUAL':
      return `Every year on ${MONTHS[(rule.monthOfYear ?? 1) - 1]} ${rule.dayOfMonth ?? 1} at ${at}`;
  }
}
