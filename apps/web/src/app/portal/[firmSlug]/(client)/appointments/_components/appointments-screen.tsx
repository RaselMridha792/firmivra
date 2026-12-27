'use client';

import { Button, Modal } from '@firmivra/ui';
import { Plus } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { clearBooking, typeIdOf } from '../../../../../../lib/booking-intent';
import { useApiQuery } from '../../../../../../lib/query';
import { usePortal } from '../../../layout';
import { PortalPageHeader } from '../../_components/portal-page-header';
import { AppointmentStats } from './appointment-stats';
import { ScheduleModal } from './book-appointment';
import { MonthCalendar } from './month-calendar';
import { myAppointmentsKey, TimezoneSelector, usePortalTimezone } from './shared';
import { SideCards } from './side-cards';
import {
  type ActionRequest,
  AppointmentHistory,
  type Notice,
  targetOf,
  UpcomingAppointments,
} from './upcoming-appointments';

/**
 * The client's appointments with their firm, in the firm's branding (the portal theme), laid out
 * as Octavia's mockup (Mockup_CC2406D8): counts, the month calendar, upcoming and recent
 * appointments, and Quick Actions. Booking happens in the "Schedule an Appointment" modal;
 * each upcoming row's menu reschedules or cancels it until the cutoff.
 */
type EmailAction = 'view' | 'confirm' | 'reschedule' | 'cancel';

export function AppointmentsScreen({
  book,
  packageId,
  emailAction,
  appointmentId,
}: {
  book?: string;
  packageId?: string;
  emailAction?: EmailAction;
  appointmentId?: string;
}) {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const router = useRouter();
  // A booking link's type (Review 2, row 3): booking opens on it once, naming the package whose
  // page it came from (S12).
  const linked = typeIdOf(book);
  const portalInfo = usePortal();
  const { business } = portalInfo;
  const firmTimezone = portalInfo.timezone || 'America/New_York';
  const { clientTimezone, setClientTimezone } = usePortalTimezone(slug, firmTimezone);
  const upcoming = useApiQuery([...myAppointmentsKey(slug), 'upcoming'], () =>
    api.myAppointments(slug).list({ when: 'upcoming' }),
  );
  const past = useApiQuery([...myAppointmentsKey(slug), 'past'], () =>
    api.myAppointments(slug).list({ when: 'past' }),
  );
  const [schedule, setSchedule] = useState<{
    date?: string;
    typeId?: string;
    packageId?: string;
  } | null>(() =>
    linked
      ? { typeId: linked, packageId: typeIdOf(packageId) ?? undefined }
      : // Client Portal Review 3 R02: Schedule on Home (`?book=new`) opens booking itself.
        book === 'new'
        ? {}
        : null,
  );
  const [history, setHistory] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [request, setRequest] = useState<ActionRequest | null>(null);
  const [focusedAppointmentId, setFocusedAppointmentId] = useState<string>();
  const emailLinkHandledRef = useRef(false);
  // Counts every Quick Actions ask, so a repeat ask on the same row opens it again.
  const asksRef = useRef(0);

  // Opened from the link: the kept type is used, and the address drops ?book= so a reload or Back
  // does not open booking again.
  useEffect(() => {
    if (!book) return;
    clearBooking(slug);
    router.replace(`/${slug}/appointments`, { scroll: false });
  }, [book, slug, router]);

  // R07: email actions open the exact row named in the link, after the signed-in user's list loads.
  // The API list is scoped to this client, so an id from another account can never select a row.
  useEffect(() => {
    if (emailLinkHandledRef.current || !emailAction || !appointmentId || !upcoming.data) return;
    emailLinkHandledRef.current = true;
    const target = upcoming.data.find((item) => item.id === appointmentId);
    if (!target) return;
    if (emailAction === 'reschedule' || emailAction === 'cancel') {
      asksRef.current += 1;
      setRequest({ kind: emailAction, id: target.id, n: asksRef.current });
    } else {
      setFocusedAppointmentId(target.id);
    }
    router.replace(`/${slug}/appointments`, { scroll: false });
  }, [appointmentId, emailAction, upcoming.data, slug, router]);

  const missingEmailAppointment =
    emailAction &&
    appointmentId &&
    upcoming.data &&
    !upcoming.data.some((item) => item.id === appointmentId);
  const visibleNotice = missingEmailAppointment
    ? {
        text: 'This appointment is not available in your upcoming list. Contact the firm for help.',
        failed: true,
      }
    : notice;

  const ask = (kind: ActionRequest['kind']) => {
    // Pin the row once, by id: after a cancel the list changes, and nothing else may open.
    if (!upcoming.data) return;
    const target = targetOf(upcoming.data, kind);
    if (!target) {
      setNotice({
        text: `You have no appointment that can be ${kind === 'cancel' ? 'cancelled' : 'rescheduled'} online. Please contact us.`,
        failed: true,
      });
      return;
    }
    setNotice(null);
    asksRef.current += 1;
    setRequest({ kind, id: target.id, n: asksRef.current });
  };

  return (
    <div className="flex w-full flex-col gap-6 [&_.ui-dialog>div>button]:text-firm-text">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PortalPageHeader
          title={<span data-testid="page-title">Appointments</span>}
          subtitle={`Schedule, view, and manage your appointments with ${business.name}.`}
        />
        <TimezoneSelector
          value={clientTimezone}
          onChange={setClientTimezone}
          firmTimezone={firmTimezone}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:flex">
        <AppointmentStats upcoming={upcoming.data} past={past.data} />
        <Button
          variant="dark"
          className="min-h-14 self-center px-6 text-base sm:col-span-2 xl:shrink-0"
          onClick={() => setSchedule({})}
        >
          <Plus aria-hidden className="size-5" />
          Schedule an Appointment
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-15">
        <div className="xl:col-span-5">
          <MonthCalendar
            appointments={[...(upcoming.data ?? []), ...(past.data ?? [])]}
            clientTimezone={clientTimezone}
            onPickDay={(date) => setSchedule({ date })}
          />
        </div>
        <div className="xl:col-span-6">
          <UpcomingAppointments
            slug={slug}
            upcoming={upcoming}
            past={past}
            notice={visibleNotice}
            onNotice={setNotice}
            request={request}
            focusedAppointmentId={focusedAppointmentId}
            onRequestDone={() => setRequest(null)}
            onViewAll={() => setHistory(true)}
            clientTimezone={clientTimezone}
            firmTimezone={firmTimezone}
          />
        </div>
        <div className="lg:col-span-2 xl:col-span-4">
          <SideCards
            slug={slug}
            onSchedule={() => setSchedule({})}
            onReschedule={() => ask('reschedule')}
            onCancel={() => ask('cancel')}
            onHistory={() => setHistory(true)}
          />
        </div>
      </div>
      <ScheduleModal
        slug={slug}
        open={schedule !== null}
        date={schedule?.date}
        typeId={schedule?.typeId}
        packageId={schedule?.packageId}
        clientTimezone={clientTimezone}
        firmTimezone={firmTimezone}
        onTimezoneChange={setClientTimezone}
        onClose={() => setSchedule(null)}
        onBooked={(text) => {
          setSchedule(null);
          setNotice({ text, failed: false });
        }}
      />
      <Modal open={history} title="Appointment History" onClose={() => setHistory(false)}>
        {history ? (
          <AppointmentHistory
            past={past}
            clientTimezone={clientTimezone}
            firmTimezone={firmTimezone}
          />
        ) : null}
      </Modal>
    </div>
  );
}
