import { describe, expect, it } from 'vitest';
import { MAX_ROWS, TEMPLATE, parseCsv, rosterRows } from './roster-csv';

describe('parseCsv', () => {
  it('reads quoted cells, doubled quotes, commas and line breaks inside quotes', () => {
    const rows = parseCsv('Name,Note\r\n"Lee, Sam","said ""hi""\non two lines"\n\nAna,ok\n');
    expect(rows).toEqual([
      ['Name', 'Note'],
      ['Lee, Sam', 'said "hi"\non two lines'],
      ['Ana', 'ok'],
    ]);
  });

  it('drops a byte order mark and blank rows', () => {
    expect(parseCsv('﻿Name,Type\n,\nAna,Full-time')).toEqual([
      ['Name', 'Type'],
      ['Ana', 'Full-time'],
    ]);
  });
});

describe('rosterRows', () => {
  it('turns the template into three Onboarding Pending workers', () => {
    const { rows, error } = rosterRows(parseCsv(TEMPLATE));
    expect(error).toBeUndefined();
    expect(rows.map((r) => r.problem)).toEqual([undefined, undefined, undefined]);
    expect(rows[0]!.body).toEqual({
      displayName: 'Jamie Example',
      workerType: 'FULL_TIME',
      status: 'PENDING_SETUP',
      payType: 'SALARY',
      rateCents: 5_200_000,
      department: 'Operations',
      jobTitle: 'Office Manager',
      startedOn: '2026-01-05',
      changeNote: 'Imported from a roster file',
    });
    expect(rows[1]!.body).toMatchObject({
      workerType: 'PART_TIME',
      payType: 'HOURLY',
      rateCents: 1850,
    });
    expect(rows[2]!.body).toMatchObject({ workerType: 'CONTRACTOR', jobTitle: 'Consultant' });
    expect(rows[2]!.body).not.toHaveProperty('startedOn');
  });

  it('accepts other header names, a quoted dollar rate and US dates', () => {
    const { rows } = rosterRows(
      parseCsv(
        'Employee Name,Employment Type,Pay Type,Pay Rate,Hire Date\nBo,PT,hourly,"$1,250.00",1/2/2026',
      ),
    );
    expect(rows[0]!.body).toMatchObject({
      displayName: 'Bo',
      workerType: 'PART_TIME',
      payType: 'HOURLY',
      rateCents: 125_000,
      startedOn: '2026-01-02',
    });
  });

  it('gives a reason per row instead of guessing', () => {
    const { rows } = rosterRows(
      parseCsv(
        [
          'Name,Type,Pay type,Rate,Start date',
          ',Full-time,,,',
          'A,Intern,,,',
          'B,Full-time,Weekly,,',
          'C,Full-time,,20,',
          'D,Full-time,Hourly,abc,',
          'E,Full-time,,,next week',
        ].join('\n'),
      ),
    );
    expect(rows.map((r) => r.problem)).toEqual([
      'Add the worker’s name.',
      'Type must be Full-time, Part-time or Contractor.',
      'Pay type must be Hourly, Salary or Commission.',
      'Add a pay type for the rate.',
      'The rate is not a number.',
      'Write the start date as YYYY-MM-DD or MM/DD/YYYY.',
    ]);
    expect(rows.every((r) => r.body === undefined)).toBe(true);
  });

  it('refuses a file without Name and Type columns, or with too many rows', () => {
    expect(rosterRows(parseCsv('Worker\nAna')).error).toMatch(/Name and Type/);
    expect(rosterRows(parseCsv('Name,Type')).error).toMatch(/no worker rows/);
    const many = ['Name,Type', ...Array.from({ length: MAX_ROWS + 1 }, (_, i) => `W${i},FT`)];
    expect(rosterRows(parseCsv(many.join('\n'))).error).toMatch(/up to 200/);
  });
});
