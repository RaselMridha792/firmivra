import type { ReportSchedule } from '@firmivra/db';
import type { ScheduleRule } from '@firmivra/types';

// When a scheduled report next runs: the rules live in @firmivra/types, so the Schedule dialog's
// Next Run preview (RP-F19) and the schedules here agree.
export {
  describeSchedule,
  nextRun,
  zonedInstant,
  type ScheduleFrequency,
  type ScheduleRule,
} from '@firmivra/types';

type StoredRule = Pick<
  ReportSchedule,
  | 'frequency'
  | 'weekday'
  | 'dayOfMonth'
  | 'monthOfYear'
  | 'intervalCount'
  | 'intervalUnit'
  | 'startsOn'
  | 'runTime'
>;

/** A stored schedule as the rules above know it. */
export const ruleOf = (r: StoredRule): ScheduleRule => ({
  frequency: r.frequency,
  weekday: r.weekday,
  dayOfMonth: r.dayOfMonth,
  monthOfYear: r.monthOfYear,
  intervalCount: r.intervalCount,
  intervalUnit: r.intervalUnit,
  startsOn: r.startsOn?.toISOString().slice(0, 10) ?? null,
  runTime: r.runTime.toISOString().slice(11, 16),
});

/** The day and interval fields its frequency uses, the others empty (the database insists). */
export function fieldsOf(rule: Omit<ScheduleRule, 'runTime'>) {
  const f = rule.frequency;
  const custom = f === 'CUSTOM';
  return {
    weekday: f === 'WEEKLY' ? rule.weekday : null,
    dayOfMonth: ['MONTHLY', 'QUARTERLY', 'ANNUAL'].includes(f) ? rule.dayOfMonth : null,
    monthOfYear: f === 'ANNUAL' ? rule.monthOfYear : null,
    intervalCount: custom ? (rule.intervalCount ?? null) : null,
    intervalUnit: custom ? (rule.intervalUnit ?? null) : null,
    startsOn: custom ? (rule.startsOn ?? null) : null,
  };
}

/** A `startsOn` day as its DATE column. */
export const asDate = (day: string | null) => (day ? new Date(`${day}T00:00:00.000Z`) : null);
