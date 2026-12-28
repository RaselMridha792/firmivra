'use client';

import {
  MAX_LEAD_BUSINESS_DAYS,
  type PayrollClientRow,
  type PayrollClientStatus,
  PayrollClientsQuery,
  PayrollClientTab,
  type PayrollMode,
  PayrollOverviewPeriod,
} from '@firmivra/types';
import {
  BulkBar,
  Button,
  type Column,
  DateRangePicker,
  Input,
  KpiCard,
  Modal,
  Select,
  Table,
  Toast,
} from '@firmivra/ui';
import {
  ArrowLeft,
  ArrowsClockwise,
  Calendar,
  ChartBar,
  CurrencyDollar,
  DotsThreeVertical,
  FileText,
  Funnel,
  Gear,
  MagnifyingGlass,
  Plus,
  Plugs,
  UserSwitch,
  UsersThree,
  Warning,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDeferredValue, useEffect, useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { ClientActionMenu } from './client-actions';
import {
  ByProviderCard,
  ProvidersCard,
  ResourcesCard,
  StatusCard,
  UpcomingCard,
  VolumeCard,
} from './payroll-widgets';
import {
  ClientStatusPill,
  CLIENT_STATUS_LABEL,
  FREQUENCY_LABEL,
  FREQUENCY_OPTIONS,
  PAYROLL_ERRORS,
  PAYROLL_KEY,
  PAYROLL_MODES,
  PROVIDER_OPTIONS,
  Selectbox,
  card,
  dayText,
  moneyShort,
  outlined,
  providerState,
  quiet,
} from './payroll-shared';
import { OriginLink } from '../../../../../components/origin-link';
import { pageOf, readListQuery, writeListQuery } from '../../../../../lib/list-query';
import { PAYROLL_VIEW, type PayrollView } from './list-view';
import { daysUntil, useFirmDay } from './firm-day';
import { ServiceDocumentsProvider } from '../../../../../components/service-documents';

const TABS: { id: PayrollClientTab; label: string }[] = [
  { id: 'ALL', label: 'All Clients' },
  { id: 'ON_TRACK', label: 'On Track' },
  { id: 'PROCESSING', label: 'Processing' },
  { id: 'ACTION_REQUIRED', label: 'Action Required' },
  { id: 'PAST_DUE', label: 'Past Due' },
  { id: 'NOT_STARTED', label: 'Not Started' },
  { id: 'UPCOMING', label: 'Upcoming Payroll Runs' },
  // Payroll Review 3 Flow-N1: the prioritized action view, soonest cutoff first.
  { id: 'NEEDS_ATTENTION', label: 'Needs Attention' },
];
const PERIODS: { value: PayrollOverviewPeriod; label: string }[] = [
  { value: 'THIS_MONTH', label: 'This Month' },
  { value: 'LAST_MONTH', label: 'Last Month' },
  { value: 'THIS_QUARTER', label: 'This Quarter' },
  { value: 'THIS_YEAR', label: 'This Year' },
];
/** A view tab that is one status (On Track ... Not Started), as against All, Upcoming and Needs Attention. */
const isStatusTab = (t: PayrollClientTab) =>
  t !== 'ALL' && t !== 'UPCOMING' && t !== 'NEEDS_ATTENTION';

const BLANK = {
  clientType: '',
  providerKey: '',
  frequency: '',
  status: '',
  assignedUserId: '',
  syncStatus: '',
  nextFrom: '',
  nextTo: '',
};

/** The filters of a view from the address; a value the API would refuse is left out. */
function viewFilters(view: PayrollView): typeof BLANK {
  const shape = PayrollClientsQuery.shape;
  const keep = (key: keyof typeof BLANK) =>
    view[key] && shape[key].safeParse(view[key]).success ? view[key] : '';
  return {
    clientType: keep('clientType'),
    providerKey: keep('providerKey'),
    frequency: keep('frequency'),
    status: keep('status'),
    assignedUserId: keep('assignedUserId'),
    syncStatus: keep('syncStatus'),
    nextFrom: keep('nextFrom'),
    nextTo: keep('nextTo'),
  };
}

/** /payroll: the overview. KPI cards, charts, the client table with its seven views, and the side widgets. */
export function PayrollScreen({ initial: fromServer = PAYROLL_VIEW }: { initial?: PayrollView }) {
  const router = useRouter();
  // Review 2 (F10): Browser Back brings this page back from the router's cache with the props of
  // its first load, while the address holds the newest view (written in place below). Reading the
  // address keeps the newest filters; the server's copy is only the first render's.
  const params = useSearchParams();
  const [initial] = useState<PayrollView>(() =>
    params.size ? readListQuery(Object.fromEntries(params), PAYROLL_VIEW) : fromServer,
  );
  const [period, setPeriod] = useState<PayrollOverviewPeriod>(
    () => PayrollOverviewPeriod.safeParse(initial.period).data ?? 'THIS_MONTH',
  );
  const [tab, setTab] = useState<PayrollClientTab>(
    () => PayrollClientTab.safeParse(initial.tab).data ?? 'ALL',
  );
  const [filters, setFilters] = useState(() => viewFilters(initial));
  // F06: Clear also drops a reversed date range the picker is still holding on screen.
  const [cleared, setCleared] = useState(0);
  const [more, setMore] = useState(() => Object.values(viewFilters(initial)).some(Boolean));
  const [search, setSearch] = useState(initial.q);
  const [page, setPage] = useState(() => pageOf(initial.page));
  const [sort, setSort] = useState<Pick<PayrollClientsQuery, 'sort' | 'direction'>>({
    // Review 3: the Upcoming view starts by soonest pay date, like the card below it. readListQuery
    // fills in the default 'clientName' even when the address has no sort, so use whether the
    // parameter is really present: a direct load of ?tab=UPCOMING must still be date-ascending.
    sort: params.has('sort')
      ? (PayrollClientsQuery.shape.sort.safeParse(initial.sort).data ?? 'clientName')
      : initial.tab === 'UPCOMING'
        ? 'nextPayrollOn'
        : initial.tab === 'NEEDS_ATTENTION'
          ? 'cutoff'
          : 'clientName',
    direction: params.has('dir')
      ? (PayrollClientsQuery.shape.direction.safeParse(initial.dir).data ?? 'asc')
      : 'asc',
  });
  // SH8: a Payroll Status row filters the same list: a view tab, or On Hold through the status
  // filter; the period stays.
  const cohort = isStatusTab(tab) ? tab : filters.status ? filters.status : undefined;
  const pickStatus = (status: string) => {
    const view = PayrollClientTab.safeParse(status).data;
    setTab(view ?? 'ALL');
    setFilters((f) => ({ ...f, status: view ? '' : status === 'ALL' ? '' : status }));
    if (!view && status !== 'ALL') setMore(true);
    setPage(1);
    if (status !== 'ALL')
      document.getElementById('payroll-list')?.scrollIntoView({ block: 'start' });
  };
  // SH1: the list's view stays in the address, so Back from a page it opens restores it.
  useEffect(() => {
    writeListQuery(
      {
        period,
        tab,
        q: search,
        page: String(page),
        sort: sort.sort ?? 'clientName',
        dir: sort.direction ?? 'asc',
        ...filters,
      },
      PAYROLL_VIEW,
    );
  }, [period, tab, search, page, sort, filters]);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<
    'settings' | 'add' | 'connect' | 'reports' | 'assign' | undefined
  >();
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const term = useDeferredValue(search.trim());
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });

  const overview = useApiQuery([...PAYROLL_KEY, 'overview', period], () =>
    api.payroll.overview({ period }),
  );
  // Payroll Review 3 Flow-N4: employer mode names each payroll company a legal employer.
  const employer = overview.data?.mode === 'EMPLOYER';
  const tabs = TABS.map((t) =>
    t.id === 'ALL' && employer ? { ...t, label: 'All Legal Employers' } : t,
  );
  const query: PayrollClientsQuery = {
    tab,
    ...(filters.clientType ? { clientType: filters.clientType as 'BUSINESS' } : {}),
    ...(filters.providerKey ? { providerKey: filters.providerKey } : {}),
    ...(filters.frequency ? { frequency: filters.frequency as 'WEEKLY' } : {}),
    ...(filters.status ? { status: filters.status as 'ON_TRACK' } : {}),
    ...(filters.assignedUserId ? { assignedUserId: filters.assignedUserId } : {}),
    ...(filters.syncStatus ? { syncStatus: filters.syncStatus as 'SYNCED' } : {}),
    // Payroll Review 3 F06 (Octavia, Dec 24): a next payroll date range, both days included.
    ...(filters.nextFrom ? { nextFrom: filters.nextFrom } : {}),
    ...(filters.nextTo ? { nextTo: filters.nextTo } : {}),
    ...(term ? { search: term } : {}),
    ...sort,
    page,
    pageSize: 10,
  };
  const list = useApiQuery([...PAYROLL_KEY, 'clients', query], () => api.payroll.clients(query));
  const team = useApiQuery([...PAYROLL_KEY, 'members'], () => api.team.list());
  const members = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  // F06: "due within 3 days" counts from the firm's day, in its time zone.
  const { today } = useFirmDay();
  const k = overview.data?.kpis;
  const rows = list.data?.items ?? [];
  const set = (change: Partial<typeof BLANK>) => {
    setFilters({ ...filters, ...change });
    // Review 2 (F06): a status chosen here replaces a status tab, so the two never disagree.
    if (change.status && isStatusTab(tab)) setTab('ALL');
    setPage(1);
  };
  const choose = (next: PayrollClientTab) => {
    setTab(next);
    // Review 3: the Upcoming view is ordered by soonest pay date, matching the card below.
    if (next === 'UPCOMING') setSort({ sort: 'nextPayrollOn', direction: 'asc' });
    // Flow-N1: Needs Attention is ordered by the soonest cutoff.
    if (next === 'NEEDS_ATTENTION') setSort({ sort: 'cutoff', direction: 'asc' });
    // Review 2 (F06): a status tab replaces the Status filter (On Hold from the chart included).
    if (isStatusTab(next) && filters.status) setFilters((f) => ({ ...f, status: '' }));
    setPage(1);
    setSelected([]);
  };
  const filtered = !!(search.trim() || tab !== 'ALL' || Object.values(filters).some(Boolean));
  const clearAll = () => {
    setTab('ALL');
    setFilters(BLANK);
    setCleared((n) => n + 1);
    setSearch('');
    setPage(1);
    setSelected([]);
  };
  const sync = useApiMutation(
    async (ids: string[]) => {
      for (const id of ids) await api.payroll.sync(id);
      return ids.length;
    },
    { invalidate: [...PAYROLL_KEY] },
  );

  const kpi = (
    id: string,
    icon: typeof UsersThree,
    tone: 'blue' | 'amber' | 'green' | 'purple' | 'red',
    label: string,
    value: string | number | undefined,
    change: number | null | undefined,
    goodWhenDown = false,
    onClick?: () => void,
  ) => (
    <li key={id} data-testid={`kpi-${id}`}>
      <KpiCard
        icon={icon}
        tone={tone}
        value={value ?? '–'}
        label={label}
        loading={overview.isPending}
        {...(onClick ? { onClick, actionLabel: `Open ${label}` } : {})}
        {...(change !== null && change !== undefined
          ? {
              trend: {
                text: `${Math.abs(change)}%`,
                direction:
                  change > 0 ? ('up' as const) : change < 0 ? ('down' as const) : ('flat' as const),
                good: goodWhenDown ? change <= 0 : change >= 0,
              },
              note: 'vs last period',
            }
          : {})}
      />
    </li>
  );

  const columns: Column<PayrollClientRow>[] = [
    {
      id: 'clientName',
      label: employer ? 'Legal Employer' : 'Client Name',
      sortable: true,
      cell: (r) => (
        <Link
          href={`/payroll/clients/${r.id}`}
          data-testid="client-link"
          className="font-semibold text-link hover:underline"
        >
          {r.client.displayName}
        </Link>
      ),
    },
    {
      id: 'provider',
      label: 'Payroll Provider',
      sortable: true,
      cell: (r) => r.provider?.label ?? 'Not Connected',
    },
    {
      id: 'frequency',
      label: 'Frequency',
      sortable: true,
      cell: (r) => (r.frequency ? FREQUENCY_LABEL[r.frequency] : '—'),
    },
    {
      id: 'employees',
      // Review 3 UX04: the count the payroll provider reported; not synced is not 0.
      label: 'Workers (provider count)',
      sortable: true,
      cell: (r) =>
        r.employeeCount === null ? (
          <span className="text-xs text-muted">Not synced yet</span>
        ) : (
          r.employeeCount
        ),
    },
    {
      id: 'status',
      label: 'Status',
      sortable: true,
      cell: (r) => <ClientStatusPill status={r.status} />,
    },
    {
      id: 'nextPayrollOn',
      label: 'Next Payroll Date',
      sortable: true,
      cell: (r) =>
        r.nextPayrollOn ? (
          <span
            className={`whitespace-nowrap ${today && daysUntil(r.nextPayrollOn, today) <= 3 ? 'font-semibold text-danger' : ''}`}
          >
            {dayText(r.nextPayrollOn)}
          </span>
        ) : (
          '—'
        ),
    },
    {
      id: 'lastRunOn',
      label: 'Last Run',
      sortable: true,
      cell: (r) => (r.lastRunOn ? dayText(r.lastRunOn) : '—'),
    },
  ];
  // Payroll Review 3 Flow-N1: on Needs Attention each client says what is next, who owns it, the
  // cutoff (labelled: the firm's own deadline, or the provider's) and the pay date with its source.
  const attentionColumns: Column<PayrollClientRow>[] = [
    { ...columns[0]!, label: 'Company / Client' },
    {
      id: 'nextAction',
      label: 'Next Action',
      cell: (r) => <span className="text-sm text-text">{r.nextAction ?? '—'}</span>,
    },
    {
      id: 'responsible',
      label: 'Responsible',
      cell: (r) =>
        r.responsible ? (
          <span className="text-sm text-text">{r.responsible.name}</span>
        ) : (
          <span className="text-sm text-muted">Unassigned</span>
        ),
    },
    {
      id: 'cutoff',
      label: 'Next Cutoff',
      sortable: true,
      cell: (r) =>
        r.cutoff ? (
          <span className="flex flex-col text-sm text-text" data-testid="row-cutoff">
            <span className="whitespace-nowrap">{dayText(r.cutoff)}</span>
            <span className="text-xs text-muted">
              {r.cutoffSource === 'PROVIDER' ? 'Provider cutoff' : 'Firm-set deadline'}
            </span>
          </span>
        ) : (
          '—'
        ),
    },
    {
      id: 'nextPayrollOn',
      label: 'Pay Date',
      sortable: true,
      cell: (r) =>
        r.nextPayrollOn ? (
          <span className="flex flex-col text-sm text-text" data-testid="row-pay-date">
            <span className="whitespace-nowrap">{dayText(r.nextPayrollOn)}</span>
            <span className="text-xs text-muted">
              {r.nextPayrollSource === 'provider'
                ? 'From the provider'
                : r.nextPayrollSource === 'schedule'
                  ? 'From the firm’s schedule'
                  : 'Set by the firm'}
            </span>
          </span>
        ) : (
          '—'
        ),
    },
    columns.find((c) => c.id === 'status')!,
  ];
  const sortState = {
    id: query.sort ?? (tab === 'NEEDS_ATTENTION' ? 'cutoff' : 'clientName'),
    descending: query.direction === 'desc',
  };

  return (
    <ServiceDocumentsProvider onDone={(text) => notice(text, 'success')}>
      <div className="@container flex min-w-0 flex-col gap-5" data-testid="payroll-page">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
          <Link href="/" aria-label="Home" className="text-link">
            <ArrowLeft aria-hidden weight="bold" className="size-4" />
          </Link>
          <Link href="/" className="text-link">
            Home
          </Link>
          <span aria-hidden className="text-muted">
            ›
          </span>
          <span className="font-semibold text-heading">Payroll</span>
        </nav>
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-action text-on-action">
              <Calendar aria-hidden weight="fill" className="size-10" />
            </span>
            <div className="min-w-0">
              <h1 className="font-display text-4xl font-bold text-heading">Payroll</h1>
              <p className="text-base text-muted" data-testid="payroll-mode-line">
                {employer
                  ? 'Employer mode: your own payroll, by legal employer and its locations.'
                  : 'Manage client payroll, stay compliant, and keep teams paid on time.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={outlined} onClick={() => setDialog('connect')}>
              <Plugs aria-hidden weight="fill" className="size-4" /> Connect Payroll Provider
            </button>
            <button type="button" className={outlined} onClick={() => setDialog('reports')}>
              <ChartBar aria-hidden weight="fill" className="size-4" /> View Reports
            </button>
            <OriginLink href="/documents/requests" className={outlined}>
              <FileText aria-hidden weight="fill" className="size-4" /> Request Documents
            </OriginLink>
            <button type="button" className={outlined} onClick={() => setDialog('settings')}>
              <Gear aria-hidden weight="fill" className="size-4" /> Payroll Settings
            </button>
          </div>
        </header>
        {message ? (
          <Toast
            message={message.text}
            tone={message.tone}
            onDismiss={() => setMessage(undefined)}
          />
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-3">
          <div className="w-44">
            <Select
              label="Period"
              value={period}
              onChange={(e) => setPeriod(e.target.value as PayrollOverviewPeriod)}
              options={PERIODS}
            />
          </div>
        </div>
        <ul
          data-testid="payroll-kpis"
          className="grid grid-cols-1 gap-4 @md:grid-cols-2 @5xl:grid-cols-5"
        >
          {kpi(
            'clients',
            UsersThree,
            'blue',
            employer ? 'Active Legal Employers' : 'Active Payroll Clients',
            k?.activeClients.value,
            k?.activeClients.changePercent,
          )}
          {kpi(
            'processed',
            CurrencyDollar,
            'amber',
            'Total Payroll Processed',
            k ? moneyShort(k.totalProcessedCents.value) : undefined,
            k?.totalProcessedCents.changePercent,
          )}
          {kpi(
            'employees',
            FileText,
            'amber',
            // Review 3 UX04: the sum of what each active client's provider reported.
            'Workers (provider count)',
            k?.totalEmployees.value,
            k?.totalEmployees.changePercent,
          )}
          {kpi('runs', Calendar, 'blue', 'Payroll Runs', k?.runs.value, k?.runs.changePercent)}
          {kpi(
            'attention',
            Warning,
            'red',
            'Items Need Attention',
            k?.needAttention.value,
            k?.needAttention.changePercent,
            true,
            // Flow-N1: the card opens the list's Needs Attention view (the same clients).
            () => {
              choose('NEEDS_ATTENTION');
              document.getElementById('payroll-list')?.scrollIntoView({ block: 'start' });
            },
          )}
        </ul>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid gap-4 @xl:grid-cols-2 @6xl:grid-cols-4">
              <StatusCard
                data={overview.data}
                loading={overview.isPending}
                failed={overview.isError}
                selected={cohort}
                onPick={pickStatus}
                onClear={() => pickStatus('ALL')}
              />
              <VolumeCard
                data={overview.data}
                loading={overview.isPending}
                failed={overview.isError}
              />
              <ByProviderCard
                data={overview.data}
                loading={overview.isPending}
                failed={overview.isError}
              />
              <ProvidersCard
                data={overview.data}
                loading={overview.isPending}
                failed={overview.isError}
                onConnect={() => setDialog('connect')}
                onNotice={notice}
              />
            </div>
            <nav
              id="payroll-list"
              aria-label="Payroll views"
              role="tablist"
              className="flex overflow-x-auto border-b border-divider"
            >
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => choose(t.id)}
                  className={`-mb-px min-h-11 shrink-0 border-b-2 px-4 text-sm whitespace-nowrap ${tab === t.id ? 'border-action font-semibold text-action' : 'border-transparent font-medium text-heading hover:text-action'}`}
                >
                  {t.label}
                  {list.data && tab === t.id ? (
                    <span className="sr-only"> ({list.data.tabCounts[t.id]})</span>
                  ) : null}
                </button>
              ))}
            </nav>
            <section className={card} aria-label="Payroll clients">
              <form
                aria-label="Payroll filters"
                className="mb-3 flex flex-col gap-3"
                onSubmit={(e) => e.preventDefault()}
              >
                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-36">
                    <Select
                      label="Client Type"
                      value={filters.clientType}
                      onChange={(e) => set({ clientType: e.target.value })}
                      options={[
                        { value: '', label: 'All Types' },
                        { value: 'BUSINESS', label: 'Business' },
                        { value: 'INDIVIDUAL', label: 'Individual' },
                      ]}
                    />
                  </div>
                  <div className="w-44">
                    <Select
                      label="Payroll Provider"
                      value={filters.providerKey}
                      onChange={(e) => set({ providerKey: e.target.value })}
                      options={[{ value: '', label: 'All Providers' }, ...PROVIDER_OPTIONS]}
                    />
                  </div>
                  <div className="w-44">
                    <Select
                      label="Payroll Frequency"
                      value={filters.frequency}
                      onChange={(e) => set({ frequency: e.target.value })}
                      options={[{ value: '', label: 'All Frequencies' }, ...FREQUENCY_OPTIONS]}
                    />
                  </div>
                  <div className="w-40">
                    <Select
                      label="Status"
                      value={filters.status}
                      onChange={(e) => set({ status: e.target.value })}
                      options={[
                        { value: '', label: 'All Statuses' },
                        { value: 'ON_TRACK', label: 'On Track' },
                        { value: 'PROCESSING', label: 'Processing' },
                        { value: 'ACTION_REQUIRED', label: 'Action Required' },
                        { value: 'PAST_DUE', label: 'Past Due' },
                        { value: 'NOT_STARTED', label: 'Not Started' },
                        { value: 'ON_HOLD', label: 'On Hold' },
                      ]}
                    />
                  </div>
                  <label className="flex h-10 min-w-48 flex-1 items-center gap-2 rounded-lg border border-divider bg-canvas px-3 text-muted focus-within:outline-2 focus-within:outline-focus">
                    <MagnifyingGlass aria-hidden weight="bold" className="size-4 shrink-0" />
                    <span className="sr-only">Search clients</span>
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Search clients, business name, or EIN..."
                      className="w-full bg-transparent text-sm text-text outline-none placeholder:text-muted"
                    />
                  </label>
                  <button
                    type="button"
                    aria-expanded={more}
                    onClick={() => setMore(!more)}
                    className={outlined}
                  >
                    <Funnel aria-hidden weight="fill" className="size-4" /> Filters
                  </button>
                  <button
                    type="button"
                    className="text-sm font-medium text-link"
                    onClick={() => {
                      setFilters(BLANK);
                      setCleared((n) => n + 1);
                      setSearch('');
                      setPage(1);
                    }}
                  >
                    Clear
                  </button>
                </div>
                {more ? (
                  <div className="flex flex-wrap items-end gap-3" data-testid="more-filters">
                    <div className="w-48">
                      <Select
                        label="Assigned Staff"
                        value={filters.assignedUserId}
                        onChange={(e) => set({ assignedUserId: e.target.value })}
                        options={[
                          { value: '', label: 'All Staff' },
                          ...members.map((m) => ({ value: m.user.id, label: m.user.name })),
                        ]}
                      />
                    </div>
                    <div className="w-48">
                      <Select
                        label="Sync Status"
                        value={filters.syncStatus}
                        onChange={(e) => set({ syncStatus: e.target.value })}
                        options={[
                          { value: '', label: 'All Sync States' },
                          { value: 'SYNCED', label: 'Synced' },
                          { value: 'STALE', label: 'Stale' },
                          { value: 'NEVER', label: 'Never synced' },
                          { value: 'NOT_CONNECTED', label: 'Not connected' },
                        ]}
                      />
                    </div>
                    {/* Full width on a phone, so From and To shrink to fit instead of scrolling the page. */}
                    <div className="w-full min-w-0 sm:w-auto" data-testid="filter-next-payroll">
                      <DateRangePicker
                        key={cleared}
                        label="Next Payroll Date"
                        strict
                        value={{ from: filters.nextFrom, to: filters.nextTo }}
                        onChange={(r) => set({ nextFrom: r.from, nextTo: r.to })}
                      />
                    </div>
                  </div>
                ) : null}
              </form>
              {selected.length > 0 ? (
                <div className="mb-3">
                  <BulkBar
                    count={selected.length}
                    noun="clients"
                    actions={[
                      {
                        label: 'Assign Staff',
                        icon: UserSwitch,
                        onClick: () => setDialog('assign'),
                      },
                      {
                        label: 'Sync Now',
                        icon: ArrowsClockwise,
                        onClick: () =>
                          sync.mutate(selected, {
                            onSuccess: (n) => {
                              setSelected([]);
                              notice(`Sync queued for ${n} client(s).`, 'success');
                            },
                            onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
                          }),
                      },
                    ]}
                  />
                </div>
              ) : null}
              <div data-testid="client-table" className="relative">
                <Table
                  rows={rows}
                  columns={tab === 'NEEDS_ATTENTION' ? attentionColumns : columns}
                  rowKey={(r) => r.id}
                  caption={
                    tab === 'ALL' && filters.status
                      ? `${CLIENT_STATUS_LABEL[filters.status as PayrollClientStatus] ?? filters.status} clients`
                      : (tabs.find((t) => t.id === tab)?.label ?? 'Payroll clients')
                  }
                  dense
                  noun="clients"
                  pageSize={10}
                  loading={list.isPending}
                  emptyTitle={
                    list.isError
                      ? 'Payroll clients are not available'
                      : filtered
                        ? 'No clients match these filters'
                        : 'No payroll clients'
                  }
                  emptyText={
                    list.isError
                      ? 'We could not load the payroll clients. Try again in a moment.'
                      : filtered
                        ? 'Change or clear the filters to see more clients.'
                        : 'Add a client with a payroll service to get started.'
                  }
                  emptyAction={
                    <button
                      type="button"
                      onClick={() => (filtered ? clearAll() : setDialog('add'))}
                      className="inline-flex min-h-11 items-center rounded-control bg-action px-4 text-sm font-medium text-on-action"
                    >
                      {filtered
                        ? 'Clear Filters'
                        : employer
                          ? 'Add Legal Employer'
                          : 'Add Payroll Client'}
                    </button>
                  }
                  selection={{ selected, onChange: setSelected }}
                  rowActions={(r) => (
                    <ClientActionMenu
                      client={r}
                      label={`Actions for ${r.client.displayName}`}
                      onNotice={notice}
                      trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-4" />}
                    />
                  )}
                  server={{
                    page: list.data?.page ?? 1,
                    total: list.data?.total ?? 0,
                    hasNext: (list.data?.page ?? 1) * 10 < (list.data?.total ?? 0),
                    hasPrevious: (list.data?.page ?? 1) > 1,
                    onNext: () => setPage(page + 1),
                    onPrevious: () => setPage(Math.max(1, page - 1)),
                    onPage: (next: number) => setPage(next),
                    sort: sortState,
                    onSort: (next: { id: string; descending: boolean }) => {
                      setSort({
                        sort: next.id as PayrollClientsQuery['sort'],
                        direction: next.descending ? 'desc' : 'asc',
                      });
                      setPage(1);
                    },
                  }}
                />
              </div>
              <p className="mt-3 text-sm">
                <button
                  type="button"
                  className="font-medium text-link"
                  onClick={() => setDialog('add')}
                >
                  <Plus aria-hidden weight="bold" className="mr-1 inline size-4" />
                  {employer ? 'Add Legal Employer' : 'Add Payroll Client'}
                </button>
              </p>
            </section>
          </div>
          <div className="grid gap-4 @4xl:grid-cols-2">
            <UpcomingCard
              data={overview.data}
              loading={overview.isPending}
              failed={overview.isError}
              onAll={() => choose('UPCOMING')}
            />
            <ResourcesCard />
          </div>
        </div>
        {dialog === 'settings' ? (
          <SettingsDialog
            onClose={() => setDialog(undefined)}
            onDone={() => {
              setDialog(undefined);
              notice('Settings saved.', 'success');
            }}
          />
        ) : null}
        {dialog === 'add' ? (
          <AddClientDialog
            onClose={() => setDialog(undefined)}
            onDone={(id) => {
              setDialog(undefined);
              router.push(`/payroll/clients/${id}`);
            }}
          />
        ) : null}
        {dialog === 'connect' || dialog === 'reports' ? (
          <PickClientDialog
            mode={dialog}
            onClose={() => setDialog(undefined)}
            onDone={(text) => {
              setDialog(undefined);
              notice(text, 'success');
            }}
          />
        ) : null}
        {dialog === 'assign' ? (
          <BulkAssignDialog
            ids={selected}
            onClose={() => setDialog(undefined)}
            onDone={(text) => {
              setDialog(undefined);
              setSelected([]);
              notice(text, 'success');
            }}
          />
        ) : null}
      </div>
    </ServiceDocumentsProvider>
  );
}

function SettingsDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const settings = useApiQuery([...PAYROLL_KEY, 'settings'], () => api.payroll.settings());
  const team = useApiQuery([...PAYROLL_KEY, 'members'], () => api.team.list());
  if (!settings.data) {
    return (
      <Modal
        open
        title="Payroll Settings"
        onClose={onClose}
        footer={
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        }
      >
        <p className={quiet}>
          {settings.isError ? 'Settings are not available right now.' : 'Loading…'}
        </p>
      </Modal>
    );
  }
  return (
    <SettingsForm
      initial={{
        mode: settings.data.mode,
        assignee: settings.data.defaultAssignee?.userId ?? '',
        days: String(settings.data.reminderDaysBefore),
        submit: String(settings.data.submitDaysBefore),
        lead: String(settings.data.processingLeadBusinessDays),
        hours: String(settings.data.staleAfterHours),
      }}
      members={(team.data ?? [])
        .filter((m) => m.status === 'ACTIVE')
        .map((m) => ({ value: m.user.id, label: m.user.name }))}
      onClose={onClose}
      onDone={onDone}
    />
  );
}

function SettingsForm({
  initial,
  members,
  onClose,
  onDone,
}: {
  initial: {
    mode: PayrollMode;
    assignee: string;
    days: string;
    submit: string;
    lead: string;
    hours: string;
  };
  members: { value: string; label: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [f, setF] = useState(initial);
  const queries = useQueryClient();
  const save = useApiMutation(
    () =>
      api.payroll.saveSettings({
        mode: f.mode,
        defaultAssigneeId: f.assignee || null,
        reminderDaysBefore: Number(f.days),
        submitDaysBefore: Number(f.submit),
        processingLeadBusinessDays: Number(f.lead),
        staleAfterHours: Number(f.hours),
      }),
    {
      invalidate: [...PAYROLL_KEY],
      // Compliance shows the lead time's targets, so its screens read again too.
      onSuccess: () => void queries.invalidateQueries({ queryKey: ['compliance'] }),
    },
  );
  return (
    <Modal
      open
      title="Payroll Settings"
      subtitle="Defaults for the whole firm. Provider sign-in stays under Integrations."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: onDone })}
          >
            Save Settings
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="settings-form">
        {/* Payroll Review 3 Flow-N4: firm mode (client companies) or employer mode (own payroll). */}
        <fieldset className="flex flex-col gap-2" data-testid="payroll-mode">
          <legend className="mb-1 text-sm font-medium text-heading">Payroll mode</legend>
          {PAYROLL_MODES.map((m) => (
            <label key={m.value} className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="radio"
                name="payroll-mode"
                value={m.value}
                checked={f.mode === m.value}
                onChange={() => setF({ ...f, mode: m.value })}
                className="mt-1"
              />
              <span>
                <span className="font-medium text-heading">{m.label}</span>
                <span className="block text-muted">{m.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Select
          label="Default payroll staff"
          value={f.assignee}
          onChange={(e) => setF({ ...f, assignee: e.target.value })}
          options={[{ value: '', label: 'No default' }, ...members]}
        />
        <Input
          label="Remind this many days before a pay date"
          type="number"
          min={0}
          max={30}
          value={f.days}
          onChange={(e) => setF({ ...f, days: e.target.value })}
        />
        {/* Payroll Review 3 Flow-N1: the firm's own cutoff, shown in Needs Attention. */}
        <Input
          label="Submit to the provider this many days before the pay date"
          type="number"
          min={0}
          max={14}
          value={f.submit}
          hint="Sets the firm-set deadline (Next Cutoff) shown in Needs Attention."
          onChange={(e) => setF({ ...f, submit: e.target.value })}
        />
        {/* Compliance Review 3 P18: the internal target of payroll deadlines, never their due date. */}
        <Input
          label="Payroll deadline lead time (business days)"
          type="number"
          min={0}
          max={MAX_LEAD_BUSINESS_DAYS}
          value={f.lead}
          hint="Compliance shows an internal target this many business days before a payroll deadline's official due date, skipping weekends and federal holidays. The official due date never moves. 0 means no lead time."
          onChange={(e) => setF({ ...f, lead: e.target.value })}
        />
        <Input
          label="Warn when a sync is older than (hours)"
          type="number"
          min={1}
          max={720}
          value={f.hours}
          onChange={(e) => setF({ ...f, hours: e.target.value })}
        />
        {save.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error, PAYROLL_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function AddClientDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const clients = useApiQuery([...PAYROLL_KEY, 'all-clients'], () =>
    api.clients.list({ limit: 100 }),
  );
  const [clientId, setClientId] = useState('');
  const [frequency, setFrequency] = useState('');
  const [provider, setProvider] = useState('');
  const [industry, setIndustry] = useState('');
  const send = useApiMutation(
    () =>
      api.payroll.addClient({
        clientId,
        ...(frequency ? { frequency: frequency as 'MONTHLY' } : {}),
        ...(provider ? { providerKey: provider } : {}),
        ...(industry.trim() ? { industry: industry.trim() } : {}),
      }),
    { invalidate: [...PAYROLL_KEY] },
  );
  return (
    <Modal
      open
      title="Add Payroll Client"
      subtitle="The client needs a payroll service."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!clientId || send.isPending}
            onClick={() => send.mutate(undefined, { onSuccess: (r) => onDone(r.id) })}
          >
            Add Client
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="add-client-form">
        <Select
          label="Client"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          options={[
            { value: '', label: 'Select client' },
            ...(clients.data?.items ?? []).map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        <Select
          label="Payroll frequency"
          value={frequency}
          onChange={(e) => setFrequency(e.target.value)}
          options={[{ value: '', label: 'Not set' }, ...FREQUENCY_OPTIONS]}
        />
        <Select
          label="Payroll provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
          options={[{ value: '', label: 'Not connected' }, ...PROVIDER_OPTIONS]}
        />
        <Input
          label="Industry"
          value={industry}
          maxLength={100}
          onChange={(e) => setIndustry(e.target.value)}
        />
        {send.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error, PAYROLL_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Connect Payroll Provider (pick the client and the provider) and View Reports (pick the client). */
function PickClientDialog({
  mode,
  onClose,
  onDone,
}: {
  mode: 'connect' | 'reports';
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const router = useRouter();
  const list = useApiQuery([...PAYROLL_KEY, 'pick'], () => api.payroll.clients({ pageSize: 100 }));
  const [clientId, setClientId] = useState('');
  const [provider, setProvider] = useState('gusto');
  const send = useApiMutation(() => api.payroll.updateClient(clientId, { providerKey: provider }), {
    invalidate: [...PAYROLL_KEY],
  });
  return (
    <Modal
      open
      title={mode === 'connect' ? 'Connect Payroll Provider' : 'View Reports'}
      subtitle={
        mode === 'connect'
          ? 'Providers are connected one client at a time.'
          : 'Reports are kept for each payroll client.'
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!clientId || send.isPending}
            onClick={() =>
              mode === 'reports'
                ? router.push(`/payroll/clients/${clientId}?tab=reports`)
                : send.mutate(undefined, {
                    // F01: the same state the client's Overview shows.
                    onSuccess: (w) =>
                      onDone(`Provider saved for this client: ${providerState(w).label}.`),
                  })
            }
          >
            {mode === 'connect' ? 'Connect' : 'Open Reports'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Selectbox
          label="Payroll client"
          value={clientId}
          onChange={setClientId}
          options={[
            { value: '', label: 'Select client' },
            ...(list.data?.items ?? []).map((c) => ({ value: c.id, label: c.client.displayName })),
          ]}
        />
        {mode === 'connect' ? (
          <>
            <Selectbox
              label="Payroll provider"
              value={provider}
              onChange={setProvider}
              options={PROVIDER_OPTIONS}
            />
            <p className="text-xs text-muted">
              Sign-in to the provider happens in the provider’s own authorization page, never in a
              form here.
            </p>
          </>
        ) : null}
        {send.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error, PAYROLL_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function BulkAssignDialog({
  ids,
  onClose,
  onDone,
}: {
  ids: string[];
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const team = useApiQuery([...PAYROLL_KEY, 'members'], () => api.team.list());
  const [who, setWho] = useState('');
  const send = useApiMutation(
    async () => {
      for (const id of ids) await api.payroll.assign(id, { assignedUserId: who || null });
      return ids.length;
    },
    { invalidate: [...PAYROLL_KEY] },
  );
  return (
    <Modal
      open
      title="Assign Staff"
      subtitle={`${ids.length} client(s)`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={send.isPending}
            onClick={() =>
              send.mutate(undefined, { onSuccess: (n) => onDone(`${n} client(s) assigned.`) })
            }
          >
            Assign
          </Button>
        </>
      }
    >
      <Select
        label="Assign to"
        value={who}
        onChange={(e) => setWho(e.target.value)}
        options={[
          { value: '', label: 'Unassigned' },
          ...(team.data ?? [])
            .filter((m) => m.status === 'ACTIVE')
            .map((m) => ({ value: m.user.id, label: m.user.name })),
        ]}
      />
      {send.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(send.error, PAYROLL_ERRORS)}
        </p>
      ) : null}
    </Modal>
  );
}
