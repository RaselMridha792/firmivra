import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { PermissionGrantsService } from '../roles/permission-grants.service.js';
import {
  isGridFirmRole,
  roleCan,
  type AutomationCheck,
  type AutomationErrorCode,
  type PermissionCapability,
  type PermissionModule,
} from '@firmivra/types';
import type { TenantContext } from '../common/request-context.js';

const refusal = (code: AutomationErrorCode, message: string, details?: unknown) =>
  new ConflictException({ code, message, ...(details === undefined ? {} : { details }) });

export const autoErrors = {
  duplicateName: () => refusal('DUPLICATE_NAME', 'A live rule has this name'),
  saveConflict: () =>
    refusal('SAVE_CONFLICT', 'Someone saved this after you opened it. Reload and try again.'),
  notReady: (checks: AutomationCheck[]) =>
    refusal(
      'NOT_READY',
      'The rule cannot be active yet',
      checks.map((c) => ({ path: c.path ?? 'rule', message: c.message })),
    ),
  ruleArchived: () => refusal('RULE_ARCHIVED', 'Restore the rule before changing it'),
  invalidStatus: (message: string) => refusal('INVALID_STATUS', message),
  rerunNotAllowed: (message: string) => refusal('RERUN_NOT_ALLOWED', message),
  firmPaused: () =>
    refusal(
      'AUTOMATIONS_PAUSED',
      "The firm's automations are paused, so nothing can be run again. An Owner or Admin resumes them in Automations.",
    ),
  tooManyRows: () =>
    refusal('TOO_MANY_ROWS', 'There are too many runs to export; narrow the filter'),
  templateUnavailable: (message: string) => refusal('TEMPLATE_UNAVAILABLE', message),
  notAMember: () => refusal('NOT_A_MEMBER', 'That person is not an active member of the firm'),
  manualConfirmationOff: () =>
    refusal(
      'MANUAL_CONFIRMATION_OFF',
      'Manual Event Confirmation is off. An Owner or Admin turns it on in Automation Settings.',
    ),
  alreadyConfirmed: () =>
    refusal(
      'ALREADY_CONFIRMED',
      'This occurrence is confirmed already; a confirmation never changes',
    ),
  forbidden: () =>
    new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have access to this action' }),
  invalid: (path: string, message: string) =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'The request is not valid',
      details: [{ path, message }],
    }),
};

export interface Perms {
  admin: boolean;
  /** Create, edit, test, retry, export settings: Create, Edit or Manage. */
  write: boolean;
  activate: boolean;
  export: boolean;
  /** Automation Admin: the settings and forcing a run. */
  manage: boolean;
}

/** One right as the role guard reads it: the member's own change, their custom role, their role. */
export async function memberCan(
  grants: PermissionGrantsService,
  tenant: Extract<TenantContext, { kind: 'staff' }>,
  userId: string,
  module: PermissionModule,
  capability: PermissionCapability,
): Promise<boolean> {
  return (
    (await grants.memberCell(tenant.businessId, userId, module, capability)) ??
    (await grants.canTenant(tenant, module, capability))
  );
}

/**
 * Owner and Admin may always; the other roles follow the AUTOMATIONS row as the role guard and the
 * screens resolve it (Automations Review 3 R33): the member's own change, then their custom role,
 * then their role's grid with the firm's changes. Everyone with the module reads. The legacy Staff
 * role reads only, unless it was given more.
 */
export async function permsOf(
  grants: PermissionGrantsService,
  tenant: TenantContext | undefined,
  userId: string,
): Promise<Perms> {
  const none = { admin: false, write: false, activate: false, export: false, manage: false };
  if (tenant?.kind !== 'staff') return none;
  const role = tenant.role;
  if (role === 'OWNER' || role === 'ADMIN')
    return { admin: true, write: true, activate: true, export: true, manage: true };
  const can = (cap: PermissionCapability) => memberCan(grants, tenant, userId, 'AUTOMATIONS', cap);
  const [manage, create, edit, approve, exporting] = await Promise.all([
    can('MANAGE'),
    can('CREATE'),
    can('EDIT'),
    can('APPROVE'),
    can('EXPORT'),
  ]);
  return {
    admin: false,
    write: create || edit || manage,
    activate: approve || manage,
    export: exporting || manage,
    manage,
  };
}

/**
 * Tasks A4 (Octavia's Tasks review of Oct 23): only the Owner and Admins manage task automations
 * (the TASKS category): create, edit, turn on or off, archive. Other roles with the module's grid
 * rights manage the other categories, and everyone works on the tasks they generate as usual.
 */
export function assertManagesCategory(perms: Perms, category: string): void {
  if (category === 'TASKS' && !perms.admin)
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'Only the Owner or an Admin manages task automations',
    });
}

/** May this person (by role) act in the module with the module's own permission? */
export function mayAct(role: string, module: string): boolean {
  if (role === 'OWNER' || role === 'ADMIN') return true;
  if (role === 'STAFF') return ['CLIENTS', 'TASKS', 'COMMUNICATIONS'].includes(module);
  if (!isGridFirmRole(role as never)) return false;
  return roleCan(role as never, module as PermissionModule, 'CREATE');
}

export const iso = (d: Date | null) => d?.toISOString() ?? null;

/** "HH:MM" of a stored time of day. */
export const hhmm = (d: Date | null) => (d ? d.toISOString().slice(11, 16) : null);
