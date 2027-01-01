'use client';

import {
  ESIGN_EMAIL_PURPOSES,
  ESIGN_ERRORS,
  type EsignDeliveryEmail,
  type EsignRecipientDelivery,
} from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { useState } from 'react';
import { dateTime } from '../../../../../../../components/esign/format';
import { PageState } from '../../../../../../../components/page-state';
import { useFirmTimeZone } from '../../../../intake-forms/_components/expiry';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';

const CHANNELS: Record<EsignRecipientDelivery['delivery'], string> = {
  EMAIL: 'By email',
  IN_PERSON: 'In person, at the office',
  PORTAL: 'In their client portal',
};

const STATUS: Record<EsignDeliveryEmail['status'], { words: string; tone: string }> = {
  QUEUED: { words: 'Waiting to send', tone: 'text-muted' },
  SENT: { words: 'Sent', tone: 'text-success' },
  FAILED: { words: 'Couldn’t be delivered', tone: 'text-danger' },
};

/**
 * FS-014: how each recipient's emails went (what each was for, sent or failed, how many tries),
 * when they opened their link and when they viewed the document. A failed invitation on their
 * turn can be sent again from here.
 */
export function Delivery({ id }: { id: string }) {
  const report = useApiQuery(['esign', 'requests', id, 'delivery'], () => api.esign.delivery(id));
  const zone = useFirmTimeZone();
  return (
    <PageState query={report} isEmpty={() => false}>
      {(d) => (
        <Card>
          <h2 className="mb-4 font-display text-2xl text-heading">Delivery</h2>
          {d.recipients.length === 0 ? (
            <p className="text-sm text-muted">No one to deliver to yet.</p>
          ) : (
            <ul data-testid="delivery" className="flex flex-col gap-5">
              {d.recipients.map((x) => (
                <Recipient key={x.recipientId} id={id} x={x} zone={zone} opens={d.readReceipts} />
              ))}
            </ul>
          )}
          {/* FS-014 (Dec 27 answer): opens follow the Messages Read receipts setting. */}
          <p data-testid="delivery-opens-note" className="mt-4 text-xs text-muted">
            {d.readReceipts
              ? 'Some email apps block open tracking, so “Not seen” doesn’t mean the email wasn’t read.'
              : 'Email opens aren’t tracked: Read receipts is Off in Messages settings.'}
          </p>
        </Card>
      )}
    </PageState>
  );
}

function Recipient({
  id,
  x,
  zone,
  opens,
}: {
  id: string;
  x: EsignRecipientDelivery;
  zone: string | undefined;
  /** Read receipts is On: email opens are tracked. */
  opens: boolean;
}) {
  const [sent, setSent] = useState(false);
  const retry = useApiMutation(() => api.esign.remind(id, { recipientId: x.recipientId }), {
    invalidate: ['esign'],
  });
  const when = (at: string | null, none: string) => (at ? dateTime(at, zone) : none);
  return (
    <li data-testid="delivery-recipient" className="flex flex-col gap-2">
      <div>
        <p className="font-semibold break-words text-heading">{x.name}</p>
        <p className="text-sm text-muted">{CHANNELS[x.delivery]}</p>
      </div>
      {x.emails.length > 0 && (
        <ul className="flex flex-col gap-2 border-l-2 border-border pl-3">
          {x.emails.map((e) => (
            <li key={e.id} className="flex flex-col text-sm">
              <span className="text-text">{ESIGN_EMAIL_PURPOSES[e.purpose] ?? 'Email'}</span>
              <span className={STATUS[e.status].tone}>
                {STATUS[e.status].words}
                {e.attempts > 1 ? ` after ${e.attempts} tries` : ''}
              </span>
              <time dateTime={e.sentAt ?? e.createdAt} className="text-muted">
                {dateTime(e.sentAt ?? e.createdAt, zone)}
              </time>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {opens && x.delivery === 'EMAIL' && (
          <>
            <dt className="text-muted">Email opened</dt>
            <dd className="text-text">{when(x.emailOpenedAt, 'Not seen')}</dd>
          </>
        )}
        <dt className="text-muted">Link opened</dt>
        <dd className="text-text">{when(x.openedAt, 'Not yet')}</dd>
        <dt className="text-muted">Document viewed</dt>
        <dd className="text-text">{when(x.viewedAt, 'Not yet')}</dd>
      </dl>
      {x.canRetry && (
        <Button
          variant="secondary"
          className="self-start"
          aria-label={`Send again to ${x.name}`}
          disabled={retry.isPending}
          onClick={() => retry.mutate(undefined, { onSuccess: () => setSent(true) })}
        >
          Send again
        </Button>
      )}
      {sent && !retry.error && (
        <p role="status" className="text-sm text-success">
          Sent again to {x.name}.
        </p>
      )}
      {retry.error && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(retry.error, ESIGN_ERRORS)}
        </p>
      )}
    </li>
  );
}
