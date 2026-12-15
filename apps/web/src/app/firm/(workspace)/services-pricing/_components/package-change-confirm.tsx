'use client';

import { Button, Modal } from '@firmivra/ui';
import { PageState } from '../../../../../components/page-state';
import { api } from '../../../../../lib/api';
import { useFirmZone, zonedWhen } from '../../../../../lib/firm-zone';
import { useApiQuery } from '../../../../../lib/query';
import { CATALOG_KEY } from './catalog-shared';

/** Review 3 R12: one appointment "uses" and "stays"; none is said plainly. */
const bookingLine = (count: number, typeName: string) =>
  count === 0
    ? `No upcoming appointments use the ${typeName} booking type.`
    : count === 1
      ? `1 upcoming appointment uses the ${typeName} booking type; it stays scheduled.`
      : `${count} upcoming appointments use the ${typeName} booking type; they stay scheduled.`;

/**
 * Services & Pricing Review Two R12: before a package is deactivated or archived, the firm sees
 * what changes for clients and what stays as it was, and confirms. Cancel changes nothing.
 */
export function PackageChangeConfirm({
  name,
  packageId,
  action,
  pending,
  onConfirm,
  onCancel,
}: {
  name: string;
  packageId: string;
  action: 'archive' | 'deactivate';
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const archive = action === 'archive';
  const timeZone = useFirmZone();
  const usage = useApiQuery([...CATALOG_KEY, 'package-usage', packageId], () =>
    api.servicesPricing.packageUsage(packageId),
  );
  return (
    <Modal
      open
      title={`${archive ? 'Archive' : 'Deactivate'} ${name}?`}
      subtitle={
        archive
          ? 'It moves to Archived, where you can restore it.'
          : 'It moves to Inactive until you activate it again.'
      }
      onClose={onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant={archive ? 'danger' : 'primary'}
            disabled={pending || usage.isPending || usage.isError}
            onClick={onConfirm}
            data-testid="package-change-confirm"
          >
            {archive ? 'Confirm Archive' : 'Confirm Deactivate'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm" data-testid="package-change-impact">
        <p className="text-text">
          Clients no longer see this package in your portal, and its public link says it is not
          available. Existing invoices and history keep what was sold.
        </p>
        <PageState query={usage}>
          {(data) => (
            <ul className="list-disc space-y-1 pl-5 text-text">
              <li>
                {data.services.length
                  ? `Included services stay available on their own: ${data.services.map((service) => service.name).join(', ')}.`
                  : 'This package has no included services.'}
              </li>
              <li>
                {data.bookingTypeName
                  ? bookingLine(data.upcomingAppointments, data.bookingTypeName)
                  : 'No booking type is attached, so this package has no related appointment bookings.'}
              </li>
              {data.appointmentTimes.length ? (
                <li>
                  Upcoming appointment times:
                  <ul className="list-disc pl-5">
                    {data.appointmentTimes.map((appointment) => (
                      <li key={appointment.id}>{zonedWhen(appointment.startsAt, timeZone)}</li>
                    ))}
                  </ul>
                  {data.upcomingAppointments > data.appointmentTimes.length
                    ? `${data.upcomingAppointments - data.appointmentTimes.length} more remain scheduled.`
                    : null}
                </li>
              ) : null}
              <li>
                {data.automations
                  ? `${data.automations === 1 ? '1 automation references' : `${data.automations} automations reference`} this package: ${data.automationNames.join(', ')}.`
                  : 'No automations reference this package directly.'}
              </li>
            </ul>
          )}
        </PageState>
        {usage.isError ? (
          <Button variant="outline" onClick={() => void usage.refetch()}>
            Retry impact check
          </Button>
        ) : null}
      </div>
    </Modal>
  );
}
