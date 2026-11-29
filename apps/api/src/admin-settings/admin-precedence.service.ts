import { Injectable } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import {
  SETTING_CATALOG,
  type AdminSettingPrecedenceItem,
  type AdminSettingRestriction,
  type AdminSettingPrecedenceList,
  type LiftAdminSettingRestrictionRequest,
  type SetAdminSettingRestrictionRequest,
} from '@firmivra/types';
import { writeAdminEvent } from '../admin-audit/admin-audit.common.js';
import { AdminPrisma } from '../firm-applications/admin-prisma.js';
import { isUniqueViolation } from '../workspaces/common.js';
import { AdminSettingsService, rethrowCheck, saveConflict } from './admin-settings.service.js';

/**
 * SA-SYS-F8, the platform level of the settings precedence (`platform_setting_restrictions`).
 * Super Admin forces one value of a catalog setting on every firm and user, with a reason, and
 * lifts it again. Each save names the version it started from. The list is the catalog with
 * each setting's restriction and how many firms set or lock it (SA-SYS-F2, SA-SYS-A1). Every
 * change writes a HIGH audit row: it reaches every firm at once.
 */
@Injectable()
export class AdminPrecedenceService {
  constructor(
    private readonly admin: AdminPrisma,
    private readonly settings: AdminSettingsService,
  ) {}

  list(): Promise<AdminSettingPrecedenceList> {
    return this.admin.transaction(async (tx) => ({ items: await this.items(tx) }));
  }

  private async items(tx: TxClient): Promise<AdminSettingPrecedenceItem[]> {
    const [restrictions, policies] = await Promise.all([
      tx.platformSettingRestriction.findMany(),
      tx.firmSettingPolicy.groupBy({ by: ['settingKey', 'locked'], _count: { _all: true } }),
    ]);
    const names = await this.settings.names(restrictions.map((r) => r.updatedByUserId));
    return SETTING_CATALOG.map((e) => {
      const r = restrictions.find((x) => x.settingKey === e.key);
      const rows = policies.filter((p) => p.settingKey === e.key);
      return {
        key: e.key,
        label: e.label,
        description: e.description,
        platformRestriction: e.platformRestriction,
        firmLock: e.firmLock,
        userChoice: e.userChoice,
        defaultLabel: e.defaultLabel,
        firmValueAt: e.firmValueAt,
        userValueAt: e.userValueAt,
        modules: [...e.modules],
        takesEffect: e.takesEffect,
        rollbackOwner: e.rollbackOwner,
        restriction: r
          ? {
              value: r.value as AdminSettingRestriction['value'],
              reason: r.reason,
              version: r.version,
              updatedAt: r.updatedAt.toISOString(),
              updatedBy: r.updatedByUserId ? (names.get(r.updatedByUserId) ?? null) : null,
            }
          : null,
        firmPolicies: {
          total: rows.reduce((n, p) => n + p._count._all, 0),
          locked: rows.filter((p) => p.locked).reduce((n, p) => n + p._count._all, 0),
        },
      };
    });
  }

  private async one(tx: TxClient, key: string): Promise<AdminSettingPrecedenceItem> {
    return (await this.items(tx)).find((i) => i.key === key)!;
  }

  async setRestriction(
    body: SetAdminSettingRestrictionRequest,
  ): Promise<AdminSettingPrecedenceItem> {
    const adminUserId = this.admin.adminUserId;
    const label = SETTING_CATALOG.find((e) => e.key === body.key)!.label;
    try {
      return await this.admin.transaction(async (tx) => {
        const row = await tx.platformSettingRestriction.findUnique({
          where: { settingKey: body.key },
          select: { version: true },
        });
        if ((row?.version ?? null) !== body.version) throw saveConflict();
        if (body.version === null) {
          await tx.platformSettingRestriction.create({
            data: { settingKey: body.key, value: body.value as object, reason: body.reason },
          });
        } else {
          const { count } = await tx.platformSettingRestriction.updateMany({
            where: { settingKey: body.key, version: body.version },
            data: { value: body.value as object, reason: body.reason },
          });
          if (count !== 1) throw saveConflict();
        }
        await writeAdminEvent(tx, adminUserId, {
          action: 'system_settings.restriction_set',
          entityType: 'platform_setting_restriction',
          entityId: body.key,
          category: 'SYSTEM',
          severity: 'HIGH',
          targetLabel: `Settings precedence: ${label}`,
          metadata: { fromVersion: body.version, reasonLength: body.reason.length },
        });
        return this.one(tx, body.key);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw saveConflict();
      rethrowCheck(e);
    }
  }

  async liftRestriction(
    body: LiftAdminSettingRestrictionRequest,
  ): Promise<AdminSettingPrecedenceItem> {
    const adminUserId = this.admin.adminUserId;
    const label = SETTING_CATALOG.find((e) => e.key === body.key)!.label;
    return this.admin.transaction(async (tx) => {
      const { count } = await tx.platformSettingRestriction.deleteMany({
        where: { settingKey: body.key, version: body.version },
      });
      if (count !== 1) throw saveConflict();
      await writeAdminEvent(tx, adminUserId, {
        action: 'system_settings.restriction_lifted',
        entityType: 'platform_setting_restriction',
        entityId: body.key,
        category: 'SYSTEM',
        severity: 'HIGH',
        targetLabel: `Settings precedence: ${label}`,
        metadata: { fromVersion: body.version, reasonLength: body.reason.length },
      });
      return this.one(tx, body.key);
    });
  }
}
