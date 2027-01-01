'use client';

import {
  INVOICE_ERRORS,
  type RecurringInvoiceDetail,
  type RecurringInvoiceRow,
} from '@firmivra/types';
import {
  ActionMenu,
  Badge,
  Button,
  Modal,
  Table,
  Tabs,
  Toast,
  Toggle,
  type Column,
} from '@firmivra/ui';
import { ArrowsClockwise, DotsThreeVertical, Plus } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { useFirmZone, zonedWhen } from '../../../../../lib/firm-zone';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { card, dayText, INV_KEY, money, quiet } from './inv-shared';
import { RECURRING_LABEL, RECURRING_TONE, SubHeader, frequencyText } from './invoice-routes';

// IP-F18 (Octavia's Invoices & Payments review, Oct 27): Recurring Invoices, managed. The list has
// its figures, tabs and a row menu; a schedule's page has what it bills, the invoices it made, its
// next send days in the firm's time zone and its history. Owner and Admin pause, resume or end a
// schedule and turn Auto-send on or off; AutoPay stays off (it needs a payment provider that
// supports it and the client's own authorization). Nothing here makes or sends an invoice.

type Action = 'pause' | 'resume' | 'end' | 'send-now';
const TABS = [
  { id: 'ALL', label: 'All' },
  { id: 'ACTIVE', label: 'Active' },
  { id: 'PAUSED', label: 'Paused' },
  { id: 'ENDED', label: 'Ended' },
] as const;
const DONE: Record<Action, string> = {
  pause: 'Paused: no invoice is made until it resumes.',
  resume: 'Resumed from the next send day.',
  end: 'Ended: no more invoices are made.',
  'send-now': 'The next invoice was made and sent to the client.',
};

/** Invoices Review 3 R05: the status each action must leave; anything else is not a success. */
const LEAVES: Record<Action, readonly RecurringInvoiceDetail['status'][]> = {
  pause: ['PAUSED'],
  resume: ['ACTIVE', 'COMPLETED'],
  end: ['ENDED'],
  'send-now': ['ACTIVE', 'COMPLETED'],
};

/**
 * Send Now, Pause, Resume and End for Owner and Admin; Send Now and End ask first. `onDone` gets
 * the new state, and only when the schedule really is in it (R05); `onStart` clears an older
 * message, so a success shown earlier never stands beside a change that failed.
 */
function useScheduleActions(
  onDone: (d: RecurringInvoiceDetail, text: string) => void,
  onStart: () => void,
) {
  const qc = useQueryClient();
  const [ending, setEnding] = useState<{ id: string; name: string; waiting: boolean }>();
  const [sending, setSending] = useState<{ id: string; name: string; client: string }>();
  const [error, setError] = useState<string>();
  const run = async (id: string, action: Action) => {
    setError(undefined);
    onStart();
    try {
      const d = await api.invoices.recurringAction(id, action);
      await qc.invalidateQueries({ queryKey: [...INV_KEY] });
      if (!LEAVES[action].includes(d.status)) {
        setError(
          `This recurring invoice did not change: it is still ${RECURRING_LABEL[d.status].toLowerCase()}. Reload and try again.`,
        );
        return;
      }
      onDone(d, DONE[action]);
    } catch (e) {
      setError(errorMessage(e, INVOICE_ERRORS));
    }
  };
  // R05: one still waiting for its draft has not started: it can be ended, nothing else.
  const items = (r: Pick<RecurringInvoiceRow, 'id' | 'name' | 'status' | 'client' | 'waiting'>) => [
    ...(r.status === 'ACTIVE'
      ? [
          {
            label: 'Send Now',
            onSelect: () => setSending({ id: r.id, name: r.name, client: r.client.displayName }),
          },
        ]
      : []),
    ...(r.status === 'ACTIVE' ? [{ label: 'Pause', onSelect: () => void run(r.id, 'pause') }] : []),
    ...(r.status === 'PAUSED' && !r.waiting
      ? [{ label: 'Resume', onSelect: () => void run(r.id, 'resume') }]
      : []),
    ...(r.status === 'ACTIVE' || r.status === 'PAUSED'
      ? [
          {
            label: 'End',
            danger: true,
            onSelect: () => setEnding({ id: r.id, name: r.name, waiting: r.waiting === true }),
          },
        ]
      : []),
  ];
  const dialog = ending ? (
    <Modal
      open
      title="End this recurring invoice?"
      onClose={() => setEnding(undefined)}
      footer={
        <>
          <Button variant="secondary" onClick={() => setEnding(undefined)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              const id = ending.id;
              setEnding(undefined);
              void run(id, 'end');
            }}
          >
            End Recurring Invoice
          </Button>
        </>
      }
    >
      <p className="text-sm text-text" data-testid="end-confirm">
        {ending.waiting
          ? `${ending.name} has not started, and ending it means it never will. Its draft invoice stays as a one-time draft. This cannot be undone: turn Recurring on again on the draft to set up a new one.`
          : `${ending.name} makes no more invoices. The invoices it already made stay as they are, and its history is kept. This cannot be undone: set up a new recurring invoice to start again.`}
      </p>
    </Modal>
  ) : sending ? (
    <Modal
      open
      title="Send the next invoice now?"
      onClose={() => setSending(undefined)}
      footer={
        <>
          <Button variant="secondary" onClick={() => setSending(undefined)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              const id = sending.id;
              setSending(undefined);
              void run(id, 'send-now');
            }}
          >
            Send Now
          </Button>
        </>
      }
    >
      <p className="text-sm text-text" data-testid="send-now-confirm">
        The next invoice of {sending.name} is made now and sent to {sending.client}, as Send does.
        The schedule then moves to the send day after.
      </p>
    </Modal>
  ) : null;
  return { items, dialog, error };
}

/** /invoices/recurring: the firm's recurring invoices. */
export function RecurringInvoicesScreen() {
  const { role } = useFirm();
  const router = useRouter();
  const canChange = role === 'OWNER' || role === 'ADMIN';
  const q = useApiQuery([...INV_KEY, 'recurring'], () => api.invoices.recurring());
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('ALL');
  const [notice, setNotice] = useState<string>();
  const actions = useScheduleActions(
    (_, text) => setNotice(text),
    () => setNotice(undefined),
  );
  const all = q.data?.items ?? [];
  const inTab = (r: RecurringInvoiceRow) =>
    tab === 'ALL' || r.status === tab || (tab === 'ENDED' && r.status === 'COMPLETED');
  const active = all.filter((r) => r.status === 'ACTIVE');
  const next = active
    .map((r) => r.nextSendOn)
    .filter((d): d is string => d !== null)
    .sort()[0];
  const columns: Column<RecurringInvoiceRow>[] = [
    {
      id: 'name',
      label: 'Schedule',
      cell: (r) => (
        <Link
          href={`/invoices/recurring/${r.id}`}
          className="font-medium text-link hover:underline"
        >
          {r.name}
        </Link>
      ),
    },
    { id: 'client', label: 'Client', cell: (r) => r.client.displayName },
    { id: 'frequency', label: 'Frequency', cell: frequencyText },
    { id: 'next', label: 'Next Invoice', cell: (r) => dayText(r.nextSendOn) },
    { id: 'amount', label: 'Amount', className: 'text-right', cell: (r) => money(r.amountCents) },
    { id: 'send', label: 'Sends', cell: (r) => (r.autoSend ? 'Automatically' : 'After review') },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <Badge tone={RECURRING_TONE[r.status]}>{RECURRING_LABEL[r.status]}</Badge>
          {r.waiting ? (
            <span className="text-xs text-muted">Not started: draft not sent</span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (r) => (
        <ActionMenu
          label={`Actions for ${r.name}`}
          trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-5" />}
          align="right"
          sections={[
            {
              items: [
                {
                  label: 'View',
                  onSelect: () => router.push(`/invoices/recurring/${r.id}`),
                },
                ...(canChange ? actions.items(r) : []),
              ],
            },
          ]}
        />
      ),
    },
  ];
  const stat = (label: string, value: string, testId: string) => (
    <div className={card} data-testid={testId}>
      <p className="font-display text-2xl font-bold text-heading">{value}</p>
      <p className="text-sm text-text">{label}</p>
    </div>
  );
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="recurring-invoices">
      <SubHeader
        icon={ArrowsClockwise}
        title="Recurring Invoices"
        subtitle="Invoices that repeat on a schedule, and when the next one goes out."
      />
      {notice ? <Toast message={notice} onDismiss={() => setNotice(undefined)} /> : null}
      {actions.error ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-danger">
          {actions.error}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="recurring-cards">
        {stat('Active', String(active.length), 'card-active')}
        {stat('Paused', String(all.filter((r) => r.status === 'PAUSED').length), 'card-paused')}
        {stat('Next invoice', next ? dayText(next) : '—', 'card-next')}
        {stat(
          'Billed each cycle (active)',
          money(active.reduce((n, r) => n + r.amountCents, 0)),
          'card-amount',
        )}
      </div>
      <section className={`${card} flex flex-col gap-3`} aria-label="Recurring invoices">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            variant="underline"
            label="Recurring invoice views"
            items={TABS.map((t) => ({
              id: t.id,
              label: t.label,
              count: all.filter(
                (r) =>
                  t.id === 'ALL' ||
                  r.status === t.id ||
                  (t.id === 'ENDED' && r.status === 'COMPLETED'),
              ).length,
            }))}
            value={tab}
            onChange={(id) => setTab(id as typeof tab)}
          />
          {canChange ? (
            <Link
              href="/invoices/new"
              className="inline-flex min-h-10 items-center gap-2 rounded-control bg-action px-4 text-sm font-semibold text-on-action hover:opacity-90"
            >
              <Plus aria-hidden weight="bold" className="size-4" /> New Recurring Invoice
            </Link>
          ) : null}
        </div>
        <Table
          rows={all.filter(inTab)}
          columns={columns}
          rowKey={(r) => r.id}
          caption="Recurring invoices"
          dense
          noun="schedules"
          pageSize={25}
          loading={q.isPending}
          keepHeaderWhenEmpty
          emptyTitle={
            q.isError ? 'Recurring invoices are not available' : 'No recurring invoices here'
          }
          emptyText={
            q.isError
              ? errorMessage(q.error, INVOICE_ERRORS)
              : 'Create an invoice and turn Recurring on: it starts once the invoice is sent.'
          }
        />
      </section>
      {actions.dialog}
    </div>
  );
}

const ACTION_WORD: Record<string, string> = {
  created: 'Set up',
  started: 'Started (its first invoice sent)',
  updated: 'Changed',
  paused: 'Paused',
  paused_client_archived: 'Paused because the client was archived',
  resumed: 'Resumed',
  ended: 'Ended',
  invoice_made: 'Invoice made',
  period_skipped: 'Period already made; moved on',
  period_skipped_billing_stopped: 'Skipped: billing for the service is stopped',
};

/** /invoices/recurring/[id]: one recurring invoice. */
export function RecurringDetailScreen({ id }: { id: string }) {
  const timeZone = useFirmZone();
  const { role } = useFirm();
  const canChange = role === 'OWNER' || role === 'ADMIN';
  const qc = useQueryClient();
  const q = useApiQuery([...INV_KEY, 'recurring', id], () => api.invoices.recurringOne(id));
  const [notice, setNotice] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const actions = useScheduleActions(
    (d, text) => {
      qc.setQueryData([...INV_KEY, 'recurring', id], d);
      setNotice(text);
    },
    () => setNotice(undefined),
  );
  const d = q.data;
  const autoSend = async (on: boolean) => {
    setSaveError(undefined);
    try {
      const next = await api.invoices.updateRecurring(id, { autoSend: on });
      qc.setQueryData([...INV_KEY, 'recurring', id], next);
      await qc.invalidateQueries({ queryKey: [...INV_KEY, 'recurring'], exact: true });
      setNotice(on ? 'Auto-send is on.' : 'Auto-send is off: each invoice waits for review.');
    } catch (e) {
      setSaveError(errorMessage(e, INVOICE_ERRORS));
    }
  };
  if (!d) {
    return (
      <div className="flex min-w-0 flex-col gap-5" data-testid="recurring-detail">
        <SubHeader icon={ArrowsClockwise} title="Recurring Invoice" subtitle="" />
        <p className={quiet}>{q.isError ? errorMessage(q.error, INVOICE_ERRORS) : 'Loading…'}</p>
      </div>
    );
  }
  const ends =
    d.endOn !== null
      ? `On ${dayText(d.endOn)}`
      : d.maxOccurrences !== null
        ? `After ${d.maxOccurrences} invoices`
        : 'Never';
  const facts: [string, string][] = [
    ['Client', d.client.displayName],
    ['Frequency', frequencyText(d)],
    ['Amount each time', money(d.amountCents)],
    ['Started', dayText(d.startOn)],
    ['Ends', ends],
    ['Invoices made', String(d.occurrences)],
    [
      'Delivery',
      d.delivery === 'EMAIL_AND_PORTAL'
        ? 'Email and portal'
        : d.delivery === 'EMAIL'
          ? 'Email'
          : 'Portal',
    ],
    ['Time zone', d.timezone],
  ];
  const menu = canChange ? actions.items(d) : [];
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="recurring-detail">
      <SubHeader icon={ArrowsClockwise} title={d.name} subtitle={d.client.displayName} />
      {notice ? <Toast message={notice} onDismiss={() => setNotice(undefined)} /> : null}
      {actions.error || saveError ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-danger">
          {actions.error ?? saveError}
        </p>
      ) : null}
      {d.waiting ? (
        <p role="status" className="rounded-lg bg-info-soft p-3 text-sm text-info">
          This recurring invoice has not started: it starts when its draft invoice is sent. Change
          it on that draft, or end it here to keep the draft as a one-time invoice.
        </p>
      ) : null}
      {d.pausedReason === 'CLIENT_ARCHIVED' ? (
        <p
          role="status"
          className="rounded-lg bg-warning-soft p-3 text-sm text-heading"
          data-testid="recurring-client-archived"
        >
          Paused because this client was archived. No invoice is made. Restoring the client does not
          start it again: restore the client, then choose Resume here.
        </p>
      ) : null}
      {d.billingStop ? (
        <p
          role="status"
          className="rounded-lg bg-warning-soft p-3 text-sm text-heading"
          data-testid="recurring-billing-stop"
        >
          Billing for {d.billingStop.service} is paused from {dayText(d.billingStop.stopsOn)}: no
          invoice is made for a send day on or after it until billing resumes in that service&apos;s
          Service &amp; Billing. Invoices already made are not changed.
        </p>
      ) : null}
      {d.taxRateRemoved && (d.status === 'ACTIVE' || d.status === 'PAUSED') ? (
        <p
          role="status"
          className="rounded-lg bg-warning-soft p-3 text-sm text-heading"
          data-testid="recurring-tax-removed"
        >
          The tax rate of this recurring invoice was removed. Each new invoice is made as a draft
          without tax, for you to add a current rate and send. To bill automatically again, end this
          one and start a new one with a current rate.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={RECURRING_TONE[d.status]}>{RECURRING_LABEL[d.status]}</Badge>
        {menu.map((m) => (
          <Button key={m.label} variant="secondary" onClick={m.onSelect}>
            {m.label}
          </Button>
        ))}
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Schedule" data-testid="recurring-facts">
          <h2 className="mb-3 font-display text-lg font-bold text-heading">Schedule</h2>
          <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-2 text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-text">{k}</dt>
                <dd className="text-heading">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className={card} aria-label="Sending" data-testid="recurring-sending">
          <h2 className="mb-3 font-display text-lg font-bold text-heading">Sending</h2>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-heading">
              Auto-send: each invoice goes to the client by itself
            </span>
            <Toggle
              label="Auto-send"
              checked={d.autoSend}
              disabled={!canChange || d.status === 'ENDED' || d.status === 'COMPLETED'}
              onChange={(on) => void autoSend(on)}
            />
          </div>
          <p className="mt-1 text-xs text-muted">
            Off: each invoice is made as a draft for the firm to review and send.
          </p>
          <p className="mt-3 text-sm text-text" data-testid="autopay-note">
            AutoPay is off. It needs a payment provider that supports it and the client&apos;s own
            authorization, which are not set up.
          </p>
          <h3 className="mt-4 mb-2 text-sm font-semibold text-heading">Next send days</h3>
          {d.upcoming.length ? (
            <ul
              className="flex flex-col gap-1 text-sm text-heading"
              data-testid="recurring-upcoming"
            >
              {d.upcoming.map((u) => (
                <li key={u}>
                  {dayText(u)} <span className="text-xs text-muted">({d.timezone})</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={quiet}>
              {d.status === 'PAUSED'
                ? 'None while paused.'
                : d.billingStop
                  ? "None while the service's billing is paused."
                  : 'No more invoices.'}
            </p>
          )}
        </section>
      </div>
      <section className={card} aria-label="What it bills">
        <h2 className="mb-3 font-display text-lg font-bold text-heading">What it bills</h2>
        <ul className="flex flex-col gap-1 text-sm text-heading">
          {d.lines.map((l, i) => (
            <li key={`${l.description}${i}`} className="flex justify-between gap-3">
              <span>
                {l.description} × {l.quantity}
              </span>
              <span>{money(Math.round(l.quantity * l.unitAmountCents))}</span>
            </li>
          ))}
        </ul>
        {d.discountCents > 0 ? (
          <div className="mt-3 flex flex-wrap justify-between gap-3 border-t border-divider pt-2 text-sm">
            <span>Discount</span>
            <span>-{money(d.discountCents)}</span>
          </div>
        ) : null}
        {d.discountCents > 0 && d.discountReason ? (
          <p className="mt-2 rounded-lg bg-canvas p-3 text-sm" data-testid="discount-reason">
            <span className="block text-xs text-muted">Discount reason</span>
            {d.discountReason}
          </p>
        ) : null}
      </section>
      <section className={card} aria-label="Invoices made" data-testid="recurring-invoices-made">
        <h2 className="mb-3 font-display text-lg font-bold text-heading">Invoices made</h2>
        {d.invoices.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {d.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap justify-between gap-3">
                <Link href={`/invoices/${i.id}`} className="font-medium text-link hover:underline">
                  {i.number}
                </Link>
                <span className="text-text">for {dayText(i.periodOn)}</span>
                <span className="text-heading">{money(i.totalCents)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={quiet}>None yet.</p>
        )}
      </section>
      <section className={card} aria-label="History" data-testid="recurring-history">
        <h2 className="mb-3 font-display text-lg font-bold text-heading">History</h2>
        <ul className="flex flex-col gap-1 text-sm text-heading">
          {d.history.map((h, i) => (
            <li key={`${h.at}${i}`}>
              {ACTION_WORD[h.action] ?? h.action} · {zonedWhen(h.at, timeZone)}
              {h.by ? ` · ${h.by}` : ''}
            </li>
          ))}
        </ul>
      </section>
      {actions.dialog}
    </div>
  );
}
