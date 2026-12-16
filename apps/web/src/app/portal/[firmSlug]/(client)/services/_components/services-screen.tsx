'use client';

import type { MyService } from '@firmivra/types';
import { Card, Tabs } from '@firmivra/ui';
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  FileText,
  Headphones,
  Mail,
  Plus,
  Receipt,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { usePortal } from '../../../layout';
import { supportHref } from '../../_components/support-context';
import { MyContactLinks, useMessagesAllowed } from '../../_components/my-contact';
import {
  PayButton,
  PayError,
  InvoiceStatus,
  money,
  usePay,
} from '../../(tabs)/invoices/_components/invoice-parts';
import { getZoneName, usePortalTimezone, when } from '../../appointments/_components/shared';
import { ServiceCard } from './service-card';
import {
  activityWhen,
  type ServiceGroup,
  serviceGroupOf,
  servicesUnderWay,
} from './service-groups';

type Group = ServiceGroup;
const GROUPS: [Group, string, string][] = [
  ['active', 'Active Services', 'No active services right now.'],
  ['recurring', 'Recurring', 'No recurring services.'],
  ['completed', 'Completed', 'No completed services yet.'],
  ['cancelled', 'Cancelled', 'No cancelled services.'],
];
const QUICK_LINKS = [
  // Client Portal Review 3 R06: opens the upload itself, not the Documents list.
  { label: 'Upload Documents', path: 'documents?upload=1', icon: FileText },
  { label: 'Schedule an Appointment', path: 'appointments', icon: CalendarDays },
  { label: 'View Invoices & Payments', path: 'invoices', icon: Receipt },
];
const groupOf = serviceGroupOf;
const serviceActivityDate = (s: MyService) => s.cancelledAt ?? s.cancelRequestedAt ?? '';
const dateLabel = (value: string) => {
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  return new Date(value.length === 10 ? value + 'T12:00:00' : value).toLocaleDateString(
    'en-US',
    options,
  );
};
type ActivityItem = {
  id: string;
  kind: 'upload' | 'shared' | 'message' | 'appointment' | 'service';
  /** An appointment: the client's time zone (as on the Appointments page). */
  timeZone?: string;
  /** The firm's zone, for an appointment: shown beside the client's when they differ (R12). */
  firmTimeZone?: string;
  title: string;
  detail: string;
  at: string;
};
const ACTIVITY_ICON: Record<ActivityItem['kind'], LucideIcon> = {
  upload: FileText,
  shared: CloudUpload,
  message: Mail,
  appointment: CalendarDays,
  service: CheckCircle2,
};
const SERVICES_THEME = {
  '--color-action': 'var(--color-firm-primary)',
  '--color-action-hover': 'var(--color-navigation-hover)',
  '--color-action-pressed': 'var(--color-firm-primary)',
  '--color-link': 'var(--color-firm-primary)',
  '--color-focus': 'var(--color-firm-primary)',
  '--color-accent': 'var(--color-firm-primary)',
  '--color-accent-soft': 'var(--color-folder-surface)',
} as CSSProperties;
const loadInsights = async (slug: string) => {
  const [uploads, shared, messages, appointments, invoices] = await Promise.allSettled([
    api.myDocuments(slug).list({ source: 'MINE', limit: 100 }),
    api.myDocuments(slug).list({ source: 'FIRM', limit: 100 }),
    api.myMessages(slug).list({ filter: 'all', limit: 100 }),
    api.myAppointments(slug).list({ when: 'past' }),
    api.myInvoices(slug).list({ section: 'CURRENT', limit: 100 }),
  ]);
  return {
    documents: [
      ...(uploads.status === 'fulfilled' ? uploads.value.items : []),
      ...(shared.status === 'fulfilled' ? shared.value.items : []),
    ],
    messages: messages.status === 'fulfilled' ? messages.value.items : [],
    appointments: appointments.status === 'fulfilled' ? appointments.value : [],
    invoices: invoices.status === 'fulfilled' ? invoices.value.items : [],
  };
};

export function ServicesScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const messagesAllowed = useMessagesAllowed(slug);
  const portal = usePortal();
  const { business } = portal;
  // Client Portal Review 3 R12: appointment times as the Appointments page shows them.
  const firmTimezone = portal.timezone || 'America/New_York';
  const { clientTimezone } = usePortalTimezone(slug, firmTimezone);
  // Client Portal Review 3 R05: `?service=<id>` (from the Business tab) opens on that service: its
  // tab chosen, the card marked with its details open, scrolled to. One no longer listed says so.
  const focusId = useSearchParams().get('service');
  const [tabChoice, setTabChoice] = useState<Group | null>(null);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [showAllMilestones, setShowAllMilestones] = useState(false);
  const [showAllPayments, setShowAllPayments] = useState(false);
  const [viewingMilestone, setViewingMilestone] = useState<string | null>(null);
  const services = useApiQuery(['my-services', slug], () => api.myServices(slug).list());
  const insights = useApiQuery(['my-services-insights', slug], () => loadInsights(slug));
  const pay = usePay(slug);
  const focused = (services.data ?? []).find((s) => s.id === focusId) ?? null;
  const focusGone = Boolean(focusId) && services.isSuccess && focused === null;
  const tab: Group = tabChoice ?? (focused ? groupOf(focused) : 'active');
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (!focused || scrolledRef.current) return;
    const card = document.getElementById('service-' + focused.id);
    if (!card) return;
    scrolledRef.current = true;
    card.scrollIntoView({ block: 'center' });
  });

  return (
    <div className="grid min-w-0 gap-4" style={SERVICES_THEME}>
      <header className="flex items-center justify-between gap-6">
        <div className="min-w-0">
          <h1 className="font-display text-4xl leading-tight font-bold text-firm-text md:text-5xl">
            My <span className="text-firm-accent">Services</span>
          </h1>
          <p className="mt-1 text-base text-text">
            View and manage the services you&apos;ve purchased with {business.name}.
          </p>
        </div>
        <p
          aria-hidden
          className="hidden shrink-0 -rotate-6 text-right font-display text-xl text-heading italic md:block"
        >
          More Than Taxes.
          <span className="block">We Build Futures.</span>
        </p>
      </header>
      {focusGone ? (
        <p role="status" className="text-sm text-text">
          That service isn&apos;t in your list any more. Here are all your services.
        </p>
      ) : null}
      <PageState query={services}>
        {(items) => {
          const milestones = servicesUnderWay(items);

          return (
            <div className="grid gap-5">
              <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
                <section
                  aria-label="Your services"
                  className="min-w-0 [&_[role=tablist]]:gap-2 [&_[role=tablist]]:border-0 [&_[role=tab]]:cursor-pointer [&_[role=tab]]:rounded-control [&_[role=tab]]:border-0 [&_[role=tab]]:shadow-card [&_[role=tab][aria-selected=true]]:bg-action [&_[role=tab][aria-selected=true]]:text-on-action [&_[role=tab][aria-selected=false]]:bg-folder-surface [&_[role=tab][aria-selected=false]]:text-text"
                >
                  <Tabs
                    label="Services"
                    value={tab}
                    onChange={(id) => setTabChoice(id as Group)}
                    items={GROUPS.map(([id, label, empty]) => {
                      const rows = items.filter((service) => groupOf(service) === id);
                      return {
                        id,
                        label: label + ' (' + rows.length + ')',
                        content:
                          rows.length === 0 ? (
                            <Card className="border-dashed bg-canvas text-center">
                              <p className="font-semibold text-heading">{empty}</p>
                            </Card>
                          ) : (
                            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                              {rows.map((service) => (
                                <li key={service.id} className="min-w-0">
                                  <ServiceCard
                                    slug={slug}
                                    service={service}
                                    focused={service.id === focusId}
                                  />
                                </li>
                              ))}
                            </ul>
                          ),
                      };
                    })}
                  />
                </section>

                <aside className="grid content-start gap-4">
                  {/* Client Portal Review 3 R12: requesting a service stays in the portal. */}
                  <Link
                    href={'/' + slug + '/services/new'}
                    className="inline-flex min-h-11 items-center justify-center gap-2 justify-self-end rounded-control bg-action px-4 py-2 text-sm font-semibold text-on-action shadow-sm transition-colors hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    <Plus aria-hidden className="size-4" />
                    Request a New Service
                  </Link>
                  <Card variant="elevated" className="border border-folder-border p-4!">
                    <div className="flex items-center gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent-soft text-firm-text">
                        <Headphones aria-hidden className="size-6" />
                      </span>
                      <div>
                        <h2 className="font-display text-lg font-bold text-heading">Need Help?</h2>
                        <p className="text-sm text-muted">Our team is here for you.</p>
                      </div>
                    </div>
                    <MyContactLinks slug={slug} className="mt-3 text-heading" />
                    {messagesAllowed ? (
                      <Link
                        // Client Portal Review 3 R13: the message says it is about My Services.
                        href={supportHref(slug, { page: 'My Services', reference: null }, false)}
                        data-testid="services-contact-support"
                        className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-control bg-action px-4 py-2 text-sm font-semibold text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                      >
                        Send a Message
                        <ArrowRight aria-hidden className="size-4" />
                      </Link>
                    ) : null}
                  </Card>
                  <Card
                    variant="elevated"
                    title="Quick Links"
                    className="border border-folder-border p-4!"
                  >
                    {QUICK_LINKS.map(({ label, path, icon: Icon }) => (
                      <Link
                        key={path}
                        href={'/' + slug + '/' + path}
                        className="flex min-h-11 items-center gap-3 border-t border-folder-border py-2 text-sm text-heading hover:text-link"
                      >
                        <Icon aria-hidden className="size-4 shrink-0 text-firm-text" />
                        <span className="flex-1">{label}</span>
                        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
                      </Link>
                    ))}
                  </Card>
                </aside>
              </div>

              <PageState query={insights}>
                {(feed) => {
                  const activity: ActivityItem[] = [
                    ...feed.documents.map((d) => ({
                      id: d.id,
                      kind: d.source === 'MINE' ? ('upload' as const) : ('shared' as const),
                      title: d.source === 'MINE' ? 'Document uploaded' : 'Document received',
                      detail: d.fileName,
                      at: d.uploadedAt,
                    })),
                    ...feed.messages.map((m) => ({
                      id: m.id,
                      kind: 'message' as const,
                      title: 'Conversation updated',
                      detail: m.subject,
                      at: m.lastMessageAt ?? m.createdAt,
                    })),
                    ...feed.appointments.map((a) => ({
                      id: a.id,
                      kind: 'appointment' as const,
                      title:
                        a.status === 'COMPLETED'
                          ? 'Appointment completed'
                          : a.status === 'NO_SHOW'
                            ? 'Appointment missed'
                            : a.status === 'CANCELLED'
                              ? 'Appointment cancelled'
                              : 'Appointment scheduled',
                      detail: a.type?.name ?? 'Appointment',
                      at: a.startsAt,
                      timeZone: clientTimezone,
                      firmTimeZone: firmTimezone,
                    })),
                    ...items
                      .filter((s) => s.cancelRequestedAt || s.cancelledAt)
                      .map((s) => ({
                        id: s.id,
                        kind: 'service' as const,
                        title: s.cancelledAt ? 'Service cancelled' : 'Cancellation requested',
                        detail: s.service.name,
                        at: serviceActivityDate(s),
                      })),
                  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
                  const payments = [...feed.invoices].sort((a, b) =>
                    (a.dueOn ?? a.issuedOn).localeCompare(b.dueOn ?? b.issuedOn),
                  );

                  return (
                    <div className="grid gap-4 xl:grid-cols-3">
                      <InsightPanel
                        title="Recent Activity"
                        expanded={showAllActivity}
                        onToggle={() => setShowAllActivity((shown) => !shown)}
                      >
                        {activity.length ? (
                          <ul className="grid gap-3">
                            {(showAllActivity ? activity : activity.slice(0, 3)).map((s) => (
                              <InsightRow
                                key={s.id}
                                icon={ACTIVITY_ICON[s.kind]}
                                tone={
                                  s.kind === 'upload' || s.kind === 'shared'
                                    ? 'success'
                                    : s.kind === 'appointment'
                                      ? 'accent'
                                      : 'info'
                                }
                                title={s.title}
                                detail={s.detail}
                                aside={
                                  <ActivityTime
                                    at={s.at}
                                    timeZone={s.timeZone}
                                    firmTimeZone={s.firmTimeZone}
                                  />
                                }
                              />
                            ))}
                          </ul>
                        ) : (
                          <p className="text-sm text-muted">No recent activity to show.</p>
                        )}
                      </InsightPanel>
                      <InsightPanel
                        title="Upcoming Service Milestones"
                        expanded={showAllMilestones}
                        onToggle={() => setShowAllMilestones((shown) => !shown)}
                      >
                        {milestones.length ? (
                          <ul className="grid gap-3">
                            {(showAllMilestones ? milestones : milestones.slice(0, 3)).map((s) => (
                              <InsightRow
                                key={s.id}
                                icon={CalendarDays}
                                title={s.service.name}
                                detail={s.stage ?? ''}
                                aside={
                                  <button
                                    type="button"
                                    aria-expanded={viewingMilestone === s.id}
                                    onClick={() =>
                                      setViewingMilestone((id) => (id === s.id ? null : s.id))
                                    }
                                    className="min-h-9 cursor-pointer rounded-control border border-folder-border px-3 text-sm font-semibold text-link hover:bg-info-soft"
                                  >
                                    {viewingMilestone === s.id ? 'Hide' : 'View'}
                                  </button>
                                }
                                extra={
                                  viewingMilestone === s.id ? (
                                    <p className="ml-12 mt-2 rounded-control bg-canvas px-3 py-2 text-xs text-muted">
                                      {s.title}
                                      {s.package ? ' · ' + s.package : ''}
                                      {s.nextBillingOn
                                        ? ' · Next billing ' + dateLabel(s.nextBillingOn)
                                        : ''}
                                    </p>
                                  ) : null
                                }
                              />
                            ))}
                          </ul>
                        ) : (
                          <p className="text-sm text-muted">No upcoming service steps right now.</p>
                        )}
                      </InsightPanel>
                      <InsightPanel
                        title="Upcoming Payments"
                        subtitle="Pay company invoices only. Tax payments go through the tax agency."
                        expanded={showAllPayments}
                        onToggle={() => setShowAllPayments((shown) => !shown)}
                      >
                        {payments.length ? (
                          <ul className="grid gap-3">
                            {(showAllPayments ? payments : payments.slice(0, 3)).map((invoice) => (
                              <InsightRow
                                key={invoice.id}
                                // Client Portal Review 3 R12: the status the Invoices page shows.
                                prefix={<InvoiceStatus invoice={invoice} />}
                                title={invoice.title}
                                detail={dateLabel(invoice.dueOn ?? invoice.issuedOn)}
                                aside={
                                  <div className="grid justify-items-end gap-1">
                                    <span className="font-semibold text-heading">
                                      {money(invoice.balanceDueCents, invoice.currency)}
                                    </span>
                                    {invoice.canPay ? (
                                      <PayButton invoice={invoice} pay={pay} />
                                    ) : (
                                      <Link
                                        href={'/' + slug + '/invoices/' + invoice.id}
                                        className="min-h-8 cursor-pointer rounded-control border border-folder-border px-2 py-1 text-xs font-semibold text-link hover:bg-info-soft"
                                      >
                                        View Invoice
                                      </Link>
                                    )}
                                  </div>
                                }
                              />
                            ))}
                          </ul>
                        ) : (
                          <p className="text-sm text-muted">No upcoming payments are listed.</p>
                        )}
                        <PayError pay={pay} />
                      </InsightPanel>
                    </div>
                  );
                }}
              </PageState>
            </div>
          );
        }}
      </PageState>
    </div>
  );
}

/**
 * When an activity happened: an appointment in the client's time zone, named (R12), and the
 * firm's too when the two differ, as Home and Appointments show it (the lead's Dec 13 review).
 */
function ActivityTime({
  at,
  timeZone,
  firmTimeZone,
}: {
  at: string;
  timeZone?: string;
  firmTimeZone?: string;
}) {
  if (timeZone && firmTimeZone && timeZone !== firmTimeZone) {
    return (
      <time dateTime={at} className="max-w-48 text-right text-xs break-words text-muted">
        {when(at, timeZone, firmTimeZone)}
      </time>
    );
  }
  const { day, time } = activityWhen(at, timeZone, timeZone ? getZoneName(timeZone) : undefined);
  return (
    <time dateTime={at} className="grid text-right text-xs text-muted">
      {day}
      <span>{time}</span>
    </time>
  );
}

function InsightPanel({
  title,
  subtitle,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  subtitle?: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <Card variant="elevated" className="border border-folder-border p-4!">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-heading">{title}</h2>
          {subtitle ? <p className="mt-1 text-xs text-muted">{subtitle}</p> : null}
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-link hover:underline"
        >
          {expanded ? 'Show Less' : 'View All'}
          <ArrowRight aria-hidden className="size-3.5" />
        </button>
      </div>
      {children}
    </Card>
  );
}

function InsightRow({
  icon: Icon,
  tone = 'info',
  prefix,
  title,
  detail,
  aside,
  extra,
}: {
  icon?: LucideIcon;
  tone?: 'accent' | 'info' | 'success';
  prefix?: ReactNode;
  title: string;
  detail: string;
  aside: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-folder-border pb-3 text-sm last:border-0 last:pb-0">
      {prefix ?? (
        <span
          className={`grid size-9 place-items-center rounded-xl ${tone === 'success' ? 'bg-success-soft text-success' : tone === 'accent' ? 'bg-accent-soft text-firm-text' : 'bg-info-soft text-info'}`}
        >
          {Icon ? <Icon aria-hidden className="size-5" /> : null}
        </span>
      )}
      <span className="min-w-0">
        <span className="block font-semibold text-heading">{title}</span>
        <span className="text-muted">{detail}</span>
      </span>
      <div>{aside}</div>
      {extra ? <div className="col-span-full min-w-0">{extra}</div> : null}
    </li>
  );
}
