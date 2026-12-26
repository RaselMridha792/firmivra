'use client';

import {
  CheckoutReturn,
  type ListMyInvoicesQuery,
  MY_INVOICE_SHOWN_STATUS_LABELS,
  MyInvoiceShownStatus,
  MyInvoiceStatus,
  myInvoiceShownStatus,
  type MyInvoice,
  type MyInvoiceList,
  type MyInvoiceView,
  type MyInvoiceSection,
} from '@firmivra/types';
import { type Column, Input, Select, Table } from '@firmivra/ui';
import { Eye, Receipt } from 'lucide-react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useDeferredValue, useEffect, useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { usePortal } from '../../../../layout';
import { useListParams, usePagedRows, useScrollRestore } from '../../../_components/list-state';
import {
  InvoiceStatus,
  MakePaymentButton,
  PayButton,
  PayError,
  day,
  money,
  usePay,
} from './invoice-parts';

/**
 * Client Portal Review 3 R10, Invoices Review 3 R01: each Status choice lists only the rows that
 * show that status (`myInvoiceShownStatus`, the firm's due rule), so an overdue invoice is under
 * Overdue and one due today under Due Today, never under Due Soon.
 */
function shown(rows: MyInvoice[], status: string): MyInvoice[] {
  return status ? rows.filter((i) => myInvoiceShownStatus(i) === status) : rows;
}

/** The API's status that holds a shown status: the due states are all its open invoices. */
const apiStatus = (status: string): MyInvoiceStatus | undefined =>
  MyInvoiceStatus.safeParse(status).success && status !== 'PENDING' && status !== 'DUE_SOON'
    ? MyInvoiceStatus.parse(status)
    : undefined;

/** Every invoice the filters match (R10): the API gives at most 100 at a time. */
async function allInvoices(slug: string, query: ListMyInvoicesQuery): Promise<MyInvoiceList> {
  const first = await api.myInvoices(slug).list(query);
  const items = [...first.items];
  let cursor = first.nextCursor;
  while (cursor) {
    const next = await api.myInvoices(slug).list({ ...query, cursor });
    items.push(...next.items);
    cursor = next.nextCursor;
  }
  return { ...first, items, nextCursor: null };
}

const VIEWS: [MyInvoiceView, string][] = [
  ['ALL', 'All Invoices'],
  ['DUE', 'Due Invoices'],
  ['PAID', 'Paid Invoices'],
  ['UPCOMING', 'Upcoming Invoices'],
  ['CANCELED', 'Canceled Invoices'],
];

/**
 * "Receipts & Invoices" (docs/mockups/client-portal/invoices tab.png, N09): the open and upcoming
 * invoices with Pay Now, and the Past Invoices. Stripe sends the client back here with
 * `?checkout=`; a success shows once and the list is fetched again until the payment shows.
 */
export function InvoicesScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const { business } = usePortal();
  const back = CheckoutReturn.parse(Object.fromEntries(useSearchParams()));
  // Client Portal Review 3 R02: Show, Status and Search are in the address, so Back from an
  // invoice comes back to the same list.
  const list$ = useListParams();
  const shownView = list$.get('show');
  const view: MyInvoiceView = VIEWS.some(([v]) => v === shownView)
    ? (shownView as MyInvoiceView)
    : 'ALL';
  const setView = (next: MyInvoiceView) =>
    list$.set({ show: next === 'ALL' ? null : next, page: null, pastPage: null });
  const askedStatus = list$.get('status');
  const status = MyInvoiceShownStatus.safeParse(askedStatus).success ? askedStatus : '';
  const setStatus = (next: string) => list$.set({ status: next, page: null, pastPage: null });
  const [search, setSearchText] = useState(() => list$.get('q'));
  const setSearch = (next: string) => {
    setSearchText(next);
    list$.set({ q: next.trim() ? next : null, page: null, pastPage: null });
  };
  const term = useDeferredValue(search.trim());
  const query = {
    view,
    status: apiStatus(status),
    search: term || undefined,
    limit: 100,
  };
  const list = useApiQuery(['my-invoices', slug, query], () => allInvoices(slug, query));
  useScrollRestore(list.isSuccess);
  const pay = usePay(slug);
  const { refetch } = list;
  useEffect(() => {
    if (back.checkout !== 'success') return;
    const timer = setTimeout(() => void refetch(), 3000);
    return () => clearTimeout(timer);
  }, [back.checkout, refetch]);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 rounded-card bg-surface p-4 md:p-6">
      <header className="flex flex-col gap-4 md:flex-row md:items-start">
        <Receipt
          aria-hidden
          className="size-16 shrink-0 rounded-full bg-folder-surface p-4 text-firm-text"
        />
        <div className="flex-1">
          <h1 className="font-display text-3xl font-bold text-heading">Receipts &amp; Invoices</h1>
          <p className="text-text">
            View and manage your invoices from {business.name}. Pay securely, download copies, and
            keep your records in one place.
          </p>
        </div>
        <MakePaymentButton slug={slug} pay={pay} />
      </header>
      {back.checkout === 'success' ? (
        <p role="status" className="rounded-card bg-success-soft p-3 text-sm text-success">
          Thank you. Your payment was submitted; the invoice shows as paid once it is confirmed.
        </p>
      ) : back.checkout === 'canceled' ? (
        <p role="status" className="rounded-card bg-folder-surface p-3 text-sm text-text">
          The payment was canceled. Nothing was charged.
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <Select
          label="Show"
          className="focus:outline-firm-primary!"
          value={view}
          onChange={(e) => setView(e.target.value as MyInvoiceView)}
          options={VIEWS.map(([value, label]) => ({ value, label }))}
        />
        <Select
          label="Status"
          className="focus:outline-firm-primary!"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={[
            { value: '', label: 'All Statuses' },
            ...MyInvoiceShownStatus.options.map((s) => ({
              value: s,
              label: MY_INVOICE_SHOWN_STATUS_LABELS[s],
            })),
          ]}
        />
        <Input
          label="Search"
          className="focus:outline-firm-primary!"
          type="search"
          placeholder="Search invoices…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <PayError pay={pay} />
      {pay.isSuccess && !pay.data.url.startsWith('https://') ? (
        <p role="status" className="text-sm text-muted">
          Mock data: the checkout opens Stripe once the payments API is on.
        </p>
      ) : null}
      <PageState query={list}>
        {(data) => (
          <>
            {data.paymentsEnabled ? null : (
              <p className="rounded-card bg-folder-surface p-3 text-sm text-text">
                Online payment is not available yet. Please contact {business.name} to pay.
              </p>
            )}
            {/* Q23 (IP-041): the firm takes a U.S. bank account too, with instant verification. */}
            {data.paymentsEnabled && data.bankPayments ? (
              <p className="text-sm text-muted" data-testid="bank-payments-note">
                Pay Now takes a card or a U.S. bank account. A bank account is verified instantly by
                signing in to your bank; if your bank is not listed, pay by card. A bank payment
                shows as Processing for a few days until your bank completes it.
              </p>
            ) : null}
            <InvoiceTable
              slug={slug}
              section="CURRENT"
              rows={shown(data.items, status)}
              pay={pay}
            />
            <h2 className="font-display text-2xl font-bold text-heading">Past Invoices</h2>
            <InvoiceTable slug={slug} section="PAST" rows={shown(data.items, status)} pay={pay} />
          </>
        )}
      </PageState>
    </div>
  );
}

function InvoiceTable({
  slug,
  section,
  rows,
  pay,
}: {
  slug: string;
  section: MyInvoiceSection;
  rows: MyInvoice[];
  pay: ReturnType<typeof usePay>;
}) {
  const current = section === 'CURRENT';
  const columns: Column<MyInvoice>[] = [
    {
      id: 'number',
      label: 'Invoice #',
      // The number opens the invoice, in the button blue (invoices tab.png).
      cell: (i) => (
        <Link href={`/${slug}/invoices/${i.id}`} className="text-action hover:underline">
          {i.number}
        </Link>
      ),
    },
    { id: 'service', label: 'Service', cell: (i) => i.title },
    { id: 'issued', label: 'Issue Date', cell: (i) => day(i.issuedOn) },
    {
      id: 'due',
      label: 'Due Date',
      cell: (i) =>
        i.dueOn ? (
          <span className={i.overdue ? 'font-semibold text-danger' : undefined}>
            {day(i.dueOn)}
          </span>
        ) : (
          'N/A'
        ),
    },
    {
      id: 'amount',
      label: 'Amount',
      cell: (i) => money(current ? i.balanceDueCents : i.totalCents, i.currency),
    },
    { id: 'status', label: 'Status', cell: (i) => <InvoiceStatus invoice={i} /> },
    {
      id: 'actions',
      label: 'Actions',
      cell: (i) => (
        <span className="flex flex-wrap items-center gap-3">
          {i.canPay ? <PayButton invoice={i} pay={pay} /> : null}
          <Link
            href={`/${slug}/invoices/${i.id}`}
            className="inline-flex items-center gap-1 text-firm-text underline"
            aria-label={`View ${i.number}`}
          >
            <Eye aria-hidden className="size-4" /> View
          </Link>
        </span>
      ),
    },
  ];
  // Client Portal Review 3 R02: each table's page is in the address, so Back and a reload keep it.
  const paged = usePagedRows(
    rows.filter((i) => i.section === section),
    columns,
    10,
    current ? '' : 'past',
  );
  return (
    <Table
      caption={current ? 'Current invoices' : 'Past invoices'}
      rows={paged.rows}
      columns={columns}
      rowKey={(i) => i.id}
      pageSize={paged.pageSize}
      server={paged.server}
      tableClassName="text-firm-text"
      emptyTitle={current ? 'Nothing to pay' : 'No past invoices'}
      emptyText={
        current ? 'Open and upcoming invoices will appear here.' : 'Paid and canceled invoices.'
      }
    />
  );
}
