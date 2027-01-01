/**
 * Firm Sign dates. Every display goes through one of these helpers so headers, timeline events,
 * reminders and certificates label the same instant with the same zone (FS-D05). `timeZone` comes
 * from the firm's saved zone via `useFirmTimeZone()`; when it is missing, the browser's own zone
 * is still labelled, so a viewer never mistakes a local time for the firm's.
 */
const ZONE = { timeZoneName: 'short' } as const;

/** A date for tables and summaries ("Oct 9, 2026"); a dash when there is none. */
export const shortDate = (iso: string | null, timeZone?: string) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone,
      })
    : '—';

/** A date and time for the timeline ("Oct 9, 2026, 3:15 PM EDT"). */
export const dateTime = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    ...ZONE,
  });

/** FS-006: a stored E.164 phone shown as a readable number, never raw digits. */
export const phone = (value: string | null | undefined) => {
  if (!value) return '—';
  const digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1'))
    return `+1 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  if (digits.length === 10)
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  return value;
};

/** "1 day", "3 days". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
