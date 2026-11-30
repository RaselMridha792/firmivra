'use client';

import { Button, Modal } from '@firmivra/ui';
import { Warning } from '@phosphor-icons/react';
import { useState } from 'react';
import { useApiMutation } from '../../../../../../lib/query';
import { adminBilling } from '../../_components/billing-api';

interface BillingActionModalProps {
  firmId: string;
  firmName: string;
  action: 'suspend' | 'cancel';
  open: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function BillingActionModal({
  firmId,
  firmName,
  action,
  open,
  onClose,
  onSuccess,
}: BillingActionModalProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();

  const isSuspend = action === 'suspend';
  const title = isSuspend
    ? `Suspend Firm Account: ${firmName}`
    : `Cancel Subscription: ${firmName}`;

  const mutation = useApiMutation(
    (reasonText: string) =>
      isSuspend
        ? adminBilling.suspendFirm(firmId, { reason: reasonText })
        : adminBilling.cancelFirm(firmId, { reason: reasonText }),
    {
      invalidate: ['admin-billing'],
      onSuccess: () => {
        onClose();
        setReason('');
        setError(undefined);
        onSuccess(
          isSuspend
            ? `Successfully suspended ${firmName} with reason recorded in audit log.`
            : `Successfully canceled subscription for ${firmName}.`,
        );
      },
    },
  );

  async function handleSubmit() {
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length < 5) {
      setError('Please provide a descriptive reason (at least 5 characters).');
      return;
    }
    setError(undefined);
    try {
      await mutation.mutateAsync(trimmed);
    } catch (err) {
      setError((err as Error).message || 'Action failed.');
    }
  }

  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={mutation.isPending || reason.trim().length < 5}
            onClick={handleSubmit}
          >
            {isSuspend ? 'Suspend Firm' : 'Cancel Subscription'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 rounded-control border border-danger-border bg-danger-soft p-3 text-xs text-danger">
          <Warning aria-hidden weight="bold" className="size-5 shrink-0 text-danger" />
          <div>
            <p className="font-semibold">
              {isSuspend ? 'Firm Suspension Warning' : 'Subscription Cancellation Warning'}
            </p>
            <p className="mt-0.5 text-muted">
              {isSuspend
                ? 'Suspending a firm blocks all staff access and automated tenant workflows immediately. A permanent audit entry will be created.'
                : 'Cancelling a firm subscription deactivates recurring billing and revokes tenant platform entitlements. This action is audited.'}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="action-reason" className="text-xs font-semibold text-heading">
            Reason for {isSuspend ? 'Suspension' : 'Cancellation'} *
          </label>
          <textarea
            id="action-reason"
            rows={3}
            placeholder="e.g. Unresolved payment failure after 4 collection retries; customer requested closure."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-control border border-border bg-surface p-2.5 text-xs text-text placeholder:text-muted focus:border-focus focus:outline-none"
          />
          {error && <span className="text-2xs text-danger">{error}</span>}
          <span className="text-2xs text-muted">
            Minimum 5 characters. This reason is permanently recorded in the platform audit trail.
          </span>
        </div>
      </div>
    </Modal>
  );
}
