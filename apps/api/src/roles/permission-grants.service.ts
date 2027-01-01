import { Inject, Injectable } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type MembershipRole,
  type PermissionCapability,
  type PermissionModule,
} from '@firmivra/types';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';

/** How long one API task trusts a firm's saved grid before reading it again. */
const TTL_MS = 10_000;

/** "MODULE:CAPABILITY" to granted, for the cells the firm (or Staff Management) changed. */
type Cells = Map<string, boolean>;
type CellRow = { module: string; capability: string; granted: boolean };

interface Entry {
  at: number;
  changed: Cells;
}

/**
 * What a role may do in a firm: the default grid (code) with the firm's own changes on top
 * (`role_permissions`). The guard asks here for the five newer roles. A change is seen at once by
 * the task that saved it and within a few seconds by the others.
 *
 * Services & Pricing live check (Dec 16): the guard asks on every request of a member who is not
 * the Owner, and a page sends about ten at once. Those that find no fresh copy share one read (one
 * database transaction) instead of each opening its own: ten more transactions at once can leave
 * one of the page's requests without a connection in time (503 SERVICE_BUSY) on a busy database.
 */
@Injectable()
export class PermissionGrantsService {
  private readonly cache = new Map<string, Entry>();
  /** The reads under way, by cache key: a request that finds one waits for it. */
  private readonly loading = new Map<string, Promise<Cells>>();

  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /**
   * The cells under `key`: the fresh copy, the read under way, or a new read. A read that fails
   * is not kept (the next request reads again); one that a change made out of date while it ran
   * (`forget`) answers the requests that waited for it but is not kept either.
   */
  private cells(key: string, read: () => Promise<CellRow[]>): Promise<Cells> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.changed);
    const waiting = this.loading.get(key);
    if (waiting) return waiting;
    const load: Promise<Cells> = read()
      .then((rows) => {
        const changed: Cells = new Map(rows.map((r) => [`${r.module}:${r.capability}`, r.granted]));
        if (this.loading.get(key) === load) this.cache.set(key, { at: Date.now(), changed });
        return changed;
      })
      .finally(() => {
        if (this.loading.get(key) === load) this.loading.delete(key);
      });
    this.loading.set(key, load);
    return load;
  }

  /** Drops the kept copies, and the reads under way, whose key `match` accepts. */
  private forget(match: (key: string) => boolean): void {
    for (const key of [...this.cache.keys()]) if (match(key)) this.cache.delete(key);
    for (const key of [...this.loading.keys()]) if (match(key)) this.loading.delete(key);
  }

  invalidate(businessId: string, role?: MembershipRole): void {
    this.forget((key) => key.startsWith(`${businessId}:`) && (!role || key.endsWith(`:${role}`)));
  }

  changes(businessId: string, role: MembershipRole): Promise<Cells> {
    return this.cells(`${businessId}:${role}`, () =>
      this.database.withScope({ kind: 'business', businessId }, (tx) =>
        tx.rolePermission.findMany({
          where: { businessId, role },
          select: { module: true, capability: true, granted: true },
        }),
      ),
    );
  }

  /** Forgets a custom role's grid (after it was edited), or all of the firm's. */
  invalidateCustom(businessId: string, customRoleId?: string): void {
    this.forget((key) => key.startsWith(`${businessId}:custom:${customRoleId ?? ''}`));
  }

  /**
   * A custom role's cell (`custom_role_permissions`, its whole grid), which stands in for the
   * role's grid for the members who have it. Undefined only for a cell the grid lacks.
   */
  async customCell(
    businessId: string,
    customRoleId: string,
    module: PermissionModule,
    capability: PermissionCapability,
  ): Promise<boolean | undefined> {
    const changed = await this.cells(`${businessId}:custom:${customRoleId}`, () =>
      this.database.withScope({ kind: 'business', businessId }, (tx) =>
        tx.customRolePermission.findMany({
          where: { businessId, customRoleId },
          select: { module: true, capability: true, granted: true },
        }),
      ),
    );
    return changed.get(`${module}:${capability}`);
  }

  /** Forgets the members' own changes of one firm (after Staff Management saved one). */
  invalidateMember(businessId: string): void {
    this.forget((key) => key.startsWith(`${businessId}:user:`));
  }

  /**
   * The member's own change to one cell (`member_permissions`, Staff Management), or undefined
   * when they have none and their role's grid decides.
   */
  async memberCell(
    businessId: string,
    userId: string,
    module: PermissionModule,
    capability: PermissionCapability,
  ): Promise<boolean | undefined> {
    const changed = await this.cells(`${businessId}:user:${userId}`, () =>
      this.database.withScope({ kind: 'business', businessId }, (tx) =>
        tx.memberPermission.findMany({
          where: { businessId, member: { userId } },
          select: { module: true, capability: true, granted: true },
        }),
      ),
    );
    return changed.get(`${module}:${capability}`);
  }

  /**
   * What the signed-in member's role may do here, for the checks a service makes itself: their
   * custom role's grid when they have one, else the role's. A client gets nothing.
   */
  async canTenant(
    tenant: TenantContext,
    module: PermissionModule,
    capability: PermissionCapability,
  ): Promise<boolean> {
    if (tenant.kind !== 'staff') return false;
    if (tenant.customRoleId) {
      const cell = await this.customCell(
        tenant.businessId,
        tenant.customRoleId,
        module,
        capability,
      );
      if (cell !== undefined) return cell;
    }
    return this.can(tenant.businessId, tenant.role, module, capability);
  }

  async can(
    businessId: string,
    role: MembershipRole,
    module: PermissionModule,
    capability: PermissionCapability,
  ): Promise<boolean> {
    const changed = await this.changes(businessId, role);
    const own = changed.get(`${module}:${capability}`);
    if (own !== undefined) return own;
    return DEFAULT_ROLE_PERMISSIONS[role][module]?.includes(capability) ?? false;
  }
}
