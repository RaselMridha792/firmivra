'use client';

import type { MyIntakeListItem } from '@firmivra/types';
import { Badge, type BadgeTone, Card } from '@firmivra/ui';
import {
  ArrowRight,
  BellRing,
  CalendarDays,
  ClipboardList,
  CreditCard,
  FileText,
  MessageSquareText,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { useAppointmentsAllowed, useMessagesAllowed } from '../../../_components/my-contact';
import { usePortalTabs } from '../../../_components/portal-tabs';
import { ContactSupportButton } from '../../../_components/help-dialog';
import { PayPeriodConfirmation } from '../../business/_components/pay-period-confirmation';
import { attentionItems, type AttentionItem, daysUntil, localToday } from './attention';

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(
    cents / 100,
  );

const dayLabel = (date: string) =>
  new Date(date.length === 10 ? `${date}T12:00:00` : date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

const dateTime = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** The open intake statuses: the client still has something to do. */
const OPEN_INTAKE: ReadonlySet<MyIntakeListItem['status']> = new Set([
  'SENT',
  'IN_PROGRESS',
  'NEEDS_CORRECTION',
]);

/** One of the dashboard's cards: an icon, a title, its lines and the link to its page. */
function HomeCard({
  icon: Icon,
  title,
  href,
  action,
  children,
  testId,
}: {
  icon: LucideIcon;
  title: string;
  href: string;
  action: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <Card className="flex min-w-0 flex-col gap-2" data-testid={testId}>
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
        <Icon aria-hidden className="size-6 shrink-0 text-firm-accent" />
        {title}
      </h2>
      <div className="min-w-0 flex-1 text-sm text-text">{children}</div>
      <Link
        href={href}
        className="inline-flex w-fit items-center gap-2 text-sm font-semibold text-link underline"
      >
        {action} <ArrowRight aria-hidden className="size-4" />
      </Link>
    </Card>
  );
}

function Loading() {
  return <p className="text-muted">Loading…</p>;
}

function Failed() {
  return <p className="text-muted">This couldn&apos;t be loaded. Please reload the page.</p>;
}

/** When an item is due, in words, with the badge tone (red overdue, amber within a day). */
function dueBadge(item: AttentionItem, today: string): { text: string; tone: BadgeTone } | null {
  if (!item.dueOn) return null;
  const days = daysUntil(item.dueOn, today);
  if (item.overdue || days < 0) return { text: 'Overdue', tone: 'danger' };
  if (days === 0) return { text: 'Due today', tone: 'warning' };
  if (days === 1) return { text: 'Due tomorrow', tone: 'warning' };
  return { text: `Due ${dayLabel(item.dueOn)}`, tone: 'neutral' };
}

/** At most this many items show; the rest are counted. */
const ATTENTION_SHOWN = 6;

/**
 * Client Portal Review 3 R01: the Home page is the client's dashboard. Needs Your Attention comes
 * first (overdue items, then those due within a day, then the rest by due date), then the
 * Invoices, Documents, Appointments, Messages and Intake Forms cards, two to a row. A part the
 * firm turned off leaves the page. Each line opens the exact item it names.
 */
export function HomeDashboard({ slug }: { slug: string }) {
  const tabOn = usePortalTabs(slug);
  const invoicesOn = tabOn('invoices');
  const documentsOn = tabOn('documents');
  const intakeOn = tabOn('intake');
  const messagesOn = useMessagesAllowed(slug);
  const bookingOn = useAppointmentsAllowed(slug);
  const today = localToday();

  const invoices = useApiQuery(['portal-home', slug, 'invoices'], () =>
    invoicesOn ? api.myInvoices(slug).list() : Promise.resolve(null),
  );
  const requests = useApiQuery(['portal-home', slug, 'requests'], () =>
    documentsOn ? api.myDocuments(slug).requests() : Promise.resolve([]),
  );
  const packets = useApiQuery(['portal-home', slug, 'packets'], () =>
    documentsOn ? api.myDocuments(slug).packets() : Promise.resolve([]),
  );
  const intakes = useApiQuery(['portal-home', slug, 'intakes'], () =>
    intakeOn ? api.myIntakes(slug).list() : Promise.resolve([]),
  );
  const appointments = useApiQuery(['portal-home', slug, 'appointments'], () =>
    api.myAppointments(slug).list({ when: 'upcoming' }),
  );
  const threads = useApiQuery(['portal-home', slug, 'messages'], () =>
    messagesOn ? api.myMessages(slug).list() : Promise.resolve(null),
  );
  // Payroll Review 3 Flow-N3: the same list (and key) as the card below, so an answer updates both.
  const confirmations = useApiQuery(['my-payroll-confirmations', slug], () =>
    api.myPayrollConfirmations(slug).list(),
  );

  const attention = attentionItems(
    {
      slug,
      invoices: invoices.data?.items ?? [],
      requests: requests.data ?? [],
      packets: packets.data ?? [],
      intakes: intakes.data ?? [],
      appointments: appointments.data ?? [],
      threads: threads.data?.items ?? [],
      confirmations: confirmations.data ?? [],
    },
    today,
  );
  const attentionLoading =
    invoices.isPending ||
    requests.isPending ||
    packets.isPending ||
    intakes.isPending ||
    appointments.isPending ||
    threads.isPending ||
    confirmations.isPending;

  const openInvoices = (invoices.data?.items ?? []).filter(
    (i) => i.status !== 'PAID' && i.status !== 'CANCELED' && i.balanceDueCents > 0,
  );
  const dueCents = openInvoices.reduce((n, i) => n + i.balanceDueCents, 0);
  const currency = openInvoices[0]?.currency ?? 'usd';
  const openRequests = (requests.data ?? []).filter(
    (r) => !r.packet && (r.status === 'REQUESTED' || r.status === 'REJECTED'),
  );
  const openPackets = (packets.data ?? []).filter((p) => p.status === 'OPEN');
  const nextAppointment = (appointments.data ?? []).find((a) => a.status === 'SCHEDULED');
  const unreadThreads = (threads.data?.items ?? []).filter((t) => t.unreadCount > 0);
  const latestThread = threads.data?.items[0];
  const openIntakes = (intakes.data ?? []).filter((i) => OPEN_INTAKE.has(i.status));

  const shown = attention.slice(0, ATTENTION_SHOWN);
  const more = attention.length - shown.length;

  return (
    <div className="grid min-w-0 gap-4" data-testid="portal-home">
      <Card className="min-w-0" data-testid="home-attention">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex flex-1 items-center gap-2 font-display text-xl font-bold text-heading">
            <BellRing aria-hidden className="size-6 shrink-0 text-firm-accent" />
            Needs Your Attention
          </h2>
          {/* Client Portal Review 3 R13: Contact Support is one click from Home. */}
          <ContactSupportButton slug={slug} />
        </div>
        {attentionLoading && attention.length === 0 ? (
          <div className="mt-2 text-sm">
            <Loading />
          </div>
        ) : attention.length === 0 ? (
          <p className="mt-2 text-sm text-text">
            You&apos;re all caught up. Nothing needs your attention right now.
          </p>
        ) : (
          <ul className="mt-3 grid gap-2">
            {shown.map((item) => {
              const badge = dueBadge(item, today);
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-control border border-folder-border p-3 hover:bg-folder-hover"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold break-words text-heading">
                        {item.title}
                      </span>
                      <span className="block text-sm break-words text-muted">{item.detail}</span>
                    </span>
                    {badge ? <Badge tone={badge.tone}>{badge.text}</Badge> : null}
                    <span className="inline-flex items-center gap-1 text-sm font-semibold text-link">
                      {item.action} <ArrowRight aria-hidden className="size-4" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {more > 0 ? (
          <p className="mt-2 text-sm text-muted">
            And {more} more. Each card below opens the full list.
          </p>
        ) : null}
      </Card>

      {/* Payroll Review 3 Flow-N3: every client's pay periods to confirm, an individual's too (the
          Business page is for business clients only). Nothing shows when none was asked. */}
      <PayPeriodConfirmation slug={slug} />

      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
        {invoicesOn ? (
          <HomeCard
            icon={CreditCard}
            title="Invoices"
            href={`/${slug}/invoices`}
            action="View Invoices"
            testId="home-invoices"
          >
            {invoices.isPending ? (
              <Loading />
            ) : invoices.isError ? (
              <Failed />
            ) : openInvoices.length === 0 ? (
              <p>No open invoices.</p>
            ) : (
              <p>
                {openInvoices.length} open {openInvoices.length === 1 ? 'invoice' : 'invoices'},{' '}
                {money(dueCents, currency)} due.
                {openInvoices.some((i) => i.overdue) ? (
                  <span className="ml-2">
                    <Badge tone="danger">Overdue</Badge>
                  </span>
                ) : null}
              </p>
            )}
          </HomeCard>
        ) : null}
        {documentsOn ? (
          <HomeCard
            icon={FileText}
            title="Documents"
            href={`/${slug}/documents`}
            action="View Documents"
            testId="home-documents"
          >
            {requests.isPending || packets.isPending ? (
              <Loading />
            ) : requests.isError || packets.isError ? (
              <Failed />
            ) : openRequests.length + openPackets.length === 0 ? (
              <p>No documents requested right now.</p>
            ) : (
              <p>
                {openRequests.length + openPackets.length} document{' '}
                {openRequests.length + openPackets.length === 1 ? 'request' : 'requests'} waiting
                for you.
              </p>
            )}
          </HomeCard>
        ) : null}
        <HomeCard
          icon={CalendarDays}
          title="Appointments"
          href={
            nextAppointment
              ? `/${slug}/appointments?action=view&id=${nextAppointment.id}`
              : bookingOn
                ? `/${slug}/appointments?book=new`
                : `/${slug}/appointments`
          }
          action={nextAppointment ? 'View Appointment' : bookingOn ? 'Schedule Now' : 'View All'}
          testId="home-appointments"
        >
          {appointments.isPending ? (
            <Loading />
          ) : appointments.isError ? (
            <Failed />
          ) : nextAppointment ? (
            <p>
              Next: {nextAppointment.type?.name ?? 'Appointment'} with {nextAppointment.staffName},{' '}
              {dateTime.format(new Date(nextAppointment.startsAt))}.
            </p>
          ) : (
            <p>No upcoming appointments.</p>
          )}
        </HomeCard>
        {messagesOn ? (
          <HomeCard
            icon={MessageSquareText}
            title="Messages"
            href={`/${slug}/messages`}
            action="Open Messages"
            testId="home-messages"
          >
            {threads.isPending ? (
              <Loading />
            ) : threads.isError ? (
              <Failed />
            ) : unreadThreads.length > 0 ? (
              <p>
                {unreadThreads.length} unread{' '}
                {unreadThreads.length === 1 ? 'conversation' : 'conversations'}.
              </p>
            ) : latestThread ? (
              <p className="break-words">Latest: {latestThread.subject}</p>
            ) : (
              <p>No messages yet.</p>
            )}
          </HomeCard>
        ) : null}
        {intakeOn ? (
          <HomeCard
            icon={ClipboardList}
            title="Intake Forms"
            href={`/${slug}/intake`}
            action="Go to Intake Forms"
            testId="home-intake"
          >
            {intakes.isPending ? (
              <Loading />
            ) : intakes.isError ? (
              <Failed />
            ) : openIntakes.length > 0 ? (
              <p>
                {openIntakes.length} {openIntakes.length === 1 ? 'form' : 'forms'} to fill in.
              </p>
            ) : (
              <p>No forms waiting. Start a new intake form from the Intake Forms tab.</p>
            )}
          </HomeCard>
        ) : null}
      </div>
    </div>
  );
}
