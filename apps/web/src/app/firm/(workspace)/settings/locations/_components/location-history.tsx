'use client';

import { Button, Modal, Skeleton } from '@firmivra/ui';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useFirmZone, zonedWhen } from '../../../../../../lib/firm-zone';
import { useApiQuery } from '../../../../../../lib/query';
import { LOCATION_ERRORS, LOCATIONS } from './location-parts';
import { useLocation } from './location-profile';

/** The newest changes shown. */
const SHOWN = 50;

/** View History (OV-12): what changed at one location, when and by whom, from the audit log. */
export function LocationHistoryDialog({
  locationId,
  onClose,
}: {
  locationId: string;
  onClose: () => void;
}) {
  const location = useLocation(locationId);
  const zone = useFirmZone();
  const history = useApiQuery([...LOCATIONS, 'activity', locationId], () =>
    api.locations.activity({ locationId, limit: SHOWN }),
  );
  const items = history.data?.items;
  return (
    <Modal
      open
      title="Location History"
      subtitle={location.data?.name}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div data-testid="location-history" className="text-sm">
        {history.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : !items ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p className="text-danger">{errorMessage(history.error, LOCATION_ERRORS)}</p>
            <Button variant="secondary" onClick={() => void history.refetch()}>
              Retry
            </Button>
          </div>
        ) : !items.length ? (
          <p className="text-muted">No changes recorded for this location yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {items.map((a) => (
              <li key={a.id} className="flex flex-col gap-0.5 py-2.5">
                <span className="font-medium text-heading">{a.label}</span>
                <span className="text-muted">
                  {zonedWhen(a.at, zone)} by {a.actor ?? 'Firmivra (automatic)'}
                </span>
              </li>
            ))}
          </ul>
        )}
        {items?.length === SHOWN ? (
          <p className="pt-2 text-muted">
            The newest {SHOWN} changes. Older ones are in Audit Log.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
