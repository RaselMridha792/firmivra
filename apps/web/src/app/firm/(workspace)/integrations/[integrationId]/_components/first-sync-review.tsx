'use client';

import {
  ApiRequestError,
  type IntegrationConnectionDetail,
  type IntegrationSyncPreview,
} from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import {
  formatDirection,
  formatFrequency,
  INTEGRATION_ERROR_TEXTS,
} from './manage-integration-shared';

/**
 * A connection that has never finished a sync since it was connected (or connected again): its
 * first one runs only from its review. As the API, one that left some records out counts as run.
 */
export const neverSynced = (detail: IntegrationConnectionDetail | null | undefined) =>
  !!detail &&
  ![
    detail.lastSyncAt,
    detail.health.lastSuccessAt,
    ...detail.recentRuns.filter((r) => r.status === 'PARTIAL').map((r) => r.createdAt),
  ].some((at) => at && Date.parse(at) >= Date.parse(detail.connectedAt));

/** The sync button's words: "Run First Sync" before any sync, else "Sync Now". */
export const syncLabel = (detail: IntegrationConnectionDetail | null | undefined) =>
  detail?.syncing ? 'Syncing…' : neverSynced(detail) ? 'Run First Sync' : 'Sync Now';

const title = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');

const PREVIEW_COLUMNS = [
  ['adds', 'Add'],
  ['updates', 'Update'],
  ['skips', 'Skip'],
  ['duplicates', 'Possible duplicates'],
] as const;

/**
 * Integrations Review 3 (R10, P07): what the first sync would do, counted by the provider's
 * connector before anything moves: records to add, update and skip and possible duplicates, per
 * object. Reading it writes nothing, starts nothing and notifies nobody. A provider whose
 * connector cannot preview says so; the first sync still starts only on confirmation.
 */
function FirstSyncPreview({ detail }: { detail: IntegrationConnectionDetail }) {
  const query = useQuery({
    queryKey: ['integrations', 'preview', detail.id],
    queryFn: () => api.integrations.preview(detail.id),
    // Each opening counts again: the provider's records may have changed.
    staleTime: 0,
    gcTime: 0,
  });
  const provider = detail.provider.name;
  // A connector that cannot preview won't on a second try; anything else may.
  const unsupported =
    query.error instanceof ApiRequestError && query.error.code === 'NOT_SUPPORTED';
  return (
    <section
      aria-labelledby="first-sync-preview-heading"
      className="mt-3 flex flex-col gap-2"
      data-testid="first-sync-preview"
    >
      <h3 id="first-sync-preview-heading" className="font-semibold text-heading">
        Preview
      </h3>
      {query.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted" role="status">
            {errorMessage(query.error, {
              ...INTEGRATION_ERROR_TEXTS,
              NOT_SUPPORTED: `${provider} can't preview a sync yet, so no counts are shown.`,
              // The API says which: no object is on, or the company has no payroll client yet.
              ...(query.error instanceof ApiRequestError
                ? { INVALID_CONFIGURATION: query.error.message }
                : {}),
            })}
          </p>
          {unsupported ? null : (
            <Button variant="secondary" onClick={() => void query.refetch()}>
              Try again
            </Button>
          )}
        </div>
      ) : !query.data ? (
        <p className="text-sm text-muted">Counting what the first sync would do…</p>
      ) : (
        <PreviewTable preview={query.data} />
      )}
      <p className="text-xs text-muted">
        The preview only reads: it writes no records, starts no sync or job and sends no
        notifications.
      </p>
    </section>
  );
}

function PreviewTable({ preview }: { preview: IntegrationSyncPreview }) {
  return (
    <div className="w-full max-w-full min-w-0 overflow-x-auto rounded-control border border-divider">
      <table className="w-full min-w-[28rem] text-sm">
        <caption className="sr-only">What the first sync would do, per object</caption>
        <thead>
          <tr className="bg-table-head text-left text-xs text-heading">
            <th scope="col" className="px-3 py-2 font-semibold">
              Object
            </th>
            {PREVIEW_COLUMNS.map(([key, label]) => (
              <th key={key} scope="col" className="px-3 py-2 text-right font-semibold">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-divider">
          {preview.items.map((item) => (
            <tr key={item.entity}>
              <th scope="row" className="px-3 py-2 text-left font-normal text-heading">
                {item.entityLabel}
              </th>
              {PREVIEW_COLUMNS.map(([key]) => (
                <td
                  key={key}
                  className={`px-3 py-2 text-right ${key === 'duplicates' && item[key] ? 'text-warning' : 'text-text'}`}
                >
                  {item[key]}
                </td>
              ))}
            </tr>
          ))}
          <tr className="font-semibold">
            <th scope="row" className="px-3 py-2 text-left text-heading">
              Total
            </th>
            {PREVIEW_COLUMNS.map(([key]) => (
              <td key={key} className="px-3 py-2 text-right text-heading">
                {preview.totals[key]}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * Integrations Review 3 (R05): before the first sync, staff see where it runs, what moves which
 * way, how often it runs afterwards and what the first run does, and it starts only when they
 * confirm. Later syncs start at once from Sync Now.
 */
export function useFirstSync(
  detail: IntegrationConnectionDetail | null | undefined,
  start: () => void,
): { onSync: () => void; dialog: ReactNode } {
  const [open, setOpen] = useState(false);
  const onSync = () => (neverSynced(detail) ? setOpen(true) : start());
  if (!detail) return { onSync, dialog: null };
  const provider = detail.provider.name;
  const [source, destination] =
    detail.direction === 'EXPORT'
      ? ['Firmivra', provider]
      : detail.direction === 'IMPORT'
        ? [provider, 'Firmivra']
        : [`${provider} and Firmivra`, 'Both, each to the other'];
  // The provider's own names for its objects ("Products & Services"), as Sync Data shows them.
  const labelOf = (key: string) =>
    detail.provider.entities.find((e) => e.key === key)?.label ?? title(key);
  const objects = detail.entities.map(labelOf).join(', ') || 'None chosen';
  const impact =
    detail.direction === 'EXPORT'
      ? `Every record of the chosen objects in Firmivra is sent to ${provider}.`
      : detail.direction === 'IMPORT'
        ? `Every record of the chosen objects in ${provider} is brought into Firmivra.`
        : `Records of the chosen objects are copied both ways between ${provider} and Firmivra.`;
  const facts: [string, string][] = [
    ['Environment', detail.environment === 'TEST' ? 'Test (sandbox data)' : 'Live (real data)'],
    ['Source', source],
    ['Destination', destination],
    ['Objects', objects],
    ['Direction', formatDirection(detail.direction)],
    [
      'Schedule after this sync',
      detail.syncMode === 'AUTO' ? formatFrequency(detail.syncEveryMinutes) : 'Manual (Sync Now)',
    ],
  ];
  const dialog = (
    <Modal
      open={open}
      title="Run First Sync"
      subtitle={`Review the first sync with ${provider}. Nothing moves until you start it.`}
      onClose={() => setOpen(false)}
      footer={
        <>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            data-testid="first-sync-start"
            disabled={!detail.entities.length}
            onClick={() => {
              setOpen(false);
              start();
            }}
          >
            Start First Sync
          </Button>
        </>
      }
    >
      <dl
        className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-y-2"
        data-testid="first-sync-facts"
      >
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-semibold text-heading">{k}</dt>
            <dd className="mb-1 text-text sm:mb-0">{v}</dd>
          </div>
        ))}
      </dl>
      <p
        className="mt-3 rounded-control bg-subtle p-3 text-sm text-text"
        data-testid="first-sync-impact"
      >
        First run: {impact} Records that already exist are matched, so none is duplicated, and
        nothing is deleted. The counts of added, updated and failed records show in Sync History
        when it finishes.
      </p>
      {open ? <FirstSyncPreview detail={detail} /> : null}
    </Modal>
  );
  return { onSync, dialog };
}
