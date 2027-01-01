'use client';

import { DUE_SOON_DAYS, type InvoiceListItem } from '@firmivra/types';
import { Badge, type BadgeTone } from '@firmivra/ui';
import { Clock, type Icon, PaperPlaneTilt, Prohibit } from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { zonedDayKey } from '../../../../../lib/firm-zone';
import { useApiQuery } from '../../../../../lib/query';
import { partlyPaidToo } from './partly-paid';

export { dayText, firmMonth, invoiceDay } from './invoice-dates';

/** Every query of the Invoices module starts here, as on the client record's Invoices tab. */
export const INV_KEY = ['invoices'] as const;
/**
 * Invoices Review 3 R19: where the invoice list's address (tab, filters, search, page) and scroll are
 * kept for an invoice's Back to Invoices & Payments (lib/list-return.ts).
 */
export const INVOICE_LIST_KEY = 'fv-invoices-list';

/** At most this many pages of 100 are read for the KPIs, charts and the table. */
const MAX_PAGES = 20;

/**
 * Every invoice of the firm (Staff: their clients'), read page by page: the KPIs, the charts and
 * the table all come from it, so they never disagree. `capped`: there were more than we read.
 */
export function useAllInvoices() {
  return useApiQuery([...INV_KEY, 'all'], async () => {
    const items: InvoiceListItem[] = [];
    let cursor: string | undefined;
    let paymentsEnabled = false;
    // IP-F06: the firm's calendar date, which every date rule on these screens counts from.
    let today = '';
    for (let page = 0; page < MAX_PAGES; page += 1) {
      // IP-F10: archived ones too: the cards count all the money; the table leaves them to its
      // Archived tab.
      const res = await api.invoices.list({ limit: 100, cursor, archived: 'include' });
      items.push(...res.items);
      paymentsEnabled = res.paymentsEnabled;
      today = res.today;
      if (!res.nextCursor) return { items, paymentsEnabled, today, capped: false };
      cursor = res.nextCursor;
    }
    return { items, paymentsEnabled, today, capped: true };
  });
}

/** What the table, tabs and the status chart show: the stored status, split as the firm reads it. */
export type InvoiceView =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'OPEN'
  | 'SENT'
  | 'PARTIALLY_PAID'
  | 'DUE_SOON'
  | 'DUE_TOMORROW'
  | 'DUE_TODAY'
  | 'OVERDUE'
  | 'PAID'
  | 'CANCELED';

export const VIEW_LABEL: Record<InvoiceView, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  // IP-F07: open but its email has not gone to the client (yet).
  OPEN: 'Not Sent',
  SENT: 'Sent',
  PARTIALLY_PAID: 'Partially Paid',
  DUE_SOON: 'Due Soon',
  DUE_TOMORROW: 'Due Tomorrow',
  DUE_TODAY: 'Due Today',
  OVERDUE: 'Overdue',
  PAID: 'Paid',
  CANCELED: 'Canceled',
};
export const VIEW_ORDER: InvoiceView[] = [
  'DRAFT',
  'SCHEDULED',
  'OPEN',
  'SENT',
  'PARTIALLY_PAID',
  'PAID',
  'DUE_SOON',
  'DUE_TOMORROW',
  'DUE_TODAY',
  'OVERDUE',
  'CANCELED',
];
/**
 * Invoices Review 2 I-N07: each pair she found alike reads apart by colour, and by icon too:
 * Overdue (red) and Canceled (solid navy, crossed out); Due Today (amber) and Partially Paid
 * (purple); Scheduled (teal, clock) and Sent (blue, paper plane). Draft (grey) and Canceled stay
 * apart (I-C11). Draft and Not Sent may share, as she accepted.
 */
const VIEW_TONE: Record<InvoiceView, BadgeTone> = {
  DRAFT: 'neutral',
  SCHEDULED: 'teal',
  OPEN: 'neutral',
  SENT: 'info',
  PARTIALLY_PAID: 'purple',
  DUE_SOON: 'warning',
  DUE_TOMORROW: 'warning',
  DUE_TODAY: 'warning',
  OVERDUE: 'danger',
  PAID: 'success',
  CANCELED: 'navy',
};
const VIEW_ICON: Partial<Record<InvoiceView, Icon>> = {
  SCHEDULED: Clock,
  SENT: PaperPlaneTilt,
  CANCELED: Prohibit,
};
/** The donut's colour for each view (the design: green paid, red overdue, amber due soon). */
export const VIEW_CHART: Record<
  InvoiceView,
  'green' | 'blue' | 'yellow' | 'grey' | 'red' | 'purple' | 'navy'
> = {
  PAID: 'green',
  PARTIALLY_PAID: 'purple',
  OVERDUE: 'red',
  DUE_SOON: 'yellow',
  // The kit has seven chart colours: the legend tells these apart from Due Soon and Overdue.
  DUE_TOMORROW: 'yellow',
  DUE_TODAY: 'red',
  SENT: 'blue',
  OPEN: 'grey',
  SCHEDULED: 'navy',
  DRAFT: 'grey',
  CANCELED: 'grey',
};

/** Money received so far: the whole total once paid, the total less the balance while open. */
export const paidCents = (i: InvoiceListItem) =>
  i.status === 'PAID'
    ? i.totalCents
    : i.status === 'OPEN'
      ? Math.max(0, i.totalCents - i.balanceDueCents)
      : 0;

/**
 * Invoices Review 2 I-N06: Edit is offered on a draft, a scheduled invoice, and a sent one with
 * nothing paid (no payment, check or refund on it); the API decides the rest.
 */
export const canEditInvoice = (i: InvoiceListItem) =>
  i.status === 'DRAFT' || i.status === 'SCHEDULED' || (i.status === 'OPEN' && paidCents(i) === 0);

/**
 * IP-F06: the firm's due rules (`dueState`, on the firm's calendar) first when the day is near:
 * Overdue, Due Today, Due Tomorrow; then Partially Paid, Due Soon (7 to 2 days), else Sent.
 */
export function viewOf(i: InvoiceListItem): InvoiceView {
  if (i.status !== 'OPEN') return i.status;
  if (i.dueState === 'OVERDUE' || i.dueState === 'DUE_TODAY' || i.dueState === 'DUE_TOMORROW')
    return i.dueState;
  if (paidCents(i) > 0) return 'PARTIALLY_PAID';
  if (i.dueState === 'DUE_SOON') return 'DUE_SOON';
  // IP-F07: Sent only once it was actually dispatched; until then it is open, not sent.
  return i.sentAt ? 'SENT' : 'OPEN';
}

/**
 * Whether a tab or the status filter takes this invoice. Sent (IP-F07) is its own tag: every
 * invoice that was dispatched, paid or overdue too; the others are the invoice's view.
 */
export const inView = (i: InvoiceListItem, v: InvoiceView): boolean =>
  v === 'SENT' ? i.sentAt !== null : viewOf(i) === v;

export function ViewPill({ invoice }: { invoice: InvoiceListItem }) {
  const v = viewOf(invoice);
  // IP-F07: the Sent tag beside the due or payment tag (Paid stands alone).
  const sentToo = invoice.sentAt !== null && v !== 'SENT' && v !== 'PAID';
  // Clients Review 3 R08: an overdue (or due today or tomorrow) invoice with a payment on it
  // shows its payment progress too, not only the due state.
  const paid = paidCents(invoice);
  const partToo = partlyPaidToo(invoice);
  return (
    <span className="inline-flex flex-wrap items-center gap-1 whitespace-nowrap">
      <Badge tone={VIEW_TONE[v]} {...(VIEW_ICON[v] ? { icon: VIEW_ICON[v] } : {})}>
        {VIEW_LABEL[v]}
      </Badge>
      {partToo ? (
        <span
          title={`Paid ${money(paid, invoice.currency)} of ${money(invoice.totalCents, invoice.currency)}`}
        >
          <Badge
            tone={VIEW_TONE.PARTIALLY_PAID}
            {...(VIEW_ICON.PARTIALLY_PAID ? { icon: VIEW_ICON.PARTIALLY_PAID } : {})}
          >
            {VIEW_LABEL.PARTIALLY_PAID}
          </Badge>
          <span className="sr-only">
            : paid {money(paid, invoice.currency)} of {money(invoice.totalCents, invoice.currency)}
          </span>
        </span>
      ) : null}
      {sentToo ? (
        <Badge tone="info" icon={PaperPlaneTilt}>
          Sent
        </Badge>
      ) : null}
    </span>
  );
}

export const money = (cents: number, currency = 'usd') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
export const moneyWhole = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'usd',
    maximumFractionDigits: 0,
  }).format(cents / 100);

/**
 * Today on the firm's calendar, YYYY-MM-DD: the date rules and date defaults of these screens count
 * from it, whatever the viewer's computer is set to (a member in Dhaka sees a New York firm's day).
 * From the firm's time zone (the shared `availability` query the header clock reads); undefined
 * until it is known, so a screen never shows the computer's day first. If the zone can't be read,
 * the computer's day.
 */
export function useFirmToday(): string | undefined {
  const availability = useApiQuery(['availability'], () => api.availability.get());
  const [now] = useState(() => new Date().toISOString());
  const zone = availability.data?.timezone;
  if (zone) return zonedDayKey(now, zone);
  return availability.isError ? zonedDayKey(now, undefined) : undefined;
}

/** "125.50" or "$1,250" typed in a money field, as cents; NaN when it is not an amount. */
export const toCents = (input: string) => {
  const value = input.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return NaN;
  const [whole = '0', fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
};

export { DUE_SOON_DAYS };

export const OFFLINE_METHOD: Record<string, string> = {
  CHECK: 'Check',
  CASH: 'Cash',
  ACH: 'ACH Bank Transfer',
  CARD: 'Card (terminal)',
  OTHER: 'Other',
};

export const primary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-5 text-sm font-semibold text-on-action hover:opacity-90 disabled:opacity-50';
export const outlined =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-semibold text-heading hover:bg-canvas disabled:opacity-50';
export const quiet = 'rounded-lg bg-canvas p-4 text-center text-sm text-muted';
export const card = 'min-w-0 rounded-xl bg-surface p-4 shadow-md';
export const linkBtn =
  'inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-link';
