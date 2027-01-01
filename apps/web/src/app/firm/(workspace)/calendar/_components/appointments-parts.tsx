'use client';

import type {
  AgendaItem,
  AppointmentDisplayStatus,
  CountWithPrevious,
  MeetingMethod,
} from '@firmivra/types';
import { Skeleton, type TileTone, tileTones } from '@firmivra/ui';
import {
  ArrowDown,
  ArrowUp,
  CalendarCheck,
  CheckCircle,
  Clock,
  type Icon,
  Plus,
  UserPlus,
  X,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { type ReactNode, createElement } from 'react';
import { api } from '../../../../../lib/api';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiQuery } from '../../../../../lib/query';

/** Query keys of the Appointments workspace (R42 scheduling contract). */
export const SCHEDULING = ['scheduling'];

/** The line a card shows when its call failed (design-match rule 2). */
export const NOT_LOADED = 'Could not load this right now. It fills in once the data is available.';

export const STATUS_LOOKS: Record<
  AppointmentDisplayStatus,
  { label: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' | 'purple' }
> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  PENDING: { label: 'Pending', tone: 'warning' },
  CONFIRMED: { label: 'Confirmed', tone: 'success' },
  RESCHEDULED: { label: 'Rescheduled', tone: 'purple' },
  COMPLETED: { label: 'Completed', tone: 'info' },
  NO_SHOW: { label: 'No-Show', tone: 'danger' },
  CANCELED: { label: 'Canceled', tone: 'danger' },
};

export const METHOD_LABELS: Record<MeetingMethod, string> = {
  IN_PERSON: 'In-Person',
  PHONE: 'Phone',
  VIDEO: 'Zoom / Video',
  // Review 2 (P1 row 1): a video meeting on another platform, named with it.
  OTHER: 'Other Video Meeting',
};

/** Where it happens: Zoom, Phone, or In-Person with the office. */
export function placeOf(
  item: Pick<AgendaItem, 'method' | 'place'> & { otherVideoPlatform?: string | null },
): string {
  if (item.method === 'OTHER' && item.otherVideoPlatform)
    return `${METHOD_LABELS.OTHER} (${item.otherVideoPlatform})`;
  if (item.method !== 'IN_PERSON') return METHOD_LABELS[item.method];
  return item.place.office ? `In-Person, ${item.place.office.name}` : 'In-Person';
}

/** "Sep 22, 2026" and "10:00 AM" in the firm's time zone. */
export function dateAndTime(iso: string, timeZone: string): [string, string] {
  const d = new Date(iso);
  return [
    d.toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }),
    d.toLocaleTimeString('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }),
  ];
}

/** Two letters of a name, for the avatar circles. */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

/** The top of every Appointments view (appointments.jpg): the title and its line. */
export function AppointmentsHeader() {
  return (
    <header className="min-w-0">
      <h1 data-testid="page-title" className="text-4xl font-bold text-heading">
        Appointments
      </h1>
      <p className="text-base text-heading">Schedule, manage, and track meetings in one place.</p>
    </header>
  );
}

/** New Appointment: opens Schedule Appointment. */
export function NewAppointmentLink() {
  return (
    <Link
      href="/calendar/new"
      className="inline-flex min-h-11 items-center gap-2 rounded-control bg-action px-5 text-sm font-semibold whitespace-nowrap text-on-action hover:bg-action-hover"
    >
      <Plus aria-hidden weight="bold" className="size-4" />
      New Appointment
    </Link>
  );
}

function change(c: CountWithPrevious): { text: string; up: boolean } | null {
  if (c.previous === null || c.previous === 0) return null;
  const pct = Math.round(((c.value - c.previous) / c.previous) * 100);
  return { text: `${Math.abs(pct)}%`, up: pct >= 0 };
}

function Kpi({
  label,
  icon,
  tone,
  value,
  note,
  delta,
  good,
  weight = 'fill',
}: {
  label: string;
  icon: Icon;
  /** Canceled's plain X is bold (its fill is a square). */
  weight?: 'fill' | 'bold';
  tone: TileTone;
  value: ReactNode;
  note: string;
  delta?: { text: string; up: boolean } | null;
  /** Up is good for Total and Completed, bad for No-Shows and Canceled. */
  good?: 'up' | 'down';
}) {
  const positive = delta ? (good === 'down' ? !delta.up : delta.up) : true;
  return (
    <section
      aria-label={label}
      className="flex items-center gap-3 rounded-xl border border-divider bg-surface px-3 py-4 shadow-sm"
    >
      <span
        aria-hidden
        className={`flex size-14 shrink-0 items-center justify-center rounded-full ${tileTones[tone]}`}
      >
        {createElement(icon, { weight, className: 'size-7' })}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-0.5">
        <div className="text-2xl font-bold text-heading">{value}</div>
        <h2 className="text-sm wrap-anywhere text-heading">{label}</h2>
        {delta ? (
          <span
            className={`inline-flex items-center gap-0.5 rounded px-1 text-xs font-semibold ${positive ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}
          >
            {delta.up ? (
              <ArrowUp aria-hidden weight="bold" className="size-3" />
            ) : (
              <ArrowDown aria-hidden weight="bold" className="size-3" />
            )}
            {delta.text}
          </span>
        ) : null}
        {note ? <p className="text-sm text-heading">{note}</p> : null}
      </div>
    </section>
  );
}

/** The five KPI cards (`api.scheduling.summary`): this month, each "vs last month". */
export function SummaryCards() {
  const summary = useApiQuery([...SCHEDULING, 'summary'], () => api.scheduling.summary());
  const s = summary.data;
  const n = (v: number | undefined) =>
    summary.isPending ? <Skeleton className="h-7 w-10" /> : (v ?? '—');
  const note = s ? 'vs last month' : summary.isError ? 'Not loaded' : '';
  return (
    // Layout check (Nov 15): sized by the space beside the side menu, not the window.
    <div className="@container min-w-0">
      <div
        data-testid="appointment-kpis"
        className="grid grid-cols-[minmax(0,1fr)] gap-3 @md:grid-cols-[repeat(2,minmax(0,1fr))] @2xl:grid-cols-[repeat(3,minmax(0,1fr))] @5xl:grid-cols-[repeat(5,minmax(0,1fr))]"
      >
        <Kpi
          label="Total Appointments"
          icon={CalendarCheck}
          tone="blue"
          value={n(s?.total.value)}
          note={note}
          delta={s && change(s.total)}
          good="up"
        />
        <Kpi
          label="Upcoming"
          icon={UserPlus}
          tone="amber"
          value={n(s?.upcoming)}
          note={summary.isError ? note : '(Next 7 Days)'}
        />
        <Kpi
          label="Completed"
          icon={CheckCircle}
          tone="green"
          value={n(s?.completed.value)}
          note={note}
          delta={s && change(s.completed)}
          good="up"
        />
        <Kpi
          label="No-Shows"
          icon={Clock}
          tone="red"
          value={n(s?.noShows.value)}
          note={note}
          delta={s && change(s.noShows)}
          good="down"
        />
        <Kpi
          label="Canceled"
          icon={X}
          weight="bold"
          tone="red"
          value={n(s?.canceled.value)}
          note={note}
          delta={s && change(s.canceled)}
          good="down"
        />
      </div>
    </div>
  );
}

const VIEWS = [
  { id: 'calendar', label: 'Calendar', href: '/calendar' },
  { id: 'list', label: 'List', href: '/calendar/list' },
  { id: 'today', label: 'Today', href: '/calendar/today' },
] as const;

export type AppointmentsView = (typeof VIEWS)[number]['id'];

/** Calendar, List and Today: each view is its own page (PAGE-MAP), so these are links. */
export function ViewSwitch({ current }: { current: AppointmentsView }) {
  return (
    <nav aria-label="Appointment views" className="flex gap-2">
      {VIEWS.map((v) => {
        const on = v.id === current;
        return (
          <Link
            key={v.id}
            href={v.href}
            aria-current={on ? 'page' : undefined}
            className={`inline-flex min-h-11 items-center rounded-lg border px-6 text-sm font-semibold ${on ? 'border-action bg-action text-on-action' : 'border-divider bg-surface text-heading hover:bg-canvas'}`}
          >
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The row under the KPIs (appointments.jpg): the view switch, the view's own controls (the
 * calendar's period and range, the list's search and filters), and New Appointment.
 */
export function AppointmentsToolbar({
  current,
  children,
}: {
  current: AppointmentsView;
  children?: ReactNode;
}) {
  const can = useMyGrants();
  return (
    <div
      data-testid="appointments-toolbar"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <ViewSwitch current={current} />
      <div className="flex flex-wrap items-center gap-3">{children}</div>
      {/* Appointments Review 4 (P10): only a member who may book (POST needs CREATE). */}
      {can('APPOINTMENTS', 'CREATE') ? <NewAppointmentLink /> : null}
    </div>
  );
}
