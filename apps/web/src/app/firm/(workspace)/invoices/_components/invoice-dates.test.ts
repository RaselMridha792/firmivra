import type { InvoiceListItem } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { dayText, firmMonth, invoiceDay } from './invoice-dates';

// Invoices Review 3 R17: invoice dates, KPIs and chart months follow the firm's calendar, not UTC
// and not the viewer's computer. Synthetic moments a little after midnight UTC.
const issued = (issuedAt: string | null, createdAt = '2026-12-20T15:00:00.000Z') =>
  ({ issuedAt, createdAt }) as InvoiceListItem;

describe('invoice dates on the firm calendar (Invoices R17)', () => {
  it('counts an invoice issued late in the evening on the firm day', () => {
    const lateEvening = issued('2026-12-25T03:30:00.000Z');
    expect(invoiceDay(lateEvening, 'America/New_York')).toBe('2026-12-24');
    expect(invoiceDay(lateEvening, 'Asia/Dhaka')).toBe('2026-12-25');
    expect(invoiceDay(issued(null), 'America/New_York')).toBe('2026-12-20');
  });

  it('puts a payment on the last evening of a month in that month', () => {
    expect(firmMonth('2026-12-01T02:15:00.000Z', 'America/Chicago')).toBe('2026-11');
    expect(firmMonth('2026-12-01T02:15:00.000Z', 'Europe/London')).toBe('2026-12');
  });

  it('shows a moment as its firm day and leaves a calendar date as it is', () => {
    expect(dayText('2026-12-01T02:15:00.000Z', 'America/Chicago')).toBe('11/30/2026');
    expect(dayText('2026-12-01', 'America/Chicago')).toBe('12/01/2026');
    expect(dayText(null, 'America/Chicago')).toBe('—');
  });
});
