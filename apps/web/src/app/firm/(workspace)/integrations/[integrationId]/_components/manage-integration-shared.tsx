import {
  BOOKKEEPING_PROVIDERS,
  type IntegrationCategory,
  type IntegrationConnectionStatus,
  type IntegrationSyncDirection,
} from '@firmivra/types';
import { Badge, discTones, HelpTip } from '@firmivra/ui';
import {
  ArrowsLeftRight,
  CheckCircle,
  Clock,
  FileText,
  IdentificationBadge,
  Package,
  Receipt,
  Storefront,
  UsersThree,
  Wallet,
} from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

/** The integration codes of the contract, in plain words (`IntegrationErrorCode`). */
export const INTEGRATION_ERROR_TEXTS: Record<string, string> = {
  ALREADY_CONNECTED: 'This provider is already connected.',
  NOT_SUPPORTED: 'The provider does not support that setting.',
  NOT_CONNECTED: 'Reconnect or resume the integration first.',
  SYNC_IN_PROGRESS: 'A sync is running. Wait for it to finish.',
  NOTHING_TO_RETRY: 'This run has no failed records left to retry.',
  ALREADY_PAUSED: 'The integration is already in that state.',
  CREDENTIALS_REJECTED: 'The provider refused the credentials. Nothing was saved.',
  AUTHORIZATION_FAILED: 'The authorization could not be completed. Try again.',
  INVALID_CONFIGURATION: 'A field is not offered by the provider, or two settings conflict.',
  PROVIDER_UNAVAILABLE: 'The provider cannot be reached right now. Try again later.',
  COMING_SOON: 'This provider is not available yet.',
};
export const manageTabs = [
  { label: 'Overview', suffix: '' },
  { label: 'Sync Settings', suffix: '/sync-settings' },
  { label: 'Data Mapping', suffix: '/data-mapping' },
  { label: 'Permissions', suffix: '/permissions' },
  { label: 'Sync History', suffix: '/sync-history' },
  { label: 'Troubleshooting', suffix: '/troubleshooting' },
] as const;

export const entityIcons: Record<string, Icon> = {
  invoices: FileText,
  expenses: Receipt,
  customers: UsersThree,
  vendors: Storefront,
  chart_of_accounts: Wallet,
  products_services: Package,
  payments: Wallet,
  employees: IdentificationBadge,
};

/**
 * Integrations Review 3 (R06): an accounting provider clients connect their own companies to
 * (from their Bookkeeping). Its connection here is the firm's own company.
 */
export const hasClientCompanies = (provider: string) =>
  Object.hasOwn(BOOKKEEPING_PROVIDERS, provider);

/**
 * R06: whose books a sync of this connection updates. Without the company's name: a past run may
 * be of the company connected before a reconnect.
 */
export const FIRM_COMPANY_LABEL = "Firm's own company";

/**
 * I-R2-06 (Integrations Review Two): why Sync Now is not offered, as the API refuses it
 * (NOT_CONNECTED): a disconnected connection is reconnected first, one needing attention is
 * fixed first. Null when it may sync.
 */
export function syncBlockedReason(status: IntegrationConnectionStatus | undefined): string | null {
  if (status === 'DISCONNECTED') return 'Reconnect first: a disconnected integration cannot sync.';
  if (status === 'NEEDS_ATTENTION')
    return 'Fix the connection first (see Troubleshooting): it cannot sync until then.';
  return null;
}

export function statusLabel(status: IntegrationConnectionStatus) {
  return status.charAt(0) + status.slice(1).toLowerCase().replace('_', ' ');
}

/**
 * The provider's mark in the header: the kit has no provider logo set, so a solid disc in the
 * category's colour with the provider's initial (the design's QuickBooks disc is green).
 */
const CATEGORY_DISC: Record<IntegrationCategory, keyof typeof discTones> = {
  ACCOUNTING_FINANCE: 'green',
  PAYMENTS: 'purple',
  COMMUNICATION: 'blue',
  PRODUCTIVITY: 'blue',
  SCHEDULING: 'blue',
  DOCUMENT_MANAGEMENT: 'navy',
  CRM_LEADS: 'amber',
  E_SIGNATURE: 'navy',
  TAX_SOFTWARE: 'navy',
  PAYROLL_HR: 'amber',
  MARKETING: 'red',
  ECOMMERCE: 'green',
  CUSTOM: 'navy',
};
export const providerDisc = (category: IntegrationCategory) => discTones[CATEGORY_DISC[category]];

export function ConnectionBadge({
  status,
  large = false,
}: {
  status: IntegrationConnectionStatus;
  /** The header's bigger chip. */
  large?: boolean;
}) {
  const tone =
    status === 'CONNECTED' || status === 'SYNCING'
      ? 'success'
      : status === 'NEEDS_ATTENTION'
        ? 'danger'
        : status === 'PAUSED'
          ? 'warning'
          : 'neutral';
  const badge = (
    <Badge tone={tone} dot>
      {statusLabel(status)}
    </Badge>
  );
  return large ? (
    <span className="inline-flex [&>span]:gap-2 [&>span]:px-4 [&>span]:py-1.5 [&>span]:text-sm">
      {badge}
    </span>
  ) : (
    badge
  );
}

export function formatDirection(direction: IntegrationSyncDirection) {
  if (direction === 'TWO_WAY') return 'Two-way sync';
  if (direction === 'IMPORT') return 'Import to Firmivra';
  return 'Export to provider';
}

export function formatFrequency(minutes: number | null) {
  if (!minutes) return 'Manual';
  if (minutes < 60) return `Every ${minutes} minutes`;
  const hours = minutes / 60;
  return `Every ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

const fullDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function formatDate(value: string | null) {
  return value ? fullDate.format(new Date(value)) : 'Not available';
}

const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
/** "Today, 9:34 AM", "Yesterday, 6:03 AM" or "Oct 14, 7:45 AM" (Recent Sync Activity). */
/** I-R2-04: when a run actually ran: its start, else (queued, not started yet) when it was made. */
export const ranAt = (run: { startedAt: string | null; createdAt: string }) =>
  run.startedAt ?? run.createdAt;

export function shortTime(value: string) {
  const date = new Date(value);
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(value).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  const day = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : monthDay.format(date);
  return `${day}, ${clock.format(date)}`;
}

/** A relative time inside a sentence: "in 52 minutes", "8 minutes ago". */
export const inSentence = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function relativeTime(value: string | null) {
  if (!value) return 'Not yet';
  const difference = new Date(value).getTime() - Date.now();
  const absoluteMinutes = Math.max(1, Math.round(Math.abs(difference) / 60_000));
  const amount = absoluteMinutes >= 60 ? Math.round(absoluteMinutes / 60) : absoluteMinutes;
  const unit =
    absoluteMinutes >= 60 ? (amount === 1 ? 'hour' : 'hours') : amount === 1 ? 'minute' : 'minutes';
  return difference < 0 ? `${amount} ${unit} ago` : `In ${amount} ${unit}`;
}

export function EmptyLine({ children }: { children: string }) {
  return <p className="py-3 text-sm text-muted">{children}</p>;
}

export function HealthIcon({ ok }: { ok: boolean }) {
  const Glyph = ok ? CheckCircle : Clock;
  return (
    <Glyph
      aria-hidden
      weight="fill"
      className={ok ? 'size-5 text-success' : 'size-5 text-warning'}
    />
  );
}

export function DirectionIcon() {
  return <ArrowsLeftRight aria-hidden weight="bold" className="size-4 text-action" />;
}

/** The design's card heading on every Manage tab: bold, larger than the kit Card's title. */
/** A card's heading; `help` (I-UA01) adds a Help icon that says what the area does and needs. */
export function CardTitle({
  children,
  action,
  help,
}: {
  children: ReactNode;
  action?: ReactNode;
  help?: { topic: string; text: string };
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-xl font-bold text-heading">{children}</h2>
        {help ? <HelpTip topic={help.topic}>{help.text}</HelpTip> : null}
      </div>
      {action}
    </div>
  );
}
