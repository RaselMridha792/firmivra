'use client';
import {
  type InvoiceListItem,
  INVOICE_ERRORS,
  PAYMENT_METHOD_LABELS,
  type PaymentRow,
  type RecurringInvoiceRow,
} from '@firmivra/types';
import { Badge, Button, Input, Select, Table, type Column } from '@firmivra/ui';
import { type Icon, LinkSimple, ListBullets, Receipt, Scroll } from '@phosphor-icons/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BackToDashboard } from '../../../../../components/back-to-dashboard';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmZone } from '../../../../../lib/firm-zone';
import { pageOf, writeListQuery } from '../../../../../lib/list-query';
import { useApiQuery } from '../../../../../lib/query';
import {
  card,
  dayText,
  INV_KEY,
  invoiceDay,
  money,
  outlined,
  quiet,
  useAllInvoices,
  useFirmToday,
  ViewPill,
} from './inv-shared';

// IP-F17 (Octavia, Oct 27): the routes Invoices & Payments lacked: View All Payments, Client
// Statement, Recurring Invoices and the Payment Link Generator. Each reads what the firm has;
// nothing here sends, charges or schedules anything.

export function SubHeader({
  icon: Glyph,
  title,
  subtitle,
  children,
}: {
  icon: Icon;
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <>
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm text-link">
        <Link href="/invoices">Invoices &amp; Payments</Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">{title}</span>
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <Glyph weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1
              data-testid="page-title"
              className="font-display text-3xl font-bold text-heading sm:text-4xl"
            >
              {title}
            </h1>
            <p className="text-base text-link">{subtitle}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {children}
          <Link href="/invoices" className={outlined}>
            Back to Invoices
          </Link>
        </div>
      </header>
    </>
  );
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---------- View All Payments ----------

const STATUS_TONE = { RECEIVED: 'success', REFUNDED: 'warning', VOIDED: 'neutral' } as const;
const STATUS_LABEL = { RECEIVED: 'Received', REFUNDED: 'Refunded', VOIDED: 'Voided' } as const;

/** /invoices/payments: every payment of every invoice in the range, Stripe's and recorded ones. */
/**
 * View All Payments (IP-F17). Opened from the dashboard (Dashboard Review 2, C2 and C4): a
 * revenue bar's days, or one service's payments (`'NONE'`: invoices of no engagement, its Other),
 * with Back to Dashboard.
 */
export function AllPaymentsScreen({
  initial = {},
  fromDashboard = false,
}: {
  initial?: { from?: string; to?: string; serviceId?: string };
  fromDashboard?: boolean;
} = {}) {
  // The days not chosen (null) are this year to today, on the firm's calendar: never the computer's
  // day, which is ahead of a New York firm's in Dhaka. The list waits until the firm's day is known.
  const firmToday = useFirmToday();
  const [chosenFrom, setChosenFrom] = useState<string | null>(initial.from ?? null);
  const [chosenTo, setChosenTo] = useState<string | null>(initial.to ?? null);
  const from = chosenFrom ?? (firmToday ? `${firmToday.slice(0, 4)}-01-01` : '');
  const to = chosenTo ?? firmToday ?? '';
  const ready = (chosenFrom !== null && chosenTo !== null) || firmToday !== undefined;
  const [serviceId, setServiceId] = useState(initial.serviceId ?? '');
  // Invoices Review 3 R19: the days chosen, service, search and page are kept in the address (the
  // page reads start, end and service), so Back from an invoice opens this list as it was left.
  const params = useSearchParams();
  const [search, setSearch] = useState(() => params.get('q') ?? '');
  const [page, setPage] = useState(() => pageOf(params.get('page') ?? ''));
  useEffect(() => {
    writeListQuery(
      {
        start: chosenFrom ?? '',
        end: chosenTo ?? '',
        service: serviceId,
        q: search.trim(),
        page: page > 1 ? String(page) : '',
      },
      {},
    );
  }, [chosenFrom, chosenTo, serviceId, search, page]);
  const bad = from && to && from > to;
  const q = useApiQuery([...INV_KEY, 'payments', ready, from, to, serviceId, search, page], () =>
    bad || !ready
      ? Promise.resolve(null)
      : api.invoices.payments({
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
          ...(serviceId ? { serviceId } : {}),
          ...(search.trim() ? { search: search.trim() } : {}),
          page,
          pageSize: 25,
        }),
  );
  const data = q.data;
  const columns: Column<PaymentRow>[] = [
    { id: 'on', label: 'Date', cell: (r) => dayText(r.receivedOn) },
    {
      id: 'invoice',
      label: 'Invoice',
      cell: (r) => (
        <Link href={`/invoices/${r.invoice.id}`} className="font-medium text-link hover:underline">
          {r.invoice.number}
        </Link>
      ),
    },
    { id: 'client', label: 'Client', cell: (r) => r.client.displayName },
    { id: 'method', label: 'Method', cell: (r) => PAYMENT_METHOD_LABELS[r.method] },
    {
      id: 'source',
      label: 'Source',
      cell: (r) => (r.source === 'STRIPE' ? 'Online (Stripe)' : 'Recorded'),
    },
    {
      id: 'amount',
      label: 'Amount',
      className: 'text-right',
      cell: (r) => money(r.amountCents),
    },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>,
    },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="all-payments">
      {fromDashboard ? <BackToDashboard /> : null}
      <SubHeader
        icon={ListBullets}
        title="All Payments"
        subtitle="Every payment received on your invoices, online and recorded, and each refund on the day it was confirmed."
      >
        <Link href="/invoices/record-payment" className={outlined}>
          <Receipt aria-hidden weight="fill" className="size-5" /> Record Payment
        </Link>
      </SubHeader>
      <section className={`${card} flex flex-col gap-3`} aria-label="Payments">
        {serviceId ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="service-filter">
            <span className="text-muted">
              {serviceId === 'NONE'
                ? 'Payments on invoices of no service, as Service Breakdown counts them as Other'
                : "One service's payments, as the dashboard's Service Breakdown counts them"}
            </span>
            <Button
              variant="ghost"
              aria-label="Show every service's payments"
              onClick={() => {
                setServiceId('');
                setPage(1);
              }}
            >
              Show all
            </Button>
          </div>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            label="From"
            type="date"
            value={from}
            onChange={(e) => {
              setChosenFrom(e.target.value);
              setPage(1);
            }}
          />
          <Input
            label="To"
            type="date"
            value={to}
            error={bad ? 'The start date is after the end date.' : undefined}
            onChange={(e) => {
              setChosenTo(e.target.value);
              setPage(1);
            }}
          />
          <Input
            label="Search"
            placeholder="Invoice number or client"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <div className="flex flex-col justify-end text-sm text-muted" data-testid="received">
            Received in the range, less refunds
            <span className="font-display text-2xl font-bold text-heading">
              {data ? money(data.receivedCents) : '—'}
            </span>
          </div>
        </div>
        <Table
          rows={data?.items ?? []}
          columns={columns}
          rowKey={(r) => `${r.source}-${r.id}`}
          caption="Payments"
          dense
          noun="payments"
          pageSize={25}
          loading={q.isPending || !ready}
          keepHeaderWhenEmpty
          emptyTitle={q.isError ? 'Payments are not available' : 'No payments in this range'}
          emptyText={
            q.isError
              ? errorMessage(q.error, INVOICE_ERRORS)
              : 'Payments appear here once they are recorded or paid online.'
          }
          server={{
            page: data?.page ?? 1,
            total: data?.total ?? 0,
            hasNext: (data?.page ?? 1) * 25 < (data?.total ?? 0),
            hasPrevious: (data?.page ?? 1) > 1,
            onNext: () => setPage(page + 1),
            onPrevious: () => setPage(Math.max(1, page - 1)),
            onPage: (n: number) => setPage(n),
            onSort: () => undefined,
          }}
        />
      </section>
    </div>
  );
}

// ---------- Client Statement ----------

/** /invoices/statement: one client's invoices in a range, what was paid and what is still due. */
export function ClientStatementScreen() {
  const zone = useFirmZone();
  const { firm } = useFirm();
  const all = useAllInvoices();
  const items = all.data?.items ?? [];
  // The firm's calendar day: the list's, else the firm's zone; never the computer's day first.
  const firmToday = useFirmToday();
  const today = all.data?.today ?? firmToday ?? '';
  // Invoices Review 3 R19: the client and the days chosen are kept in the address, so Back from an
  // invoice opens the statement as it was left. Days not chosen (null) are this year to the firm's
  // today.
  const params = useSearchParams();
  const said = (k: string) => {
    const v = params.get(k) ?? '';
    return DAY.test(v) ? v : '';
  };
  const [clientId, setClientId] = useState(() => params.get('client') ?? '');
  const [chosenFrom, setChosenFrom] = useState<string | null>(() => said('from') || null);
  const [chosenTo, setChosenTo] = useState<string | null>(() => said('to') || null);
  const from = chosenFrom ?? (today ? `${today.slice(0, 4)}-01-01` : '');
  const to = chosenTo ?? today;
  useEffect(() => {
    writeListQuery({ client: clientId, from: chosenFrom ?? '', to: chosenTo ?? '' }, {});
  }, [clientId, chosenFrom, chosenTo]);
  const clients = [...new Map(items.map((i) => [i.client.id, i.client.displayName])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([value, label]) => ({ value, label }));
  const clientName = clients.find((c) => c.value === clientId)?.label ?? '';
  const day = (i: InvoiceListItem) => invoiceDay(i, zone);
  // Invoices Review 3 R18: a statement shows what the client was sent. Drafts and invoices still
  // waiting for their Send On day (Scheduled) are not billed yet.
  const rows = items.filter(
    (i) =>
      i.client.id === clientId &&
      i.status !== 'DRAFT' &&
      i.status !== 'SCHEDULED' &&
      day(i) >= from &&
      day(i) <= to,
  );
  const billed = rows.filter((i) => i.status !== 'CANCELED');
  const sum = (f: (i: InvoiceListItem) => number) => billed.reduce((n, i) => n + f(i), 0);
  const columns: Column<InvoiceListItem>[] = [
    {
      id: 'number',
      label: 'Invoice',
      cell: (i) => (
        <Link href={`/invoices/${i.id}`} className="font-medium text-link hover:underline">
          {i.number}
        </Link>
      ),
    },
    { id: 'issued', label: 'Issued', cell: (i) => dayText(i.issuedAt ?? i.scheduledFor, zone) },
    { id: 'due', label: 'Due', cell: (i) => dayText(i.dueOn) },
    { id: 'total', label: 'Total', className: 'text-right', cell: (i) => money(i.totalCents) },
    {
      id: 'paid',
      label: 'Paid',
      className: 'text-right',
      cell: (i) =>
        money(i.status === 'PAID' ? i.totalCents : Math.max(0, i.totalCents - i.balanceDueCents)),
    },
    {
      id: 'balance',
      label: 'Balance',
      className: 'text-right',
      cell: (i) => money(i.status === 'CANCELED' ? 0 : i.balanceDueCents),
    },
    { id: 'status', label: 'Status', cell: (i) => <ViewPill invoice={i} /> },
  ];
  const totals = (testId?: string) => (
    <dl className="grid gap-3 sm:grid-cols-3" data-testid={testId}>
      {(
        [
          ['Billed', sum((i) => i.totalCents)],
          ['Paid', sum((i) => Math.max(0, i.totalCents - i.balanceDueCents))],
          ['Balance due', sum((i) => i.balanceDueCents)],
        ] as const
      ).map(([label, cents]) => (
        <div key={label} className="rounded-lg bg-canvas p-3">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="font-display text-2xl font-bold text-heading">{money(cents)}</dd>
        </div>
      ))}
    </dl>
  );
  const table = (
    <Table
      rows={rows}
      columns={columns}
      rowKey={(i) => i.id}
      caption="Statement invoices"
      dense
      noun="invoices"
      // R18: every invoice of the statement on one page, so Print shows them all.
      showPagination={false}
      loading={all.isPending}
      keepHeaderWhenEmpty
      emptyTitle="No invoices in this range"
      emptyText="Change the dates, or choose another client."
    />
  );
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="client-statement">
      <SubHeader
        icon={Scroll}
        title="Client Statement"
        subtitle="One client's invoices, what they paid and what is still due."
      >
        <Button variant="secondary" disabled={!clientId} onClick={() => window.print()}>
          Print
        </Button>
      </SubHeader>
      {all.data?.capped ? (
        <p className="text-sm text-muted">
          Only the newest {items.length} invoices are counted here; older ones are not in this
          statement.
        </p>
      ) : null}
      <section className={`${card} flex flex-col gap-3`} aria-label="Statement">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            label="Client"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            options={[{ value: '', label: 'Choose a client' }, ...clients]}
          />
          <Input
            label="From"
            type="date"
            value={from}
            onChange={(e) => setChosenFrom(e.target.value)}
          />
          <Input label="To" type="date" value={to} onChange={(e) => setChosenTo(e.target.value)} />
        </div>
        {!clientId ? (
          <p className={quiet}>Choose a client to see their statement.</p>
        ) : (
          <>
            {totals('statement-totals')}
            {table}
          </>
        )}
      </section>
      {clientId ? (
        <StatementPrint>
          {/* R18: the printed statement names the firm, the client and the days it covers. */}
          <header
            className="flex flex-col gap-1 border-b border-border pb-3"
            data-testid="statement-print-header"
          >
            <p className="text-sm text-muted">{firm?.name}</p>
            <h1 className="font-display text-2xl font-bold text-heading">
              Statement for {clientName}
            </h1>
            <p className="text-sm text-text">
              {dayText(from)} – {dayText(to)} · Printed {dayText(today)}
            </p>
          </header>
          {totals()}
          {table}
        </StatementPrint>
      ) : null}
    </div>
  );
}

const noStore = () => () => {};
/**
 * Invoices Review 3 R18: the statement as printed, a copy beside the app under <body> that only
 * print shows, so the sidebar, the header and the filters are left out (as Reports print).
 */
function StatementPrint({ children }: { children: ReactNode }) {
  const browser = useSyncExternalStore(
    noStore,
    () => true,
    () => false,
  );
  if (!browser) return null;
  return createPortal(
    <div data-print-statement className="hidden flex-col gap-4 bg-surface p-6 text-text print:flex">
      <style>
        {'@media print { body > *:not([data-print-statement]) { display: none !important; } }'}
      </style>
      {children}
    </div>,
    document.body,
  );
}

// ---------- Recurring Invoices ----------

const FREQUENCY: Record<RecurringInvoiceRow['frequency'], string> = {
  ONE_TIME: 'One time',
  WEEKLY: 'Weekly',
  BIWEEKLY: 'Every two weeks',
  SEMI_MONTHLY: 'Twice a month',
  MONTHLY: 'Monthly',
  QUARTERLY: 'Quarterly',
  SEMIANNUAL: 'Every six months',
  ANNUAL: 'Yearly',
  CUSTOM: 'Custom',
};
const UNIT = { WEEK: 'week', MONTH: 'month', YEAR: 'year' } as const;
/** "Monthly", or a custom schedule's "Every 3 weeks". */
export const frequencyText = (r: RecurringInvoiceRow) =>
  r.interval
    ? r.interval.count === 1
      ? `Every ${UNIT[r.interval.unit]}`
      : `Every ${r.interval.count} ${UNIT[r.interval.unit]}s`
    : FREQUENCY[r.frequency];
export const RECURRING_TONE = {
  ACTIVE: 'success',
  PAUSED: 'warning',
  COMPLETED: 'neutral',
  ENDED: 'neutral',
} as const;
export const RECURRING_LABEL = {
  ACTIVE: 'Active',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
  ENDED: 'Ended',
} as const;

// IP-F18: the list and a schedule's page are in recurring-screens.tsx.

// ---------- Payment Link Generator ----------

/**
 * /invoices/payment-links: the link to an open invoice in the client's portal, where the client
 * signs in and pays it (Pay Now, when online payments are on). The link shows nothing to anyone
 * who is not that client's login.
 */
export function PaymentLinksScreen({ portalBase }: { portalBase: string }) {
  const { firm } = useFirm();
  const all = useAllInvoices();
  const open = (all.data?.items ?? []).filter((i) => i.status === 'OPEN' && i.balanceDueCents > 0);
  const [invoiceId, setInvoiceId] = useState('');
  const [copied, setCopied] = useState(false);
  const chosen = open.find((i) => i.id === invoiceId);
  const link =
    chosen && portalBase && firm
      ? `${portalBase.replace(/\/$/, '')}/${firm.slug}/invoices/${chosen.id}`
      : '';
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="payment-links">
      <SubHeader
        icon={LinkSimple}
        title="Payment Link Generator"
        subtitle="A secure link to an invoice in the client's portal, where they pay it."
      />
      <section className={`${card} flex flex-col gap-3`} aria-label="Payment link">
        {all.data && !all.data.paymentsEnabled ? (
          <p role="status" className="rounded-lg bg-canvas p-3 text-sm text-heading">
            Online payments are not set up yet: the client can see the invoice but cannot pay it
            online until Stripe is connected in{' '}
            <Link href="/settings/payments" className="text-link">
              Settings › Payments
            </Link>
            .
          </p>
        ) : null}
        <Select
          label="Invoice"
          value={invoiceId}
          onChange={(e) => {
            setInvoiceId(e.target.value);
            setCopied(false);
          }}
          options={[
            {
              value: '',
              label: open.length ? 'Choose an open invoice' : 'No open invoices with a balance',
            },
            ...open.map((i) => ({
              value: i.id,
              label: `${i.number} · ${i.client.displayName} · ${money(i.balanceDueCents)}`,
            })),
          ]}
        />
        {chosen ? (
          <div className="flex flex-col gap-2">
            <Input label="Payment link" readOnly value={link} data-testid="payment-link" />
            <p className="text-xs text-muted">
              Only {chosen.client.displayName}&apos;s portal login opens it; anyone else sees the
              sign-in page.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!link}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy Link'}
              </Button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
