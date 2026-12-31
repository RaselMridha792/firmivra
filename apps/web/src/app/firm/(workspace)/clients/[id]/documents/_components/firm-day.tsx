'use client';

import { useFirmZone, zonedDay } from '../../../../../../../lib/firm-zone';

/**
 * Clients Review 3 (the lead's Documents note): the day of a moment in the firm's time zone, not
 * the device's, as the rest of the workspace shows it ("Dec 26, 2026").
 */
export function FirmDay({ iso, className }: { iso: string; className?: string }) {
  const zone = useFirmZone();
  return (
    <time className={className} dateTime={iso}>
      {zonedDay(iso, zone)}
    </time>
  );
}
