import {
  payrollConnectionLabel,
  payrollConnectionState,
  type PayrollClientWorkspace,
  type PayrollRunRow,
} from '@firmivra/types';
import type {
  PayrollClientStatus,
  PayrollFrequency,
  PayrollLineStatus,
  PayrollMode,
  PayrollRunStatus,
} from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import {
  CheckCircle,
  Clock,
  DownloadSimple,
  Hourglass,
  PauseCircle,
  Prohibit,
  Spinner,
  Warning,
  WarningCircle,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { FREQUENCY_LABEL } from './schedule';
import { PROVIDER_STATE_LABEL, providerStateOf } from './provider-state';

/** Every query of the Payroll module starts here: a change in one view refreshes the others. */
export const PAYROLL_KEY = ['payroll'] as const;

export { FREQUENCY_LABEL };
export const FREQUENCY_OPTIONS = (Object.keys(FREQUENCY_LABEL) as PayrollFrequency[]).map((v) => ({
  value: v,
  label: FREQUENCY_LABEL[v],
}));
export const PROVIDER_OPTIONS = [
  { value: 'gusto', label: 'Gusto' },
  { value: 'adp', label: 'ADP' },
  { value: 'paychex', label: 'Paychex' },
  { value: 'quickbooks_payroll', label: 'QuickBooks Payroll' },
  { value: 'onpay', label: 'OnPay' },
];

export const CLIENT_STATUS_LABEL: Record<PayrollClientStatus, string> = {
  ON_TRACK: 'On Track',
  PROCESSING: 'Processing',
  ACTION_REQUIRED: 'Action Required',
  PAST_DUE: 'Past Due',
  NOT_STARTED: 'Not Started',
  ON_HOLD: 'On Hold',
  ARCHIVED: 'Archived',
};
export const RUN_STATUS_LABEL: Record<PayrollRunStatus, string> = {
  NOT_STARTED: 'Not Started',
  DRAFT: 'Draft',
  IN_PROGRESS: 'In Progress',
  READY_FOR_REVIEW: 'Ready for Review',
  APPROVED: 'Approved',
  SUBMITTED: 'Submitted',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  NEEDS_ATTENTION: 'Needs Attention',
};
export const LINE_STATUS_LABEL: Record<PayrollLineStatus, string> = {
  READY: 'Ready',
  WARNING: 'Warning',
  ERROR: 'Error',
  PENDING_CHANGE: 'Pending Change',
  EXCLUDED: 'Excluded',
};
export const WORKER_TYPE_LABEL = {
  FULL_TIME: 'Full-Time',
  PART_TIME: 'Part-Time',
  CONTRACTOR: 'Contractor',
} as const;
export const WORKER_STATUS_LABEL = {
  ACTIVE: 'Active',
  ON_LEAVE: 'On Leave',
  INACTIVE: 'Inactive',
  // Review 3 (Flow-N6): a worker stays Onboarding Pending until the provider confirms readiness.
  PENDING_SETUP: 'Onboarding Pending',
} as const;

/**
 * Payroll Review 3 Flow-N4: what the Payroll module runs payroll for. Firm mode keeps each client
 * company separate; employer mode is the company's own payroll, each payroll client a legal
 * employer whose locations belong to it.
 */
export const PAYROLL_MODES: { value: PayrollMode; label: string; hint: string }[] = [
  {
    value: 'FIRM',
    label: 'Firm: payroll for client companies',
    hint: 'Each client company is kept separate. Staff see only the clients assigned to them.',
  },
  {
    value: 'EMPLOYER',
    label: 'Employer: our own payroll across locations',
    hint: 'Each payroll company is a legal employer with its provider account. Its locations belong to it, not separate employers.',
  },
];

/** "Client" in firm mode, "Legal Employer" in employer mode: the name of a payroll company. */
export const companyWord = (mode: PayrollMode | undefined) =>
  mode === 'EMPLOYER' ? 'Legal Employer' : 'Client';

/** The chart colour of each client status (the kit's chart tones). */
export const STATUS_TONE = {
  ON_TRACK: 'green',
  PROCESSING: 'yellow',
  ACTION_REQUIRED: 'red',
  PAST_DUE: 'purple',
  NOT_STARTED: 'grey',
  ON_HOLD: 'grey',
  ARCHIVED: 'grey',
} as const;

const CLIENT_LOOK = {
  ON_TRACK: { tone: 'success', icon: CheckCircle },
  PROCESSING: { tone: 'warning', icon: Spinner },
  ACTION_REQUIRED: { tone: 'warning', icon: WarningCircle },
  PAST_DUE: { tone: 'danger', icon: Warning },
  NOT_STARTED: { tone: 'neutral', icon: Clock },
  ON_HOLD: { tone: 'neutral', icon: PauseCircle },
  ARCHIVED: { tone: 'neutral', icon: Prohibit },
} as const;
export function ClientStatusPill({ status }: { status: PayrollClientStatus }) {
  const look = CLIENT_LOOK[status];
  return (
    <span className="whitespace-nowrap">
      <Badge tone={look.tone} icon={look.icon}>
        {CLIENT_STATUS_LABEL[status]}
      </Badge>
    </span>
  );
}

const RUN_LOOK = {
  NOT_STARTED: { tone: 'neutral', icon: Clock },
  DRAFT: { tone: 'neutral', icon: Clock },
  IN_PROGRESS: { tone: 'info', icon: Spinner },
  READY_FOR_REVIEW: { tone: 'warning', icon: Hourglass },
  APPROVED: { tone: 'info', icon: CheckCircle },
  SUBMITTED: { tone: 'info', icon: Spinner },
  PROCESSING: { tone: 'warning', icon: Spinner },
  COMPLETED: { tone: 'success', icon: CheckCircle },
  NEEDS_ATTENTION: { tone: 'danger', icon: Warning },
} as const;
export function RunStatusPill({ status }: { status: PayrollRunStatus }) {
  const look = RUN_LOOK[status];
  return (
    <span className="whitespace-nowrap">
      <Badge tone={look.tone} icon={look.icon}>
        {RUN_STATUS_LABEL[status]}
      </Badge>
    </span>
  );
}

const PROVIDER_LOOK = {
  DRAFT: { tone: 'neutral', icon: Clock },
  SENT: { tone: 'info', icon: Spinner },
  CONFIRMED: { tone: 'success', icon: CheckCircle },
  UNCONFIRMED: { tone: 'warning', icon: WarningCircle },
} as const;
/**
 * Payroll Review 3 Flow-N7: the run's state with the provider (Draft, Sent to provider,
 * Provider-confirmed), beside its Firmivra status. Nothing for a run that needs attention.
 */
export function ProviderStatePill({
  run,
}: {
  run: {
    status: PayrollRunStatus;
    providerConfirmed?: boolean | null;
    source?: 'provider' | 'manual' | undefined;
  };
}) {
  const state = providerStateOf(run);
  if (!state) return null;
  const look = PROVIDER_LOOK[state];
  return (
    <span className="whitespace-nowrap" data-testid="provider-state">
      <Badge tone={look.tone} icon={look.icon}>
        {PROVIDER_STATE_LABEL[state]}
      </Badge>
    </span>
  );
}

/** Payroll Review 3 F09/B02/B03: the run came from the payroll provider, not prepared here. */
export function ImportedPill() {
  return (
    <span className="whitespace-nowrap" data-testid="imported-run">
      <Badge tone="purple" icon={DownloadSimple}>
        Imported from provider
      </Badge>
    </span>
  );
}

/** "$48,620.00" from cents; "—" when the source has no figure (never estimated). */
export const money = (cents: number | null | undefined, digits = 2) =>
  cents === null || cents === undefined
    ? '—'
    : (cents / 100).toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
export const moneyShort = (cents: number | null | undefined) => money(cents, 0);
export const dollars = (cents: number) => String(Math.round(cents) / 100);
export const toCents = (text: string) => Math.round(Number(text || 0) * 100);

/** "Oct 5, 2026" from a calendar date. */
export const dayText = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
export const periodText = (start: string, end: string) => {
  const s = new Date(`${start}T12:00:00Z`);
  const e = new Date(`${end}T12:00:00Z`);
  const f = (d: Date) =>
    d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  return `${f(s)} – ${f(e)}, ${e.getUTCFullYear()}`;
};
/**
 * Payroll Review 3 F04: the pay period a task made from Payroll is for, as Create Task fills it in
 * ("For pay period Jan 4 – Jan 17, 2027 (pay date Jan 22, 2027)."), so the saved task names it.
 */
export const taskPeriod = (run: { periodStart: string; periodEnd: string; payDate: string }) =>
  `pay period ${periodText(run.periodStart, run.periodEnd)} (pay date ${dayText(run.payDate)})`;
/** The client's current pay period: its open run, else its next upcoming one (null: none saved). */
export const currentPeriodOf = (w: PayrollClientWorkspace): PayrollRunRow | null =>
  w.currentRun ?? w.upcomingRuns[0] ?? null;
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
export const shortName = (name: string) => {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.length < 2 ? name : `${parts[0]?.[0]}. ${parts.slice(1).join(' ')}`;
};
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

/** The API's payroll codes, in the firm's words. */
export const PAYROLL_ERRORS: Record<string, string> = {
  ALREADY_PAYROLL_CLIENT: 'This client already has payroll.',
  NO_PAYROLL_SERVICE: 'Add a payroll service to this client first.',
  NOT_A_MEMBER: 'That person is not on your team.',
  CLIENT_NOT_ASSIGNED: 'You are not assigned to that client.',
  PROVIDER_NOT_CONNECTED: 'Connect a payroll provider first.',
  FREQUENCY_REQUIRED: 'Choose how often this client is paid.',
  RUN_EXISTS: 'A run for this period already exists.',
  RUN_STATE: 'This run cannot be changed in its current state.',
  RUN_BLOCKED: 'Resolve the errors before review.',
  RUN_EMPTY: 'The run has no employees.',
  CLIENT_STATE: 'This payroll service cannot be changed in its current state.',
  NOT_THIS_CLIENTS: 'That does not belong to this client.',
  DUPLICATE: 'That already exists.',
  FORBIDDEN: 'Your role cannot do this.',
  // Payroll Review 3 Flow-N7: Sync Completed Payroll runs the connection's real sync.
  NOT_SUPPORTED:
    "Firmivra can't sync this payroll provider yet: its connector isn't available. Nothing was synced.",
  SYNC_IN_PROGRESS: 'A sync with this provider is already running. Try again when it finishes.',
  NOT_CONNECTED: 'The provider connection needs attention. Reconnect it in Integrations first.',
  INVALID_CONFIGURATION: 'Payroll runs are switched off for this connection in Integrations.',
  // Payroll Review 3 F01/B03 and F09/B02/B03: the provider's company, Match Worker and Compare.
  PROVIDER_COMPANY_IN_USE:
    'The connected company belongs to another payroll client of your firm, so nothing was synced or compared here.',
  WORKER_NOT_MATCHABLE:
    'This worker is no longer waiting to be matched. Sync again to see what is still open.',
  PROVIDER_UNAVAILABLE:
    'The payroll provider can’t be reached right now. Try again in a few minutes.',
  // Payroll Review 3 Flow-N8: Generate Payroll Report and Publish Report to Client.
  RUN_NOT_CONFIRMED:
    'Generate the payroll report once the run is completed and confirmed by the provider.',
  REPORT_PUBLISHED: 'This report is already published to the client. Nothing was sent again.',
  REPORT_NO_FILE:
    'This report’s file can’t be published yet: it has no file, it is still being checked, or it is in a firm-only folder.',
  REPORT_NO_RUN: 'This report is not of a payroll run, so it has no lines to export.',
  FILE_STORE_UNAVAILABLE: 'The report could not be saved. Try again shortly.',
};

export const field =
  'min-h-10 w-full min-w-0 rounded-control border border-border bg-surface px-3 text-sm text-text placeholder:text-muted focus:outline-2 focus:outline-accent-500 disabled:bg-canvas disabled:text-muted';
export const quiet = 'rounded-lg bg-canvas p-4 text-center text-sm text-muted';
export const outlined =
  'inline-flex min-h-11 items-center gap-2 rounded-control border border-action bg-surface px-4 text-sm font-medium text-action hover:bg-accent-soft disabled:opacity-50';
export const subtle =
  'inline-flex min-h-10 items-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-canvas disabled:opacity-50';
export const linkBtn =
  'inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-link';
export const card = 'min-w-0 rounded-xl bg-surface p-4 shadow-md';

export function Selectbox({
  value,
  onChange,
  options,
  id,
  label,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  id?: string;
  label: string;
  disabled?: boolean;
}) {
  return (
    <select
      id={id}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={field}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** A tile + title card header, with a "View All →" slot. */
export function CardHead({
  icon: Glyph,
  title,
  aside,
}: {
  icon: typeof Clock;
  title: string;
  aside?: ReactNode;
}) {
  return (
    // Octavia (Nov 14): with the side menu expanded a link beside the title left its card; the
    // header wraps instead.
    <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-info-soft text-action"
        >
          <Glyph weight="fill" className="size-5" />
        </span>
        <h2 className="min-w-0 font-display text-base font-bold text-heading">{title}</h2>
      </div>
      {aside}
    </header>
  );
}

export const stampOf = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/**
 * Flow-N7: why no sync of this client's completed payroll can start, or null when one can. A
 * connection on file with no connector that syncs is honest about it rather than offering a sync.
 */
export function syncBlockedReason(provider: PayrollClientWorkspace['provider']): string | null {
  if (!provider) return 'Choose this client’s payroll provider first.';
  if (!provider.connected) return `Connect ${provider.label} in Integrations first.`;
  if (!provider.syncable) return `Firmivra can't sync ${provider.label} yet (no connector).`;
  return null;
}

/** F01: the client's provider in the shared words, with a failed last attempt apart. */
export function providerState(w: PayrollClientWorkspace) {
  const facts = {
    chosen: !!w.provider,
    authorized: !!w.provider?.connected,
    lastSyncedAt: w.lastSyncedAt,
    // Flow-N7: connected but no connector that syncs it reads as such, never "waiting".
    syncable: !!w.provider?.syncable,
    ...(w.provider ? { name: w.provider.label } : {}),
  };
  const state = payrollConnectionState(facts);
  const failedAt =
    w.lastSyncAttemptAt && (!w.lastSyncedAt || w.lastSyncAttemptAt > w.lastSyncedAt)
      ? w.lastSyncAttemptAt
      : null;
  return {
    state,
    label: payrollConnectionLabel(facts, stampOf),
    tone: (state === 'SYNCED'
      ? 'success'
      : state === 'PENDING_SETUP'
        ? 'warning'
        : state === 'WAITING_FIRST_SYNC'
          ? 'info'
          : state === 'NO_CONNECTOR'
            ? 'warning'
            : 'neutral') as 'success' | 'warning' | 'info' | 'neutral',
    failedAt,
  };
}
