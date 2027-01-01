'use client';

import type { AnnouncementPlace } from '@firmivra/types';
import { Card } from '@firmivra/ui';
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  CloudUpload,
  FileUp,
  FolderOpen,
  Info,
  Lightbulb,
  Mail,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { ButtonLink } from '../../../(public)/_components/button-link';
import { NotesCard } from '../messages/_components/notes-card';
import { HelpfulResources } from '../business/_components/business-cards';
import { TaxPaymentCard } from '../taxes/_components/tax-cards';
import { AnnouncementCard } from '../../_components/announcements';
import {
  MyContactCard,
  useAppointmentsAllowed,
  useMessagesAllowed,
} from '../../_components/my-contact';
import { usePortalTabs } from '../../_components/portal-tabs';
import { usePortalTimezone, when } from '../../appointments/_components/shared';
import { usePortal } from '../../../layout';

/**
 * Client Portal Review 3 R16: the next appointment's time, named with its zone as on Appointments
 * ("Mon, Dec 7 · 11 AM Eastern firm / 10 PM Dhaka client"), not a bare time in the browser's zone
 * under a header that shows the firm's.
 */
export function NextWhen({ slug, startsAt }: { slug: string; startsAt: string }) {
  const portal = usePortal();
  const firmTimezone = portal.timezone || 'America/New_York';
  const { clientTimezone } = usePortalTimezone(slug, firmTimezone);
  return <>{when(startsAt, clientTimezone, firmTimezone)}</>;
}

function LinkCard({
  icon: Icon,
  title,
  children,
  href,
  action,
  blueAccent = false,
  compactIcon = false,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  href: string;
  action: string;
  blueAccent?: boolean;
  compactIcon?: boolean;
}) {
  return (
    <Card className="flex gap-3">
      <Icon
        aria-hidden
        className={`${compactIcon ? 'size-8' : 'size-10'} shrink-0 ${blueAccent ? 'text-firm-text' : 'text-firm-accent'}`}
      />
      <div className="min-w-0">
        <h2 className="font-display text-lg font-bold text-heading">{title}</h2>
        <div className="my-1 text-sm text-text">{children}</div>
        <Link
          href={href}
          className={`inline-flex items-center gap-2 underline ${blueAccent ? 'text-firm-text' : 'text-link'}`}
        >
          {action} <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
    </Card>
  );
}

/** Need Help's buttons, as Contact Information allows (Send a Message also needs Messages on). */
function HelpButtons({
  slug,
  messages,
  booking,
}: {
  slug: string;
  messages: boolean;
  booking: boolean;
}) {
  if (!messages && !booking) return null;
  return (
    <div className="flex flex-col gap-2">
      {/* Client Portal Review 3 R02: Send a Message opens a new message, not the list. */}
      {messages ? (
        <ButtonLink href={`/${slug}/messages?compose=1`} className="cursor-pointer">
          Send a Message
        </ButtonLink>
      ) : null}
      {booking ? (
        <ButtonLink href={`/${slug}/appointments?book=new`} className="cursor-pointer">
          Book Appointment
        </ButtonLink>
      ) : null}
    </div>
  );
}

/** Need Help, appointment and document shortcuts; Messages also places Notes here. */
export function RightColumn({
  slug,
  place = 'dashboard',
  isMessagesPage = false,
  blueAccents = false,
  showInvoiceInfo = false,
  businessPage = false,
  showIntakeTip = false,
  documentsPage = false,
  taxesPage = false,
}: {
  slug: string;
  /** Which announcements show on top (Communications' "Where"). */
  place?: AnnouncementPlace;
  isMessagesPage?: boolean;
  blueAccents?: boolean;
  showInvoiceInfo?: boolean;
  businessPage?: boolean;
  showIntakeTip?: boolean;
  /** The My Uploaded Documents tab: its two document cards (My docs tab.png). */
  documentsPage?: boolean;
  /** The Tax Returns tab: its Tax Return Payment card (Taxes tab.png). */
  taxesPage?: boolean;
}) {
  return isMessagesPage ? (
    <MessagesRightColumn slug={slug} place={place} />
  ) : (
    <DefaultRightColumn
      slug={slug}
      place={place}
      blueAccents={blueAccents}
      businessPage={businessPage}
      showIntakeTip={showIntakeTip}
      showInvoiceInfo={showInvoiceInfo}
      documentsPage={documentsPage}
      taxesPage={taxesPage}
    />
  );
}

function MessagesRightColumn({ slug, place }: { slug: string; place: AnnouncementPlace }) {
  const upcoming = useApiQuery(['my-appointments', slug, 'upcoming'], () =>
    api.myAppointments(slug).list({ when: 'upcoming' }),
  );
  const next = upcoming.data?.[0];
  const messages = useMessagesAllowed(slug);
  const booking = useAppointmentsAllowed(slug);
  return (
    <aside
      aria-label="Help, appointments, and notes"
      className="flex w-full flex-col gap-4 lg:w-72"
    >
      <AnnouncementCard slug={slug} place={place} />
      <Card className="bg-firm-primary! text-on-action">
        <h2 className="font-display text-2xl font-bold">Need Help?</h2>
        <p className="my-3 text-sm">Our team is here for you.</p>
        <MyContactCard slug={slug} className="mb-3" />
        <HelpButtons slug={slug} messages={messages} booking={booking} />
      </Card>
      <LinkCard
        icon={CalendarDays}
        title="Upcoming Appointment"
        href={
          next
            ? `/${slug}/appointments?action=view&id=${next.id}`
            : booking
              ? `/${slug}/appointments?book=new`
              : `/${slug}/appointments`
        }
        action={next ? 'View Appointment' : booking ? 'Schedule Now' : 'View All'}
        blueAccent
      >
        {next ? (
          <p data-testid="next-appointment">
            {next.type?.name ?? 'Appointment'} with {next.staffName},{' '}
            <NextWhen slug={slug} startsAt={next.startsAt} />
          </p>
        ) : (
          <p>No upcoming appointments.</p>
        )}
      </LinkCard>
      <NotesCard slug={slug} />
    </aside>
  );
}

function DefaultRightColumn({
  slug,
  place,
  blueAccents,
  businessPage,
  showIntakeTip,
  showInvoiceInfo,
  documentsPage,
  taxesPage,
}: {
  slug: string;
  place: AnnouncementPlace;
  blueAccents: boolean;
  businessPage: boolean;
  showIntakeTip: boolean;
  showInvoiceInfo: boolean;
  documentsPage: boolean;
  taxesPage: boolean;
}) {
  const upcoming = useApiQuery(['my-appointments', slug, 'upcoming'], () =>
    api.myAppointments(slug).list({ when: 'upcoming' }),
  );
  const next = upcoming.data?.[0];
  const messages = useMessagesAllowed(slug);
  const booking = useAppointmentsAllowed(slug);
  return (
    <aside aria-label="Help and shortcuts" className="flex w-full flex-col gap-4 lg:w-72">
      <AnnouncementCard slug={slug} place={place} />
      <Card className="bg-firm-primary! text-on-action">
        <h2 className="font-display text-2xl font-bold">Need Help?</h2>
        <p className="my-3 text-sm">Our team is here for you.</p>
        <MyContactCard slug={slug} className="mb-3" />
        <HelpButtons slug={slug} messages={messages} booking={booking} />
      </Card>
      <LinkCard
        icon={CalendarDays}
        title="Upcoming Appointment"
        href={
          next
            ? `/${slug}/appointments?action=view&id=${next.id}`
            : booking
              ? `/${slug}/appointments?book=new`
              : `/${slug}/appointments`
        }
        action={next ? 'View Appointment' : booking ? 'Schedule Now' : 'View All'}
        blueAccent={blueAccents}
        compactIcon={showInvoiceInfo}
      >
        {next ? (
          <p data-testid="next-appointment">
            {next.type?.name ?? 'Appointment'} with {next.staffName},{' '}
            <NextWhen slug={slug} startsAt={next.startsAt} />
          </p>
        ) : (
          <p>No upcoming appointments.</p>
        )}
      </LinkCard>
      {showInvoiceInfo ? (
        <ImportantInfoCard />
      ) : businessPage ? (
        <HelpfulResources slug={slug} compact />
      ) : showIntakeTip ? (
        <Card className="bg-folder-surface!">
          <div className="flex items-start gap-3">
            <Lightbulb aria-hidden className="size-8 shrink-0 text-firm-accent" />
            <div>
              <h2 className="font-display text-lg font-bold text-heading">Tax Tip</h2>
              <p className="mt-2 text-sm text-text">
                Keep your documents organized throughout the year for a faster, smoother tax season.
              </p>
            </div>
          </div>
        </Card>
      ) : taxesPage ? (
        <TaxPaymentCard slug={slug} />
      ) : documentsPage ? (
        <>
          <LinkCard
            icon={FileUp}
            title="My Uploaded Documents"
            href={`/${slug}/documents`}
            action="View My Uploads"
            blueAccent={blueAccents}
          >
            View documents you uploaded to the portal.
          </LinkCard>
          <LinkCard
            icon={FolderOpen}
            title="Firm Uploaded Documents"
            href={`/${slug}/documents?source=firm`}
            action="View Firm Documents"
            blueAccent={blueAccents}
          >
            View documents shared with you by the firm.
          </LinkCard>
        </>
      ) : null}
    </aside>
  );
}

const invoiceInfo = [
  [
    'How do I cancel my recurring service?',
    'Send an email or message through the portal to request cancellation at least 14 days before your next billing cycle to ensure you are not billed again.',
  ],
  [
    'If I cancel my recurring service, will my business portal still be active?',
    'You will continue to have access to related documents and information for 60 days after cancellation so you can download what you need.',
  ],
  [
    'If I reactivate my account within 90 days, will I still have access to my details?',
    'Yes. If you reactivate within 90 days, your account details and access can be restored.',
  ],
  [
    'What if I need documents after 60 days?',
    'If you need documents after 60 days, please call the office to request copies.',
  ],
];

function ImportantInfoCard() {
  return (
    <Card>
      <div className="flex items-center gap-3">
        <Info aria-hidden className="size-5 shrink-0 text-firm-text" />
        <h2 className="font-display text-lg font-bold text-heading">Important Info</h2>
      </div>
      <dl className="mt-3 ml-8 divide-y divide-border text-xs">
        {invoiceInfo.map(([question, answer]) => (
          <div key={question} className="py-2 first:pt-0 last:pb-0">
            <dt className="text-sm font-bold text-firm-text">{question}</dt>
            <dd className="mt-1 text-text">{answer}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

// Client Portal Review 3 R02: each quick link opens the thing it names, not a list.
const quickLinks = (slug: string): [LucideIcon, string, string, string][] => [
  [
    CloudUpload,
    'Upload Documents',
    'Securely upload your tax documents.',
    `/${slug}/documents?upload=1`,
  ],
  [
    CalendarDays,
    'Schedule an Appointment',
    'Book a time with our team.',
    `/${slug}/appointments?book=new`,
  ],
  [Mail, 'Send a Message', 'Get answers to your questions.', `/${slug}/messages?compose=1`],
  [UserRound, 'Update My Profile', 'Keep your information current.', `/${slug}/profile`],
];

/**
 * "Quick Links" under the folder tabs: icons in the firm's accent (Intake form tab.png, orange) or,
 * on the blue pages, its button colour (Messages and notes.png, R61).
 */
export function QuickLinks({
  slug,
  blueAccents = false,
  businessLayout = false,
}: {
  slug: string;
  blueAccents?: boolean;
  businessLayout?: boolean;
}) {
  const tabOn = usePortalTabs(slug);
  return (
    <Card>
      <h2 className="mb-2 font-display text-2xl font-bold text-heading">Quick Links</h2>
      <ul
        className={
          businessLayout ? 'grid grid-cols-2 gap-2 xl:grid-cols-4' : 'divide-y divide-border'
        }
      >
        {quickLinks(slug)
          .filter(([, , , href]) => tabOn(href.split(/[/?]/)[2] ?? ''))
          .map(([Icon, title, description, href]) => (
            <li key={title}>
              <Link
                href={href}
                className={
                  businessLayout
                    ? 'flex h-full flex-col items-center justify-center gap-2 rounded-card border border-folder-border p-3 text-center hover:bg-folder-surface'
                    : 'flex items-center gap-3 py-2 hover:bg-folder-surface'
                }
              >
                <Icon
                  aria-hidden
                  className={`size-8 shrink-0 ${blueAccents ? 'text-action' : 'text-firm-accent'}`}
                />
                <span className={businessLayout ? 'min-w-0' : 'min-w-0 flex-1'}>
                  <span
                    className={`block font-semibold text-heading ${businessLayout ? 'text-xs leading-tight' : ''}`}
                  >
                    {title}
                  </span>
                  <span className={`block text-sm text-text ${businessLayout ? 'sr-only' : ''}`}>
                    {description}
                  </span>
                </span>
                {!businessLayout ? (
                  <ChevronRight
                    aria-hidden
                    className={`size-5 shrink-0 ${blueAccents ? 'text-action' : 'text-firm-accent'}`}
                  />
                ) : null}
              </Link>
            </li>
          ))}
      </ul>
    </Card>
  );
}
