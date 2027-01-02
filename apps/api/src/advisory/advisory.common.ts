import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma, TxClient } from '@firmivra/db';
import {
  ADVISORY_DISCLAIMER,
  isGridFirmRole,
  roleCan,
  type AdvisoryErrorCode,
  type AdvisoryGoalStatus,
  type AdvisoryPersonClient,
  type PermissionCapability,
} from '@firmivra/types';
import type { TenantContext } from '../common/request-context.js';

export const DISCLAIMER = ADVISORY_DISCLAIMER;

const refusal = (code: AdvisoryErrorCode | 'CLIENT_ARCHIVED', message: string, details?: unknown) =>
  new ConflictException({ code, message, ...(details === undefined ? {} : { details }) });

export const advErrors = {
  alreadyAdvisoryClient: () =>
    refusal('ALREADY_ADVISORY_CLIENT', 'This client is in the advisory program already'),
  duplicateService: () => refusal('DUPLICATE_SERVICE', 'This service is on the client already'),
  saveConflict: () =>
    refusal('SAVE_CONFLICT', 'Someone saved this after you opened it. Reload and try again.'),
  invalidStatus: (message: string) => refusal('INVALID_STATUS', message),
  planNotReady: (missing: string[]) =>
    refusal(
      'PLAN_NOT_READY',
      'The plan is not ready yet',
      missing.map((m) => ({ path: 'plan', message: m })),
    ),
  planArchived: () => refusal('PLAN_ARCHIVED', 'Restore the plan before changing it'),
  planLocked: () =>
    refusal(
      'PLAN_LOCKED',
      'This plan is finalized. Modify Plan starts a new draft revision; its versions stay as they were',
    ),
  inconsistent: () =>
    refusal('INCONSISTENT_FIGURES', 'Net profit must equal revenue minus expenses'),
  notThisClient: (what: string) =>
    refusal('NOT_THIS_CLIENT', `This ${what} belongs to another advisory client`),
  notClientFacing: () =>
    refusal('RESOURCE_NOT_CLIENT_FACING', 'This resource is for staff and cannot be sent'),
  /** A-X10: a built-in resource is edited, never archived. */
  resourceBuiltIn: () =>
    refusal('RESOURCE_BUILT_IN', 'A built-in resource can be edited but not archived'),
  /** A-X10. */
  resourceArchived: () => refusal('RESOURCE_ARCHIVED', 'This resource is archived'),
  /** A-X10: a file belongs to one resource. */
  fileInUse: () => refusal('FILE_IN_USE', 'This file is on another resource. Upload it again.'),
  /** A-X10: the resource's file is still being checked, or failed the check. */
  fileNotReady: (message: string) => refusal('FILE_NOT_READY', message),
  clientArchived: () => refusal('CLIENT_ARCHIVED', 'Restore the advisory client first'),
  /** B10, B28: the client has no active portal login (the words say what it stops). */
  noPortalLogin: (message: string) => refusal('NO_PORTAL_LOGIN', message),
  /** B10 (the lead's decision B): a client with a portal login approves before finalization. */
  clientApprovalRequired: () =>
    refusal(
      'CLIENT_APPROVAL_REQUIRED',
      'The client approves this plan first. Send it for approval; their approval finalizes it.',
    ),
  /** B28: the resource is not offered in that format. */
  formatNotAvailable: (message: string) => refusal('FORMAT_NOT_AVAILABLE', message),
  overrideNotAllowed: () =>
    new ForbiddenException({
      code: 'OVERRIDE_NOT_ALLOWED',
      message: 'You may not override figures that came from a source',
    }),
  financialsRestricted: () =>
    new ForbiddenException({
      code: 'FINANCIALS_RESTRICTED',
      message: 'You may not see or enter financial figures',
    }),
  forbidden: () =>
    new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have access to this action' }),
  invalid: (path: string, message: string) =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'The request is not valid',
      details: [{ path, message }],
    }),
};

/** Locked for edits: finalized, sent, or with the client (B9, B10, BA-13). */
export const LOCKED_PLAN: readonly string[] = [
  'FINALIZED',
  'SENT',
  'AWAITING_CLIENT_APPROVAL',
  'CHANGES_REQUESTED',
];

// ---------- What the caller may do ----------

export interface Perms {
  admin: boolean;
  createPlans: boolean;
  editPlans: boolean;
  manageGoals: boolean;
  manageRecs: boolean;
  viewFinancials: boolean;
  override: boolean;
  manageServices: boolean;
  send: boolean;
  advisoryAdmin: boolean;
}

const NONE: Perms = {
  admin: false,
  createPlans: false,
  editPlans: false,
  manageGoals: false,
  manageRecs: false,
  viewFinancials: false,
  override: false,
  manageServices: false,
  send: false,
  advisoryAdmin: false,
};

/**
 * Owner, Admin and Staff (on their assigned clients) do the day-to-day work; Owner and Admin also
 * override figures and run the settings. The other roles follow the grid's BUSINESS_ADVISORY row:
 * Create (plans, services), Edit (change plans, goals, recommendations, see the figures), Approve
 * (override, send) and Manage (everything, including the settings).
 */
export function permsOf(tenant: TenantContext | undefined): Perms {
  if (tenant?.kind !== 'staff') return NONE;
  const role = tenant.role;
  const admin = role === 'OWNER' || role === 'ADMIN';
  const staff = role === 'STAFF';
  const grid = (cap: PermissionCapability) =>
    isGridFirmRole(role) && roleCan(role, 'BUSINESS_ADVISORY', cap);
  const manage = grid('MANAGE');
  const approve = grid('APPROVE') || manage;
  const create = admin || staff || grid('CREATE') || manage;
  const edit = admin || staff || grid('EDIT') || manage;
  return {
    admin,
    createPlans: create,
    editPlans: edit,
    manageGoals: create || edit,
    manageRecs: edit,
    viewFinancials: edit || approve || grid('EXPORT'),
    override: admin || approve,
    manageServices: create,
    send: admin || staff || approve,
    advisoryAdmin: admin || manage,
  };
}

// ---------- Shapes ----------

export const clientRef = (c: {
  id: string;
  displayName: string;
  accountType: AdvisoryPersonClient['accountType'];
  email: string | null;
  phone: string | null;
}): AdvisoryPersonClient => ({
  id: c.id,
  name: c.displayName,
  accountType: c.accountType,
  email: c.email,
  phone: c.phone,
});

export const clientRefSelect = {
  id: true,
  displayName: true,
  accountType: true,
  email: true,
  phone: true,
  assignedUserId: true,
} satisfies Prisma.ClientSelect;

export const iso = (d: Date | null) => d?.toISOString() ?? null;

/** The firm's calendar day. */
export const todayIn = (timezone: string, now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

/** The statuses of a goal or milestone that are still open (an open one past its target date is overdue). */
export const OPEN_GOAL_STATUSES = [
  'NOT_STARTED',
  'PLANNING',
  'IN_PROGRESS',
  'ON_TRACK',
  'AT_RISK',
] as const;

/** A goal's status as shown: an open one past its target date is OVERDUE. */
export function effectiveGoalStatus(
  status: AdvisoryGoalStatus,
  targetDate: Date | null,
  today: string,
): AdvisoryGoalStatus {
  if (
    targetDate &&
    (OPEN_GOAL_STATUSES as readonly string[]).includes(status) &&
    targetDate.toISOString().slice(0, 10) < today
  )
    return 'OVERDUE';
  return status;
}

/** The goal or milestone fields the database ties together: a status and its progress. */
export function settleProgress(
  current: { status: AdvisoryGoalStatus; progressPercent: number; completedAt: Date | null },
  change: { status?: AdvisoryGoalStatus; progressPercent?: number },
  now = new Date(),
): { status: AdvisoryGoalStatus; progressPercent: number; completedAt: Date | null } {
  const status = change.status ?? current.status;
  let progress = change.progressPercent ?? current.progressPercent;
  if (status === 'COMPLETED') {
    if (change.progressPercent !== undefined && change.progressPercent < 100)
      throw advErrors.invalid('progressPercent', 'A completed item is at 100%');
    progress = 100;
  } else if (current.status === 'COMPLETED' && change.status === undefined) {
    if (change.progressPercent !== undefined && change.progressPercent < 100)
      throw advErrors.invalid('progressPercent', 'Change the status of a completed item first');
  }
  if (status === 'NOT_STARTED') {
    if (change.progressPercent !== undefined && change.progressPercent > 0)
      throw advErrors.invalid('progressPercent', 'An item not started is at 0%');
    progress = 0;
  }
  return {
    status,
    progressPercent: progress,
    completedAt: status === 'COMPLETED' ? (current.completedAt ?? now) : null,
  };
}

/**
 * Business Advisory Review 3 BA-03: a goal's progress rolled up from its milestones, the average
 * of their progress (a completed milestone counts 100%, a canceled one not at all). One of two
 * milestones complete is 50%. Null when nothing changes: the goal has no milestones that count, or
 * it is completed or canceled (a person decided that). A goal not started that now has progress
 * is In Progress; the rollup never completes a goal by itself.
 */
export function rollupGoalProgress(
  goal: { status: AdvisoryGoalStatus; progressPercent: number },
  milestones: { status: AdvisoryGoalStatus; progressPercent: number }[],
): { status: AdvisoryGoalStatus; progressPercent: number } | null {
  if (goal.status === 'COMPLETED' || goal.status === 'CANCELLED') return null;
  const counted = milestones.filter((m) => m.status !== 'CANCELLED');
  if (!counted.length) return null;
  const total = counted.reduce(
    (n, m) => n + (m.status === 'COMPLETED' ? 100 : m.progressPercent),
    0,
  );
  const progressPercent = Math.round(total / counted.length);
  const status = goal.status === 'NOT_STARTED' && progressPercent > 0 ? 'IN_PROGRESS' : goal.status;
  if (progressPercent === goal.progressPercent && status === goal.status) return null;
  // A goal still marked Not Started holds at 0% (the column's rule) until a milestone moves.
  return { status, progressPercent: status === 'NOT_STARTED' ? 0 : progressPercent };
}

/** A grouping word (an area, a category) as the columns keep it: lower case with underscores. */
export function slug(value: string | null | undefined, path: string): string | null | undefined {
  if (value === undefined || value === null) return value;
  const s = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!/^[a-z][a-z0-9_]{0,59}$/.test(s))
    throw advErrors.invalid(path, 'Use letters, numbers and underscores, starting with a letter');
  return s;
}

/** Money as "$1,234". */
export const money = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(cents / 100);

/** Merges a sent document into the stored one at its top-level keys; a key sent as null is removed. */
export function mergeDocument(
  stored: unknown,
  sent: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(stored as Record<string, unknown> | null) };
  for (const [key, value] of Object.entries(sent ?? {})) {
    if (value === null || value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

/**
 * When the client approved each version of these plans, by plan and version number. A revision
 * clears the plan's own approval and a delivered version is never changed, so the audit rows of the
 * approvals are the lasting record: an approved version stays approved.
 */
export async function planApprovals(
  tx: TxClient,
  businessId: string,
  planIds: readonly string[],
): Promise<Map<string, Map<number, Date>>> {
  const out = new Map<string, Map<number, Date>>();
  if (planIds.length === 0) return out;
  const rows = await tx.auditLog.findMany({
    where: {
      businessId,
      entityType: 'advisory_plan',
      entityId: { in: [...planIds] },
      action: 'advisory_plan.client_approved',
    },
    orderBy: { createdAt: 'asc' },
    select: { entityId: true, metadata: true, createdAt: true },
  });
  for (const r of rows) {
    const version = (r.metadata as { version?: unknown } | null)?.version;
    if (!r.entityId || typeof version !== 'number') continue;
    const plan = out.get(r.entityId) ?? new Map<number, Date>();
    out.set(r.entityId, plan.set(version, r.createdAt));
  }
  return out;
}

/** The newest version the client approved, or null. */
export const newestApproved = (approvals: ReadonlyMap<number, Date> | undefined): number | null =>
  approvals?.size ? Math.max(...approvals.keys()) : null;
