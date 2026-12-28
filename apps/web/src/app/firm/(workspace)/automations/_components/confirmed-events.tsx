'use client';

import { Button } from '@firmivra/ui';
import { SealCheck } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { AUTOMATIONS_KEY, DayText, card, quiet } from './automations-shared';

/** How many of the newest confirmations are listed before Show all. */
const SHOWN = 10;
/** The most the API returns. */
const LISTED = 100;

/**
 * Automations Review 3 R34 (#81, Dec 26): the outcomes members confirmed by hand, newest first:
 * what, for which client and occurrence, who and when, the reference and note, the document kept
 * as evidence (Documents checks who may open it), and any provider evidence added later (named as
 * Integrations names the provider).
 */
export function ConfirmedEvents() {
  const list = useApiQuery([...AUTOMATIONS_KEY, 'confirmations', 'all'], () =>
    api.automations.confirmations(),
  );
  const [all, setAll] = useState(false);
  const confirmed = list.data?.items ?? [];
  const items = all ? confirmed : confirmed.slice(0, SHOWN);
  return (
    <section className={card} aria-label="Confirmed events" data-testid="confirmed-events">
      <header className="mb-2 flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-9 items-center justify-center rounded-lg bg-success-soft text-success"
        >
          <SealCheck weight="fill" className="size-5" />
        </span>
        <div>
          <h2 className="font-display text-lg font-bold text-heading">Confirmed Events</h2>
          <p className="text-sm text-muted">Outcomes confirmed by hand, newest first.</p>
        </div>
      </header>
      {items.length === 0 ? (
        <p className={quiet}>
          {list.isPending
            ? 'Loading…'
            : list.isError
              ? 'Confirmed events are not available right now.'
              : 'No outcome has been confirmed yet.'}
        </p>
      ) : (
        <ul>
          {items.map((c) => (
            <li
              key={c.id}
              className="flex flex-col gap-0.5 border-t border-divider py-2 text-sm first:border-t-0"
              data-testid="confirmed-event"
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 font-medium wrap-anywhere text-heading">
                  {c.eventLabel}
                  {c.client ? ` · ${c.client.displayName}` : ''}
                </span>
                <span className="min-w-0 wrap-anywhere text-muted">For {c.occurrence}</span>
              </span>
              <span className="wrap-anywhere text-text">
                Confirmed by {c.confirmedBy.name} on <DayText iso={c.confirmedAt} />
                {c.reference ? ` · Reference: ${c.reference}` : ''}
              </span>
              {c.note ? <span className="wrap-anywhere text-text">Note: {c.note}</span> : null}
              {c.evidenceDocumentId ? (
                <Link
                  href={`/documents/${c.evidenceDocumentId}`}
                  className="self-start text-link hover:underline"
                >
                  View evidence document
                </Link>
              ) : null}
              {c.providerEvidence ? (
                <span className="text-xs wrap-anywhere text-muted">
                  Also verified by {c.providerEvidence.providerName} ({c.providerEvidence.reference}
                  ).
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {all && confirmed.length >= LISTED ? (
        <p className={quiet}>Only the newest {LISTED} are listed.</p>
      ) : null}
      {confirmed.length > SHOWN ? (
        <Button variant="secondary" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all (${confirmed.length})`}
        </Button>
      ) : null}
    </section>
  );
}
