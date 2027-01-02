'use client';

import { ApiRequestError, DOCUMENT_ERRORS, type MyReport } from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';

const SHOWN = 3;
const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** Every report the firm delivered for the service, newest first. */
async function deliveredReports(slug: string, serviceId: string): Promise<MyReport[]> {
  const items: MyReport[] = [];
  let cursor: string | undefined;
  do {
    const next = await api.myReports(slug).list(serviceId, { limit: 50, cursor });
    items.push(...next.items);
    cursor = next.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

/**
 * On a Bookkeeping or Tax Planning service's card: the reports the firm delivered, each with its
 * file. Nothing shows before the first one, or while the firm has reports turned off.
 */
export function ServiceReports({ slug, serviceId }: { slug: string; serviceId: string }) {
  const [all, setAll] = useState(false);
  const reports = useApiQuery(['my-reports', slug, serviceId], () =>
    deliveredReports(slug, serviceId),
  );
  const download = useApiMutation(async (documentId: string) => {
    const link = await api.myDocuments(slug).download(documentId);
    window.location.assign(link.url);
  });
  if (reports.isError) {
    const off = reports.error instanceof ApiRequestError && reports.error.code === 'MODULE_OFF';
    return off ? null : (
      <p role="alert" className="text-sm text-danger">
        Your reports could not be loaded. Reload the page to try again.
      </p>
    );
  }
  const items = reports.data ?? [];
  if (!items.length) return null;
  const heading = `service-reports-${serviceId}`;
  return (
    <section aria-labelledby={heading} data-testid="service-reports" className="min-w-0">
      <h3 id={heading} className="text-xs font-semibold tracking-eyebrow text-muted uppercase">
        Reports
      </h3>
      <ul className="mt-1 grid gap-2">
        {(all ? items : items.slice(0, SHOWN)).map((r) => (
          <li key={r.id} className="min-w-0 rounded-control bg-canvas px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-sm font-semibold wrap-anywhere text-heading">{r.title}</p>
                <p className="text-xs text-muted">
                  {[r.periodLabel, r.publishedAt ? `Delivered ${day(r.publishedAt)}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              {r.documentId ? (
                <Button
                  variant="secondary"
                  className="min-h-10 px-3 text-sm"
                  disabled={download.isPending}
                  aria-label={`Download ${r.title}`}
                  onClick={() => download.mutate(r.documentId!)}
                >
                  <Download aria-hidden className="size-4" /> Download
                </Button>
              ) : null}
            </div>
            {r.data.summary || r.data.lines.length ? (
              <details className="mt-1 text-sm">
                <summary className="cursor-pointer font-medium text-link">View figures</summary>
                {r.data.summary ? (
                  <p className="mt-1 wrap-anywhere text-text">{r.data.summary}</p>
                ) : null}
                <dl className="mt-1 grid gap-1">
                  {r.data.lines.map((l, i) => (
                    <div key={i} className="flex justify-between gap-3">
                      <dt className="min-w-0 wrap-anywhere text-muted">
                        {l.label}
                        {l.note ? ` (${l.note})` : ''}
                      </dt>
                      <dd className="shrink-0 font-medium text-heading">
                        {l.amountCents === null ? '' : money(l.amountCents)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
      {items.length > SHOWN ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((open) => !open)}
          className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          {all ? 'Show fewer reports' : `Show all ${items.length} reports`}
        </button>
      ) : null}
      {download.isError ? (
        <p role="alert" className="mt-1 text-sm text-danger">
          {errorMessage(download.error, DOCUMENT_ERRORS)}
        </p>
      ) : null}
    </section>
  );
}
