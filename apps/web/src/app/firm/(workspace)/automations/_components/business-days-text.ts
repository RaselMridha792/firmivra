import type { AutomationSettingsView } from '@firmivra/types';

// Automations Review 3 R20: the firm's business-day calendar in words, kept apart from the
// builder so it is tested on its own. The calendar itself comes from the API (the one the engine
// counts on); nothing here works out a due moment.

type BusinessDays = AutomationSettingsView['businessDays'];

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "09:00" as "9:00 AM". */
export function clockLabel(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * The opening hours, with days in a row that share their hours as one range: "Monday to Friday,
 * 9:00 AM to 5:00 PM", or "Monday to Thursday, 9:00 AM to 5:00 PM; Friday, 9:00 AM to 1:00 PM".
 */
export function businessHoursText(hours: BusinessDays['hours']): string {
  const sorted = [...hours].sort((a, b) => a.weekday - b.weekday);
  const groups: { from: number; to: number; opensAt: string; closesAt: string }[] = [];
  for (const h of sorted) {
    const last = groups.at(-1);
    if (
      last &&
      last.to === h.weekday - 1 &&
      last.opensAt === h.opensAt &&
      last.closesAt === h.closesAt
    )
      last.to = h.weekday;
    else groups.push({ from: h.weekday, to: h.weekday, opensAt: h.opensAt, closesAt: h.closesAt });
  }
  return groups
    .map(
      (g) =>
        `${g.from === g.to ? WEEKDAY[g.from] : `${WEEKDAY[g.from]} to ${WEEKDAY[g.to]}`}, ${clockLabel(g.opensAt)} to ${clockLabel(g.closesAt)}`,
    )
    .join('; ');
}

/** A firm day ("2026-12-25") as "Fri, Dec 25, 2026". */
export function closedDayLabel(day: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The days the firm calendar closes the firm, or that there are none coming. */
export function closedDaysText(closedDays: BusinessDays['closedDays']): string {
  return closedDays.length === 0
    ? 'Your firm calendar has no closed days in the next 12 months.'
    : `Closed on your firm calendar: ${closedDays.map(closedDayLabel).join('; ')}.`;
}
