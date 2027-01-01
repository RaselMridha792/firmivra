import { ApiRequestError, type AdvisoryPlanRow } from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import {
  ArrowRight,
  Bank,
  Buildings,
  ChartBar,
  ChartLineUp,
  CheckCircle,
  FileText,
  Globe,
  HandCoins,
  PaintBrush,
  PlayCircle,
  TrendUp,
  type Icon,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { versionApproval } from './version-approval';
import type { ReactNode } from 'react';
import { useFirmZone, zonedDay, zonedTime } from '../../../../../lib/firm-zone';
import { errorCode, errorMessage } from '../../../../../lib/errors';

/** Every query of the Business Advisory module starts here: a change in one view refreshes the others. */
export const BA_KEY = ['business-advisory'] as const;
export const BASE = '/business-advisory';

/**
 * Octavia's B4 (Advisory Review 2 A-04, A-10, A-11): Schedule Meeting opens Schedule Appointment
 * on this client and their advisory engagement, with the advisory appointment type (the
 * engagement's service's type, else any Business Advisory type: `serviceKind`). Booking it, or
 * Cancel, returns to `from`: the client's Meetings tab, or the list it was opened from. With no
 * client (the overview's quick action), the client is chosen in the form.
 */
export function scheduleMeetingHref(
  c: { client: { id: string }; engagementId?: string | null } | undefined,
  from: string,
): string {
  const q = new URLSearchParams();
  if (c) q.set('clientId', c.client.id);
  if (c?.engagementId) q.set('engagementId', c.engagementId);
  q.set('serviceKind', 'BUSINESS_DEVELOPMENT');
  q.set('from', from);
  return `/calendar/new?${q.toString()}`;
}

/** Advisory A-11: a client's Meetings tab, where a meeting booked for them comes back to. */
export const meetingsTab = (advisoryClientId: string) =>
  `${BASE}/clients/${advisoryClientId}/meetings`;

/** Advisory Review 2 A-X01 (B15): the EIN's status, shown apart from the masked number. */
export const EIN_STATUS: Record<string, string> = {
  HAS_EIN: 'Has EIN',
  NOT_APPLICABLE: 'Not Applicable',
  TO_BE_APPLIED_FOR: 'To Be Applied For',
};

/** Octavia's B5: Appointments with only the Business Advisory meetings, the full calendar a click away. */
export const ADVISORY_MEETINGS_HREF = '/calendar/list?serviceKind=BUSINESS_DEVELOPMENT';

type Tone = 'success' | 'info' | 'warning' | 'danger' | 'purple' | 'neutral';
const pill =
  (labels: Record<string, string>, tones: Record<string, Tone>) =>
  ({ status }: { status: string }) => (
    <Badge tone={tones[status] ?? 'neutral'} icon={CheckCircle}>
      {labels[status] ?? status}
    </Badge>
  );

export const CLIENT_STATUS: Record<string, string> = {
  IN_PROGRESS: 'In Progress',
  SCHEDULED: 'Scheduled',
  NEEDS_REVIEW: 'Needs Review',
  ON_HOLD: 'On Hold',
  COMPLETED: 'Completed',
  ARCHIVED: 'Archived',
};
export const ClientStatusPill = pill(CLIENT_STATUS, {
  IN_PROGRESS: 'success',
  SCHEDULED: 'info',
  NEEDS_REVIEW: 'warning',
  ON_HOLD: 'neutral',
  COMPLETED: 'purple',
  ARCHIVED: 'neutral',
});

export const PLAN_STATUS: Record<string, string> = {
  DRAFT: 'Draft',
  IN_REVIEW: 'In Review',
  FINALIZED: 'Finalized',
  // B10: sent to the client for approval in the portal.
  AWAITING_CLIENT_APPROVAL: 'Awaiting Client Approval',
  // BA-13: the client asked for changes to the version they read.
  CHANGES_REQUESTED: 'Changes Requested',
  SENT: 'Sent',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  ARCHIVED: 'Archived',
};
export const PlanStatusPill = pill(PLAN_STATUS, {
  DRAFT: 'neutral',
  IN_REVIEW: 'warning',
  FINALIZED: 'info',
  AWAITING_CLIENT_APPROVAL: 'warning',
  CHANGES_REQUESTED: 'danger',
  SENT: 'purple',
  IN_PROGRESS: 'success',
  COMPLETED: 'success',
  ARCHIVED: 'neutral',
});

export { versionApproval };

type VersionStanding = Parameters<typeof versionApproval>[0];

/** BA-02: how a version stands with the client, or nothing. */
export function VersionApprovalBadge({
  plan,
  versionNo,
}: {
  plan: VersionStanding;
  versionNo: number;
}) {
  const a = versionApproval(plan, versionNo);
  if (!a) return null;
  return (
    <span data-testid="version-approval" data-approval={a}>
      {a === 'APPROVED' ? (
        <Badge tone="success">Approved by client</Badge>
      ) : a === 'CHANGES' ? (
        <Badge tone="danger">Changes requested</Badge>
      ) : (
        <Badge tone="warning">Pending client approval</Badge>
      )}
    </span>
  );
}

/**
 * BP-10: a plan's versions on the lists, each with its standing: the newest finalized one, the one
 * the client approved when that is older, and apart from them the one that is with the client.
 */
export function PlanVersionText({ plan, onOpen }: { plan: AdvisoryPlanRow; onOpen?: () => void }) {
  const shown = [
    ...new Set(
      [plan.pendingVersion, plan.currentVersion || null, plan.approvedVersion].filter(
        (n): n is number => n !== null,
      ),
    ),
  ].sort((a, b) => b - a);
  if (shown.length === 0) return <span className="text-muted">Not finalized</span>;
  return (
    <span className="inline-flex flex-col gap-1" data-testid="plan-version-list">
      {shown.map((n) => (
        <span key={n} className="inline-flex flex-wrap items-center gap-2">
          {onOpen ? (
            <button type="button" className="text-link hover:underline" onClick={onOpen}>
              v{n}
            </button>
          ) : (
            <span>v{n}</span>
          )}
          <VersionApprovalBadge plan={plan} versionNo={n} />
        </span>
      ))}
    </span>
  );
}

export const GOAL_STATUS: Record<string, string> = {
  NOT_STARTED: 'Not Started',
  PLANNING: 'Planning',
  IN_PROGRESS: 'In Progress',
  ON_TRACK: 'On Track',
  AT_RISK: 'At Risk',
  OVERDUE: 'Overdue',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};
/**
 * Octavia's B7: the goal forms offer all eight statuses. Completed is 100% and Not Started 0%
 * (the API's rule), so those lock the progress; leaving Completed unlocks it below 100%. Overdue
 * also shows on its own once an open goal passes its target date.
 */
export const GOAL_STATUS_OPTIONS = Object.entries(GOAL_STATUS).map(([value, label]) => ({
  value,
  label: value === 'OVERDUE' ? 'Overdue (also set by the target date)' : label,
}));
export function progressFor(
  status: string,
  before: string,
  progress: string,
): { progress: string; locked: boolean } {
  if (status === 'COMPLETED') return { progress: '100', locked: true };
  if (status === 'NOT_STARTED') return { progress: '0', locked: true };
  if (before === 'COMPLETED' && Number(progress) >= 100) return { progress: '90', locked: false };
  return { progress, locked: false };
}

export const GoalStatusPill = pill(GOAL_STATUS, {
  NOT_STARTED: 'neutral',
  PLANNING: 'info',
  IN_PROGRESS: 'success',
  ON_TRACK: 'success',
  AT_RISK: 'warning',
  OVERDUE: 'danger',
  COMPLETED: 'purple',
  CANCELLED: 'neutral',
});

/** The resource library's categories (apps/api/src/advisory/catalog.ts), each with its icon. */
export const RESOURCE_ICON: Record<string, Icon> = {
  'Formation / EIN': Buildings,
  Branding: PaintBrush,
  Website: Globe,
  Banking: Bank,
  Funding: HandCoins,
  'Business Planning': FileText,
  'Market Research': ChartBar,
  'Financial Management': ChartLineUp,
  'Growth / Operations': TrendUp,
  Education: PlayCircle,
};

export const REC_STATUS: Record<string, string> = {
  PROPOSED: 'Proposed',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'In Progress',
  IMPLEMENTED: 'Implemented',
  NOT_APPLICABLE: 'Not Applicable',
  DECLINED: 'Declined',
};
export const RecStatusPill = pill(REC_STATUS, {
  PROPOSED: 'info',
  ACCEPTED: 'purple',
  IN_PROGRESS: 'success',
  IMPLEMENTED: 'success',
  NOT_APPLICABLE: 'neutral',
  DECLINED: 'danger',
});

export const ACTION_STATUS: Record<string, string> = {
  NOT_STARTED: 'Not Started',
  IN_PROGRESS: 'In Progress',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
};
export const ActionStatusPill = pill(ACTION_STATUS, {
  NOT_STARTED: 'neutral',
  IN_PROGRESS: 'info',
  DONE: 'success',
  CANCELLED: 'neutral',
});

export const PRIORITY: Record<string, string> = { HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' };
export function PriorityPill({ priority }: { priority: string }) {
  return (
    <Badge tone={priority === 'HIGH' ? 'danger' : priority === 'NORMAL' ? 'info' : 'neutral'}>
      {PRIORITY[priority] ?? priority}
    </Badge>
  );
}

export const ASSIGNEE_KIND: Record<string, string> = {
  STAFF: 'Staff',
  CLIENT: 'Client',
  TEAM: 'Team',
};
export const SOURCE: Record<string, string> = {
  MANUAL: 'Manual',
  BOOKKEEPING: 'Bookkeeping',
  PAYROLL: 'Payroll',
  BANK: 'Bank / Integration',
  UPLOADED: 'Uploaded',
};
export const RESOURCE_KIND: Record<string, string> = {
  PDF: 'PDF',
  CHECKLIST: 'Checklist',
  GUIDE: 'Guide',
  TEMPLATE: 'Template',
  VIDEO: 'Video',
  LINK: 'Link',
};

/** "$1,250" typed in a field to cents; undefined when empty, NaN when not a number. */
export const centsOf = (v: string): number | undefined => {
  const t = v.replace(/[$,\s]/g, '');
  return t === '' ? undefined : Math.round(Number(t) * 100);
};

export const AREA_LABEL: Record<string, string> = {
  REVENUE_GROWTH: 'Revenue Growth',
  PROFITABILITY: 'Profitability',
  FUNDING: 'Funding',
  EXPANSION: 'Expansion',
  STAFFING: 'Staffing',
  OPERATIONS: 'Operations',
  MARKETING_SALES: 'Marketing / Sales',
  BUSINESS_SETUP: 'Business Setup',
  FINANCIAL_MANAGEMENT: 'Financial Management',
};

/** Free text in the API (max 60); these are the plan types the screens offer. */
/** BP-02: what a plan is for; its type is Regular or Comprehensive. */
export const PLAN_FOCUS = [
  'Growth Plan',
  'Startup Plan',
  'Expansion Plan',
  'Funding Plan',
  'Operations Plan',
  'Turnaround Plan',
  'Exit Plan',
];

/** Free text in the API (max 60); these are the stages the screens offer. */
export const BUSINESS_STAGES = ['Startup', 'Growth', 'Established', 'Expansion', 'Transition'];

export const BA_ERRORS: Record<string, string> = {
  ALREADY_ADVISORY_CLIENT: 'This client is in the advisory program already.',
  DUPLICATE_SERVICE: 'This service is on the client already.',
  SAVE_CONFLICT: 'Someone saved this after you opened it. Reload and try again.',
  INVALID_STATUS: 'That does not fit the current status.',
  PLAN_NOT_READY: 'The plan is not ready yet.',
  PLAN_ARCHIVED: 'Restore the plan before changing it.',
  PLAN_LOCKED:
    'This plan is finalized. Use Modify Plan to start a new draft revision; its versions stay as they were.',
  INCONSISTENT_FIGURES: 'Net profit must be revenue minus expenses.',
  OVERRIDE_NOT_ALLOWED: 'Replacing figures from a source needs an override reason.',
  FINANCIALS_RESTRICTED: 'Financial figures are restricted for your role.',
  NOT_A_MEMBER: 'That person is not an active member of the firm.',
  RESOURCE_NOT_CLIENT_FACING: 'This resource is for staff and cannot be sent.',
  NOT_THIS_CLIENT: 'That plan, goal or service belongs to another client.',
  // B10 and B28.
  CLIENT_APPROVAL_REQUIRED:
    'The client approves this plan first. Send it for approval; their approval finalizes it.',
  NO_PORTAL_LOGIN:
    'The client has no active portal login, so the portal cannot reach them. Send them a portal invitation first.',
  FORMAT_NOT_AVAILABLE: 'This resource is not offered in that format.',
  FORBIDDEN: 'Your role cannot do this.',
};

/**
 * What went wrong, for a toast or a dialog: the code's message, then the API's details lines
 * ("Still needed: Add at least one goal to the plan; Add the financial figures.").
 */
export function errorText(error: unknown): string {
  const text = errorMessage(error, BA_ERRORS);
  const lines = error instanceof ApiRequestError ? (error.details ?? []).map((d) => d.message) : [];
  return lines.length ? `${text} Still needed: ${lines.join('; ')}.` : text;
}

/** A client record another module does not know reads as "none yet", not as an outage. */
export const noneWhenMissing =
  <T,>(none: T) =>
  (e: unknown): T => {
    if (errorCode(e) === 'NOT_FOUND') return none;
    throw e;
  };

/** A goal's or milestone's progress: the bar and its percent. */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <span className="flex min-w-32 items-center gap-3">
      <span
        role="progressbar"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2.5 flex-1 overflow-hidden rounded-pill bg-disabled"
      >
        <span className="block h-full rounded-pill bg-action" style={{ width: `${value}%` }} />
      </span>
      <span className="w-10 text-right text-sm text-text">{value}%</span>
    </span>
  );
}

/** A card's heading: the tinted icon tile, the title and line under it, and "View All". */
export function SectionHead({
  icon: Glyph,
  title,
  subtitle,
  href,
}: {
  icon: Icon;
  title: string;
  subtitle?: string;
  href?: string;
}) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-info-soft text-action"
        >
          <Glyph weight="fill" className="size-7" />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold text-heading">{title}</h2>
          {subtitle ? <p className="text-sm text-muted">{subtitle}</p> : null}
        </div>
      </div>
      {href ? (
        <Link href={href} className={linkBtn} aria-label={`View all: ${title}`}>
          View All <ArrowRight aria-hidden weight="bold" className="size-4" />
        </Link>
      ) : null}
    </div>
  );
}

/** "Oct 3, 2026" over "10:00 AM", as the tables show a meeting time. */
export function DateTimeCell({ iso }: { iso: string | null }): ReactNode {
  // Audit Log Review 2, R01: the firm's zone, named.
  const zone = useFirmZone();
  if (!iso) return <span className="text-muted">—</span>;
  return (
    <span className="flex flex-col leading-snug">
      <span>{zonedDay(iso, zone)}</span>
      <span>{zonedTime(iso, zone)}</span>
    </span>
  );
}

export const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined
    ? '—'
    : `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
export const dayText = (d: string | null | undefined) =>
  d
    ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';
export const today = () => new Date().toISOString().slice(0, 10);

export const primary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-5 text-sm font-semibold text-on-action hover:bg-action-hover disabled:opacity-50';
export const outlined =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-action bg-surface px-4 text-sm font-medium text-heading hover:bg-accent-soft disabled:opacity-50';
export const quiet = 'rounded-lg bg-canvas p-4 text-center text-sm text-muted';
export const card = 'min-w-0 rounded-xl bg-surface p-4 shadow-md';
export const linkBtn =
  'inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-link hover:underline';
