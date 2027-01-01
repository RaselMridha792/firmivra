'use client';

import { ActionMenu, Button, type ActionMenuSection } from '@firmivra/ui';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  CheckCircle,
  Clock,
  Envelope,
  Eye,
  MagnifyingGlass,
  Prohibit,
  ShieldWarning,
  User,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import type { BillingPaymentIssueFilter } from '@firmivra/types';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { formatMoney } from '../../_components/billing-format';
import { BillingKpiCard, BillingNotice, useNotice } from '../../_components/billing-parts';
import {
  BillingHeader,
  BillingTabs,
  FirmSelect,
  useBillingFirm,
} from '../../_components/billing-shell';
import { adminBilling } from '../../_components/billing-api';
import { BillingActionModal } from './billing-action-modal';
import { DisputeDetailsModal } from './dispute-details-modal';
import { RetryHistoryModal } from './retry-history-modal';

export function PaymentIssuesScreen() {
  const router = useRouter();
  const [selectedFirm, setSelectedFirm] = useBillingFirm();
  const [issueFilter, setIssueFilter] = useState<BillingPaymentIssueFilter>('ALL');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [notice, showNotice, clearNotice] = useNotice();

  // Active Modals state
  const [retryHistoryTarget, setRetryHistoryTarget] = useState<{
    id: string;
    number: string;
  } | null>(null);
  const [actionModalTarget, setActionModalTarget] = useState<{
    firmId: string;
    firmName: string;
    action: 'suspend' | 'cancel';
  } | null>(null);
  const [disputeTargetId, setDisputeTargetId] = useState<string | null>(null);

  // Real API Query for payment issues & summary
  const issuesQuery = useApiQuery(
    ['admin-billing', 'payment-issues', issueFilter, deferredSearch, selectedFirm],
    () =>
      adminBilling.paymentIssues({
        issueType: issueFilter,
        search: deferredSearch.trim() || undefined,
      }),
  );

  const data = issuesQuery.data;
  const items = (data?.items ?? []).filter(
    (item) => !selectedFirm || item.businessId === selectedFirm,
  );
  const summary = data?.summary ?? { total: 0, overdue: 0, failed: 0, disputes: 0 };

  // Mutations for Payment Issue Actions
  const retryMutation = useApiMutation(
    (invoiceId: string) => adminBilling.retryInvoice(invoiceId, { manual: true }),
    {
      invalidate: ['admin-billing'],
      onSuccess: ({ attempt, invoice }) => {
        showNotice({
          tone: 'success',
          message: `Attempt ${attempt.attemptNumber} of 4 executed for ${invoice.number} (${attempt.status}).`,
        });
      },
    },
  );

  const emailMutation = useApiMutation(
    (invoiceId: string) => adminBilling.sendFailureEmail(invoiceId),
    {
      invalidate: ['admin-billing'],
      onSuccess: () => {
        showNotice({ tone: 'success', message: 'Payment failure notice emailed to firm.' });
      },
    },
  );

  const contactMutation = useApiMutation(
    (invoiceId: string) => adminBilling.contactFirm(invoiceId),
    {
      invalidate: ['admin-billing'],
      onSuccess: () => {
        showNotice({ tone: 'success', message: 'Firm contact status logged.' });
      },
    },
  );

  const handleRetry = async (invoiceId: string) => {
    try {
      await retryMutation.mutateAsync(invoiceId);
    } catch (err) {
      showNotice({ tone: 'error', message: (err as Error).message || 'Retry failed.' });
    }
  };

  const handleSendEmail = async (invoiceId: string) => {
    try {
      await emailMutation.mutateAsync(invoiceId);
    } catch (err) {
      showNotice({ tone: 'error', message: (err as Error).message || 'Failed to send email.' });
    }
  };

  const handleContactFirm = async (invoiceId: string) => {
    try {
      await contactMutation.mutateAsync(invoiceId);
    } catch (err) {
      showNotice({
        tone: 'error',
        message: (err as Error).message || 'Failed to update contact status.',
      });
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="payment-issues-screen">
      <BillingNotice notice={notice} onDismiss={clearNotice} />

      <BillingHeader
        title="Payment Issues & Disputes"
        subtitle="Review failed payment retries, overdue subscription invoices, and processor chargeback disputes (SA-BIL-A2)."
        breadcrumbs={[{ label: 'Billing', href: '/billing' }, { label: 'Payment Issues' }]}
        actions={
          <div className="flex items-center gap-3">
            <FirmSelect value={selectedFirm} onChange={setSelectedFirm} />
            <Button
              variant="secondary"
              onClick={() => void issuesQuery.refetch()}
              disabled={issuesQuery.isFetching}
            >
              <ArrowClockwise aria-hidden weight="bold" className="size-4" /> Refresh
            </Button>
          </div>
        }
      />

      <BillingTabs active="payment-issues" />

      {/* KPI Cards */}
      <section aria-label="Issues Summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <BillingKpiCard
          testId="kpi-total-issues"
          icon={WarningCircle}
          tone="navy"
          label="Total Issues"
          value={String(summary.total)}
          note="Active items needing attention"
        />
        <BillingKpiCard
          testId="kpi-overdue-invoices"
          icon={Clock}
          tone="amber"
          label="Overdue Invoices"
          value={String(summary.overdue)}
          note="Unpaid past scheduled due date"
        />
        <BillingKpiCard
          testId="kpi-failed-retries"
          icon={ArrowCounterClockwise}
          tone="red"
          label="Failed Retries"
          value={String(summary.failed)}
          note="Collection attempts in retry engine"
        />
        <BillingKpiCard
          testId="kpi-active-disputes"
          icon={ShieldWarning}
          tone="purple"
          label="Active Disputes"
          value={String(summary.disputes)}
          note="Bank chargebacks requiring evidence"
        />
      </section>

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIssueFilter('ALL')}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              issueFilter === 'ALL'
                ? 'bg-heading text-canvas'
                : 'bg-subtle text-muted hover:text-text'
            }`}
          >
            All Issues ({summary.total})
          </button>
          <button
            type="button"
            onClick={() => setIssueFilter('OVERDUE')}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              issueFilter === 'OVERDUE'
                ? 'bg-warning text-on-action'
                : 'bg-subtle text-muted hover:text-text'
            }`}
          >
            Overdue ({summary.overdue})
          </button>
          <button
            type="button"
            onClick={() => setIssueFilter('FAILED')}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              issueFilter === 'FAILED'
                ? 'bg-danger text-on-action'
                : 'bg-subtle text-muted hover:text-text'
            }`}
          >
            Failed Retries ({summary.failed})
          </button>
          <button
            type="button"
            onClick={() => setIssueFilter('DISPUTES')}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              issueFilter === 'DISPUTES'
                ? 'bg-purple text-on-action'
                : 'bg-subtle text-muted hover:text-text'
            }`}
          >
            Disputes ({summary.disputes})
          </button>
        </div>

        <div className="relative min-w-[240px]">
          <input
            type="text"
            placeholder="Search invoice or firm..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-10 w-full rounded-control border border-border bg-surface pl-9 pr-3 text-xs text-text placeholder:text-muted focus:border-focus focus:outline-none"
          />
          <MagnifyingGlass
            aria-hidden
            weight="bold"
            className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
          />
        </div>
      </div>

      {/* Issues Table */}
      <div className="overflow-x-auto rounded-control border border-border bg-surface shadow-sm">
        <table
          className="w-full min-w-4xl text-left text-xs text-text"
          data-testid="payment-issues-table"
        >
          <thead className="border-b border-border bg-table-head text-2xs font-semibold uppercase tracking-wider text-muted">
            <tr>
              <th scope="col" className="px-4 py-3">
                Type
              </th>
              <th scope="col" className="px-4 py-3">
                Tenant Firm
              </th>
              <th scope="col" className="px-4 py-3">
                Invoice
              </th>
              <th scope="col" className="px-4 py-3">
                Amount
              </th>
              <th scope="col" className="px-4 py-3">
                Attempt / Status
              </th>
              <th scope="col" className="px-4 py-3">
                Timeline & Notes
              </th>
              <th scope="col" className="px-4 py-3 text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {issuesQuery.isLoading ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted">
                  Loading payment issues...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted">
                  No payment issues or disputes found. All firm accounts are healthy.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const isOverdue = item.kind === 'OVERDUE';
                const isFailed = item.kind === 'FAILED';
                const isDispute = item.kind === 'DISPUTE';
                const capReached = (item.attemptNumber ?? 0) >= 4;

                const rowMenuSections: ActionMenuSection[] = [
                  {
                    items: [
                      {
                        label: 'View Invoice Details',
                        icon: Eye,
                        onSelect: () => router.push(`/billing/invoices/${item.invoiceId}`),
                      },
                      ...(isFailed || isOverdue
                        ? [
                            {
                              label: capReached ? 'Max Retries Reached (4/4)' : 'Retry Payment Now',
                              icon: ArrowCounterClockwise,
                              disabled: capReached
                                ? 'Max retries reached (4/4)'
                                : retryMutation.isPending
                                  ? 'Retrying payment...'
                                  : undefined,
                              onSelect: () => void handleRetry(item.invoiceId),
                            },
                            {
                              label: 'View Retry History',
                              icon: Clock,
                              onSelect: () =>
                                setRetryHistoryTarget({
                                  id: item.invoiceId,
                                  number: item.invoiceNumber,
                                }),
                            },
                            {
                              label: 'Send Failure Email',
                              icon: Envelope,
                              disabled: emailMutation.isPending ? 'Sending notice...' : undefined,
                              onSelect: () => void handleSendEmail(item.invoiceId),
                            },
                            {
                              label: item.contactFirm ? 'Firm Contacted' : 'Mark Firm Contacted',
                              icon: User,
                              disabled: item.contactFirm
                                ? 'Firm already contacted'
                                : contactMutation.isPending
                                  ? 'Updating...'
                                  : undefined,
                              onSelect: () => void handleContactFirm(item.invoiceId),
                            },
                          ]
                        : []),
                      ...(isDispute && item.disputeId
                        ? [
                            {
                              label: 'Manage Dispute & Evidence',
                              icon: ShieldWarning,
                              onSelect: () => setDisputeTargetId(item.disputeId),
                            },
                          ]
                        : []),
                    ],
                  },
                  {
                    items: [
                      {
                        label: 'Suspend Firm Account',
                        icon: Prohibit,
                        danger: true,
                        onSelect: () =>
                          setActionModalTarget({
                            firmId: item.businessId,
                            firmName: item.firmName,
                            action: 'suspend',
                          }),
                      },
                      {
                        label: 'Cancel Subscription',
                        icon: XCircle,
                        danger: true,
                        onSelect: () =>
                          setActionModalTarget({
                            firmId: item.businessId,
                            firmName: item.firmName,
                            action: 'cancel',
                          }),
                      },
                    ],
                  },
                ];

                return (
                  <tr key={item.id} className="hover:bg-subtle/50 transition-colors">
                    {/* Kind Badge */}
                    <td className="px-4 py-3">
                      {isDispute ? (
                        <span className="inline-flex items-center gap-1 rounded bg-purple-soft px-2 py-0.5 text-2xs font-semibold text-purple">
                          <ShieldWarning aria-hidden weight="bold" className="size-3" /> Dispute
                        </span>
                      ) : isFailed ? (
                        <span className="inline-flex items-center gap-1 rounded bg-danger-soft px-2 py-0.5 text-2xs font-semibold text-danger">
                          <WarningCircle aria-hidden weight="bold" className="size-3" /> Failed
                          Retry
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-warning-soft px-2 py-0.5 text-2xs font-semibold text-warning">
                          <Clock aria-hidden weight="bold" className="size-3" /> Overdue
                        </span>
                      )}
                    </td>

                    {/* Tenant Firm */}
                    <td className="px-4 py-3">
                      <div className="flex flex-col">
                        <span className="font-semibold text-heading">{item.firmName}</span>
                        <span className="font-mono text-2xs text-muted">{item.firmSlug}</span>
                      </div>
                    </td>

                    {/* Invoice */}
                    <td className="px-4 py-3">
                      <Link
                        href={`/billing/invoices/${item.invoiceId}`}
                        className="font-mono font-medium text-action hover:underline"
                      >
                        {item.invoiceNumber}
                      </Link>
                    </td>

                    {/* Amount */}
                    <td className="px-4 py-3 font-semibold text-heading">
                      {formatMoney(item.amountCents, 'USD')}
                    </td>

                    {/* Status / Attempts */}
                    <td className="px-4 py-3">
                      {isDispute ? (
                        <div className="flex flex-col">
                          <span className="font-semibold text-heading">{item.disputeStatus}</span>
                          <span className="text-2xs text-muted">Bank Chargeback</span>
                        </div>
                      ) : isFailed ? (
                        <div className="flex flex-col">
                          <span className="font-semibold text-danger">
                            Attempt {item.attemptNumber ?? 1} of 4
                          </span>
                          {capReached ? (
                            <span className="text-2xs font-bold text-danger">Cap reached</span>
                          ) : item.nextRetryDate ? (
                            <span className="text-2xs text-muted">Next: {item.nextRetryDate}</span>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex flex-col">
                          <span className="font-semibold text-warning">Payment Pending</span>
                          <span className="text-2xs text-muted">
                            Due: {item.dueDate ?? 'Overdue'}
                          </span>
                        </div>
                      )}
                    </td>

                    {/* Timeline & Notes */}
                    <td className="px-4 py-3">
                      {isDispute ? (
                        <div className="flex flex-col">
                          <span className="text-2xs text-muted">
                            Evidence due:{' '}
                            {item.evidenceDueBy ? item.evidenceDueBy.slice(0, 10) : 'None'}
                          </span>
                          <span className="text-2xs font-medium text-heading">
                            Reason: {item.failureReason || 'fraudulent'}
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col">
                          <span className="text-2xs font-mono text-muted">
                            {item.failureReason || 'Overdue payment balance'}
                          </span>
                          {item.contactFirm && (
                            <span className="inline-flex items-center gap-1 text-2xs text-success">
                              <CheckCircle aria-hidden weight="bold" className="size-3" /> Firm
                              contacted
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {isDispute && item.disputeId ? (
                          <Button
                            variant="secondary"
                            className="text-xs"
                            onClick={() => setDisputeTargetId(item.disputeId)}
                          >
                            Manage Dispute
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            className="text-xs"
                            disabled={capReached || retryMutation.isPending}
                            onClick={() => void handleRetry(item.invoiceId)}
                          >
                            Retry
                          </Button>
                        )}
                        <ActionMenu
                          label="More Actions"
                          trigger={<span className="sr-only">More Actions</span>}
                          align="right"
                          sections={rowMenuSections}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Dialogs */}
      {retryHistoryTarget && (
        <RetryHistoryModal
          open={Boolean(retryHistoryTarget)}
          invoiceId={retryHistoryTarget.id}
          invoiceNumber={retryHistoryTarget.number}
          onClose={() => setRetryHistoryTarget(null)}
        />
      )}

      {actionModalTarget && (
        <BillingActionModal
          open={Boolean(actionModalTarget)}
          firmId={actionModalTarget.firmId}
          firmName={actionModalTarget.firmName}
          action={actionModalTarget.action}
          onClose={() => setActionModalTarget(null)}
          onSuccess={(msg) => showNotice({ tone: 'success', message: msg })}
        />
      )}

      {disputeTargetId && (
        <DisputeDetailsModal
          open={Boolean(disputeTargetId)}
          disputeId={disputeTargetId}
          onClose={() => setDisputeTargetId(null)}
          onNotice={showNotice}
        />
      )}
    </div>
  );
}
