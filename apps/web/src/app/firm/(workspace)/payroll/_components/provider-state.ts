import type { PayrollRunStatus } from '@firmivra/types';

/**
 * Payroll Review 3 Flow-N7: where a run stands with the payroll provider, shown beside its Firmivra
 * status. Draft: prepared in Firmivra, not sent. Sent to provider: submitted, waiting for the
 * provider. Provider-confirmed: completed with the provider's confirmation. A run completed by
 * hand with nothing from the provider says so; one that needs attention shows no provider state
 * (its status says it).
 */
export type ProviderState = 'DRAFT' | 'SENT' | 'CONFIRMED' | 'UNCONFIRMED';

export const PROVIDER_STATE_LABEL: Record<ProviderState, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent to provider',
  CONFIRMED: 'Provider-confirmed',
  UNCONFIRMED: 'Not provider-confirmed',
};

const NOT_SENT: readonly PayrollRunStatus[] = [
  'NOT_STARTED',
  'DRAFT',
  'IN_PROGRESS',
  'READY_FOR_REVIEW',
  'APPROVED',
];

export function providerStateOf(run: {
  status: PayrollRunStatus;
  providerConfirmed?: boolean | null;
}): ProviderState | null {
  if (NOT_SENT.includes(run.status)) return 'DRAFT';
  if (run.status === 'SUBMITTED' || run.status === 'PROCESSING') return 'SENT';
  if (run.status === 'COMPLETED') return run.providerConfirmed ? 'CONFIRMED' : 'UNCONFIRMED';
  return null;
}
