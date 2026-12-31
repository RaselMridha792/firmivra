'use client';

import type { BookkeepingReportRow } from '@firmivra/types';
import { useFirmTimeZone } from '../../intake-forms/_components/expiry';
import { dateTimeText } from './bookkeeping-shared';

/**
 * Review 3 (Flow-N4): on a report or period that was sent back, who sent it back, why and when (firm time
 * zone). It wraps, so it reads on a phone too.
 */
export function SentBackLine({
  sentBack,
}: {
  sentBack: NonNullable<BookkeepingReportRow['sentBack']>;
}) {
  const timeZone = useFirmTimeZone();
  return (
    <span
      className="max-w-xs whitespace-normal text-xs text-warning"
      data-testid="report-sent-back"
    >
      <span className="font-medium">Sent back by {sentBack.by?.name ?? 'a reviewer'}:</span>{' '}
      <span className="break-words text-text">{sentBack.reason}</span>
      <span className="block text-muted">{dateTimeText(sentBack.at, timeZone)}</span>
    </span>
  );
}
