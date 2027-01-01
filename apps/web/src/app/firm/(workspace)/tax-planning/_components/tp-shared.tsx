import {
  ApiRequestError,
  STRATEGY_CATEGORY_LABELS,
  TAX_PLAN_ENTITY_PRESETS,
} from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmZone, zonedWhen } from '../../../../../lib/firm-zone';

/** Every query of the Tax Planning module starts here: a change in one view refreshes the others. */
export const TP_KEY = ['tax-planning'] as const;

export const PLAN_STATUS: Record<string, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In Progress',
  // Review 2 workflow: internal review by a chosen reviewer.
  UNDER_REVIEW: 'Under Review',
  // C09 (Review 2): a plan sent for the client's review.
  AWAITING_CLIENT: 'Awaiting Client Review',
  READY_FOR_REVIEW: 'Needs Review',
  FINALIZED: 'Finalized',
  // Review 2 workflow: the client's approval of an exact version, recorded.
  CLIENT_APPROVED: 'Client Approved',
  IMPLEMENTED: 'Implemented',
  CLOSED: 'Closed',
};
const PLAN_TONE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  DRAFT: 'neutral',
  SCHEDULED: 'info',
  IN_PROGRESS: 'success',
  UNDER_REVIEW: 'info',
  AWAITING_CLIENT: 'warning',
  READY_FOR_REVIEW: 'warning',
  FINALIZED: 'info',
  CLIENT_APPROVED: 'success',
  IMPLEMENTED: 'success',
  CLOSED: 'neutral',
};
/**
 * Review 3 R10: "Check status" beside a plan's status wherever it is listed (the Tax Planning
 * lists, the Clients tab, and the client's Services tab), with the plan's own note as its title
 * and for screen readers. Nothing when the status and the record agree.
 */
export function StatusConflictFlag({ conflict }: { conflict?: string | null | undefined }) {
  return conflict ? (
    <span title={conflict} data-testid="status-conflict-flag">
      <Badge tone="warning">Check status</Badge>
      <span className="sr-only">{conflict}</span>
    </span>
  ) : null;
}

/**
 * A plan's status. Review 3 R10: when the status and the plan's record disagree, the same note
 * the plan shows stands beside it (`conflict`), so no list reads the status at its word.
 */
export function PlanPill({
  status,
  conflict,
}: {
  status: string | null;
  conflict?: string | null;
}) {
  return status ? (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={PLAN_TONE[status] ?? 'neutral'}>{PLAN_STATUS[status] ?? status}</Badge>
      <StatusConflictFlag conflict={conflict} />
    </span>
  ) : (
    <span className="text-muted">No plan</span>
  );
}

export const OPP_STATUS: Record<string, string> = {
  NEW: 'New',
  UNDER_REVIEW: 'Under Review',
  ADDED_TO_PLAN: 'Added to Plan',
  ASSIGNED: 'Assigned',
  DISCUSSION_SCHEDULED: 'Discussion Scheduled',
  NEEDS_DOCUMENTS: 'Needs Documents',
  NOT_APPLICABLE: 'Not Applicable',
  DISMISSED: 'Dismissed',
  IMPLEMENTED: 'Implemented',
  CLOSED: 'Closed',
};
export function OppPill({ status }: { status: string }) {
  const tone =
    status === 'NEW'
      ? 'info'
      : status === 'IMPLEMENTED' || status === 'ADDED_TO_PLAN'
        ? 'success'
        : status === 'NEEDS_DOCUMENTS'
          ? 'warning'
          : status === 'NOT_APPLICABLE' || status === 'DISMISSED' || status === 'CLOSED'
            ? 'neutral'
            : 'info';
  return <Badge tone={tone}>{OPP_STATUS[status] ?? status}</Badge>;
}

export const CATEGORY_LABEL: Record<string, string> = STRATEGY_CATEGORY_LABELS;
export const PRIORITY_LABEL: Record<string, string> = {
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};
export function PriorityPill({ priority }: { priority: string }) {
  return (
    <Badge tone={priority === 'HIGH' ? 'danger' : priority === 'MEDIUM' ? 'warning' : 'info'}>
      {PRIORITY_LABEL[priority] ?? priority}
    </Badge>
  );
}
export const GOALS: Record<string, string> = {
  REDUCE_TAXABLE_INCOME: 'Reduce taxable income',
  INCREASE_RETIREMENT_SAVINGS: 'Increase retirement savings',
  PURCHASE_HOME: 'Purchase a home',
  START_BUSINESS: 'Start a business',
  BUY_EQUIPMENT_VEHICLE: 'Buy equipment or vehicle',
  MINIMIZE_SELF_EMPLOYMENT_TAX: 'Minimize self-employment tax',
  PLAN_EDUCATION_EXPENSES: 'Plan for education expenses',
  BUILD_LONG_TERM_WEALTH: 'Build long-term wealth',
  PREPARE_LIFE_CHANGES: 'Prepare for major life changes',
  OTHER: 'Other (specify)',
};
export const FILING: Record<string, string> = {
  SINGLE: 'Single',
  MARRIED_FILING_JOINTLY: 'Married Filing Jointly',
  MARRIED_FILING_SEPARATELY: 'Married Filing Separately',
  HEAD_OF_HOUSEHOLD: 'Head of Household',
  QUALIFYING_SURVIVING_SPOUSE: 'Qualifying Surviving Spouse',
};

export const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined
    ? '—'
    : `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
export const moneyExact = (cents: number | null | undefined) =>
  cents === null || cents === undefined
    ? '—'
    : `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const dayText = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
/**
 * Review 3 R03 (the lead's live check, Dec 25): every moment in Tax Planning is shown in the firm's
 * time zone with the zone named, like the header ("Dec 24, 2026, 12:36 PM CST"), never in the
 * zone of the device that opened it. Stored times stay UTC.
 */
export function useWhen(): (iso: string) => string {
  const zone = useFirmZone();
  return (iso) => zonedWhen(iso, zone);
}
export const dollars = (v: string) => Math.round(Number(v.replace(/[$,\s]/g, '')) * 100);
export const toDollars = (c: number | null | undefined) =>
  c === null || c === undefined ? '' : (c / 100).toFixed(0);

export const TP_ERRORS: Record<string, string> = {
  DUPLICATE_PLAN: 'This client already has a plan with that name for that year.',
  DUPLICATE_STRATEGY: 'That strategy is already in the plan.',
  DUPLICATE_OPPORTUNITY: 'This client already has an open opportunity for that strategy.',
  DUPLICATE_NAME: 'A strategy with this name already exists.',
  SAVE_CONFLICT: 'Someone saved this after you opened it. Reload and try again.',
  OVERRIDE_NOT_ALLOWED: 'You may not override an estimate.',
  FINANCIAL_INPUTS_RESTRICTED: 'The financial figures are restricted for your role.',
  INVALID_STATUS: 'That does not fit the current status.',
  PLAN_NOT_READY: 'The plan is not ready yet. Check what is missing.',
  PLAN_ARCHIVED: 'Restore the plan before changing it.',
  DOCUMENT_NOT_ALLOWED: 'That document does not belong to this client.',
  CALCULATION_UNAVAILABLE: 'The estimate could not be calculated now.',
  FORBIDDEN: 'Your role cannot do this.',
  LAYOUT_TOO_LARGE:
    'The document is too large to save (at most 256 KB). Shorten the text or remove some text boxes.',
};

/**
 * C08, C09 (Review 2): an error as the plan screens show it. A plan that is not ready names each
 * missing item and where to fix it (the API's details), never only "not ready".
 */
export function planError(e: unknown): string {
  if (e instanceof ApiRequestError && e.code === 'PLAN_NOT_READY' && e.details?.length)
    return `Not ready yet. ${e.details.map((d) => d.message).join(' ')}`;
  return errorMessage(e, TP_ERRORS);
}

const TASK_FIELDS: Record<string, string> = {
  title: 'Task',
  assignedUserId: 'Owner',
  dueOn: 'Due date',
};

/**
 * A refused Add Implementation Task. The dialog highlights no field, so a VALIDATION_FAILED names
 * each field with the API's own message instead of "Check the highlighted fields."
 */
export function taskError(e: unknown): string {
  if (!(e instanceof ApiRequestError) || e.code !== 'VALIDATION_FAILED') return planError(e);
  const lines = e.details?.length
    ? e.details.map(({ path, message }) =>
        TASK_FIELDS[path] ? `${TASK_FIELDS[path]}: ${message}` : message,
      )
    : [e.message];
  return lines.map((line) => (/[.!?]$/.test(line) ? line : `${line}.`)).join(' ');
}

/** The note for the client is at most this long, wherever it is written. */
export const CLIENT_NOTE_MAX = 2000;

/** C06 (Review 2): where a figure came from, kept with each one. */
export const FIGURE_SOURCES = [
  'Tax return',
  'Client estimate',
  'Bank or brokerage statement',
  'Payroll records',
  'Bookkeeping records',
  'Manual entry',
] as const;

/** C06 (Review 2): an additional figure's key, from the name the firm gives it. */
export const customKey = (name: string): string | null => {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 52);
  return slug ? `custom_${slug}` : null;
};

/** C24 (Review 2): the entity presets; a custom entity can still be typed. */
export const ENTITY_PRESETS = TAX_PLAN_ENTITY_PRESETS;

/**
 * C02 (Review 2): New Appointment with the firm's Tax Planning service chosen, and the client when
 * known. `from` brings Back (and Cancel) to the Tax Planning page it was opened from.
 */
export const scheduleHref = (
  serviceId: string | null | undefined,
  from: string,
  clientId?: string,
  /** C12: the plan the appointment is a client discussion of. */
  taxPlanId?: string,
): string => {
  const q = new URLSearchParams();
  if (clientId) q.set('clientId', clientId);
  if (serviceId) q.set('serviceId', serviceId);
  if (taxPlanId) q.set('taxPlanId', taxPlanId);
  q.set('from', from);
  return `/calendar/new?${q.toString()}`;
};

export const gold =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-gold px-5 text-sm font-semibold text-on-action hover:opacity-90 disabled:opacity-50';
export const primary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-5 text-sm font-semibold text-on-action hover:opacity-90 disabled:opacity-50';
export const outlined =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-action bg-surface px-4 text-sm font-medium text-action hover:bg-accent-soft disabled:opacity-50';
export const subtle =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-canvas disabled:opacity-50';
export const quiet = 'rounded-lg bg-canvas p-4 text-center text-sm text-muted';
export const card = 'min-w-0 rounded-xl bg-surface p-4 shadow-md';
export const linkBtn =
  'inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-link';
