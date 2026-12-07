'use client';

import type { IntegrationConnectionDetail } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useState, type ReactNode } from 'react';
import { formatDirection, formatFrequency } from './manage-integration-shared';

/** A connection that has never finished a sync: its first one runs only from its review. */
export const neverSynced = (detail: IntegrationConnectionDetail | null | undefined) =>
  !!detail && !detail.lastSyncAt && !detail.health.lastSuccessAt;

/** The sync button's words: "Run First Sync" before any sync, else "Sync Now". */
export const syncLabel = (detail: IntegrationConnectionDetail | null | undefined) =>
  detail?.syncing ? 'Syncing…' : neverSynced(detail) ? 'Run First Sync' : 'Sync Now';

const title = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');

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
    </Modal>
  );
  return { onSync, dialog };
}
