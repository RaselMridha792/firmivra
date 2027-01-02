import type { EsignReport, EsignReportTotals } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { csvCell, REPORT_CSV_HEADERS, reportCsv } from './report-csv';

const zero: EsignReportTotals = {
  sent: 0,
  completed: 0,
  outstanding: 0,
  declined: 0,
  expired: 0,
  voided: 0,
  completionRate: null,
  averageCompletionHours: null,
  pendingSigners: 0,
  deliveryFailures: 0,
  expiringSoon: 0,
};
const a = {
  ...zero,
  sent: 3,
  completed: 2,
  completionRate: 2 / 3,
  averageCompletionHours: 5.5,
  pendingSigners: 1,
  expiringSoon: 1,
  voided: 1,
};
const b = { ...zero, sent: 2, declined: 1, deliveryFailures: 1, completionRate: 0, outstanding: 1 };
const report: EsignReport = {
  from: '2026-10-01',
  to: '2026-10-31',
  totals: {
    ...zero,
    sent: 5,
    completed: 2,
    completionRate: 0.4,
    averageCompletionHours: 5.5,
    pendingSigners: 1,
    expiringSoon: 1,
    voided: 1,
    declined: 1,
    deliveryFailures: 1,
    outstanding: 1,
  },
  bySender: [
    { ...a, sender: { userId: '0199b6a0-0000-7000-8000-00000000000a', name: 'Avery Sample' } },
    { ...b, sender: { userId: '0199b6a0-0000-7000-8000-00000000000b', name: '=HYPERLINK("x")' } },
  ],
};

describe('FS-N14 signing report CSV', () => {
  it('has the filters, every column, a row per sender and a totals row that adds up', () => {
    const lines = reportCsv(report, { status: 'Sent', sender: 'Avery Sample' }).split('\n');
    expect(lines.slice(0, 3)).toEqual([
      'Sent between,2026-10-01 and 2026-10-31',
      'Status,Sent',
      'Sender,Avery Sample',
    ]);
    expect(lines[4]).toBe(REPORT_CSV_HEADERS.join(','));
    expect(lines[5]).toBe('Avery Sample,3,2,67%,5.5,0,1,1,0,0,0,1');
    expect(lines.at(-1)).toBe('All senders,5,2,40%,5.5,1,1,1,1,1,0,1');
    // Each number column of the totals row is the sum of the sender rows.
    const cells = (l: string) => l.split(',').slice(1);
    const sum = (i: number) =>
      Number(cells(lines[5]!)[i]) + Number(cells(lines[6]!.replace(/^".*?",/, 'x,'))[i]);
    for (const i of [0, 1, 4, 5, 6, 7, 8, 9, 10])
      expect(Number(cells(lines.at(-1)!)[i])).toBe(sum(i));
  });

  it('keeps a formula-looking name as text and quotes commas and quotes', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('Doe, Sam')).toBe('"Doe, Sam"');
    expect(csvCell('Plain')).toBe('Plain');
    expect(csvCell(null)).toBe('');
    expect(reportCsv(report)).toContain('Status,Any\nSender,Everyone');
  });
});
