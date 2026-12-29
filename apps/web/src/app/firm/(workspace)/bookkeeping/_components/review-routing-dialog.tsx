'use client';

import type { MemberRef, ReviewRouting } from '@firmivra/types';
import { Button, Modal, Select } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { useFirm } from '../../../../../components/firm-context';
import { BK_KEY } from './bookkeeping-shared';

/** Review 3 (Flow-N4): who reviews a report or reconciliation. */
export interface Routed {
  reviewRouting: ReviewRouting | null;
  reviewer: MemberRef | null;
}

/** Who reviews it, in words: not chosen means an Owner or Admin approves, as before. */
export function reviewerName(row: Routed): string {
  if (row.reviewRouting === 'ASSIGNED' && row.reviewer) return row.reviewer.name;
  if (row.reviewRouting === 'SELF') return 'Self-review';
  if (row.reviewRouting === 'NONE') return 'No review';
  return 'Owner or Admin';
}

/** The row's review as a label: "Reviewer: …", or Self-review / No review. */
export function reviewText(row: Routed): string {
  return row.reviewRouting === 'SELF' || row.reviewRouting === 'NONE'
    ? reviewerName(row)
    : `Reviewer: ${reviewerName(row)}`;
}

const SELF = '__self';
const NONE = '__none';

/** A pick of the reviewer select as the routes take it. */
export const routingOf = (
  pick: string,
): { reviewRouting: ReviewRouting; reviewerUserId: string | null } =>
  pick === SELF
    ? { reviewRouting: 'SELF', reviewerUserId: null }
    : pick === NONE
      ? { reviewRouting: 'NONE', reviewerUserId: null }
      : { reviewRouting: 'ASSIGNED', reviewerUserId: pick };

/**
 * Review 3 (Flow-N3): "Who reviews it", the same choices as Choose Reviewer: the members who may
 * review this client's work, and for an Owner or Admin self-review or no review.
 */
export function ReviewerSelect({
  clientId,
  value,
  onChange,
  error,
}: {
  clientId: string | undefined;
  value: string;
  onChange: (pick: string) => void;
  error?: string;
}) {
  const { role } = useFirm();
  const manager = role === 'OWNER' || role === 'ADMIN';
  const team = useApiQuery([...BK_KEY, 'reviewers', clientId ?? ''], () =>
    api.bookkeeping.reviewers(clientId),
  );
  const members = team.data?.items ?? [];
  return (
    <Select
      label="Who reviews it"
      value={value}
      disabled={team.isPending || team.isError}
      error={
        team.isError ? 'The team could not be loaded, so the reviewer cannot be chosen.' : error
      }
      hint="The reviewer approves it or sends it back. Self-review and no review are for an Owner or Admin."
      onChange={(e) => onChange(e.target.value)}
      options={[
        { value: '', label: 'Choose…' },
        ...members.map((m) => ({ value: m.userId, label: m.name })),
        ...(manager
          ? [
              { value: SELF, label: 'Self-review (I approve my own work)' },
              { value: NONE, label: 'No review (approved when sent)' },
            ]
          : []),
      ]}
    />
  );
}

/**
 * Choose Reviewer: a team member, or for an Owner or Admin self-review or no review. Staff work
 * is always reviewed by someone else, and the preparer is never their own reviewer (the API
 * refuses both).
 */
export function ReviewerDialog({
  row,
  clientId,
  subtitle,
  onSave,
  onClose,
}: {
  row: Routed;
  /** The bookkeeping client: only members who can open its work are offered. */
  clientId: string | undefined;
  subtitle: string;
  onSave: (body: {
    reviewRouting: ReviewRouting;
    reviewerUserId: string | null;
  }) => Promise<unknown>;
  onClose: () => void;
}) {
  const { role } = useFirm();
  const manager = role === 'OWNER' || role === 'ADMIN';
  // The members who may review (Read Only and Client Support never do) and can open this
  // client's work (Owners, Admins and its assigned member), as the API checks.
  const team = useApiQuery([...BK_KEY, 'reviewers', clientId ?? ''], () =>
    api.bookkeeping.reviewers(clientId),
  );
  const initial =
    row.reviewRouting === 'ASSIGNED'
      ? (row.reviewer?.userId ?? '')
      : row.reviewRouting === 'SELF'
        ? SELF
        : row.reviewRouting === 'NONE'
          ? NONE
          : '';
  const [pick, setPick] = useState(initial);
  const [busy, setBusy] = useState(false);
  const members = team.data?.items ?? [];
  return (
    <Modal
      open
      title="Choose Reviewer"
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !pick || pick === initial}
            onClick={async () => {
              setBusy(true);
              await onSave(routingOf(pick));
              setBusy(false);
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="reviewer-dialog">
        <p className="text-sm text-text" data-testid="reviewer-now">
          Now: {reviewerName(row)}
        </p>
        {team.isError ? (
          <p role="alert" className="text-sm text-danger">
            The team could not be loaded, so the reviewer cannot change now.
          </p>
        ) : null}
        <Select
          label="Who reviews it"
          value={pick}
          disabled={team.isPending || team.isError}
          onChange={(e) => setPick(e.target.value)}
          options={[
            { value: '', label: 'Choose…' },
            ...members.map((m) => ({ value: m.userId, label: m.name })),
            ...(manager
              ? [
                  { value: SELF, label: 'Self-review (I approve my own work)' },
                  { value: NONE, label: 'No review (approved when sent)' },
                ]
              : []),
          ]}
        />
        <p className="text-xs text-muted">
          The reviewer approves it or sends it back. The person who prepares it cannot review it;
          self-review and no review are for an Owner or Admin.
        </p>
      </div>
    </Modal>
  );
}
