import type { EsignReport, EsignReportTotals } from '@firmivra/types';

/**
 * FS-N14 / FS-C03: the signing report as CSV. One row per sender and an "All senders" row with
 * the totals, so the export adds up to the filtered report on screen; the filters it was made
 * with come first. A cell that a spreadsheet would read as a formula is kept as text.
 */
export const REPORT_CSV_HEADERS = [
  'Sent by',
  'Sent',
  'Completed',
  'Completion rate',
  'Average hours',
  'Outstanding',
  'Pending signers',
  'Expiring soon',
  'Delivery failures',
  'Declined',
  'Expired',
  'Voided',
] as const;

/** Quotes a cell when needed, and keeps a leading =, +, - or @ from running as a formula. */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(text) || text !== value ? `"${text.replace(/"/g, '""')}"` : text;
}

const rate = (r: number | null) => (r === null ? null : `${Math.round(r * 100)}%`);

function row(name: string, t: EsignReportTotals): string {
  return [
    name,
    t.sent,
    t.completed,
    rate(t.completionRate),
    t.averageCompletionHours,
    t.outstanding,
    t.pendingSigners,
    t.expiringSoon,
    t.deliveryFailures,
    t.declined,
    t.expired,
    t.voided,
  ]
    .map(csvCell)
    .join(',');
}

export function reportCsv(
  data: EsignReport,
  filters: { status?: string; sender?: string } = {},
): string {
  const lines = [
    `${csvCell('Sent between')},${csvCell(`${data.from} and ${data.to}`)}`,
    `${csvCell('Status')},${csvCell(filters.status || 'Any')}`,
    `${csvCell('Sender')},${csvCell(filters.sender || 'Everyone')}`,
    '',
    REPORT_CSV_HEADERS.map(csvCell).join(','),
    ...data.bySender.map((r) => row(r.sender.name, r)),
    row('All senders', data.totals),
  ];
  return lines.join('\n');
}
