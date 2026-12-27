'use client';

import {
  COUNTED_UPLOAD_STATUSES,
  type OutstandingDocument,
  outstandingDocuments,
} from '@firmivra/types';
import { useDetail } from './detail-frame';

/**
 * Intake guide B BK-02.2: the documents a submitted form still waits for, by the same rule as the
 * client's review. None before the form is submitted: the client is still filling it in.
 */
export function useOutstanding(): OutstandingDocument[] {
  const { record, responses } = useDetail();
  if (!record?.progress.submitted || !responses) return [];
  const received = new Set(
    record.documents.flatMap((d) =>
      d.slot && COUNTED_UPLOAD_STATUSES.includes(d.scanStatus) ? [d.slot] : [],
    ),
  );
  return outstandingDocuments(responses.definition, responses.answers, received, {
    taxYear: responses.engagement?.taxYear ?? null,
  });
}

export function OutstandingList({ items }: { items: readonly OutstandingDocument[] }) {
  return (
    <ul className="grid gap-2 text-sm" aria-label="Outstanding items">
      {items.map((item) => (
        <li key={item.key} className="rounded-md bg-canvas px-3 py-2">
          <span className="block font-semibold text-heading">{item.label}</span>
          <span className="block wrap-anywhere text-text">
            {item.notAvailable
              ? `Client doesn't have it: ${item.reason ?? 'no reason given'}`
              : 'Not uploaded yet'}
          </span>
        </li>
      ))}
    </ul>
  );
}
