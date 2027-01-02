'use client';

import {
  type DashboardPeriod,
  type DashboardRevenuePeriod,
  type PermissionModule,
} from '@firmivra/types';
import { Badge, Skeleton } from '@firmivra/ui';
import {
  CalendarDots,
  ChatCircleDots,
  CurrencyDollar,
  type Icon,
  PaperPlaneTilt,
  UploadSimple,
  UserPlus,
} from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFirm } from '../../../../components/firm-context';
import { restoreScroll } from '../../../../components/origin-bar';
import { PageState } from '../../../../components/page-state';
import { useMe } from '../../../../components/signed-in';
import { api } from '../../../../lib/api';
import { errorCode } from '../../../../lib/errors';
import { rememberDashboard } from '../../../../lib/from-dashboard';
import { useMyGrants } from '../../../../lib/my-grants';
import { takeScroll } from '../../../../lib/origin';
import { useApiQuery } from '../../../../lib/query';
import { addDays, todayIn, toInstant } from '../calendar/_components/time';
import { RevenueOverview, ServiceBreakdown } from './charts';
import { DashboardAddressContext, DashboardLink } from './dashboard-link';
import { dashboardCalls, summaryQueryOf, upcomingWindow } from './dashboard-calls';
import { addressOf, type DashboardPlace } from './dashboard-place';
import { IconTile } from './icon-tile';
import { KpiCards } from './kpi-cards';
import { RecentMessages, TasksDue, UpcomingAppointments } from './lists';
import { PERIOD_LABELS, type PeriodChoice, PeriodSelect, REVENUE_LABELS } from './period-select';
import { PipelineWidget } from './pipeline-widget';

/** Upcoming Appointments' rows (a restricted one shows as Busy). */
type Upcoming = Awaited<ReturnType<typeof api.appointments.list>>;

const actions: {
  title: string;
  hint: string;
  button: string;
  href: string;
  icon: Icon;
  /** Shown when the role's grid lets it create in this module. */
  module: PermissionModule;
  outline?: true;
}[] = [
  {
    title: 'Add a New Client',
    hint: 'Manually add a client to your database.',
    button: 'Add Client',
    // The Add Client form itself (Q1); Clients keeps Back to Dashboard (B01).
    href: '/clients?new=1&back=dashboard',
    icon: UserPlus,
    module: 'CLIENTS',
  },
  {
    title: 'Send a Message',
    hint: 'Send a portal message to a client.',
    button: 'Send Message',
    // A new message with the client to choose, not an old conversation (Q2), with Back (B02).
    href: '/messages/new',
    icon: ChatCircleDots,
    module: 'MESSAGES',
  },
  {
    title: 'Create a Bulk Email',
    hint: 'Send updates to multiple clients at once.',
    button: 'Create Bulk Email',
    // The bulk email composer; opening it creates and sends nothing (Q3).
    href: '/communications/new?channel=EMAIL',
    icon: PaperPlaneTilt,
    module: 'COMMUNICATIONS',
  },
  {
    title: 'Generate an Invoice',
    hint: 'Create and send an invoice in seconds.',
    button: 'Create Invoice',
    // A blank invoice (Q4).
    href: '/invoices/new',
    icon: CurrencyDollar,
    module: 'INVOICES_PAYMENTS',
  },
  {
    title: 'Upload Documents',
    hint: 'Upload and organize client documents securely.',
    button: 'Upload Now',
    // The secure upload, which asks for the client first (Q5).
    href: '/documents/upload',
    icon: UploadSimple,
    module: 'DOCUMENTS',
    outline: true,
  },
];

/** Review 3 R03: how often an open, visible dashboard refetches its numbers and Tasks Due. */
const DASHBOARD_REFRESH_MS = 60_000;

/**
 * The firm dashboard (Octavia's "Firm dashboard"): every number and row comes from the API.
 * `initial`: the periods its address names (Dashboard Review 2, K2), which stay in the address.
 */
export function DashboardScreen({ initial }: { initial: DashboardPlace }) {
  const { me } = useMe();
  const { role } = useFirm();
  // V5: Quick Actions follow the member's own grants, not the role's default grid.
  const can = useMyGrants();
  // Octavia's review of Oct 25, C1 and C2: the global period (the first four cards), and the
  // Client Pipeline's and Revenue Overview's own (Service Breakdown shares Revenue Overview's).
  const [place, setPlace] = useState(initial);
  const { period, pipeline: pipelinePeriod, revenue: revenuePeriod } = place;
  const setPeriod = (next: PeriodChoice<DashboardPeriod>) => setPlace({ ...place, period: next });
  const setPipelinePeriod = (next: PeriodChoice<DashboardPeriod>) =>
    setPlace({ ...place, pipeline: next });
  const setRevenuePeriod = (next: PeriodChoice<DashboardRevenuePeriod>) =>
    setPlace({ ...place, revenue: next });
  const address = addressOf(place);
  // K2 and V9 (Review 2): the address names the periods, so Back to Dashboard and the browser's
  // Back come back to them (a null state keeps Next's router in step, as its history docs say).
  useEffect(() => {
    if (address !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', address);
    }
    rememberDashboard(address);
  }, [address]);
  const query = summaryQueryOf(place);
  // The cards keep the numbers they show while another period loads, then change together. V8:
  // each widget's first call may already be under way (dashboard-calls.ts).
  const summary = useQuery({
    queryKey: ['dashboard', 'summary', query],
    queryFn: () => dashboardCalls.summary(query),
    placeholderData: keepPreviousData,
    // Review 3 R03 (refs V4): a change saved in any tab refetches at once (lib/data-changes.ts);
    // besides, coming back to this tab refetches, and so does every minute it stays in view.
    refetchOnWindowFocus: true,
    refetchInterval: DASHBOARD_REFRESH_MS,
  });
  const firmToday = summary.data?.today;
  // Back from a page the dashboard opened: once the numbers are in, the scroll position too.
  const scrolledRef = useRef(false);
  const loaded = summary.isSuccess;
  useEffect(() => {
    if (!loaded || scrolledRef.current) return;
    scrolledRef.current = true;
    const y = takeScroll(`${window.location.pathname}${window.location.search}`);
    if (y !== null) restoreScroll(y);
  }, [loaded]);
  // The firm's time zone: from the availability or the summary, whichever answers first (V8),
  // and "today" is the firm's today.
  const availability = useApiQuery(['availability'], dashboardCalls.availability);
  const timeZone = availability.data?.timezone ?? summary.data?.timeZone;
  const today = timeZone ? todayIn(timeZone) : null;
  // Dashboard Review Two V8: the lists start with the page; only showing them waits for the time
  // zone. Appointments: the next 15 days, cut at the firm's midnight 14 days ahead once known.
  const inbox = useApiQuery(['dashboard', 'messages'], dashboardCalls.inbox);
  const [soon] = useState(() => upcomingWindow(Date.now()));
  const end = timeZone && today ? Date.parse(toInstant(addDays(today, 14), '00:00', timeZone)) : 0;
  const upcoming = useQuery({
    queryKey: ['dashboard', 'upcoming'],
    queryFn: () => dashboardCalls.upcoming(soon),
    select: useCallback(
      (rows: Upcoming) => (end ? rows.filter((a) => Date.parse(a.startsAt) < end) : rows),
      [end],
    ),
  });
  const first = me.user.name.trim().split(/\s+/)[0] ?? '';
  // The firm's today, worked out again with every refresh, so it follows the day past midnight.
  const dateText =
    today &&
    new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'full' }).format(
      new Date(`${today}T12:00:00Z`),
    );

  // The firm took the Dashboard away from this member: say so once, not in every widget.
  if (!summary.data && errorCode(summary.error) === 'FORBIDDEN')
    return (
      <div className="flex flex-col gap-6">
        <h1 data-testid="page-title" className="text-4xl font-extrabold text-heading">
          Dashboard
        </h1>
        <PageState query={summary}>{() => null}</PageState>
      </div>
    );

  return (
    <DashboardAddressContext value={address}>
      <div className="flex flex-col gap-6" data-testid="firm-dashboard">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 data-testid="page-title" className="text-4xl font-extrabold text-heading">
              Welcome back, <span className="text-gold">{first}!</span>
            </h1>
            <p className="mt-1 text-lg text-muted">
              Here&apos;s what&apos;s happening with your firm today.
            </p>
          </div>
          {dateText ? (
            <div className="flex items-center gap-3 md:border-l md:border-border md:pl-6">
              <span className="flex size-12 items-center justify-center rounded-control border-2 border-heading text-heading">
                <CalendarDots aria-hidden weight="fill" className="size-7" />
              </span>
              <div>
                <p className="text-lg font-medium text-heading">{dateText}</p>
                <SeasonLine
                  season={summary.data?.taxSeason}
                  loaded={summary.isSuccess}
                  manager={role === 'OWNER' || role === 'ADMIN'}
                />
              </div>
            </div>
          ) : null}
        </div>

        <section
          aria-label="Key numbers"
          aria-busy={summary.isFetching ? true : undefined}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p id="dashboard-period-note" className="text-sm text-muted">
              Total Clients, New Leads and the service cards (Settings &gt; Dashboard Cards) follow
              the period. Outstanding Invoices and Appointments Today are always as of today.
            </p>
            <PeriodSelect
              label="Dashboard period"
              value={period}
              labels={PERIOD_LABELS}
              today={firmToday}
              onChange={setPeriod}
              align="end"
            />
          </div>
          <KpiCards summary={summary} />
        </section>
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <PipelineWidget
            summary={summary}
            action={
              <PeriodSelect
                label="Client Pipeline period"
                value={pipelinePeriod}
                labels={PERIOD_LABELS}
                today={firmToday}
                onChange={setPipelinePeriod}
              />
            }
          />
          <RevenueOverview
            summary={summary}
            action={
              <PeriodSelect
                label="Revenue Overview period"
                value={revenuePeriod}
                labels={REVENUE_LABELS}
                today={firmToday}
                onChange={setRevenuePeriod}
              />
            }
          />
          <ServiceBreakdown
            summary={summary}
            action={
              <PeriodSelect
                label="Service Breakdown period"
                value={revenuePeriod}
                labels={REVENUE_LABELS}
                today={firmToday}
                onChange={setRevenuePeriod}
              />
            }
          />
          {timeZone && today ? (
            <>
              <RecentMessages timeZone={timeZone} today={today} inbox={inbox} />
              <TasksDue summary={summary} />
              <UpcomingAppointments timeZone={timeZone} today={today} list={upcoming} />
            </>
          ) : availability.isError && summary.isError ? (
            <p role="alert" className="text-danger">
              We couldn&apos;t load messages and appointments.{' '}
              <button
                type="button"
                className="underline"
                onClick={() => void availability.refetch()}
              >
                Try again
              </button>
            </p>
          ) : (
            <div aria-busy="true" className="contents">
              <span className="sr-only">Loading…</span>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-64 rounded-xl" />
              ))}
            </div>
          )}
        </div>

        <section aria-label="Quick actions" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {actions
            .filter((a) => can(a.module, 'CREATE'))
            .map(({ title, hint, button, href, icon: Glyph, outline }) => (
              <div
                key={title}
                data-testid="quick-action"
                className="flex h-full flex-col gap-3 rounded-xl bg-surface p-4 shadow-md"
              >
                <div className="flex gap-3">
                  <IconTile icon={Glyph} tone="blue" small />
                  <div className="min-w-0">
                    <h2 className="font-bold text-heading">{title}</h2>
                    <p className="text-sm text-muted">{hint}</p>
                  </div>
                </div>
                <DashboardLink
                  href={href}
                  className={`mt-auto inline-flex min-h-10 items-center justify-center rounded-control px-3 text-center text-sm font-semibold ${outline ? 'border border-action text-action hover:bg-folder-surface' : 'bg-action text-on-action hover:bg-action-hover'}`}
                >
                  {button}
                </DashboardLink>
              </div>
            ))}
        </section>
      </div>
    </DashboardAddressContext>
  );
}

const seasonDay = (d: string, year: boolean) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(year ? { year: 'numeric' } : {}),
  });

/**
 * Dashboard Review 2, "Tax season context": Tax Season or Off-Season beside the firm's date, from
 * the firm's settings (System Preferences), never hard-coded. With none set, an Owner or Admin
 * gets the way to set it; Staff see nothing.
 */
function SeasonLine({
  season,
  loaded,
  manager,
}: {
  season: { start: string; end: string; inSeason: boolean } | null | undefined;
  loaded: boolean;
  manager: boolean;
}) {
  if (!loaded) return null;
  if (!season)
    return manager ? (
      <DashboardLink href="/settings/preferences" className="text-sm font-medium text-link">
        Set your tax season in Settings
      </DashboardLink>
    ) : null;
  const dates = `${seasonDay(season.start, season.start.slice(0, 4) !== season.end.slice(0, 4))} – ${seasonDay(season.end, true)}`;
  return (
    <p data-testid="tax-season" className="flex flex-wrap items-center gap-2 text-sm text-muted">
      <Badge tone={season.inSeason ? 'success' : 'neutral'}>
        {season.inSeason ? 'Tax Season' : 'Off-Season'}
      </Badge>
      {season.inSeason ? dates : `Next tax season: ${dates}`}
    </p>
  );
}
