import type { ReportFrequency, ScheduleFrequency } from '@firmivra/types';

// When a scheduled report next runs: the rules live in @firmivra/types, so the Schedule dialog's
// Next Run preview (RP-F19) and the schedules here agree.
export {
  describeSchedule,
  nextRun,
  zonedInstant,
  type ScheduleFrequency,
  type ScheduleRule,
} from '@firmivra/types';

/**
 * A stored frequency as the rules above know it. The database also has CUSTOM (every so many days,
 * weeks or months), which no request accepts yet, so no schedule has it.
 */
export function ruleFrequency(frequency: ReportFrequency): ScheduleFrequency {
  if (frequency === 'CUSTOM') throw new Error('Custom report schedules are not supported yet');
  return frequency;
}
