import type { InvoiceListItem } from '@firmivra/types';
import { zonedDayKey } from '../../../../../lib/firm-zone';

// Invoices Review 3 R17: the dates of the Invoices module on the firm's calendar (its time zone,
// from `useFirmZone`), not in UTC and not on the viewer's computer. Plain functions, so the unit
// test can reach them; the screens import them through inv-shared.

/**
 * "09/15/2026" from a calendar date or an instant. Invoices R17: an instant is shown on the firm's
 * calendar (`zone`, from `useFirmZone`), not the viewer's computer.
 */
export const dayText = (value: string | null | undefined, zone?: string) => {
  if (!value) return '—';
  const day = value.length === 10 ? value : zonedDayKey(value, zone);
  return new Intl.DateTimeFormat('en-US', {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
  }).format(new Date(`${day}T12:00:00`));
};

/**
 * The day an invoice counts from: when it was issued, else when it was made, on the firm's
 * calendar (Invoices R17: an invoice issued late in the evening counts on the firm's day).
 */
export const invoiceDay = (i: InvoiceListItem, zone: string | undefined) =>
  zonedDayKey(i.issuedAt ?? i.createdAt, zone);

/** Invoices R17: the month (YYYY-MM) of an instant on the firm's calendar, for KPIs and charts. */
export const firmMonth = (iso: string, zone: string | undefined) =>
  zonedDayKey(iso, zone).slice(0, 7);
