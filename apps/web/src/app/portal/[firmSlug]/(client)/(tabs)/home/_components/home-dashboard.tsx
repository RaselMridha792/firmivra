'use client';

import { Badge, Card } from '@firmivra/ui';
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
import { useAppointmentsAllowed, useMessagesAllowed } from '../../../_components/my-contact';
import { usePortalTabs } from '../../../_components/portal-tabs';
import { ContactSupportButton } from '../../../_components/help-dialog';
import { PayPeriodConfirmation } from '../../business/_components/pay-period-confirmation';
import { NextWhen } from '../../_components/side-cards';
import { AttentionRow } from './attention-row';
import { useAttention } from './use-attention';

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(
    cents / 100,
  );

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

/** At most this many items show; the rest are counted. */
const ATTENTION_SHOWN = 6;
const INTAKE_SHOWN = 4;

/**
 * Client Portal Review 3 R01: the Home page is the client's dashboard. Needs Your Attention comes
 * first (overdue items, then those due within a day, then the rest by due date), then the
 * Invoices, Documents, Appointments and Messages cards, two to a row, then Intake Forms in an area
 * of its own. A part the firm turned off leaves the page. Each line opens the exact item it names.
 */
export function HomeDashboard({ slug }: { slug: string }) {
  const tabOn = usePortalTabs(slug);
  const invoicesOn = tabOn('invoices');
  const documentsOn = tabOn('documents');
  const intakeOn = tabOn('intake');
  const messagesOn = useMessagesAllowed(slug);
  const bookingOn = useAppointmentsAllowed(slug);
  const {
    today,
    items: attention,
    loading: attentionLoading,
    invoices,
    requests,
    packets,
    intakes,
    appointments,
    threads,
  } = useAttention(slug);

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
  // The forms still to fill in or correct, in Needs Your Attention's order.
  const openIntakes = attention.filter((i) => i.key.startsWith('intake:'));

  const shown = attention.slice(0, ATTENTION_SHOWN);
  const more = attention.length - shown.length;

  return (
    <div className="grid min-w-0 gap-4" data-testid="portal-home">
      <Card className="min-w-0" data-testid="home-attention" aria-busy={attentionLoading}>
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
            {shown.map((item) => (
              <li key={item.key}>
                <AttentionRow item={item} today={today} />
              </li>
            ))}
          </ul>
        )}
        {/* Client Portal Review 3 R01: View Items opens every pending item, All first, with a
            filter by where each stands. */}
        {attention.length > 0 ? (
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            {more > 0 ? <span>And {more} more.</span> : null}
            <Link
              href={`/${slug}/pending-items`}
              className="inline-flex items-center gap-1 font-semibold text-link hover:underline"
            >
              View Items ({attention.length}) <ArrowRight aria-hidden className="size-4" />
            </Link>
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
              <NextWhen slug={slug} startsAt={nextAppointment.startsAt} />.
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
      </div>

      {intakeOn ? (
        <Card className="min-w-0" data-testid="home-intake" aria-busy={intakes.isPending}>
          <h2 className="flex items-center gap-2 font-display text-xl font-bold text-heading">
            <ClipboardList aria-hidden className="size-6 shrink-0 text-firm-accent" />
            Intake Forms
          </h2>
          <div className="mt-2 text-sm text-text">
            {intakes.isPending ? (
              <Loading />
            ) : intakes.isError ? (
              <Failed />
            ) : openIntakes.length === 0 ? (
              <p>No forms waiting. Start a new intake form from the Intake Forms tab.</p>
            ) : (
              <>
                <p>
                  {openIntakes.length} {openIntakes.length === 1 ? 'form' : 'forms'} to fill in.
                </p>
                <ul className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                  {openIntakes.slice(0, INTAKE_SHOWN).map((item) => (
                    <li key={item.key} className="min-w-0">
                      <AttentionRow item={item} today={today} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <Link
            href={`/${slug}/intake`}
            className="mt-3 inline-flex w-fit items-center gap-2 text-sm font-semibold text-link underline"
          >
            Go to Intake Forms <ArrowRight aria-hidden className="size-4" />
          </Link>
        </Card>
      ) : null}
    </div>
  );
}
