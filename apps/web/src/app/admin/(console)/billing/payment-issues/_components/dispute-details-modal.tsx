'use client';

import { Button, Input, Modal, Skeleton } from '@firmivra/ui';
import {
  ArrowClockwise,
  CheckCircle,
  FileText,
  ShieldCheck,
  ShieldWarning,
  XCircle,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { formatDateTime, formatMoney } from '../../_components/billing-format';
import { adminBilling } from '../../_components/billing-api';

interface DisputeDetailsModalProps {
  disputeId: string | null;
  open: boolean;
  onClose: () => void;
  onNotice: (notice: { tone: 'success' | 'error'; message: string }) => void;
}

export function DisputeDetailsModal({
  disputeId,
  open,
  onClose,
  onNotice,
}: DisputeDetailsModalProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'evidence' | 'notes'>('overview');
  const [noteText, setNoteText] = useState('');
  const [evidenceName, setEvidenceName] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [evidenceDesc, setEvidenceDesc] = useState('');
  const [challengeReason, setChallengeReason] = useState('');
  const [acceptReason, setAcceptReason] = useState('');
  const [confirmAction, setConfirmAction] = useState<'accept' | 'challenge' | null>(null);

  const query = useApiQuery(['admin-billing', 'dispute', disputeId ?? ''], () =>
    disputeId ? adminBilling.dispute(disputeId) : Promise.reject(new Error('No dispute ID')),
  );

  const dispute = query.data;

  const notesMutation = useApiMutation(
    (notes: string) => adminBilling.saveDisputeNotes(disputeId!, { notes }),
    {
      invalidate: ['admin-billing'],
      onSuccess: () => {
        onNotice({ tone: 'success', message: 'Dispute notes updated.' });
      },
    },
  );

  const evidenceMutation = useApiMutation(
    (input: { name: string; url: string; description?: string }) =>
      adminBilling.uploadDisputeEvidence(disputeId!, input),
    {
      invalidate: ['admin-billing'],
      onSuccess: () => {
        setEvidenceName('');
        setEvidenceUrl('');
        setEvidenceDesc('');
        onNotice({ tone: 'success', message: 'Dispute evidence attached.' });
      },
    },
  );

  const syncMutation = useApiMutation(() => adminBilling.syncDispute(disputeId!), {
    invalidate: ['admin-billing'],
    onSuccess: () => {
      onNotice({ tone: 'success', message: 'Dispute synchronized with payment processor.' });
    },
  });

  const acceptMutation = useApiMutation(
    (reason: string) => adminBilling.acceptDispute(disputeId!, { reason }),
    {
      invalidate: ['admin-billing'],
      onSuccess: () => {
        setConfirmAction(null);
        onClose();
        onNotice({ tone: 'success', message: 'Dispute accepted (conceded) successfully.' });
      },
    },
  );

  const challengeMutation = useApiMutation(
    (reason: string) => adminBilling.challengeDispute(disputeId!, { reason }),
    {
      invalidate: ['admin-billing'],
      onSuccess: () => {
        setConfirmAction(null);
        onClose();
        onNotice({
          tone: 'success',
          message: 'Dispute challenged with submitted evidence.',
        });
      },
    },
  );

  if (!dispute && query.isLoading) {
    return (
      <Modal open={open} title="Loading Dispute..." onClose={onClose}>
        <div className="flex flex-col gap-3 py-6">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-2/3" />
        </div>
      </Modal>
    );
  }

  if (!dispute) return null;

  return (
    <Modal
      open={open}
      title={`Dispute Management: ${formatMoney(dispute.amountCents, (dispute.currency as 'USD' | 'CAD' | 'EUR' | 'GBP') || 'USD')}`}
      onClose={onClose}
      footer={
        <div className="flex w-full items-center justify-between">
          <Button
            variant="ghost"
            disabled={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
          >
            <ArrowClockwise aria-hidden weight="bold" className="size-4" /> Sync Processor
          </Button>
          <div className="flex gap-2">
            {dispute.status === 'NEEDS_RESPONSE' && (
              <>
                <Button variant="secondary" onClick={() => setConfirmAction('accept')}>
                  Accept Dispute
                </Button>
                <Button onClick={() => setConfirmAction('challenge')}>Challenge Dispute</Button>
              </>
            )}
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Navigation Tabs */}
        <div className="flex border-b border-border text-xs">
          <button
            type="button"
            className={`border-b-2 px-3 py-2 font-medium ${activeTab === 'overview' ? 'border-action text-action' : 'border-transparent text-muted hover:text-text'}`}
            onClick={() => setActiveTab('overview')}
          >
            Overview & Status
          </button>
          <button
            type="button"
            className={`border-b-2 px-3 py-2 font-medium ${activeTab === 'evidence' ? 'border-action text-action' : 'border-transparent text-muted hover:text-text'}`}
            onClick={() => setActiveTab('evidence')}
          >
            Evidence ({dispute.evidence?.length ?? 0})
          </button>
          <button
            type="button"
            className={`border-b-2 px-3 py-2 font-medium ${activeTab === 'notes' ? 'border-action text-action' : 'border-transparent text-muted hover:text-text'}`}
            onClick={() => {
              setActiveTab('notes');
              if (dispute.notes && !noteText) setNoteText(dispute.notes);
            }}
          >
            Internal Notes
          </button>
        </div>

        {activeTab === 'overview' && (
          <div className="flex flex-col gap-3 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-control border border-border bg-subtle p-3">
              <div>
                <span className="text-2xs text-muted">Status:</span>
                <div className="mt-0.5">
                  {dispute.status === 'NEEDS_RESPONSE' ? (
                    <span className="inline-flex items-center gap-1 rounded bg-danger-soft px-1.5 py-0.5 text-2xs font-semibold text-danger">
                      <ShieldWarning aria-hidden weight="bold" className="size-3" /> Needs Response
                    </span>
                  ) : dispute.status === 'UNDER_REVIEW' ? (
                    <span className="inline-flex items-center gap-1 rounded bg-warning-soft px-1.5 py-0.5 text-2xs font-semibold text-warning">
                      <ShieldCheck aria-hidden weight="bold" className="size-3" /> Under Review
                    </span>
                  ) : dispute.status === 'WON' ? (
                    <span className="inline-flex items-center gap-1 rounded bg-success-soft px-1.5 py-0.5 text-2xs font-semibold text-success">
                      <CheckCircle aria-hidden weight="bold" className="size-3" /> Won
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded bg-disabled px-1.5 py-0.5 text-2xs font-semibold text-muted">
                      <XCircle aria-hidden weight="bold" className="size-3" /> Lost
                    </span>
                  )}
                </div>
              </div>

              <div>
                <span className="text-2xs text-muted">Dispute Reason:</span>
                <p className="mt-0.5 font-semibold text-heading uppercase">{dispute.reason}</p>
              </div>

              <div>
                <span className="text-2xs text-muted">Processor Reference:</span>
                <p className="mt-0.5 font-mono text-heading">{dispute.processorRef || '—'}</p>
              </div>

              <div>
                <span className="text-2xs text-muted">Evidence Deadline:</span>
                <p className="mt-0.5 font-semibold text-danger">
                  {dispute.evidenceDueBy ? formatDateTime(dispute.evidenceDueBy) : 'Closed / Past'}
                </p>
              </div>
            </div>

            {confirmAction === 'accept' && (
              <div className="rounded-control border border-danger-border bg-danger-soft p-3">
                <p className="font-semibold text-danger">Confirm Concession of Dispute</p>
                <p className="mt-1 text-2xs text-muted">
                  Accepting the dispute will forfeit the disputed funds and close the case with the
                  processor.
                </p>
                <textarea
                  rows={2}
                  placeholder="Required reason for conceding..."
                  value={acceptReason}
                  onChange={(e) => setAcceptReason(e.target.value)}
                  className="mt-2 w-full rounded border border-border p-2 text-xs"
                />
                <div className="mt-2 flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setConfirmAction(null)}>
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    disabled={acceptReason.trim().length < 3 || acceptMutation.isPending}
                    onClick={() => acceptMutation.mutate(acceptReason.trim())}
                  >
                    Confirm Accept
                  </Button>
                </div>
              </div>
            )}

            {confirmAction === 'challenge' && (
              <div className="rounded-control border border-action/30 bg-action-soft p-3">
                <p className="font-semibold text-action">Submit Evidence & Challenge Dispute</p>
                <p className="mt-1 text-2xs text-muted">
                  Ensure all relevant evidence documents have been attached before submitting.
                </p>
                <textarea
                  rows={2}
                  placeholder="Required explanation of defense..."
                  value={challengeReason}
                  onChange={(e) => setChallengeReason(e.target.value)}
                  className="mt-2 w-full rounded border border-border p-2 text-xs"
                />
                <div className="mt-2 flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setConfirmAction(null)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={challengeReason.trim().length < 3 || challengeMutation.isPending}
                    onClick={() => challengeMutation.mutate(challengeReason.trim())}
                  >
                    Submit Challenge
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'evidence' && (
          <div className="flex flex-col gap-3 text-xs">
            <div className="rounded-control border border-border p-3">
              <p className="font-semibold text-heading">Add Evidence Document</p>
              <div className="mt-2 grid gap-2 md:grid-cols-2">
                <Input
                  label="Document Title"
                  placeholder="e.g. Service_Contract.pdf"
                  value={evidenceName}
                  onChange={(e) => setEvidenceName(e.target.value)}
                />
                <Input
                  label="Document Storage URL"
                  placeholder="https://..."
                  value={evidenceUrl}
                  onChange={(e) => setEvidenceUrl(e.target.value)}
                />
              </div>
              <div className="mt-2">
                <Input
                  label="Description"
                  placeholder="Explains authorization or delivery proof"
                  value={evidenceDesc}
                  onChange={(e) => setEvidenceDesc(e.target.value)}
                />
              </div>
              <div className="mt-2 flex justify-end">
                <Button
                  disabled={
                    !evidenceName.trim() || !evidenceUrl.trim() || evidenceMutation.isPending
                  }
                  onClick={() =>
                    evidenceMutation.mutate({
                      name: evidenceName.trim(),
                      url: evidenceUrl.trim(),
                      description: evidenceDesc.trim() || undefined,
                    })
                  }
                >
                  Attach Evidence
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <p className="font-semibold text-heading">Attached Evidence</p>
              {dispute.evidence?.length === 0 ? (
                <p className="text-muted">No evidence files attached yet.</p>
              ) : (
                <div className="divide-y divide-border rounded-control border border-border">
                  {dispute.evidence?.map((item) => {
                    const row = item as {
                      id?: string;
                      name?: string;
                      url?: string;
                      description?: string;
                    };
                    return (
                      <div
                        key={row.id ?? row.name ?? row.url ?? 'evidence-doc'}
                        className="flex items-center justify-between p-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <FileText aria-hidden className="size-4 text-action" />
                          <div>
                            <p className="font-semibold text-heading">{row.name}</p>
                            {row.description && (
                              <p className="text-2xs text-muted">{row.description}</p>
                            )}
                          </div>
                        </div>
                        {row.url && (
                          <a
                            href={row.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-2xs font-medium text-action hover:underline"
                          >
                            View Document
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'notes' && (
          <div className="flex flex-col gap-3 text-xs">
            <label htmlFor="dispute-notes" className="font-semibold text-heading">
              Internal Dispute Notes
            </label>
            <textarea
              id="dispute-notes"
              rows={4}
              placeholder="Record notes about communication with firm or bank..."
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              className="w-full rounded-control border border-border p-2.5 text-xs text-text focus:border-focus focus:outline-none"
            />
            <div className="flex justify-end">
              <Button
                disabled={notesMutation.isPending || noteText === (dispute.notes ?? '')}
                onClick={() => notesMutation.mutate(noteText.trim())}
              >
                Save Notes
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
