import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import {
  SETTING_CATALOG,
  type FirmSettingPolicy,
  type FirmSettingPolicyItem,
  type FirmSettingPolicyList,
  type ResetFirmSettingPolicyRequest,
  type SetFirmSettingPolicyRequest,
} from '@firmivra/types';
import { auditChanges } from '../audit/audit-changes.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { isUniqueViolation } from '../workspaces/common.js';
import { settingLocked } from './setting-precedence.js';

type Json = FirmSettingPolicy['value'];
type Restriction = { settingKey: string; value: unknown; reason: string };

const saveConflict = () =>
  new ConflictException({
    code: 'SAVE_CONFLICT',
    message: 'Someone saved this setting after you opened it. Reload and apply your change again.',
  });

/**
 * SA-SYS-F8, the firm level of the settings precedence (`firm_setting_policies`). The firm's
 * Owner or Admin sets its own value for a lockable catalog setting and may lock it so its users
 * can't change it; Reset removes the row, so the firm inherits again. While a platform
 * restriction is in place the firm can't set or lock that setting (409 SETTING_LOCKED). The
 * restrictions are platform data, read in platform scope; the firm's rows in its own scope,
 * with the acting user so the database stamps who saved.
 */
@Injectable()
export class SettingPoliciesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  private restrictions(): Promise<Restriction[]> {
    return this.database.forPlatform().platformSettingRestriction.findMany({
      select: { settingKey: true, value: true, reason: true },
    });
  }

  private inFirm<T>(businessId: string, actorUserId: string, fn: (tx: TxClient) => Promise<T>) {
    return this.database.withScope({ kind: 'business', businessId, actorUserId }, fn);
  }

  async list(businessId: string, actorUserId: string): Promise<FirmSettingPolicyList> {
    const restrictions = await this.restrictions();
    return this.inFirm(businessId, actorUserId, async (tx) => ({
      items: await this.items(tx, businessId, restrictions),
    }));
  }

  private async items(
    tx: TxClient,
    businessId: string,
    restrictions: Restriction[],
  ): Promise<FirmSettingPolicyItem[]> {
    const rows = await tx.firmSettingPolicy.findMany({ where: { businessId } });
    const people = await tx.membership.findMany({
      where: {
        businessId,
        userId: { in: rows.map((r) => r.updatedByUserId).filter((x): x is string => !!x) },
      },
      select: { userId: true, user: { select: { name: true } } },
    });
    const names = new Map(people.map((p) => [p.userId, p.user.name]));
    return SETTING_CATALOG.map((e) => {
      const r = e.platformRestriction
        ? restrictions.find((x) => x.settingKey === e.key)
        : undefined;
      const row = rows.find((x) => x.settingKey === e.key);
      return {
        key: e.key,
        label: e.label,
        description: e.description,
        platformRestriction: e.platformRestriction,
        firmLock: e.firmLock,
        userChoice: e.userChoice,
        defaultLabel: e.defaultLabel,
        modules: [...e.modules],
        takesEffect: e.takesEffect,
        rollbackOwner: e.rollbackOwner,
        restriction: r ? { value: r.value as Json, reason: r.reason } : null,
        policy:
          row && e.firmLock
            ? {
                value: row.value as Json,
                locked: row.locked,
                version: row.version,
                updatedAt: row.updatedAt.toISOString(),
                updatedBy: row.updatedByUserId ? (names.get(row.updatedByUserId) ?? null) : null,
              }
            : null,
      };
    });
  }

  private async one(tx: TxClient, businessId: string, key: string, restrictions: Restriction[]) {
    return (await this.items(tx, businessId, restrictions)).find((i) => i.key === key)!;
  }

  async set(
    businessId: string,
    actorUserId: string,
    body: SetFirmSettingPolicyRequest,
  ): Promise<FirmSettingPolicyItem> {
    const restrictions = await this.restrictions();
    const forced = restrictions.find((r) => r.settingKey === body.key);
    if (forced && SETTING_CATALOG.find((e) => e.key === body.key)?.platformRestriction)
      throw settingLocked(forced.reason);
    try {
      return await this.inFirm(businessId, actorUserId, async (tx) => {
        const row = await tx.firmSettingPolicy.findUnique({
          where: { businessId_settingKey: { businessId, settingKey: body.key } },
          select: { version: true, value: true, locked: true },
        });
        if ((row?.version ?? null) !== body.version) throw saveConflict();
        if (body.version === null) {
          await tx.firmSettingPolicy.create({
            data: {
              businessId,
              settingKey: body.key,
              value: body.value,
              locked: body.locked,
            },
          });
        } else {
          const { count } = await tx.firmSettingPolicy.updateMany({
            where: { businessId, settingKey: body.key, version: body.version },
            data: { value: body.value, locked: body.locked },
          });
          if (count !== 1) throw saveConflict();
        }
        await this.audit.logIn(
          tx,
          'settings.policy_set',
          { type: 'firm_setting_policy', id: body.key },
          {
            key: body.key,
            locked: body.locked,
            fromVersion: body.version,
            // The old and new value: catalog settings hold one switch, zone, format or number.
            ...auditChanges(row ?? { value: null, locked: false }, body, {
              fields: ['value', 'locked'],
            }),
          },
          { businessId },
        );
        return this.one(tx, businessId, body.key, restrictions);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw saveConflict();
      throw e;
    }
  }

  async reset(
    businessId: string,
    actorUserId: string,
    body: ResetFirmSettingPolicyRequest,
  ): Promise<FirmSettingPolicyItem> {
    const restrictions = await this.restrictions();
    return this.inFirm(businessId, actorUserId, async (tx) => {
      const row = await tx.firmSettingPolicy.findUnique({
        where: { businessId_settingKey: { businessId, settingKey: body.key } },
        select: { value: true, locked: true },
      });
      const { count } = await tx.firmSettingPolicy.deleteMany({
        where: { businessId, settingKey: body.key, version: body.version },
      });
      if (count !== 1) throw saveConflict();
      await this.audit.logIn(
        tx,
        'settings.policy_reset',
        { type: 'firm_setting_policy', id: body.key },
        {
          key: body.key,
          fromVersion: body.version,
          ...auditChanges(
            row ?? {},
            { value: null, locked: false },
            { fields: ['value', 'locked'] },
          ),
        },
        { businessId },
      );
      return this.one(tx, businessId, body.key, restrictions);
    });
  }
}
