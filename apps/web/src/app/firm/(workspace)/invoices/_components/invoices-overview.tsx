'use client';

import {
  INVOICE_ERRORS,
  type InvoiceHistoryKind,
  type InvoiceListItem,
  PAYMENT_METHOD_LABELS,
  type PaymentMethodKey,
  type PaymentMethodsSummary,
} from '@firmivra/types';
import {
  ActionMenu,
  type ActionMenuSection,
  BulkBar,
  Button,
  Modal,
  DonutChart,
  Input,
  KpiCard,
  type KpiTrend,
  Pagination,
  Select,
  Tabs,
  Toast,
} from '@firmivra/ui';
import {
  ArrowCounterClockwise,
  Archive,
  ArrowSquareOut,
  Trash,
  ArrowsClockwise,
  LinkSimple,
  Scroll,
  BellRinging,
  CalendarBlank,
  CalendarPlus,
  CheckSquare,
  FileMagnifyingGlass,
  FilePdf,
  Globe,
  NotePencil,
  Phone,
  CalendarCheck,
  ChartBar,
  CheckCircle,
  Coins,
  CreditCard,
  DotsThreeVertical,
  Eye,
  FileText,
  Gear,
  Invoice as InvoiceIcon,
  Lifebuoy,
  ListBullets,
  ListChecks,
  Lightning,
  MagnifyingGlass,
  PaperPlaneTilt,
  PencilSimple,
  Plus,
  Prohibit,
  Receipt,
  User,
  ChatCircleDots,
  WarningDiamond,
  Copy,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { RequireRole } from '../../../../../components/require-role';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmZone } from '../../../../../lib/firm-zone';
import { mergeListQuery } from '../../../../../lib/list-query';
import { useListReturn } from '../../../../../lib/list-return';
import { useApiQuery } from '../../../../../lib/query';
import { InvoiceCancelForm } from './invoice-cancel-form';
import { InvoiceCorrectForm } from './invoice-correct-form';
import { InvoicePreviewDialog } from './invoice-preview';
import { InvoiceHistoryForm } from './invoice-history';
import {
  type BulkDraft,
  BulkSendDialog,
  type SendAction,
  SendInvoiceDialog,
} from './invoice-send-dialog';
import { ResendDialog } from './invoice-timeline';
import { OriginLink, useOriginNavigate } from '../../../../../components/origin-link';
import { NewMessageDialog } from '../../messages/_components/messages-screen';
import { newTaskHref } from '../../tasks/_components/new-task-href';
import {
  card,
  dayText,
  DUE_SOON_DAYS,
  firmMonth,
  INV_KEY,
  invoiceDay,
  linkBtn,
  useFirmToday,
  money,
  moneyWhole,
  outlined,
  paidCents,
  primary,
  quiet,
  useAllInvoices,
  VIEW_CHART,
  VIEW_LABEL,
  VIEW_ORDER,
  inView,
  INVOICE_LIST_KEY,
  type InvoiceView,
  viewOf,
  ViewPill,
  canEditInvoice,
} from './inv-shared';
import { BackToDashboard } from '../../../../../components/back-to-dashboard';

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** /invoices: the design's Invoices & Payments page, every number from the firm's invoices. */
export function InvoicesOverview({
  initialStatus = '',
  fromDashboard = false,
  portalBase = '',
}: {
  /** The client portal's address (PORTAL_BASE_URL, read on the server): Copy Payment Link. */
  portalBase?: string;
  /** OUTSTANDING: every unpaid invoice (the dashboard's Outstanding Invoices, Octavia's K6). */
  initialStatus?: string;
  fromDashboard?: boolean;
} = {}) {
  const all = useAllInvoices();
  const items = useMemo(() => all.data?.items ?? [], [all.data]);
  // IP-F06: the firm's calendar date: the API's, else the firm's zone (never the computer's day,
  // which is ahead of a New York firm's in Dhaka); the figures wait until it is known.
  const firmToday = useFirmToday();
  const today = all.data?.today ?? firmToday;
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' }>();
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="invoices-page">
      {fromDashboard ? <BackToDashboard /> : null}
      <Header />
      {notice ? (
        <Toast message={notice.text} tone={notice.tone} onDismiss={() => setNotice(undefined)} />
      ) : null}
      {all.isError ? (
        <p role="alert" className={quiet}>
          Invoices could not be loaded right now. The page shows again once they load.
        </p>
      ) : null}
      {all.data?.capped ? (
        <p className="text-sm text-muted">
          Showing the newest {items.length} invoices; older ones are not counted here.
        </p>
      ) : null}
      {today ? (
        <>
          <Kpis items={items} today={today} loading={all.isPending} ready={!!all.data} />
          <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_15rem]">
            <div className="flex min-w-0 flex-col gap-5">
              <div className="grid min-w-0 gap-5 lg:grid-cols-3">
                <ActivityChart items={items} today={today} />
                <StatusChart items={items} today={today} />
                <MethodsChart />
              </div>
              <InvoiceTable
                items={items}
                today={today}
                initialStatus={initialStatus}
                loading={all.isPending}
                failed={all.isError}
                portalBase={portalBase}
                onNotice={(text, tone) => setNotice({ text, tone })}
              />
            </div>
            <Side paymentsEnabled={all.data?.paymentsEnabled} loaded={!!all.data} />
          </div>
        </>
      ) : (
        <p className={quiet}>Loading invoices…</p>
      )}
    </div>
  );
}

function Header() {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
        >
          <InvoiceIcon weight="fill" className="size-10" />
        </span>
        <div className="min-w-0">
          <h1
            data-testid="page-title"
            className="font-display text-3xl font-bold text-heading sm:text-4xl"
          >
            Invoices &amp; Payments
          </h1>
          <p className="text-base text-link">
            Create invoices, get paid, and track payments – all in one place.
          </p>
        </div>
      </div>
      <div className="grid w-full grid-cols-1 gap-2 sm:w-auto sm:grid-cols-2">
        <RequireRole roles={['OWNER', 'ADMIN']}>
          {/* R19: Create Invoice keeps the way back, so Cancel and Back return to this list as
              it was (its search, filters and page). */}
          <OriginLink href="/invoices/new" className={primary}>
            <Plus aria-hidden weight="bold" className="size-5" /> Create Invoice
          </OriginLink>
          <Link href="/invoices/record-payment" className={outlined}>
            <Receipt aria-hidden weight="fill" className="size-5 text-action" /> Record Payment
          </Link>
        </RequireRole>
        <Link href="/reports" className={outlined}>
          <ChartBar aria-hidden weight="fill" className="size-5 text-action" /> View Reports
        </Link>
        <RequireRole roles={['OWNER', 'ADMIN']}>
          <Link href="/settings/payments" className={outlined}>
            <Gear aria-hidden weight="fill" className="size-5 text-action" /> Payment Settings
          </Link>
        </RequireRole>
      </div>
    </header>
  );
}

const monthOf = (date: string) => date.slice(0, 7);
const shiftMonth = (ym: string, by: number) => {
  const [y = 0, m = 1] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
/** The last day (YYYY-MM-DD) of a month (YYYY-MM). */
const monthEnd = (ym: string) => {
  const [y = 0, m = 1] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
/**
 * Invoices Review 3 R17: the money collected from `from` to `to` by firm month, as All Payments
 * counts it (part payments in the month they came in, refunds off on their day). Payment Methods
 * shows less only when refunds leave a method at or below zero: its chart has no slice for that.
 */
function useCollected(key: string, range: { from: string; to: string } | null) {
  return useApiQuery([...INV_KEY, 'payment-methods', key, range?.from, range?.to], () =>
    range ? api.invoices.paymentMethods(range) : Promise.resolve(null),
  );
}
const inMonth = (summary: PaymentMethodsSummary | null | undefined, ym: string) =>
  summary?.months.find((m) => m.month === ym)?.amountCents ?? 0;
/** "12%" up or down against last month; none when last month had nothing to compare. */
function trendOf(now: number, before: number, goodWhenUp: boolean): KpiTrend | undefined {
  if (before <= 0) return undefined;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { text: '0%', direction: 'flat' };
  return {
    text: `${Math.abs(pct)}%`,
    direction: pct > 0 ? 'up' : 'down',
    good: goodWhenUp ? pct > 0 : pct < 0,
  };
}

function Kpis({
  items,
  today,
  loading,
  ready,
}: {
  items: InvoiceListItem[];
  /** The firm's calendar date (IP-F06). */
  today: string;
  loading: boolean;
  /** False when the invoices did not load: every tile shows a dash, never a made-up $0. */
  ready: boolean;
}) {
  const show = (cents: number) => (ready ? moneyWhole(cents) : '—');
  const thisMonth = monthOf(today);
  const lastMonth = shiftMonth(thisMonth, -1);
  const open = items.filter((i) => i.status === 'OPEN');
  const sum = (list: InvoiceListItem[], f: (i: InvoiceListItem) => number) =>
    list.reduce((n, i) => n + f(i), 0);
  // R17: Paid This Month is the money received this month, part payments included and refunds
  // taken off, so it matches All Payments and Invoice Activity.
  const collected = useCollected('kpi', ready ? { from: `${lastMonth}-01`, to: today } : null);
  const paidIn = (ym: string) => inMonth(collected.data, ym);
  // IP-F06: the firm's due rules, as the API works them out on the firm's calendar.
  const overdue = open.filter((i) => i.dueState === 'OVERDUE');
  const dueToday = open.filter((i) => i.dueState === 'DUE_TODAY');
  const dueSoon = open.filter((i) => i.dueState === 'DUE_SOON');
  const count = (n: number) => `${n} invoice${n === 1 ? '' : 's'}`;
  return (
    <section
      aria-label="Invoice totals"
      className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6"
      data-testid="invoice-kpis"
    >
      <KpiCard
        icon={FileText}
        tone="blue"
        value={show(sum(open, (i) => i.balanceDueCents))}
        label="Total Outstanding"
        note={ready ? count(open.length) : undefined}
        loading={loading}
      />
      <KpiCard
        icon={CheckCircle}
        tone="green"
        value={collected.data ? moneyWhole(paidIn(thisMonth)) : '—'}
        label="Paid This Month"
        trend={collected.data ? trendOf(paidIn(thisMonth), paidIn(lastMonth), true) : undefined}
        note="vs last month"
        loading={loading || (ready && collected.isPending)}
      />
      <KpiCard
        icon={WarningDiamond}
        tone="red"
        value={show(sum(overdue, (i) => i.balanceDueCents))}
        label="Overdue"
        note={ready ? count(overdue.length) : undefined}
        loading={loading}
      />
      <KpiCard
        icon={CalendarCheck}
        tone="amber"
        value={show(sum(dueToday, (i) => i.balanceDueCents))}
        label="Due Today"
        note={ready ? count(dueToday.length) : undefined}
        loading={loading}
      />
      <KpiCard
        icon={CalendarBlank}
        tone="amber"
        value={show(sum(dueSoon, (i) => i.balanceDueCents))}
        label="Due Soon"
        note={`${DUE_SOON_DAYS} to 2 days`}
        loading={loading}
      />
      <KpiCard
        icon={Coins}
        tone="purple"
        value={show(sum(items, paidCents))}
        label="Total Collected"
        note="all invoices, before refunds"
        loading={loading}
      />
    </section>
  );
}

const SERIES = [
  { key: 'sent', label: 'Invoices Sent', bar: 'bg-chart-blue' },
  { key: 'paid', label: 'Paid', bar: 'bg-chart-green' },
  { key: 'overdue', label: 'Overdue', bar: 'bg-chart-red' },
] as const;

/** "Jan 2026": a month of the chosen range, with its year (IP-F21). */
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
/** The months from `from` to `to` (YYYY-MM), both included. */
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  while (`${y}-${String(m).padStart(2, '0')}` <= to && out.length < 25) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  return out;
}
const MONTH_RE = /^\d{4}-\d{2}$/;

/**
 * Invoice Activity: by month, the amounts sent, paid and now overdue. IP-F21 (Octavia, Oct 27):
 * This Year (January to December, the default), Last Year, or a Custom Range of months (at most
 * 24, none after this month, on the firm's calendar), each month labelled with its year.
 */
function ActivityChart({ items, today }: { items: InvoiceListItem[]; today: string }) {
  const zone = useFirmZone();
  const year = Number(today.slice(0, 4));
  const thisMonth = today.slice(0, 7);
  const [range, setRange] = useState<'year' | 'last' | 'custom'>('year');
  const [from, setFrom] = useState(`${year}-01`);
  const [to, setTo] = useState(thisMonth);
  const custom = range === 'custom';
  const problem = !custom
    ? ''
    : !MONTH_RE.test(from) || !MONTH_RE.test(to)
      ? 'Choose both months.'
      : from > to
        ? 'The first month must be on or before the last.'
        : to > thisMonth
          ? 'The last month cannot be after this month.'
          : monthsBetween(from, to).length > 24
            ? 'Choose at most 24 months.'
            : '';
  const months =
    range === 'year'
      ? MONTHS.map((_, m) => `${year}-${String(m + 1).padStart(2, '0')}`)
      : range === 'last'
        ? MONTHS.map((_, m) => `${year - 1}-${String(m + 1).padStart(2, '0')}`)
        : problem
          ? []
          : monthsBetween(from, to);
  // R17: Paid is the money received in the month (Payment Methods' months), as Paid This Month.
  const last = months[months.length - 1];
  const collected = useCollected(
    'activity',
    months[0] && last
      ? { from: `${months[0]}-01`, to: monthEnd(last) < today ? monthEnd(last) : today }
      : null,
  );
  // R17: money that could not be loaded is not $0 paid: its bars are left out, and the card says so.
  const series = collected.isError ? SERIES.filter((s) => s.key !== 'paid') : SERIES;
  const at = (ym: string) => ({
    sent: items
      .filter((i) => i.issuedAt && firmMonth(i.issuedAt, zone) === ym)
      .reduce((n, i) => n + i.totalCents, 0),
    paid: inMonth(collected.data, ym),
    overdue: items
      .filter((i) => i.overdue && i.dueOn && monthOf(i.dueOn) === ym)
      .reduce((n, i) => n + i.balanceDueCents, 0),
  });
  const data = months.map(at);
  const max = Math.max(0, ...data.flatMap((d) => [d.sent, d.paid, d.overdue]));
  // Round the top of the axis up to a tidy step so the ticks read well.
  const step = max <= 0 ? 0 : 10 ** Math.floor(Math.log10(max / 4));
  const top = max <= 0 ? 0 : Math.ceil(max / 4 / step) * step * 4;
  const ticks = [4, 3, 2, 1, 0].map((n) => (top * n) / 4);
  const span = months.length
    ? `${monthLabel(months[0]!)} – ${monthLabel(months[months.length - 1]!)}`
    : '';
  return (
    <section className={card} aria-labelledby="inv-activity" data-testid="invoice-activity">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="inv-activity" className="font-display text-lg font-bold text-heading">
          Invoice Activity
        </h2>
        <Select
          label="Activity range"
          hideLabel
          value={range}
          onChange={(e) => setRange(e.target.value as typeof range)}
          options={[
            { value: 'year', label: `This Year (${year})` },
            { value: 'last', label: `Last Year (${year - 1})` },
            { value: 'custom', label: 'Custom Range…' },
          ]}
        />
      </div>
      {custom ? (
        <div className="mb-3 grid gap-2" data-testid="activity-custom">
          <Input
            label="First month"
            type="month"
            value={from}
            max={thisMonth}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Input
            label="Last month"
            type="month"
            value={to}
            max={thisMonth}
            onChange={(e) => setTo(e.target.value)}
          />
          {problem ? (
            <p role="alert" className="text-sm text-danger">
              {problem}
            </p>
          ) : null}
        </div>
      ) : null}
      {!problem && collected.isError ? (
        <p role="alert" className="mb-2 flex flex-wrap items-center gap-2 text-sm text-danger">
          Payments could not be loaded, so Paid is left out.
          <button
            type="button"
            className="font-medium text-link"
            disabled={collected.isFetching}
            onClick={() => void collected.refetch()}
          >
            Try again
          </button>
        </p>
      ) : null}
      <p className="mb-2 flex flex-wrap gap-4 text-xs text-text">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span aria-hidden className={`size-2.5 rounded-full ${s.bar}`} /> {s.label}
          </span>
        ))}
      </p>
      {problem ? null : top === 0 && collected.isPending ? (
        <p className={quiet}>Loading…</p>
      ) : top === 0 ? (
        <p className={quiet}>
          {collected.isError ? 'No invoices sent' : 'No invoices sent or paid'} from {span}.
        </p>
      ) : (
        <div className="flex gap-2">
          <ul className="flex h-40 flex-col justify-between text-right text-[10px] text-muted">
            {ticks.map((t) => (
              <li key={t} className="leading-none">
                {compact.format(t / 100)}
              </li>
            ))}
          </ul>
          <div className="min-w-0 flex-1">
            <ul
              className="flex h-40 items-end gap-0.5 border-b border-divider sm:gap-1"
              role="img"
              aria-label={`Invoice activity, ${span}`}
            >
              {data.map((d, i) => (
                <li
                  key={months[i]}
                  className="flex h-full min-w-0 flex-1 items-end justify-center gap-px"
                >
                  {series.map((s) => (
                    <span
                      key={s.key}
                      className={`w-1 rounded-t-sm sm:w-1.5 ${s.bar}`}
                      style={{ height: `${(Math.max(0, d[s.key]) / top) * 100}%` }}
                      title={`${monthLabel(months[i]!)} ${s.label}: ${money(d[s.key])}`}
                    />
                  ))}
                </li>
              ))}
            </ul>
            <ul
              className="mt-1 flex gap-0.5 text-[10px] text-muted sm:gap-1"
              data-testid="activity-months"
            >
              {/* R17: each name keeps its bars' width and centre; past 12 months, every other one. */}
              {months.map((m, i) => (
                <li
                  key={m}
                  className="flex min-w-0 flex-1 flex-col items-center whitespace-nowrap tracking-tight"
                >
                  {months.length <= 12 || i % 2 === 0 ? (
                    <span>{MONTHS[Number(m.slice(5, 7)) - 1]}</span>
                  ) : (
                    <span aria-hidden>&nbsp;</span>
                  )}
                  {i === 0 || m.endsWith('-01') ? <span>{m.slice(0, 4)}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Payment Status: how many invoices are in each status. IP-F21 (Octavia, Oct 27): over All
 * Invoices, This Year, Last Year or a Custom Range of invoice dates (on the firm's calendar), and
 * for every status or one (All resets), the two together.
 */
function StatusChart({ items, today }: { items: InvoiceListItem[]; today: string }) {
  const zone = useFirmZone();
  const year = today.slice(0, 4);
  const last = String(Number(year) - 1);
  const [range, setRange] = useState<'all' | 'year' | 'last' | 'custom'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [only, setOnly] = useState<InvoiceView | ''>('');
  const problem =
    range === 'custom' && from && to && from > to
      ? 'The start date must be on or before the end date.'
      : '';
  const inRange = (day: string) =>
    range === 'all'
      ? true
      : range === 'year'
        ? day.startsWith(year)
        : range === 'last'
          ? day.startsWith(last)
          : (!from || day >= from) && (!to || day <= to);
  // R17: a deleted draft (kept as archived) is not an invoice to count; the Draft tab leaves it out too.
  const list = problem
    ? []
    : items.filter(
        (i) =>
          !(i.status === 'DRAFT' && i.archivedAt) &&
          inRange(invoiceDay(i, zone)) &&
          (!only || inView(i, only)),
      );
  const segments = VIEW_ORDER.filter((v) => !only || v === only).map((v) => ({
    label: VIEW_LABEL[v],
    value: list.filter((i) => (only ? true : viewOf(i) === v)).length,
    tone: VIEW_CHART[v],
  }));
  return (
    <section className={card} aria-labelledby="inv-status" data-testid="invoice-status-chart">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="inv-status" className="font-display text-lg font-bold text-heading">
          Payment Status
        </h2>
        <div className="flex flex-wrap gap-2">
          <Select
            label="Invoices counted"
            hideLabel
            value={range}
            onChange={(e) => setRange(e.target.value as typeof range)}
            options={[
              { value: 'all', label: 'All Invoices' },
              { value: 'year', label: `This Year (${year})` },
              { value: 'last', label: `Last Year (${last})` },
              { value: 'custom', label: 'Custom Range…' },
            ]}
          />
          <Select
            label="Status counted"
            hideLabel
            value={only}
            onChange={(e) => setOnly(e.target.value as InvoiceView | '')}
            options={[
              { value: '', label: 'All Statuses' },
              ...VIEW_ORDER.map((v) => ({ value: v, label: VIEW_LABEL[v] })),
            ]}
          />
        </div>
      </div>
      {range === 'custom' ? (
        <div className="mb-3 grid gap-2" data-testid="status-custom">
          <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          {problem ? (
            <p role="alert" className="text-sm text-danger">
              {problem}
            </p>
          ) : null}
        </div>
      ) : null}
      {/* The legend drops under the ring when the card is narrow, as eight rows do not fit beside it. */}
      <div className="[&_figure>ul]:min-w-44 [&_figure>ul]:gap-1.5 [&_li]:text-xs">
        <DonutChart
          segments={segments}
          centerValue={list.length}
          centerLabel="Invoices"
          size="sm"
          legend
          showPercent
          emptyText={only || range !== 'all' ? 'No invoices match.' : 'No invoices yet.'}
        />
      </div>
    </section>
  );
}

const METHOD_TONE: Record<PaymentMethodKey, 'blue' | 'navy' | 'green' | 'purple' | 'grey'> = {
  CARD: 'blue',
  ACH: 'navy',
  CASH: 'green',
  CHECK: 'purple',
  OTHER: 'grey',
};

/**
 * Payment Methods (IP-F20, Octavia's D1): the money collected this year by method, Stripe's and
 * the payments recorded by hand alike (`api.invoices.paymentMethods`). The dropdown offers All,
 * Card, Cash and ACH, plus Check and Other once the firm has taken them.
 */
function MethodsChart() {
  const q = useApiQuery([...INV_KEY, 'payment-methods'], () => api.invoices.paymentMethods());
  const [method, setMethod] = useState<'ALL' | PaymentMethodKey>('ALL');
  const items = q.data?.items ?? [];
  const offered: PaymentMethodKey[] = [
    'CARD',
    'CASH',
    'ACH',
    ...(['CHECK', 'OTHER'] as const).filter((m) => items.some((i) => i.method === m)),
  ];
  const shown = method === 'ALL' ? items : items.filter((i) => i.method === method);
  const total = shown.reduce((n, i) => n + i.amountCents, 0);
  return (
    <section className={card} aria-labelledby="inv-methods" data-testid="invoice-methods-chart">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="inv-methods" className="font-display text-lg font-bold text-heading">
            Payment Methods
          </h2>
          {/* R17: the days the amounts cover (this year to today, on the firm's calendar). */}
          {q.data ? (
            <p className="text-xs text-muted" data-testid="methods-range">
              {dayText(q.data.from)} – {dayText(q.data.to)}
            </p>
          ) : null}
        </div>
        <Select
          label="Payment method"
          hideLabel
          value={method}
          onChange={(e) => setMethod(e.target.value as 'ALL' | PaymentMethodKey)}
          options={[
            { value: 'ALL', label: 'All' },
            ...offered.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] })),
          ]}
        />
      </div>
      <DonutChart
        segments={shown.map((i) => ({
          label: PAYMENT_METHOD_LABELS[i.method],
          value: Math.round(i.amountCents / 100),
          tone: METHOD_TONE[i.method],
        }))}
        centerValue={q.data ? moneyWhole(total) : '—'}
        centerLabel="Collected"
        legend
        emptyText={
          q.isError
            ? 'Payment methods are not available right now. Try again in a moment.'
            : q.isPending
              ? 'Loading…'
              : method === 'ALL'
                ? 'No payments collected this year yet.'
                : `No ${PAYMENT_METHOD_LABELS[method]} payments this year yet.`
        }
      />
    </section>
  );
}

type Tab = 'ALL' | 'ARCHIVED' | InvoiceView;
const TAB_IDS = new Set<string>([...VIEW_ORDER, 'ARCHIVED']);
const SIZES = [10, 25, 50];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The views of an OPEN invoice: unpaid, whether due later, soon or overdue. */
const OUTSTANDING_VIEWS: readonly string[] = [
  'OPEN',
  'SENT',
  'PARTIALLY_PAID',
  'DUE_SOON',
  'DUE_TOMORROW',
  'DUE_TODAY',
  'OVERDUE',
];

function InvoiceTable({
  items,
  today,
  initialStatus = '',
  loading,
  failed,
  portalBase,
  onNotice,
}: {
  items: InvoiceListItem[];
  portalBase: string;
  /** The firm's calendar date (IP-F06). */
  today: string;
  initialStatus?: string;
  loading: boolean;
  failed: boolean;
  onNotice: (text: string, tone: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const zone = useFirmZone();
  const { role, firm } = useFirm();
  const canChange = role === 'OWNER' || role === 'ADMIN';
  // IP-F11 (Octavia, Oct 27): the tab, filters, search and page are kept in the address, so Back
  // from a record or another module (SH1) finds the list as it was left.
  const params = useSearchParams();
  const said = (k: string) => params.get(k) ?? '';
  const [tab, setTab] = useState<Tab>(() =>
    TAB_IDS.has(said('tab')) ? (said('tab') as Tab) : 'ALL',
  );
  const [clientId, setClientId] = useState(() => said('client'));
  const [service, setService] = useState(() => said('service'));
  const [status, setStatus] = useState(() => said('status') || initialStatus);
  // I-N10: how money came in.
  const [method, setMethod] = useState(() =>
    (METHOD_OPTIONS as readonly string[]).includes(said('method')) ? said('method') : '',
  );
  const [from, setFrom] = useState(() => (DAY_RE.test(said('from')) ? said('from') : ''));
  const [to, setTo] = useState(() => (DAY_RE.test(said('to')) ? said('to') : ''));
  const [search, setSearch] = useState(() => said('q'));
  const [page, setPage] = useState(() => Math.max(1, Number(said('page')) || 1));
  const [size, setSize] = useState(() =>
    SIZES.includes(Number(said('size'))) ? Number(said('size')) : 10,
  );
  // Invoices Review 3 R19: written with Next's own history state (useListReturn), so browser Back
  // from an invoice reopens the list with its search and filters, not as it first loaded; the
  // invoice's Back to Invoices & Payments opens this address too, and the scroll comes back.
  const pathname = usePathname();
  const listQuery = mergeListQuery(
    params.toString(),
    {
      tab: tab === 'ALL' ? '' : tab,
      client: clientId,
      service,
      method,
      status,
      from,
      to,
      q: search.trim(),
      page: page > 1 ? String(page) : '',
      size: size !== 10 ? String(size) : '',
    },
    {},
  );
  useListReturn(INVOICE_LIST_KEY, `${pathname}${listQuery}`, !loading);
  const [selected, setSelected] = useState<string[]>([]);
  const [canceling, setCanceling] = useState<InvoiceListItem>();
  // IP-F10: Archive, Delete (a draft never sent: archived) and Restore, each confirmed.
  const [archiving, setArchiving] = useState<{
    i: InvoiceListItem;
    how: 'archive' | 'delete' | 'restore';
  }>();
  const [correcting, setCorrecting] = useState<InvoiceListItem>();
  // I-N08: Preview opens on screen, not as a file.
  const [previewing, setPreviewing] = useState<string>();
  // IP-F09: the row menu's dialogs.
  const [historyFor, setHistoryFor] = useState<{ i: InvoiceListItem; kind: InvoiceHistoryKind }>();
  const [messageFor, setMessageFor] = useState<{ i: InvoiceListItem; reminder: boolean }>();
  const toOrigin = useOriginNavigate();
  // Download PDF (I-N08: Preview is on screen, InvoicePreviewDialog).
  const pdf = async (i: InvoiceListItem) => {
    try {
      const link = await api.invoices.pdf(i.id);
      const save = document.createElement('a');
      save.href = link.url;
      save.download = `${i.number}.pdf`;
      save.rel = 'noopener';
      save.click();
    } catch (e) {
      onNotice(errorMessage(e, INVOICE_ERRORS), 'error');
    }
  };
  const [busy, setBusy] = useState(false);

  // E01b: a client chosen from elsewhere (Terms' Payment Schedule View All) may have no invoices
  // yet; the Client select still names that client, with its empty list, not All Clients.
  const unlisted = !loading && clientId && !items.some((i) => i.client.id === clientId);
  const chosen = useApiQuery([...INV_KEY, 'chosen-client', unlisted ? clientId : ''], () =>
    unlisted ? api.clients.get(clientId) : Promise.resolve(null),
  );
  const names = new Map(items.map((i) => [i.client.id, i.client.displayName]));
  if (unlisted) names.set(clientId, chosen.data?.displayName ?? 'Selected client');
  const clients = [...names.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([value, label]) => ({ value, label }));
  const services = [...new Set(items.map((i) => i.service?.title ?? i.title))].sort();
  const term = search.trim().toLowerCase();
  const filtered = items.filter((i) => {
    const day = invoiceDay(i, zone);
    return (
      (!clientId || i.client.id === clientId) &&
      (!service || (i.service?.title ?? i.title) === service) &&
      (!status ||
        (status === 'OUTSTANDING'
          ? OUTSTANDING_VIEWS.includes(viewOf(i))
          : inView(i, status as InvoiceView))) &&
      (!method || i.paymentMethods.includes(method as InvoiceListItem['paymentMethods'][number])) &&
      (!from || day >= from) &&
      (!to || day <= to) &&
      (!term || `${i.number} ${i.client.displayName} ${i.title}`.toLowerCase().includes(term))
    );
  });
  // IP-F10: archived invoices only on the Archived tab (the cards and charts count them all).
  const live = filtered.filter((i) => !i.archivedAt);
  const rows =
    tab === 'ARCHIVED'
      ? filtered.filter((i) => i.archivedAt)
      : tab === 'ALL'
        ? live
        : live.filter((i) => inView(i, tab));
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * size, current * size);
  const tabs = [
    { id: 'ALL', label: 'All Invoices', count: live.length },
    ...VIEW_ORDER.map((v) => ({
      id: v,
      label: VIEW_LABEL[v],
      count: live.filter((i) => inView(i, v)).length,
    })),
    { id: 'ARCHIVED', label: 'Archived', count: filtered.filter((i) => i.archivedAt).length },
  ];
  const clear = () => {
    setClientId('');
    setService('');
    setStatus('');
    setMethod('');
    setFrom('');
    setTo('');
    setSearch('');
    setPage(1);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: [...INV_KEY] });
  const drafts = items.filter((i) => selected.includes(i.id) && i.status === 'DRAFT');
  // Invoices R08 (the lead's Dec 25 answer): the bulk send asks first too (BulkSendDialog).
  const [bulkAsk, setBulkAsk] = useState(false);
  const sendDrafts = async (send: readonly BulkDraft[], emailClient: boolean) => {
    setBusy(true);
    let sent = 0;
    let problem = '';
    for (const d of send) {
      try {
        await api.invoices.send(d.id, { emailClient });
        sent += 1;
      } catch (e) {
        problem ||= `${d.number}: ${errorMessage(e, INVOICE_ERRORS)}`;
      }
    }
    setBusy(false);
    setBulkAsk(false);
    setSelected([]);
    await refresh();
    const done = `${emailClient ? 'Sent' : 'Published'} ${sent} invoice${sent === 1 ? '' : 's'}${emailClient ? '' : ' to the client portal only'}.`;
    onNotice(problem ? `${done} ${problem}` : done, problem ? 'error' : 'success');
  };
  // Invoices Review 3 R08: a send from the list asks first (SendInvoiceDialog): where it goes,
  // by which channel and when. A draft with a later send day is scheduled, not sent.
  const [sending, setSending] = useState<{ invoice: InvoiceListItem; action: SendAction } | null>(
    null,
  );
  const later = (i: InvoiceListItem) => !!i.scheduledFor && i.scheduledFor > today;
  // IP-F10 (Octavia, Oct 27): the invoice again to its client, and its payment page's link.
  // Invoices Review 3 R07: Resend first shows the last send and its recipient (ResendDialog).
  const [resending, setResending] = useState<InvoiceListItem | null>(null);
  const payLink = (i: InvoiceListItem) =>
    portalBase && firm ? `${portalBase.replace(/\/$/, '')}/${firm.slug}/invoices/${i.id}` : '';
  const copyLink = async (i: InvoiceListItem) => {
    try {
      await navigator.clipboard.writeText(payLink(i));
      onNotice(
        `Payment link for ${i.number} copied. It opens the invoice in the client's portal, after sign-in.`,
        'success',
      );
    } catch {
      onNotice('The link could not be copied. Use the Payment Link Generator.', 'error');
    }
  };
  const menu = (i: InvoiceListItem): ActionMenuSection[] => {
    const open = i.status === 'OPEN';
    const draft = i.status === 'DRAFT';
    const scheduled = i.status === 'SCHEDULED';
    const cancelable = (draft || i.status === 'SCHEDULED' || open) && paidCents(i) === 0;
    // IP-F08: a scheduled invoice, or an open one with something to pay, keeps its number.
    const correctable = i.status === 'SCHEDULED' || (open && i.balanceDueCents > 0);
    // IP-F09: a reminder for money still owed on an invoice the client already has.
    const remindable = open && i.balanceDueCents > 0;
    const withService = i.service ? `&engagementId=${i.service.id}` : '';
    return [
      ...(canChange && remindable
        ? [
            {
              title: 'Remind',
              items: [
                {
                  label: 'Send Reminder',
                  icon: BellRinging,
                  onSelect: () => setMessageFor({ i, reminder: true }),
                },
              ],
            },
          ]
        : []),
      {
        title: 'Invoice',
        items: [
          { label: 'View Invoice', icon: Eye, onSelect: () => router.push(`/invoices/${i.id}`) },
          {
            label: 'Preview Invoice',
            icon: FileMagnifyingGlass,
            onSelect: () => setPreviewing(i.id),
          },
          { label: 'Download PDF', icon: FilePdf, onSelect: () => void pdf(i) },
          // I-N06: a scheduled one, or a sent one with nothing paid, too.
          ...(canChange && canEditInvoice(i)
            ? [
                {
                  label: 'Edit Invoice',
                  icon: PencilSimple,
                  onSelect: () => router.push(`/invoices/${i.id}/edit`),
                },
              ]
            : []),
          ...(canChange && correctable
            ? [
                {
                  label: 'Correct Dates',
                  icon: CalendarBlank,
                  onSelect: () => setCorrecting(i),
                },
              ]
            : []),
          ...(canChange
            ? [
                {
                  label: 'Duplicate Invoice',
                  icon: Copy,
                  onSelect: () => router.push(`/invoices/new?copyFrom=${i.id}`),
                },
              ]
            : []),
        ],
      },
      ...(canChange && (draft || scheduled || remindable)
        ? [
            {
              title: 'Send & Collect',
              items: draft
                ? later(i)
                  ? [
                      {
                        label: 'Schedule Send',
                        icon: PaperPlaneTilt,
                        onSelect: () => setSending({ invoice: i, action: 'SCHEDULE' }),
                      },
                    ]
                  : [
                      {
                        label: 'Send to Client',
                        icon: PaperPlaneTilt,
                        onSelect: () => setSending({ invoice: i, action: 'SEND' }),
                      },
                      {
                        label: 'Publish to Portal',
                        icon: PaperPlaneTilt,
                        onSelect: () => setSending({ invoice: i, action: 'PUBLISH' }),
                      },
                    ]
                : scheduled
                  ? // Q24 (I-N03): a scheduled invoice can go now instead of on its day.
                    [
                      {
                        label: 'Send Now',
                        icon: PaperPlaneTilt,
                        onSelect: () => setSending({ invoice: i, action: 'SEND_NOW' }),
                      },
                    ]
                  : [
                      {
                        label: 'Resend Invoice',
                        icon: PaperPlaneTilt,
                        onSelect: () => setResending(i),
                      },
                      ...(payLink(i)
                        ? [
                            {
                              label: 'Copy Payment Link',
                              icon: LinkSimple,
                              onSelect: () => void copyLink(i),
                            },
                          ]
                        : []),
                    ],
            },
          ]
        : []),
      {
        title: 'Payments',
        items: [
          ...(canChange && open
            ? [
                {
                  label: 'Record Payment',
                  icon: Receipt,
                  onSelect: () => router.push(`/invoices/record-payment?invoice=${i.id}`),
                },
              ]
            : []),
          {
            label: 'View Payments',
            icon: ListBullets,
            onSelect: () => router.push(`/invoices/${i.id}#payments`),
          },
          // IP-F10: a receipt or a refund is per payment, on the invoice's Payments (which offers
          // each only where the payment allows it: gone through, refundable, within what is left).
          ...(canChange && paidCents(i) > 0
            ? [
                {
                  label: 'Send Receipt',
                  icon: Receipt,
                  onSelect: () => router.push(`/invoices/${i.id}#payments`),
                },
                {
                  label: 'Issue Refund',
                  icon: ArrowCounterClockwise,
                  onSelect: () => router.push(`/invoices/${i.id}#payments`),
                },
              ]
            : []),
        ],
      },
      {
        title: 'Client & Follow-Up',
        items: [
          {
            label: 'View Client Profile',
            icon: User,
            onSelect: () => router.push(`/clients/${i.client.id}`),
          },
          // The firm cannot sign in as the client: this opens the client's portal access.
          {
            label: 'View Client Portal',
            icon: Globe,
            onSelect: () => toOrigin(`/clients/${i.client.id}#portal`),
          },
          // IP-F11 with SH5: the composer for this client, the invoice as the subject.
          {
            label: 'Send Message',
            icon: ChatCircleDots,
            onSelect: () => setMessageFor({ i, reminder: false }),
          },
          {
            label: 'Create Task',
            icon: CheckSquare,
            onSelect: () =>
              toOrigin(
                newTaskHref({
                  clientId: i.client.id,
                  engagementId: i.service?.id,
                  // I-P01: the task is about this invoice; R11: and keeps a link to it.
                  invoice: i.number,
                  invoiceId: i.id,
                }),
              ),
          },
          {
            label: 'Schedule Follow-Up',
            icon: CalendarPlus,
            // Invoices Review 3 R06: the appointment is about this invoice, and keeps its link.
            onSelect: () =>
              toOrigin(`/calendar/new?clientId=${i.client.id}&invoiceId=${i.id}${withService}`),
          },
          ...(canChange
            ? [
                {
                  label: 'Add Note',
                  icon: NotePencil,
                  onSelect: () => setHistoryFor({ i, kind: 'NOTE' }),
                },
                {
                  label: 'Log Activity',
                  icon: Phone,
                  onSelect: () => setHistoryFor({ i, kind: 'ACTIVITY_LOGGED' }),
                },
              ]
            : []),
        ],
      },
      ...(canChange && (manage(i).length || (cancelable && !i.archivedAt))
        ? [
            {
              title: 'Manage Invoice',
              items: [
                ...(cancelable && !i.archivedAt
                  ? [
                      {
                        label: 'Cancel Invoice',
                        icon: Prohibit,
                        danger: true,
                        onSelect: () => setCanceling(i),
                      },
                    ]
                  : []),
                ...manage(i),
              ],
            },
          ]
        : []),
    ];
  };
  /**
   * IP-F10: never deleted. Archive a draft (paid and canceled ones once the database allows it);
   * Delete a never-sent draft.
   */
  const manage = (i: InvoiceListItem) =>
    i.archivedAt
      ? [
          {
            label: 'Restore Invoice',
            icon: ArrowCounterClockwise,
            onSelect: () => setArchiving({ i, how: 'restore' }),
          },
        ]
      : [
          ...(i.status === 'DRAFT'
            ? [
                {
                  label: 'Archive Invoice',
                  icon: Archive,
                  onSelect: () => setArchiving({ i, how: 'archive' }),
                },
              ]
            : []),
          ...(i.status === 'DRAFT' && !i.sentAt && !i.issuedAt
            ? [
                {
                  label: 'Delete Draft',
                  icon: Trash,
                  danger: true,
                  onSelect: () => setArchiving({ i, how: 'delete' }),
                },
              ]
            : []),
        ];
  const actions = (i: InvoiceListItem) => (
    <ActionMenu
      label={`Actions for ${i.number}`}
      align="right"
      trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-5" />}
      sections={menu(i)}
    />
  );
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const allShown = shown.length > 0 && shown.every((i) => selected.includes(i.id));

  return (
    <section className={card} aria-label="Invoices" data-testid="invoice-list">
      <Tabs
        variant="underline"
        label="Invoice views"
        items={tabs}
        value={tab}
        onChange={(id) => {
          setTab(id as Tab);
          setPage(1);
        }}
      />
      <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)_auto]">
        <Select
          label="Client"
          value={clientId}
          onChange={(e) => {
            setClientId(e.target.value);
            setPage(1);
          }}
          options={[{ value: '', label: 'All Clients' }, ...clients]}
        />
        <Select
          label="Service Type"
          value={service}
          onChange={(e) => {
            setService(e.target.value);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Services' },
            ...services.map((s) => ({ value: s, label: s })),
          ]}
        />
        <Select
          label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'OUTSTANDING', label: 'Outstanding (unpaid)' },
            ...VIEW_ORDER.map((v) => ({ value: v, label: VIEW_LABEL[v] })),
          ]}
        />
        <Select
          label="Payment Method"
          value={method}
          onChange={(e) => {
            setMethod(e.target.value);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Methods' },
            ...METHOD_OPTIONS.map((m) => ({ value: m, label: METHOD_LABEL[m] })),
          ]}
        />
        <div className="grid grid-cols-2 gap-2">
          <Input
            label="From"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
          <Input
            label="To"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <label className="relative flex flex-col gap-1 self-end">
          <span className="sr-only">Search invoices</span>
          <MagnifyingGlass
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search invoices, clients, or invoice #..."
            className="min-h-11 w-full rounded-control border border-control-border bg-surface pr-3 pl-9 text-sm"
          />
        </label>
        <button type="button" className={`${linkBtn} self-end pb-3 text-danger!`} onClick={clear}>
          Clear
        </button>
      </div>
      {canChange && selected.length > 0 ? (
        <div className="mt-3">
          <BulkBar
            count={selected.length}
            noun="invoices"
            actions={
              drafts.length > 0 && !busy
                ? [
                    {
                      label: `Send ${drafts.length} draft${drafts.length === 1 ? '' : 's'}`,
                      icon: PaperPlaneTilt,
                      onClick: () => setBulkAsk(true),
                    },
                  ]
                : []
            }
          />
        </div>
      ) : null}
      {loading ? (
        <p className={`${quiet} mt-4`}>Loading invoices…</p>
      ) : rows.length === 0 ? (
        <p className={`${quiet} mt-4`}>
          {failed
            ? 'Invoices could not be loaded.'
            : items.length === 0
              ? 'No invoices yet.'
              : 'No invoices match these filters.'}
        </p>
      ) : (
        <>
          {status === 'OUTSTANDING' ? (
            // The dashboard's Outstanding Invoices adds up the same balances (Octavia's K6).
            <p className="mt-4 text-sm text-heading" data-testid="outstanding-total">
              {rows.length} unpaid invoice{rows.length === 1 ? '' : 's'} Â·{' '}
              <span className="font-semibold">
                {money(
                  rows.reduce((sum, i) => sum + i.balanceDueCents, 0),
                  rows[0]?.currency,
                )}
              </span>{' '}
              outstanding
            </p>
          ) : null}
          <div className="mt-4 hidden overflow-x-auto xl:block">
            <table
              className="w-full text-left text-xs 2xl:text-sm [&_td]:px-1.5 [&_th]:px-1.5"
              data-testid="invoices-table"
            >
              <caption className="sr-only">Invoices</caption>
              <thead className="bg-canvas text-xs text-heading">
                <tr>
                  <th className="p-2">
                    <input
                      type="checkbox"
                      aria-label="Select every invoice on this page"
                      checked={allShown}
                      onChange={() =>
                        setSelected(
                          allShown
                            ? selected.filter((id) => !shown.some((i) => i.id === id))
                            : [...new Set([...selected, ...shown.map((i) => i.id)])],
                        )
                      }
                      className="size-4"
                    />
                  </th>
                  <th className="p-2 font-semibold">Invoice #</th>
                  <th className="p-2 font-semibold">Client Name</th>
                  <th className="p-2 font-semibold">Service</th>
                  <th className="p-2 font-semibold">Invoice Date</th>
                  <th className="p-2 font-semibold">Due Date</th>
                  <th className="p-2 text-right font-semibold">Amount</th>
                  <th className="p-2 text-right font-semibold">Paid</th>
                  <th className="p-2 text-right font-semibold">Balance</th>
                  <th className="p-2 font-semibold">Status</th>
                  <th className="p-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => (
                  <tr key={i.id} className="border-b border-divider" data-testid="invoice-row">
                    <td className="p-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${i.number}`}
                        checked={selected.includes(i.id)}
                        onChange={() => toggle(i.id)}
                        className="size-4"
                      />
                    </td>
                    <td className="p-2 font-semibold whitespace-nowrap">
                      <Link href={`/invoices/${i.id}`} className="text-link">
                        {i.number}
                      </Link>
                    </td>
                    <td className="p-2">{i.client.displayName}</td>
                    <td className="p-2">{i.service?.title ?? i.title}</td>
                    <td className="p-2 whitespace-nowrap">{dayText(invoiceDay(i, zone))}</td>
                    <td className="p-2 whitespace-nowrap">{dayText(i.dueOn)}</td>
                    <td className="p-2 text-right">{money(i.totalCents, i.currency)}</td>
                    <td className={`p-2 text-right ${paidCents(i) > 0 ? 'text-success' : ''}`}>
                      {money(paidCents(i), i.currency)}
                    </td>
                    <td className="p-2 text-right">{money(i.balanceDueCents, i.currency)}</td>
                    <td className="p-2">
                      <ViewPill invoice={i} />
                    </td>
                    <td className="p-2">{actions(i)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-4 flex flex-col gap-3 xl:hidden" data-testid="invoices-cards">
            {shown.map((i) => (
              <li
                key={i.id}
                className="flex flex-col gap-2 rounded-lg border border-divider p-3"
                data-testid="invoice-card"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/invoices/${i.id}`} className="font-semibold text-link">
                    {i.number}
                  </Link>
                  {actions(i)}
                </div>
                <p className="wrap-anywhere">
                  <span className="font-medium text-heading">{i.client.displayName}</span> ·{' '}
                  {i.service?.title ?? i.title}
                </p>
                <p className="text-sm text-muted">
                  Due {dayText(i.dueOn)} · {money(i.totalCents, i.currency)} · Balance{' '}
                  {money(i.balanceDueCents, i.currency)}
                </p>
                <ViewPill invoice={i} />
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <Pagination
              page={current}
              onPage={setPage}
              pageCount={pages}
              summary={`Showing ${(current - 1) * size + 1}–${Math.min(current * size, rows.length)} of ${rows.length} invoices`}
              pageSize={size}
              pageSizes={[10, 25, 50]}
              onPageSize={(n) => {
                setSize(n);
                setPage(1);
              }}
            />
          </div>
        </>
      )}
      {canceling ? (
        <InvoiceCancelForm invoice={canceling} onClose={() => setCanceling(undefined)} />
      ) : null}
      {archiving ? (
        <ArchiveDialog
          invoice={archiving.i}
          how={archiving.how}
          onClose={() => setArchiving(undefined)}
          onDone={(text) => {
            setArchiving(undefined);
            onNotice(text, 'success');
          }}
        />
      ) : null}
      {historyFor ? (
        <InvoiceHistoryForm
          invoice={historyFor.i}
          kind={historyFor.kind}
          onClose={() => setHistoryFor(undefined)}
          onDone={(text) => onNotice(text, 'success')}
        />
      ) : null}
      {bulkAsk && drafts.length > 0 ? (
        <BulkSendDialog
          drafts={drafts}
          today={today}
          onClose={() => setBulkAsk(false)}
          onConfirm={sendDrafts}
        />
      ) : null}
      {sending ? (
        <SendInvoiceDialog
          invoice={{
            id: sending.invoice.id,
            number: sending.invoice.number,
            clientName: sending.invoice.client.displayName,
            sendOn: sending.invoice.scheduledFor,
          }}
          action={sending.action}
          onClose={() => setSending(null)}
          onDone={(_what, text) => {
            setSending(null);
            void refresh();
            onNotice(text, 'success');
          }}
        />
      ) : null}
      {resending ? (
        <ResendDialog
          invoice={resending}
          onClose={() => setResending(null)}
          onDone={(text) => onNotice(text, 'success')}
        />
      ) : null}
      {messageFor ? (
        <NewMessageDialog
          clientId={messageFor.i.client.id}
          clientName={messageFor.i.client.displayName}
          subject={
            messageFor.reminder
              ? `Reminder: invoice ${messageFor.i.number}, ${money(messageFor.i.balanceDueCents)} due${
                  messageFor.i.dueOn ? ` ${dayText(messageFor.i.dueOn)}` : ''
                }`
              : `Invoice ${messageFor.i.number}`
          }
          onClose={() => setMessageFor(undefined)}
          onSent={() => {
            setMessageFor(undefined);
            onNotice('Message sent.', 'success');
          }}
        />
      ) : null}
      {previewing ? (
        <InvoicePreviewDialog invoiceId={previewing} onClose={() => setPreviewing(undefined)} />
      ) : null}
      {correcting ? (
        <InvoiceCorrectForm
          invoice={correcting}
          today={today}
          onClose={() => setCorrecting(undefined)}
          onDone={(text) => onNotice(text, 'success')}
        />
      ) : null}
    </section>
  );
}

/** Invoices Review 2 I-N10: the list's Payment Method filter (money in by card, cash, ACH, check). */
const METHOD_OPTIONS = ['CARD', 'CASH', 'ACH', 'CHECK'] as const;
const METHOD_LABEL: Record<(typeof METHOD_OPTIONS)[number], string> = {
  CARD: 'Card',
  CASH: 'Cash',
  ACH: 'ACH',
  CHECK: 'Check',
};

function Side({ paymentsEnabled, loaded }: { paymentsEnabled?: boolean; loaded: boolean }) {
  const links = [
    { href: '/invoices/new', label: 'Create Invoice', icon: FileText, change: true },
    { href: '/invoices/record-payment', label: 'Record Payment', icon: Receipt, change: true },
    // I-N09: the invoice templates (Settings > Payments), with Back to this list. R18: Settings >
    // Payments is the Owner's and Admins' (Staff get no access there), so only they see the link.
    {
      href: '/settings/payments#invoice-templates',
      label: 'Invoice Templates',
      icon: Copy,
      change: true,
    },
    { href: '/services-pricing', label: 'Services & Pricing', icon: ListBullets, change: false },
    { href: '/reports', label: 'Payment Reports', icon: ChartBar, change: false },
    // Invoices Review 3 R10: drafts, scheduled, overdue and failed sends, with the next action.
    { href: '/invoices/work-queue', label: 'Billing Work Queue', icon: ListChecks, change: false },
    // IP-F17: the routes the review found missing.
    { href: '/invoices/payments', label: 'View All Payments', icon: ListBullets, change: false },
    {
      href: '/invoices/recurring',
      label: 'Recurring Invoices',
      icon: ArrowsClockwise,
      change: false,
    },
    { href: '/invoices/statement', label: 'Client Statement', icon: Scroll, change: false },
    {
      href: '/invoices/payment-links',
      label: 'Payment Link Generator',
      icon: LinkSimple,
      change: true,
    },
  ];
  return (
    <aside
      className="grid min-w-0 content-start gap-5 sm:grid-cols-2 xl:grid-cols-1"
      aria-label="Invoice tools"
    >
      <section className={card} aria-labelledby="inv-quick">
        <h2 id="inv-quick" className="mb-2 font-display text-lg font-bold text-heading">
          Quick Links
        </h2>
        <ul className="flex flex-col gap-1">
          {links.map((l) => {
            const item = (
              <li key={l.href}>
                {/* IP-F11: another module (Templates, Reports…) opens with Back to Invoices &
                    Payments, which returns to this list with its filters; R19: Create Invoice too. */}
                {l.href.startsWith('/invoices') && l.href !== '/invoices/new' ? (
                  <Link href={l.href} className="flex min-h-9 items-center gap-3 text-sm text-link">
                    <l.icon aria-hidden weight="fill" className="size-5 text-action" />
                    {l.label}
                  </Link>
                ) : (
                  <OriginLink
                    href={l.href}
                    className="flex min-h-9 items-center gap-3 text-sm text-link"
                  >
                    <l.icon aria-hidden weight="fill" className="size-5 text-action" />
                    {l.label}
                  </OriginLink>
                )}
              </li>
            );
            return l.change ? (
              <RequireRole key={l.href} roles={['OWNER', 'ADMIN']}>
                {item}
              </RequireRole>
            ) : (
              item
            );
          })}
        </ul>
      </section>
      <section className={card} aria-labelledby="inv-gateway" data-testid="payment-gateway">
        <h2 id="inv-gateway" className="mb-2 font-display text-lg font-bold text-heading">
          Payment Gateway
        </h2>
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-display text-2xl font-bold text-action">
            <CreditCard aria-hidden weight="fill" className="size-6" /> Stripe
          </span>
          {loaded ? (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${paymentsEnabled ? 'bg-success-soft text-success' : 'bg-warning-soft text-gold'}`}
            >
              {paymentsEnabled ? 'Connected' : 'Not set up'}
            </span>
          ) : null}
        </div>
        <p className="mb-3 text-xs text-muted">
          {!loaded
            ? 'The payment status shows once invoices load.'
            : paymentsEnabled
              ? 'Clients can pay invoices online by card or bank transfer.'
              : 'Clients cannot pay online yet. You can still create and send invoices.'}
        </p>
        <RequireRole roles={['OWNER', 'ADMIN']}>
          <Link href="/settings/payments" className={`${outlined} w-full`}>
            Manage Payment Settings
          </Link>
        </RequireRole>
      </section>
      <section className={card} aria-labelledby="inv-auto">
        <h2 id="inv-auto" className="mb-2 font-display text-lg font-bold text-heading">
          Automations
        </h2>
        <p className="mb-3 text-sm text-muted">
          Payment reminders, overdue notices and receipts run as firm automations.
        </p>
        <Link href="/automations" className={`${outlined} w-full`}>
          <Lightning aria-hidden weight="fill" className="size-5 text-action" /> Manage Automations
        </Link>
      </section>
      <section className={card} aria-labelledby="inv-help">
        <h2
          id="inv-help"
          className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading"
        >
          <Lifebuoy aria-hidden weight="fill" className="size-6 text-danger" /> Need Help?
        </h2>
        <ul className="flex flex-col gap-1 text-sm">
          {/* R18: as Payment Settings above, only for the Owner and Admins. */}
          <RequireRole roles={['OWNER', 'ADMIN']}>
            <li>
              <Link href="/settings/payments" className={linkBtn}>
                Setting Up Payments <ArrowSquareOut aria-hidden className="size-3.5" />
              </Link>
            </li>
          </RequireRole>
          <li>
            <Link href="/services-pricing" className={linkBtn}>
              Services &amp; Pricing <ArrowSquareOut aria-hidden className="size-3.5" />
            </Link>
          </li>
        </ul>
      </section>
    </aside>
  );
}

/**
 * IP-F10 (Rasel, Nov 7): invoices are archived, never deleted. Archive takes a draft, paid or
 * canceled invoice out of the lists (its money still counts); Delete on a draft never sent
 * archives it; Restore brings it back as it was.
 */
function ArchiveDialog({
  invoice: i,
  how,
  onClose,
  onDone,
}: {
  invoice: InvoiceListItem;
  how: 'archive' | 'delete' | 'restore';
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const title =
    how === 'restore' ? 'Restore Invoice' : how === 'delete' ? 'Delete Draft' : 'Archive Invoice';
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (how === 'restore') await api.invoices.restore(i.id);
      else if (how === 'delete') await api.invoices.deleteDraft(i.id);
      else await api.invoices.archive(i.id);
      await qc.invalidateQueries({ queryKey: [...INV_KEY] });
      onDone(
        how === 'restore'
          ? `${i.number} restored.`
          : how === 'delete'
            ? `${i.number} deleted: it is kept under Archived.`
            : `${i.number} archived.`,
      );
    } catch (e) {
      setError(errorMessage(e, INVOICE_ERRORS));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={title}
      subtitle={`${i.number} · ${i.client.displayName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep It
          </Button>
          <Button disabled={busy} onClick={() => void run()}>
            {title}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2 text-sm text-text" data-testid="archive-dialog">
        <p>
          {how === 'restore'
            ? 'It goes back to the invoice lists as it was.'
            : how === 'delete'
              ? 'This draft was never sent. It leaves the lists and is kept under Archived: invoices are never deleted.'
              : 'It leaves the invoice lists and is kept under Archived, and it can be restored.'}
        </p>
        {error ? (
          <p role="alert" className="text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
