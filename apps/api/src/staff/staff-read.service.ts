import { toXlsx } from '../reports/report-formats.js';
import { namesOf } from './staff-names.js';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  FIRM_ROLE_LABELS,
  FIRM_SERVICES,
  ROLES_MANAGED_BY,
  type MembershipRole,
  type StaffDetail,
  type StaffFormOptions,
  type StaffListResponse,
  type StaffMfaState,
  type StaffPermissions,
  type StaffRef,
  staffAuthority,
  type StaffSummary,
  tierOf,
} from '@firmivra/types';
import type { z } from 'zod';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { CustomRolesService } from '../roles/custom-roles.service.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { ROLE_DESCRIPTIONS } from '../roles/roles-catalog.js';
import { notFound } from '../workspaces/common.js';
import type { StaffListQ } from './staff-input.js';
import { StaffMfaService } from './staff-mfa.service.js';
import { StaffPhotoService } from './staff-photo.service.js';
import { memberGrid, toPermissions } from './staff-permissions.service.js';
import { lastLoginsOf, originalOwnerOf } from './staff.common.js';

type Out<S extends z.ZodType> = z.output<S>;
/** What a transaction read, with each member's photo key (never returned). */
type Keyed<T> = { value: T; keys: Map<string, string | null> };

/** The work schedules the form offers; a firm's own text is allowed too. */
export const WORK_SCHEDULES = [
  'Full-time (Mon-Fri, 9-5)',
  'Part-time (mornings)',
  'Part-time (afternoons)',
  'Seasonal (tax season)',
  'Flexible',
];
const PRESETS = new Set(WORK_SCHEDULES.map((s) => s.toLowerCase()));

const STATUS: Record<string, Prisma.MembershipWhereInput | undefined> = {
  all: undefined,
  active: { status: 'ACTIVE' },
  inactive: { status: 'DEACTIVATED' },
  invited: { status: 'INVITED' },
  locked: { status: 'LOCKED' },
};

const memberSelect = {
  id: true,
  userId: true,
  jobTitle: true,
  user: { select: { name: true } },
} satisfies Prisma.MembershipSelect;
const ref = (m: Prisma.MembershipGetPayload<{ select: typeof memberSelect }>): StaffRef => ({
  id: m.id,
  userId: m.userId,
  name: m.user.name,
  jobTitle: m.jobTitle,
  avatarUrl: null,
});

/**
 * Two-factor sign-in in a list: the sign-in service knows it one login at a time, so a list only
 * says who is still invited. StaffMfaService has the real state (a member's page, Users & Roles).
 */
const mfaInList = (status: string): StaffMfaState | null =>
  status === 'INVITED' ? 'PENDING' : null;

const BOM = String.fromCharCode(0xfeff);

/** The Staff Management directory: list, summary, form options and one member's details. */
@Injectable()
export class StaffReadService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly grants: PermissionGrantsService,
    private readonly custom: CustomRolesService,
    private readonly photos: StaffPhotoService,
    private readonly mfa: StaffMfaService,
  ) {}

  /**
   * Owner and Admin read. Staff (a role whose routes the guard lets in by `@Roles`) reads only when
   * the firm's grid gives the role Staff Management view; the other roles went through the grid
   * already.
   */
  private async inFirm<T>(tenant: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    if (
      tenant.role === 'STAFF' &&
      !(await this.grants.canTenant(tenant, 'STAFF_MANAGEMENT', 'VIEW'))
    )
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have access to this action',
      });
    return this.database.withScope({ kind: 'business', businessId: tenant.businessId }, fn);
  }

  private async openInvites(tx: TxClient, businessId: string, ids: string[]) {
    if (!ids.length) return new Map<string, { sentAt: string; expiresAt: string }>();
    const rows = await tx.invite.findMany({
      where: {
        businessId,
        membershipId: { in: ids },
        acceptedAt: null,
        revokedAt: null,
      },
      select: { membershipId: true, emailedAt: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
    });
    // SM21: sent only when its email went out (invites.emailed_at).
    const out = new Map<string, { sentAt: string | null; expiresAt: string }>();
    for (const r of rows)
      if (r.membershipId && !out.has(r.membershipId))
        out.set(r.membershipId, {
          sentAt: r.emailedAt?.toISOString() ?? null,
          expiresAt: r.expiresAt.toISOString(),
        });
    return out;
  }

  /**
   * `searchRoles`: roles whose name matched the search (Users & Roles searches by role too, custom
   * roles included); `customRoleId`: Users & Roles' filter by one custom role. `ids`: only these
   * members (Users & Roles' Export Selected).
   */
  list(
    tenant: TenantContext,
    userId: string,
    q: Out<typeof StaffListQ> & { customRoleId?: string },
    searchRoles: MembershipRole[] = [],
    ids?: readonly string[],
  ): Promise<StaffListResponse> {
    return this.withPhotos(this.listIn(tenant, userId, q, searchRoles, ids));
  }

  /** Staff Review 3 R05: the photo links, signed once the transaction is over. */
  private async withPhotos(reading: Promise<Keyed<StaffListResponse>>): Promise<StaffListResponse> {
    const { value, keys } = await reading;
    const items = await Promise.all(
      value.items.map(async (item) => ({
        ...item,
        avatarUrl: await this.photos.link(keys.get(item.id)),
      })),
    );
    return { ...value, items };
  }

  private listIn(
    tenant: TenantContext,
    userId: string,
    q: Out<typeof StaffListQ> & { customRoleId?: string },
    searchRoles: MembershipRole[],
    ids?: readonly string[],
  ): Promise<Keyed<StaffListResponse>> {
    return this.inFirm(tenant, async (tx) => {
      const businessId = tenant.businessId;
      const and: Prisma.MembershipWhereInput[] = [{ businessId }];
      const st = STATUS[q.status];
      if (st) and.push(st);
      if (q.role) and.push({ role: q.role });
      if (q.customRoleId) and.push({ customRoleId: q.customRoleId });
      if (ids) and.push({ id: { in: [...ids] } });
      if (q.departmentId) and.push({ departments: { some: { departmentId: q.departmentId } } });
      if (q.locationId) and.push({ officesAssigned: { some: { officeId: q.locationId } } });
      if (q.search)
        and.push({
          OR: [
            { user: { name: { contains: q.search, mode: 'insensitive' } } },
            { user: { email: { contains: q.search, mode: 'insensitive' } } },
            { jobTitle: { contains: q.search, mode: 'insensitive' } },
            ...(searchRoles.length ? [{ role: { in: searchRoles } }] : []),
            { customRole: { name: { contains: q.search, mode: 'insensitive' as const } } },
          ],
        });
      const where: Prisma.MembershipWhereInput = { AND: and };
      const [total, rows] = await Promise.all([
        tx.membership.count({ where }),
        tx.membership.findMany({
          where,
          include: {
            user: { select: { name: true, email: true } },
            customRole: { select: { id: true, name: true } },
            staffProfile: { select: { accessLevel: true } },
            departments: {
              select: { department: { select: { id: true, name: true, status: true } } },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]);
      const [invites, login] = await Promise.all([
        this.openInvites(
          tx,
          businessId,
          rows.filter((r) => r.status === 'INVITED').map((r) => r.id),
        ),
        // SM12: the newest sign-in, as everywhere.
        lastLoginsOf(
          tx,
          businessId,
          rows.map((r) => r.id),
        ),
      ]);
      const value: StaffListResponse = {
        items: rows.map((r) => ({
          id: r.id,
          userId: r.userId,
          name: r.user.name,
          email: r.user.email,
          avatarUrl: null,
          jobTitle: r.jobTitle,
          departments: r.departments
            .filter((d) => d.department.status !== 'ARCHIVED')
            .map((d) => ({ id: d.department.id, name: d.department.name })),
          role: r.role,
          customRole: r.customRole,
          accessLevel: r.staffProfile?.accessLevel ?? 'STANDARD_USER',
          status: r.status,
          lastLoginAt: login.get(r.id)?.toISOString() ?? null,
          mfa: mfaInList(r.status),
          invite: r.status === 'INVITED' ? (invites.get(r.id) ?? null) : null,
          isYou: r.userId === userId,
        })),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
      return { value, keys: new Map(rows.map((r) => [r.id, r.photoKey])) };
    });
  }

  summary(tenant: TenantContext): Promise<StaffSummary> {
    return this.inFirm(tenant, async (tx) => {
      const businessId = tenant.businessId;
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const by = await tx.membership.groupBy({
        by: ['status'],
        where: { businessId },
        _count: { _all: true },
      });
      const n = (s: string) => by.find((b) => b.status === s)?._count._all ?? 0;
      const [added, departments] = await Promise.all([
        tx.membership.count({ where: { businessId, createdAt: { gte: monthStart } } }),
        // The contract's count (ACTIVE departments): the card opens the list of exactly these.
        tx.department.count({ where: { businessId, status: 'ACTIVE' } }),
      ]);
      return {
        total: by.reduce((a, b) => a + b._count._all, 0),
        addedThisMonth: added,
        active: n('ACTIVE'),
        inactive: n('DEACTIVATED'),
        invited: n('INVITED'),
        locked: n('LOCKED'),
        departments,
      };
    });
  }

  options(tenant: TenantContext): Promise<StaffFormOptions> {
    return this.inFirm(tenant, async (tx) => {
      const businessId = tenant.businessId;
      const actor = tenant.role as MembershipRole;
      const [departments, teams, managers, titles, offices, customRoles, schedules] =
        await Promise.all([
          tx.department.findMany({
            where: { businessId, status: 'ACTIVE' },
            select: { id: true, name: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
          }),
          tx.team.findMany({
            where: { businessId, status: 'ACTIVE' },
            select: { id: true, name: true, departmentId: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
          }),
          tx.membership.findMany({
            where: { businessId, status: 'ACTIVE' },
            select: memberSelect,
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          }),
          // Offices & Job Titles: the saved titles, and Location Management's active locations.
          tx.staffJobTitle.findMany({
            where: { businessId, archivedAt: null },
            select: { name: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            take: 500,
          }),
          tx.firmOffice.findMany({
            where: { businessId, status: 'ACTIVE', archivedAt: null },
            select: { name: true },
            orderBy: [{ isMain: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
            take: 200,
          }),
          this.custom.givable(tx, businessId, actor),
          // The firm's saved live schedules (Octavia's SM8: company-defined, Offices & Job Titles).
          tx.staffWorkSchedule.findMany({
            where: { businessId, archivedAt: null },
            select: { name: true },
          }),
        ]);
      const roles = (ROLES_MANAGED_BY[actor] ?? []).map((role) => ({
        role,
        label: FIRM_ROLE_LABELS[role],
        description: ROLE_DESCRIPTIONS[role],
      }));
      return {
        departments,
        teams,
        managers: managers.map(ref),
        roles,
        customRoles,
        jobTitles: titles
          .map((t) => t.name)
          .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
        offices: offices.map((o) => o.name),
        workSchedules: [
          ...WORK_SCHEDULES,
          ...schedules
            .map((x) => x.name)
            .filter((name) => !PRESETS.has(name.toLowerCase()))
            .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
        ],
        serviceAreas: Object.entries(FIRM_SERVICES).map(([code, label]) => ({ code, label })),
      };
    });
  }

  async get(tenant: TenantContext, userId: string, id: string): Promise<StaffDetail> {
    const { value, key, sub } = await this.getIn(tenant, userId, id);
    const manager = tenant.role === 'OWNER' || tenant.role === 'ADMIN';
    const [avatarUrl, mfa] = await Promise.all([
      this.photos.link(key),
      manager ? this.mfa.of(tenant.businessId, { status: value.status, sub }) : null,
    ]);
    return { ...value, avatarUrl, mfa };
  }

  private getIn(
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<{ value: StaffDetail; key: string | null; sub: string }> {
    return this.inFirm(tenant, async (tx) => {
      const businessId = tenant.businessId;
      const m = await tx.membership.findFirst({
        where: { businessId, id },
        include: {
          user: { select: { name: true, email: true, phone: true, cognitoSub: true } },
          customRole: { select: { id: true, name: true } },
          staffProfile: {
            include: {
              supervisor: { select: memberSelect },
              notesUpdatedBy: { select: { user: { select: { name: true } } } },
            },
          },
          departments: {
            select: { department: { select: { id: true, name: true, status: true } } },
          },
          teamMemberships: {
            select: { kind: true, team: { select: { id: true, name: true, status: true } } },
          },
        },
      });
      if (!m) throw notFound();
      const [invites, security, original] = await Promise.all([
        m.status === 'INVITED' ? this.openInvites(tx, businessId, [m.id]) : new Map(),
        lastLoginsOf(tx, businessId, [m.id]).then((l) => ({ lastLoginAt: l.get(m.id) ?? null })),
        originalOwnerOf(tx, businessId),
      ]);
      // SM14: what the viewer may do to this member, by the rule the changes check.
      const viewer = tenant.role === 'CLIENT' ? 'MEMBER' : tierOf(tenant.role, userId === original);
      const p = m.staffProfile;
      const team = (kind: 'PRIMARY' | 'BACKUP') => {
        const t = m.teamMemberships.find((x) => x.kind === kind && x.team.status !== 'ARCHIVED');
        return t ? { id: t.team.id, name: t.team.name } : null;
      };
      // SM20: the names as kept apart, while they still match users.name.
      const { firstName, lastName } = namesOf(m.user.name, p);
      const day = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;
      const value: StaffDetail = {
        id: m.id,
        userId: m.userId,
        name: m.user.name,
        firstName,
        lastName,
        email: m.user.email,
        // R2 NEW2: the firm's own number for the member, else their login's.
        phone: m.phone ?? m.user.phone,
        avatarUrl: null,
        role: m.role,
        customRole: m.customRole,
        status: m.status,
        jobTitle: m.jobTitle,
        departments: m.departments
          .filter((d) => d.department.status !== 'ARCHIVED')
          .map((d) => ({ id: d.department.id, name: d.department.name })),
        serviceAreas: p?.serviceAreas ?? [],
        accessLevel: p?.accessLevel ?? 'STANDARD_USER',
        accessStartsOn: day(p?.accessStartsOn),
        memberSince: (m.joinedAt ?? m.createdAt).toISOString(),
        profile: {
          employmentType: p?.employmentType ?? null,
          workSchedule: p?.workSchedule ?? null,
          office: p?.office ?? null,
          hireDate: day(p?.hireDate),
          workStartDate: day(p?.workStartDate),
          endDate: day(p?.endDate),
          supervisor: p?.supervisor ? ref(p.supervisor) : null,
          timeZone: p?.timeZone ?? null,
          employeeId: p?.employeeId ?? null,
          primaryTeam: team('PRIMARY'),
          backupTeam: team('BACKUP'),
          primarySpecialty: p?.primarySpecialty ?? null,
          maxWorkload: p?.maxWorkload ?? null,
          workloadLimitEnabled: p?.workloadLimitEnabled ?? false,
          acceptsNewClients: p?.acceptsNewClients ?? true,
        },
        // Read after the transaction (get).
        mfa: null,
        lastLogin: security?.lastLoginAt
          ? { at: security.lastLoginAt.toISOString(), device: null, place: null }
          : null,
        invite: m.status === 'INVITED' ? (invites.get(m.id) ?? null) : null,
        // Internal notes are for Owners and Admins: null (the card hidden) for everyone else.
        notes:
          (tenant.role === 'OWNER' || tenant.role === 'ADMIN') && p?.notes && p.notesUpdatedAt
            ? {
                text: p.notes,
                updatedAt: p.notesUpdatedAt.toISOString(),
                updatedBy: p.notesUpdatedBy?.user.name ?? null,
              }
            : null,
        isYou: m.userId === userId,
        authority: staffAuthority(
          viewer,
          tierOf(m.role, m.userId === original),
          m.userId === userId,
        ),
        version: (p && p.updatedAt > m.updatedAt ? p.updatedAt : m.updatedAt).toISOString(),
      };
      return { value, key: m.photoKey, sub: m.user.cognitoSub };
    });
  }

  /** A member's permissions (Access Summary, the Permissions tab): whoever reads the directory. */
  permissions(tenant: TenantContext, id: string): Promise<StaffPermissions> {
    return this.inFirm(tenant, async (tx) => {
      const m = await tx.membership.findFirst({
        where: { businessId: tenant.businessId, id },
        select: { id: true, role: true, customRole: { select: { id: true, name: true } } },
      });
      if (!m) throw notFound();
      return toPermissions(
        m.role,
        await memberGrid(tx, tenant.businessId, m.role, m.id, m.customRole?.id),
        m.customRole,
      );
    });
  }

  /** The CSV a firm fills in to import staff: the columns the import maps, and one made-up row. */
  /** The import template's columns and one sample row (CSV and XLSX alike). */
  private templateRows(): { head: string[]; sample: string[] } {
    const head = [
      'firstName',
      'lastName',
      'email',
      'phone',
      'jobTitle',
      'role',
      'department',
      'employmentType',
      'office',
      'hireDate',
      'employeeId',
    ];
    const sample = [
      'Alex',
      'Sample',
      'alex.sample@example.com',
      '(555) 010-2030',
      'Tax Preparer',
      'TAX_PREPARER',
      'Tax Services',
      'FULL_TIME',
      'Main Office',
      '2026-01-15',
      'E-1001',
    ];
    return { head, sample };
  }

  importTemplate(): string {
    const { head, sample } = this.templateRows();
    return `${BOM}${head.join(',')}\r\n${sample.join(',')}\r\n`;
  }

  /** SM09 (Staff Management Review 2): the same template as an Excel workbook. */
  importTemplateXlsx(): Buffer {
    const { head, sample } = this.templateRows();
    return toXlsx(
      {
        columns: head.map((key) => ({
          key,
          label: key,
          type: 'TEXT' as const,
          locked: false,
          sortable: false,
        })),
        all: [{ cells: Object.fromEntries(head.map((k, n) => [k, sample[n] ?? null])), links: [] }],
        totals: null,
      },
      'Staff import',
    );
  }
}
