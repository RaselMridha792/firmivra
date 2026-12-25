import { describe, expect, it } from 'vitest';
import { employmentRows } from './my-employment';

// Staff Review 3 R03: My Profile's Employment & Workload, read-only, in Edit Staff's words.
describe('my employment rows', () => {
  const full = {
    departments: ['Bookkeeping (fake)', 'Tax (fake)'],
    employmentType: 'FULL_TIME' as const,
    workStartDate: '2024-03-15',
    office: 'Atlanta Office (fake)',
    supervisor: 'Fake Manager',
    workSchedule: 'Mon-Thu',
    timeZone: 'America/New_York',
    primaryTeam: 'Individual Tax (fake)',
    backupTeam: null,
    maxWorkload: 50,
    workloadLimitEnabled: true,
    acceptsNewClients: false,
  };

  it('names every field, with the limit in clients and the day as written', () => {
    expect(Object.fromEntries(employmentRows(full))).toEqual({
      'Department(s)': 'Bookkeeping (fake), Tax (fake)',
      'Employment type': 'Full-Time',
      'Start date': 'Mar 15, 2024',
      'Work location': 'Atlanta Office (fake)',
      'Supervisor / Manager': 'Fake Manager',
      'Work schedule': 'Mon-Thu',
      'Time zone': '(GMT-05:00) Eastern Time (US & Canada)',
      'Primary team': 'Individual Tax (fake)',
      'Backup team': 'No team',
      'Maximum active clients': '50 clients',
      'Workload limit': 'On (warns, never blocks)',
      'New client assignments': 'Not receiving',
    });
  });

  it('says what is not set instead of leaving a gap, and never shows pay', () => {
    const rows = employmentRows({
      departments: [],
      employmentType: null,
      workStartDate: null,
      office: null,
      supervisor: null,
      workSchedule: null,
      timeZone: 'Europe/Paris',
      primaryTeam: null,
      backupTeam: null,
      maxWorkload: null,
      workloadLimitEnabled: false,
      acceptsNewClients: true,
    });
    const byLabel = Object.fromEntries(rows);
    expect(byLabel['Department(s)']).toBe('No department');
    expect(byLabel['Employment type']).toBe('—');
    expect(byLabel['Time zone']).toBe('Europe/Paris');
    expect(byLabel['Maximum active clients']).toBe('No limit set');
    expect(byLabel['Workload limit']).toBe('Off');
    expect(byLabel['New client assignments']).toBe('Receiving new clients');
    expect(rows.map(([label]) => label).join(' ')).not.toMatch(/pay|salary|rate/i);
  });
});
