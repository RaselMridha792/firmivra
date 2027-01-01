'use client';

import type { ClientRecord } from '@firmivra/types';
import { ActionMenu, Button, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';
import { CLIENT_ERRORS, CLIENTS } from '../../_components/client-parts';
import { STAGE_ORDER, STAGES } from '../../_components/list-parts';

type Stage = NonNullable<ClientRecord['status']>;

/**
 * Clients Review 3 R17: Set status, Mark Inactive and Reactivate for this one client (Owner and
 * Admin), audited as bulk Change Status is. Only the client's stage changes: Archive stays its own
 * action, and the services' plan status is not touched. An archived client shows none of it.
 */
export function StatusAction({ client }: { client: ClientRecord }) {
  const [to, setTo] = useState<Stage | null>(null);
  const change = useApiMutation((status: Stage) => api.clients.setStatus(client.id, { status }), {
    invalidate: CLIENTS,
  });
  const current = client.status;
  if (client.archivedAt || !current) return null;

  const open = (stage: Stage) => {
    change.reset();
    setTo(stage);
  };
  const inactive = current === 'INACTIVE';
  return (
    <>
      <ActionMenu
        label={`Set status for ${client.displayName}`}
        trigger="Set status"
        sections={[
          {
            title: 'Move to',
            items: STAGE_ORDER.filter((s) => s !== current && s !== 'INACTIVE').map((s) => ({
              label: STAGES[s].label,
              onSelect: () => open(s),
            })),
          },
          {
            items: [
              inactive
                ? { label: 'Reactivate', onSelect: () => open('ACTIVE') }
                : { label: 'Mark Inactive', onSelect: () => open('INACTIVE') },
            ],
          },
        ]}
      />
      <Modal
        open={to !== null}
        title={
          to === 'INACTIVE'
            ? `Mark ${client.displayName} inactive?`
            : inactive && to === 'ACTIVE'
              ? `Reactivate ${client.displayName}?`
              : `Change ${client.displayName}'s status?`
        }
        onClose={() => setTo(null)}
      >
        <p className="text-sm text-muted" data-testid="status-change">
          {STAGES[current].label} → {to ? STAGES[to].label : ''}
        </p>
        <p className="mt-2 text-sm text-muted">
          Only the client&apos;s status changes. Their services and plans stay as they are, and the
          client stays in your list{to === 'INACTIVE' ? ' under Inactive' : ''}. Archive is a
          separate action.
        </p>
        {change.error ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            {errorMessage(change.error, CLIENT_ERRORS)}
          </p>
        ) : null}
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setTo(null)}>
            Cancel
          </Button>
          <Button
            disabled={change.isPending}
            onClick={() => to && change.mutate(to, { onSuccess: () => setTo(null) })}
          >
            {to === 'INACTIVE'
              ? 'Mark Inactive'
              : inactive && to === 'ACTIVE'
                ? 'Reactivate'
                : 'Change Status'}
          </Button>
        </div>
      </Modal>
    </>
  );
}
