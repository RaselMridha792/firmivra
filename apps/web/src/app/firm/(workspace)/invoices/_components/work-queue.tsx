'use client';
import {
  INVOICE_NEXT_ACTION_LABELS,
  INVOICE_WORK_QUEUE_LABELS,
  type InvoiceWorkQueueItem,
  InvoiceWorkQueueView,
} from '@firmivra/types';
import { Tabs } from '@firmivra/ui';
import { ListChecks } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { PageState } from '../../../../../components/page-state';
import { api } from '../../../../../lib/api';
import { useFirmZone } from '../../../../../lib/firm-zone';
import { useApiQuery } from '../../../../../lib/query';
import { card, dayText, INV_KEY, money, quiet, ViewPill } from './inv-shared';
import { SubHeader } from './invoice-routes';

// Invoices Review 3 R10 (ViaPlush, Dec 2026): the billing work queue. Views for drafts, scheduled
// invoices, overdue balances and failed sends; each row shows the invoice's status, its balance
// and the next action, and opens the invoice to do it.

const VIEWS = InvoiceWorkQueueView.options;

/** Whole days from `from` to `to` (calendar dates, the firm's). */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const FAILED_EVENT = {
  INVOICE: 'invoice email',
  REMINDER: 'reminder email',
  OVERDUE_NOTICE: 'overdue notice email',
} as const;

/** One line under the next action: why the row is here, from what the API returned. */
export function nextActionDetail(
  row: InvoiceWorkQueueItem,
  today: string,
  zone: string | undefined,
): string {
  const i = row.invoice;
  switch (row.view) {
    case 'DRAFTS':
      return 'Not sent yet. Review it, then Send to Client or Publish to Portal.';
    case 'SCHEDULED':
      return i.scheduledFor
        ? `Goes to the client on ${dayText(i.scheduledFor)}. Change it before then if needed.`
        : 'Goes to the client on its scheduled day.';
    case 'OVERDUE': {
      const late = i.dueOn ? daysBetween(i.dueOn, today) : 0;
      return `${money(i.balanceDueCents, i.currency)} due, ${late} day${late === 1 ? '' : 's'} overdue.`;
    }
    case 'FAILED_SENDS':
      return row.failedSend
        ? `The ${FAILED_EVENT[row.failedSend.event]} to ${row.failedSend.destination} failed on ${dayText(row.failedSend.at, zone)}.`
        : 'The last email to the client failed.';
  }
}

/** `initialView`: the view in the address (`?view=`), so Back from an invoice returns to it. */
export function WorkQueueScreen({
  initialView = 'DRAFTS',
}: {
  initialView?: InvoiceWorkQueueView;
}) {
  const [view, setView] = useState<InvoiceWorkQueueView>(initialView);
  const choose = (next: InvoiceWorkQueueView) => {
    setView(next);
    const url = new URL(window.location.href);
    if (next === 'DRAFTS') url.searchParams.delete('view');
    else url.searchParams.set('view', next);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  };
  const q = useApiQuery([...INV_KEY, 'work-queue'], () => api.invoices.workQueue());
  return (
    <div className="grid min-w-0 gap-5">
      <SubHeader
        icon={ListChecks}
        title="Billing Work Queue"
        subtitle="Drafts, scheduled invoices, overdue balances and failed sends, with what to do next."
      />
      <PageState query={q}>
        {(data) => {
          const rows = data.items.filter((r) => r.view === view);
          return (
            <section className={card} aria-label="Billing work queue" data-testid="work-queue">
              <Tabs
                variant="underline"
                label="Work queue views"
                items={VIEWS.map((v) => ({
                  id: v,
                  label: INVOICE_WORK_QUEUE_LABELS[v],
                  count: data.counts[v],
                }))}
                value={view}
                onChange={(id) => choose(id as InvoiceWorkQueueView)}
              />
              {rows.length === 0 ? (
                <p className={`${quiet} mt-4`} data-testid="work-queue-empty">
                  Nothing here. {INVOICE_WORK_QUEUE_LABELS[view]} that need you show up here.
                </p>
              ) : (
                <>
                  {data.counts[view] > rows.length ? (
                    <p className="mt-3 text-sm text-muted">
                      Showing the first {rows.length} of {data.counts[view]}.
                    </p>
                  ) : null}
                  <ul className="mt-4 grid gap-3 md:hidden" aria-label="Work queue rows">
                    {rows.map((r) => (
                      <li
                        key={`${r.view}-${r.invoice.id}`}
                        className="grid gap-2 rounded-lg border border-border p-3"
                        data-testid="work-queue-row"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-heading">{r.invoice.number}</span>
                          <ViewPill invoice={r.invoice} />
                        </div>
                        <p className="text-sm break-words text-text">
                          {r.invoice.client.displayName}
                        </p>
                        <p className="text-sm text-muted">
                          Balance{' '}
                          <span className="font-semibold text-heading">
                            {money(r.invoice.balanceDueCents, r.invoice.currency)}
                          </span>
                        </p>
                        <NextAction row={r} today={data.today} />
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 hidden min-w-0 overflow-x-auto md:block">
                    <table className="w-full min-w-[48rem] text-sm" data-testid="work-queue-table">
                      <caption className="sr-only">
                        {INVOICE_WORK_QUEUE_LABELS[view]}: status, balance and next action
                      </caption>
                      <thead>
                        <tr className="border-b border-border text-left text-muted">
                          <th className="py-2 pr-3">Invoice #</th>
                          <th className="py-2 pr-3">Client</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3 text-right">Balance</th>
                          <th className="py-2 pr-3">{view === 'SCHEDULED' ? 'Sends' : 'Due'}</th>
                          <th className="py-2">Next action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr
                            key={`${r.view}-${r.invoice.id}`}
                            className="border-b border-border align-top"
                            data-testid="work-queue-row"
                          >
                            <td className="py-3 pr-3 font-semibold whitespace-nowrap text-heading">
                              {r.invoice.number}
                            </td>
                            <td className="py-3 pr-3 break-words">
                              {r.invoice.client.displayName}
                            </td>
                            <td className="py-3 pr-3">
                              <ViewPill invoice={r.invoice} />
                            </td>
                            <td className="py-3 pr-3 text-right font-semibold whitespace-nowrap text-heading">
                              {money(r.invoice.balanceDueCents, r.invoice.currency)}
                            </td>
                            <td className="py-3 pr-3 whitespace-nowrap">
                              {dayText(
                                view === 'SCHEDULED' ? r.invoice.scheduledFor : r.invoice.dueOn,
                              )}
                            </td>
                            <td className="py-3">
                              <NextAction row={r} today={data.today} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          );
        }}
      </PageState>
    </div>
  );
}

function NextAction({ row, today }: { row: InvoiceWorkQueueItem; today: string }) {
  const zone = useFirmZone();
  return (
    <div className="grid gap-1" data-testid="next-action">
      <Link
        href={`/invoices/${row.invoice.id}`}
        className="font-semibold text-link underline"
        aria-label={`${INVOICE_NEXT_ACTION_LABELS[row.nextAction]}: ${row.invoice.number}`}
      >
        {INVOICE_NEXT_ACTION_LABELS[row.nextAction]}
      </Link>
      <span className="text-xs break-words text-muted">{nextActionDetail(row, today, zone)}</span>
    </div>
  );
}
