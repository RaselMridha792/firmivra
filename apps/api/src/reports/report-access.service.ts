import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import { isGridFirmRole, roleCan } from '@firmivra/types';
import type { TenantContext } from '../common/request-context.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { recipientProblem } from './reports-schedules.service.js';
import { ReportsService } from './reports.service.js';

export type ReportTarget = { kind: 'SAVED'; id: string } | { kind: 'SYSTEM'; key: string };

/**
 * What a member may do with a report when no request of theirs is there to be guarded: the
 * scheduler job makes a report as the schedule's owner, and asks again about each recipient just
 * before a send (Reports Review 3 row 02). The same rules as the guards and the report's page.
 */
@Injectable()
export class ReportAccessService {
  constructor(
    private readonly grants: PermissionGrantsService,
    private readonly reports: ReportsService,
  ) {}

  /** The member as their own request would come in, or null: not ACTIVE, or no Reports view. */
  async tenantOf(tx: TxClient, businessId: string, userId: string): Promise<TenantContext | null> {
    const m = await tx.membership.findFirst({
      where: { businessId, userId, status: 'ACTIVE', joinedAt: { not: null } },
      select: { role: true, customRoleId: true },
    });
    if (!m) return null;
    const tenant: TenantContext = {
      businessId,
      role: m.role,
      kind: 'staff',
      ...(m.customRoleId ? { customRoleId: m.customRoleId } : {}),
    };
    return (await this.views(tenant, userId)) ? tenant : null;
  }

  /** As RolesGuard decides GET /business/reports for this member. */
  private async views(tenant: TenantContext & { kind: 'staff' }, userId: string) {
    if (tenant.role === 'OWNER') return true;
    const own = await this.grants.memberCell(tenant.businessId, userId, 'REPORTS', 'VIEW');
    if (own !== undefined) return own;
    if (isGridFirmRole(tenant.role)) return this.grants.canTenant(tenant, 'REPORTS', 'VIEW');
    // Admin and Staff come in by role; only a cell their role gives can be taken away.
    if (tenant.customRoleId) {
      const custom = await this.grants.customCell(
        tenant.businessId,
        tenant.customRoleId,
        'REPORTS',
        'VIEW',
      );
      if (custom !== undefined) return custom || !roleCan(tenant.role, 'REPORTS', 'VIEW');
    }
    if (tenant.role !== 'ADMIN') return true;
    const changed = await this.grants.changes(tenant.businessId, 'ADMIN');
    return changed.get('REPORTS:VIEW') !== false;
  }

  /** Why this member may not get this report now; null when they may. */
  async recipientRefusal(
    tx: TxClient,
    businessId: string,
    userId: string,
    target: ReportTarget,
  ): Promise<'recipient_not_active' | 'recipient_not_allowed' | null> {
    const member = await tx.membership.findFirst({
      where: { businessId, userId },
      select: { role: true, status: true },
    });
    if (!member || recipientProblem(member, false)) return 'recipient_not_active';
    const tenant = await this.tenantOf(tx, businessId, userId);
    if (!tenant) return 'recipient_not_allowed';
    try {
      const ctx = await this.reports.ctx(tx, businessId, tenant, userId);
      const { source } = await this.reports.resolve(ctx, target);
      return recipientProblem(member, source.restricted ?? false) ? 'recipient_not_allowed' : null;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException)
        return 'recipient_not_allowed';
      throw error;
    }
  }
}
