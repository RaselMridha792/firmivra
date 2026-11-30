'use client';

import { Button, Modal, Skeleton } from '@firmivra/ui';
import { Clock, WarningCircle, CheckCircle } from '@phosphor-icons/react';
import { useApiQuery } from '../../../../../../lib/query';
import { formatDateTime } from '../../_components/billing-format';
import { adminBilling } from '../../_components/billing-api';

interface RetryHistoryModalProps {
  invoiceId: string;
  invoiceNumber: string;
  open: boolean;
  onClose: () => void;
}

export function RetryHistoryModal({
  invoiceId,
  invoiceNumber,
  open,
  onClose,
}: RetryHistoryModalProps) {
  const query = useApiQuery(['admin-billing', 'attempts', invoiceId], () =>
    invoiceId ? adminBilling.invoiceAttempts(invoiceId) : Promise.resolve([]),
  );

  const attempts = query.data ?? [];

  return (
    <Modal
      open={open}
      title={`Payment Attempts & Retries: ${invoiceNumber}`}
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs text-muted">
          Under the 4-attempt auto-retry policy (SA-BIL-A2), automatic collection is retried up to 4
          times before manual intervention is required.
        </p>

        {query.isLoading ? (
          <div className="flex flex-col gap-2 py-4">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-3/4" />
          </div>
        ) : attempts.length === 0 ? (
          <div className="rounded-control border border-border bg-subtle p-6 text-center text-xs text-muted">
            No payment attempts recorded for this invoice yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-control border border-border">
            <table className="w-full text-left text-xs text-text">
              <thead className="bg-table-head text-heading font-semibold">
                <tr>
                  <th className="px-3 py-2">Attempt</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Attempted At</th>
                  <th className="px-3 py-2">Failure Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {attempts.map((attempt) => (
                  <tr key={attempt.id} className="hover:bg-subtle/50">
                    <td className="px-3 py-2 font-mono font-medium">
                      Attempt {attempt.attemptNumber} of 4
                    </td>
                    <td className="px-3 py-2">
                      {attempt.status === 'SUCCEEDED' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-success-soft px-1.5 py-0.5 text-2xs font-semibold text-success">
                          <CheckCircle aria-hidden weight="bold" className="size-3" /> Succeeded
                        </span>
                      ) : attempt.status === 'FAILED' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-danger-soft px-1.5 py-0.5 text-2xs font-semibold text-danger">
                          <WarningCircle aria-hidden weight="bold" className="size-3" /> Failed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-warning-soft px-1.5 py-0.5 text-2xs font-semibold text-warning">
                          <Clock aria-hidden weight="bold" className="size-3" /> Scheduled
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted">
                      {attempt.attemptedAt ? formatDateTime(attempt.attemptedAt) : 'Pending'}
                    </td>
                    <td className="px-3 py-2 font-mono text-muted">
                      {attempt.failureReason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
