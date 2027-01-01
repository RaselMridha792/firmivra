import type { StaffMyEmployment } from '@firmivra/types';
import { longDate } from '../../team/[id]/_components/staff-parts';
import { EMPLOYMENT_TYPES, TIME_ZONES } from '../../team/new/_components/wizard-parts';

/** The Employment & Workload rows, in the words Edit Staff uses for the same fields. */
export function employmentRows(e: StaffMyEmployment): [string, string][] {
  const zone = TIME_ZONES.find(([value]) => value === e.timeZone)?.[1] ?? e.timeZone;
  return [
    ['Department(s)', e.departments.join(', ') || 'No department'],
    ['Employment type', e.employmentType ? EMPLOYMENT_TYPES[e.employmentType] : '—'],
    ['Start date', e.workStartDate ? longDate(`${e.workStartDate}T12:00:00`) : '—'],
    ['Work location', e.office ?? '—'],
    ['Supervisor / Manager', e.supervisor ?? '—'],
    ['Work schedule', e.workSchedule ?? '—'],
    ['Time zone', zone ?? '—'],
    ['Primary team', e.primaryTeam ?? 'No team'],
    ['Backup team', e.backupTeam ?? 'No team'],
    ['Maximum active clients', e.maxWorkload == null ? 'No limit set' : `${e.maxWorkload} clients`],
    // Staff Review 3 R06: the switch, apart from receiving new clients.
    ['Workload limit', e.workloadLimitEnabled ? 'On (warns, never blocks)' : 'Off'],
    ['New client assignments', e.acceptsNewClients ? 'Receiving new clients' : 'Not receiving'],
  ];
}
