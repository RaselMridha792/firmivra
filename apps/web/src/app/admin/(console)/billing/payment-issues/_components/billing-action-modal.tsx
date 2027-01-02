'use client';

import { Button, Modal } from '@firmivra/ui';
import { Warning } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorCode } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';
import { firmDetailKey } from '../../../firms/_components/firm-account';

interface BillingActionModalProps {
  firmId: string;
  firmName: string;
  action: 'suspend' | 'close';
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
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();

  const isSuspend = action === 'suspend';
  const title = isSuspend ? `Suspend Firm Account: ${firmName}` : `Close Firm Account: ${firmName}`;

  const mutation = useApiMutation(
    (reasonText: string) => api.firmApplications.firmAction(firmId, action, { reason: reasonText }),
    {
      invalidate: ['admin-billing'],
      onSuccess: (record) => {
        client.setQueryData(firmDetailKey(firmId), record);
        void client.invalidateQueries({ queryKey: ['admin-firms'] });
        void client.invalidateQueries({ queryKey: ['admin-subscriptions'] });
        onClose();
        setReason('');
        setError(undefined);
        onSuccess(
          isSuspend
            ? `${firmName} is suspended. The reason is in the audit log.`
            : `${firmName} is closed. The reason is in the audit log.`,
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
      setError(
        errorCode(err) === 'FIRM_STATUS_CHANGED'
          ? `This firm is already ${isSuspend ? 'suspended or closed' : 'closed'}.`
          : (err as Error).message || 'Action failed.',
      );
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
            {isSuspend ? 'Suspend Firm' : 'Close Firm'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 rounded-control border border-danger-border bg-danger-soft p-3 text-xs text-danger">
          <Warning aria-hidden weight="bold" className="size-5 shrink-0 text-danger" />
          <div>
            <p className="font-semibold">
              {isSuspend ? 'Firm Suspension Warning' : 'Closing is final'}
            </p>
            <p className="mt-0.5 text-muted">
              {isSuspend
                ? "The firm's staff and clients can't use the firm workspace or client portal until you reactivate it. Its subscription and recurring invoices pause until then. Nothing is deleted."
                : "The firm can't be reopened. Its staff and clients lose access, its subscription and recurring invoices end, and its records are kept."}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="action-reason" className="text-xs font-semibold text-heading">
            Reason for {isSuspend ? 'Suspension' : 'Closing'} *
          </label>
          <textarea
            id="action-reason"
            rows={3}
            placeholder="e.g. Invoices unpaid after several reminders; the firm asked to close its account."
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
