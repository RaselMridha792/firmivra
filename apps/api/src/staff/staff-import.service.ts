import { createHash } from 'node:crypto';
import { BadRequestException, HttpException, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma } from '@firmivra/db';
import {
  Email,
  MembershipRole,
  ROLES_MANAGED_BY,
  StaffEmploymentType,
  type StaffImportField,
  type StaffImportPreview,
  type StaffImportProblemRow,
  type StaffImportResult,
  type StaffImportRowError,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import type { StaffImportBody, StaffImportPreviewBody } from './staff-input.js';
import { StaffReadService } from './staff-read.service.js';
import { StaffWriteService } from './staff-write.service.js';
import { requireManager, type StaffActor } from './staff.common.js';

type Out<S extends z.ZodType> = z.output<S>;
type Values = Partial<Record<StaffImportField, string>>;

/**
 * A previewed row (staff_import_previews.rows). 'skip' (Review 3, R04) is a row the preview found
 * invalid: kept with its reason so the results can count and list it, never tried by the import.
 */
interface PlannedRow {
  row: number;
  action: 'create' | 'update' | 'skip';
  /** Why a 'skip' row was left out. */
  message?: string;
  /** The member an update changes. */
  membershipId?: string;
  email: string;
  firstName?: string;
  lastName?: string;
  jobTitle?: string;
  role?: MembershipRole;
  departmentId?: string;
  employmentType?: StaffEmploymentType;
  office?: string;
  hireDate?: string;
  employeeId?: string;
}

const expired = () =>
  new BadRequestException({
    code: 'IMPORT_PREVIEW_EXPIRED',
    message: 'This preview has expired. Upload the file again.',
  });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LIMITS: Partial<Record<StaffImportField, number>> = {
  firstName: 60,
  lastName: 60,
  jobTitle: 100,
  office: 100,
  employeeId: 40,
  phone: 40,
};
/** "Full-time", "full time" and "FULL_TIME" are FULL_TIME; "1099" is FORM_1099. */
const enumKey = (value: string) => {
  const key = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return key === '1099' ? 'FORM_1099' : key;
};
/** Employment Type as the screens label it, besides its key (SM7): "W-2 Employee", "1099 Contractor". */
const EMPLOYMENT_LABELS: Record<string, StaffEmploymentType> = {
  W_2: 'W2',
  W_2_EMPLOYEE: 'W2',
  W2_EMPLOYEE: 'W2',
  '1099_CONTRACTOR': 'FORM_1099',
};
const validDay = (value: string) => {
  if (!DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
};
/** A stable create key per preview row, so a retried import never makes a second member. */
const rowKey = (previewId: string, row: number) => {
  const h = createHash('sha256').update(`staff-import:${previewId}:${row}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
/** The most of an invalid email cell kept for the problem-rows file. */
const EMAIL_KEPT = 254;
const csvCell = (raw: string) => {
  // A cell the file brought (an email that is not one) never opens as a spreadsheet formula.
  const v = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};
const messageOf = (e: unknown) => {
  if (e instanceof HttpException) {
    const body = e.getResponse() as { message?: unknown };
    if (typeof body.message === 'string') return body.message;
  }
  return 'This row could not be saved';
};

/**
 * Bulk Upload Staff (R55): preview, then import. The browser reads the file and sends its rows;
 * the preview keeps the valid ones for an hour in staff_import_previews (R0), and its id is the
 * `previewToken`. The import uses it once, as its own author, and creates and changes members
 * through Create and Edit Staff, so each row is checked, invited and audited as on the screens.
 */
@Injectable()
export class StaffImportService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly write: StaffWriteService,
    private readonly read: StaffReadService,
  ) {}

  async preview(
    actor: StaffActor,
    body: Out<typeof StaffImportPreviewBody>,
  ): Promise<StaffImportPreview> {
    const { businessId } = actor;
    return this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      const by = await requireManager(tx, actor);
      const [departments, members, employeeIds] = await Promise.all([
        tx.department.findMany({
          where: { businessId, status: 'ACTIVE' },
          select: { id: true, name: true },
        }),
        tx.membership.findMany({
          where: { businessId },
          select: { id: true, role: true, userId: true, user: { select: { email: true } } },
        }),
        tx.staffProfile.findMany({
          where: { businessId, employeeId: { not: null } },
          select: { membershipId: true, employeeId: true },
        }),
      ]);
      const deptByName = new Map(departments.map((d) => [d.name.trim().toLowerCase(), d.id]));
      const memberByEmail = new Map(members.map((m) => [m.user.email.toLowerCase(), m]));
      // Employee ID is optional; when given it is unique in the firm (SM7).
      const holderOf = new Map(
        employeeIds.map((p) => [p.employeeId!.trim().toLowerCase(), p.membershipId]),
      );
      const seenIds = new Set<string>();
      const seen = new Set<string>();
      const errors: StaffImportRowError[] = [];
      const planned: PlannedRow[] = [];
      const skipped: PlannedRow[] = [];
      body.rows.forEach((source, i) => {
        const row = i + 1;
        const v: Values = {};
        for (const [column, field] of Object.entries(body.columnMap)) {
          const value = source[column]?.trim();
          if (value) v[field] = value;
        }
        const rowErrors: StaffImportRowError[] = [];
        const fail = (field: StaffImportField | null, message: string) =>
          rowErrors.push({ row, field, message });
        for (const [field, max] of Object.entries(LIMITS))
          if ((v[field as StaffImportField]?.length ?? 0) > max)
            fail(field as StaffImportField, `Use at most ${max} characters`);

        const email = Email.safeParse(v.email ?? '');
        if (!email.success) fail('email', 'Enter a valid email address');
        const address = email.success ? email.data : '';
        if (address && seen.has(address)) fail('email', 'This email is in the file twice');
        if (address) seen.add(address);
        const existing = address ? memberByEmail.get(address) : undefined;
        if (existing && existing.userId === actor.userId)
          fail('email', 'You cannot change your own access');
        else if (existing && !ROLES_MANAGED_BY[actor.role].includes(existing.role))
          fail('email', 'You cannot change this member');

        let role: MembershipRole | undefined;
        if (v.role) {
          const parsed = MembershipRole.safeParse(enumKey(v.role));
          if (!parsed.success) fail('role', 'Use one of the roles in the template');
          else if (!ROLES_MANAGED_BY[actor.role].includes(parsed.data))
            fail('role', 'You cannot give this role');
          else role = parsed.data;
        }
        let departmentId: string | undefined;
        if (v.department) {
          departmentId = deptByName.get(v.department.toLowerCase());
          if (!departmentId) fail('department', 'No active department has this name');
        }
        let employmentType: StaffEmploymentType | undefined;
        if (v.employmentType) {
          const key = enumKey(v.employmentType);
          const parsed = StaffEmploymentType.safeParse(EMPLOYMENT_LABELS[key] ?? key);
          if (!parsed.success)
            fail('employmentType', 'Use one of the employment types in the template');
          else employmentType = parsed.data;
        }
        if (v.hireDate && !validDay(v.hireDate)) fail('hireDate', 'Use a date like 2026-01-15');
        if (v.employeeId) {
          const key = v.employeeId.toLowerCase();
          const holder = holderOf.get(key);
          if (seenIds.has(key)) fail('employeeId', 'This Employee ID is in the file twice');
          else if (holder && holder !== existing?.id)
            fail('employeeId', 'Another staff member has this Employee ID');
          seenIds.add(key);
        }
        if (!existing) {
          if (!v.firstName) fail('firstName', 'Enter a first name');
          if (!v.lastName) fail('lastName', 'Enter a last name');
          if (!v.jobTitle) fail('jobTitle', 'Enter a job title');
          if (!v.role) fail('role', 'Choose a role');
          if (!v.department) fail('department', 'Choose a department');
        }
        if (rowErrors.length) {
          errors.push(...rowErrors);
          skipped.push({
            row,
            action: 'skip',
            // What the file had, valid or not: the problem-rows file names the row by it.
            email: address || (v.email ?? '').slice(0, EMAIL_KEPT),
            message: [...new Set(rowErrors.map((e) => e.message))].join('; ').slice(0, 400),
          });
          return;
        }
        planned.push({
          row,
          action: existing ? 'update' : 'create',
          ...(existing ? { membershipId: existing.id } : {}),
          email: address,
          ...(v.firstName ? { firstName: v.firstName } : {}),
          ...(v.lastName ? { lastName: v.lastName } : {}),
          ...(v.jobTitle ? { jobTitle: v.jobTitle } : {}),
          ...(role ? { role } : {}),
          ...(departmentId ? { departmentId } : {}),
          ...(employmentType ? { employmentType } : {}),
          ...(v.office ? { office: v.office } : {}),
          ...(v.hireDate ? { hireDate: v.hireDate } : {}),
          ...(v.employeeId ? { employeeId: v.employeeId } : {}),
        });
      });
      // No row can be imported: nothing to keep (a preview holds at least one row), only the
      // errors to fix (SM1: this was a 500 "Something went wrong").
      const preview = planned.length
        ? await tx.staffImportPreview.create({
            data: {
              businessId,
              createdById: by,
              rows: [...planned, ...skipped] as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          })
        : null;
      const invalid = new Set(errors.map((e) => e.row)).size;
      await this.audit.logIn(
        tx,
        'staff.import_previewed',
        { type: 'staff_import_preview', ...(preview ? { id: preview.id } : {}) },
        {
          // SM38 (Staff Management Review 2): which file, as the upload guidance names it.
          fileName: body.fileName,
          rows: body.rows.length,
          toCreate: planned.filter((p) => p.action === 'create').length,
          toUpdate: planned.filter((p) => p.action === 'update').length,
          invalid,
        },
        { businessId },
      );
      return {
        previewToken: preview?.id ?? null,
        toCreate: planned.filter((p) => p.action === 'create').length,
        toUpdate: planned.filter((p) => p.action === 'update').length,
        invalid,
        errors,
      };
    });
  }

  /**
   * Imports a preview once, as its author (400 IMPORT_PREVIEW_EXPIRED otherwise, or after an
   * hour). Each row goes through Create Staff (invited when `sendInvitations`, else NOT_SENT) or
   * Edit Staff; a row that fails is counted and listed in the error file, and the rest go on.
   * Rows the preview found invalid are counted apart as skipped (R04), never as failures.
   */
  async import(
    tenant: TenantContext,
    actor: StaffActor,
    body: Out<typeof StaffImportBody>,
  ): Promise<StaffImportResult> {
    const { businessId } = actor;
    if (!UUID.test(body.previewToken)) throw expired();
    const previewId = body.previewToken.toLowerCase();
    const { rows, fileName } = await this.database.withScope(
      { kind: 'business', businessId },
      async (tx) => {
        const by = await requireManager(tx, actor);
        const preview = await tx.staffImportPreview.findFirst({
          where: { businessId, id: previewId },
          select: { createdById: true, rows: true },
        });
        if (!preview || preview.createdById !== by) throw expired();
        // SM38: the file's name, from the preview's own audit row (the preview keeps rows only).
        const previewed = await tx.auditLog.findFirst({
          where: { businessId, action: 'staff.import_previewed', entityId: previewId },
          orderBy: { createdAt: 'desc' },
          select: { metadata: true },
        });
        const named = (previewed?.metadata as { fileName?: unknown } | null)?.fileName;
        // Used once: a second import of the same preview finds nothing.
        const { count } = await tx.staffImportPreview.deleteMany({
          where: { businessId, id: previewId },
        });
        if (count !== 1) throw expired();
        return {
          rows: preview.rows as unknown as PlannedRow[],
          fileName: typeof named === 'string' ? named : null,
        };
      },
    );

    let created = 0;
    let updated = 0;
    let invitationsSent = 0;
    let invitationsNotSent = 0;
    const failures: { row: number; email: string; message: string }[] = [];
    // R04: rows the preview left out are reported as skipped; they were never tried.
    const skipped = rows.filter((r) => r.action === 'skip');
    for (const r of rows) {
      if (r.action === 'skip') continue;
      try {
        if (r.action === 'create') {
          const out = await this.write.create(tenant, actor, {
            idempotencyKey: rowKey(previewId, r.row),
            account: {
              firstName: r.firstName ?? '',
              lastName: r.lastName ?? '',
              email: r.email,
              departmentIds: r.departmentId ? [r.departmentId] : [],
              jobTitle: r.jobTitle ?? '',
              role: r.role ?? 'STAFF',
            },
            details: {
              ...(r.employmentType ? { employmentType: r.employmentType } : {}),
              ...(r.office ? { office: r.office } : {}),
              ...(r.hireDate ? { hireDate: r.hireDate } : {}),
              ...(r.employeeId ? { employeeId: r.employeeId } : {}),
            },
            sendWelcomeEmail: body.sendInvitations,
          });
          created++;
          if (out.invitation.status === 'SENT') invitationsSent++;
          else invitationsNotSent++;
        } else if (r.membershipId) {
          const now = await this.read.get(tenant, actor.userId, r.membershipId);
          const departmentIds = r.departmentId
            ? [...new Set([...now.departments.map((d) => d.id), r.departmentId])]
            : undefined;
          await this.write.update(tenant, actor, r.membershipId, {
            version: now.version,
            account: {
              ...(r.jobTitle ? { jobTitle: r.jobTitle } : {}),
              ...(departmentIds ? { departmentIds } : {}),
            },
            details: {
              ...(r.employmentType ? { employmentType: r.employmentType } : {}),
              ...(r.office ? { office: r.office } : {}),
              ...(r.hireDate ? { hireDate: r.hireDate } : {}),
              ...(r.employeeId ? { employeeId: r.employeeId } : {}),
            },
          });
          updated++;
        }
      } catch (e) {
        failures.push({ row: r.row, email: r.email, message: messageOf(e) });
      }
    }
    await this.audit.log(
      'staff.imported',
      { type: 'staff_import_preview', id: previewId },
      {
        fileName,
        created,
        updated,
        skipped: skipped.length,
        failed: failures.length,
        invitationsSent,
        invitationsNotSent,
      },
      { businessId },
    );
    const problems = [
      ...skipped.map((r) => ({
        row: r.row,
        email: r.email,
        outcome: 'SKIPPED' as const,
        message: r.message ?? 'This row was not valid',
      })),
      ...failures.map((f) => ({ ...f, outcome: 'FAILED' as const })),
    ].sort((a, b) => a.row - b.row);
    const csv = problems.length
      ? `${String.fromCharCode(0xfeff)}row,email,outcome,error\r\n${problems
          .map((p) =>
            [String(p.row), p.email, p.outcome === 'SKIPPED' ? 'Skipped' : 'Failed', p.message]
              .map(csvCell)
              .join(','),
          )
          .join('\r\n')}\r\n`
      : null;
    return {
      created,
      updated,
      skipped: skipped.length,
      failed: failures.length,
      invitationsSent,
      invitationsNotSent,
      problems: problems.map(({ row, outcome, message }): StaffImportProblemRow => ({
        row,
        outcome,
        message,
      })),
      // Built here and handed to the browser: the rows are the firm's own, never stored.
      errorFileUrl: csv ? `data:text/csv;base64,${Buffer.from(csv).toString('base64')}` : null,
    };
  }
}
