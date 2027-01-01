import type { Metadata } from 'next';
import { AppointmentsScreen } from './_components/appointments-screen';

export const metadata: Metadata = { title: 'Appointments' };

type Props = {
  searchParams: Promise<{
    book?: string | string[];
    package?: string | string[];
    action?: string | string[];
    id?: string | string[];
  }>;
};

/**
 * `?book={typeId}`: from a booking link (Appointments Review 2, row 3), booking opens on it.
 * `?package={packageId}` (S12): booked from that package's page, which the booking names.
 * Appointment email actions use `?action={view|confirm|reschedule|cancel}&id={appointmentId}`;
 * the portal scopes the action to the signed-in client's upcoming appointment with that id.
 */
export default async function AppointmentsPage({ searchParams }: Props) {
  const { book, package: pkg, action, id } = await searchParams;
  const selectedAction = Array.isArray(action) ? action[0] : action;
  const selectedId = Array.isArray(id) ? id[0] : id;
  const emailAction =
    selectedAction === 'view' ||
    selectedAction === 'confirm' ||
    selectedAction === 'reschedule' ||
    selectedAction === 'cancel'
      ? selectedAction
      : undefined;
  return (
    <AppointmentsScreen
      book={typeof book === 'string' ? book : undefined}
      packageId={typeof pkg === 'string' ? pkg : undefined}
      emailAction={emailAction}
      appointmentId={selectedId}
    />
  );
}
