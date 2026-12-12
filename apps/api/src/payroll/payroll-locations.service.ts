import { Inject, Injectable } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import type {
  CreatePayrollLocationRequest,
  PayrollLocation,
  PayrollLocationList,
  UpdatePayrollLocationRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { checkAssignee, isUniqueViolation, memberNames } from '../workspaces/common.js';
import { findPayrollClient, iso, memberRefOf, type PayrollActor } from './payroll.mappers.js';
import { errors, inFirm } from './payroll.shared.js';

const locationSelect = {
  id: true,
  name: true,
  state: true,
  city: true,
  assignedUserId: true,
  archivedAt: true,
  createdAt: true,
  _count: { select: { workers: { where: { status: { not: 'INACTIVE' } } } } },
} as const;

type LocationRow = {
  id: string;
  name: string;
  state: string;
  city: string | null;
  assignedUserId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  _count: { workers: number };
};

const toLocation = (names: Map<string, string>, l: LocationRow): PayrollLocation => ({
  id: l.id,
  name: l.name,
  state: l.state,
  city: l.city,
  responsible: memberRefOf(names, l.assignedUserId),
  workerCount: l._count.workers,
  archivedAt: iso(l.archivedAt),
  createdAt: l.createdAt.toISOString(),
});

const duplicate = () =>
  errors.duplicate('This employer already has an open location with that name');

/**
 * Payroll Review 3 (Flow-N4): the work locations of one legal employer (a payroll client). A
 * location belongs to that employer and so to its provider account; it is never an employer of
 * its own. Everyone who reaches the payroll client lists them; Owner and Admin add, edit and
 * archive them (the controller's roles). Archived, never deleted. Each change is kept in the
 * client's service history (field `location`).
 */
@Injectable()
export class PayrollLocationsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  async list(businessId: string, actor: PayrollActor, id: string): Promise<PayrollLocationList> {
    return inFirm(this.database, businessId, async (tx) => {
      await findPayrollClient(tx, businessId, actor, id);
      const rows = await tx.payrollLocation.findMany({
        where: { businessId, payrollClientId: id },
        select: locationSelect,
        // Open locations first, then by name.
        orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { name: 'asc' }, { id: 'asc' }],
        take: 200,
      });
      const names = await memberNames(
        tx,
        businessId,
        rows.map((r) => r.assignedUserId),
      );
      return { items: rows.map((r) => toLocation(names, r)) };
    });
  }

  async add(
    businessId: string,
    actor: PayrollActor,
    id: string,
    body: z.output<typeof CreatePayrollLocationRequest>,
  ): Promise<PayrollLocation> {
    return inFirm(this.database, businessId, async (tx) => {
      const pc = await findPayrollClient(tx, businessId, actor, id);
      if (pc.status === 'ARCHIVED') throw errors.clientState('This payroll client is archived');
      if (body.assignedUserId) await checkAssignee(tx, businessId, body.assignedUserId, pc.client);
      const row = await this.write(() =>
        tx.payrollLocation.create({
          data: {
            businessId,
            payrollClientId: id,
            name: body.name,
            state: body.state,
            city: body.city ?? null,
            assignedUserId: body.assignedUserId ?? null,
          },
          select: locationSelect,
        }),
      );
      await this.history(tx, businessId, actor, id, null, `${row.name} (${row.state})`);
      await this.audit.logIn(
        tx,
        'payroll.location.added',
        { type: 'payroll_location', id: row.id },
        { payrollClientId: id, clientId: pc.clientId, state: row.state },
      );
      return toLocation(await memberNames(tx, businessId, [row.assignedUserId]), row);
    });
  }

  async update(
    businessId: string,
    actor: PayrollActor,
    id: string,
    locationId: string,
    body: z.output<typeof UpdatePayrollLocationRequest>,
  ): Promise<PayrollLocation> {
    return inFirm(this.database, businessId, async (tx) => {
      const pc = await findPayrollClient(tx, businessId, actor, id);
      const current = await this.find(tx, businessId, id, locationId);
      if (current.archivedAt) throw errors.clientState('This location is archived');
      if (body.assignedUserId) await checkAssignee(tx, businessId, body.assignedUserId, pc.client);
      const row = await this.write(() =>
        tx.payrollLocation.update({
          where: { id: locationId },
          data: {
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.state !== undefined ? { state: body.state } : {}),
            ...(body.city !== undefined ? { city: body.city } : {}),
            ...(body.assignedUserId !== undefined ? { assignedUserId: body.assignedUserId } : {}),
          },
          select: locationSelect,
        }),
      );
      const before = `${current.name} (${current.state})`;
      const after = `${row.name} (${row.state})`;
      if (before !== after) await this.history(tx, businessId, actor, id, before, after);
      await this.audit.logIn(
        tx,
        'payroll.location.updated',
        { type: 'payroll_location', id: locationId },
        { payrollClientId: id, clientId: pc.clientId, fields: Object.keys(body) },
      );
      return toLocation(await memberNames(tx, businessId, [row.assignedUserId]), row);
    });
  }

  /** Archives a location; its workers keep it as history. Archiving twice is 409 CLIENT_STATE. */
  async archive(
    businessId: string,
    actor: PayrollActor,
    id: string,
    locationId: string,
  ): Promise<PayrollLocation> {
    return inFirm(this.database, businessId, async (tx) => {
      const pc = await findPayrollClient(tx, businessId, actor, id);
      const current = await this.find(tx, businessId, id, locationId);
      if (current.archivedAt) throw errors.clientState('This location is already archived');
      const row = await tx.payrollLocation.update({
        where: { id: locationId },
        data: { archivedAt: new Date() },
        select: locationSelect,
      });
      await this.history(tx, businessId, actor, id, `${row.name} (${row.state})`, null, 'Archived');
      await this.audit.logIn(
        tx,
        'payroll.location.archived',
        { type: 'payroll_location', id: locationId },
        { payrollClientId: id, clientId: pc.clientId },
      );
      return toLocation(await memberNames(tx, businessId, [row.assignedUserId]), row);
    });
  }

  private async find(tx: TxClient, businessId: string, id: string, locationId: string) {
    const row = await tx.payrollLocation.findFirst({
      where: { businessId, payrollClientId: id, id: locationId },
      select: { name: true, state: true, archivedAt: true },
    });
    if (!row) throw errors.notFound();
    return row;
  }

  /** A second open location with the same name is 409 DUPLICATE (the database's partial index). */
  private async write<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicate();
      throw error;
    }
  }

  private async history(
    tx: TxClient,
    businessId: string,
    actor: PayrollActor,
    payrollClientId: string,
    oldValue: string | null,
    newValue: string | null,
    reason?: string,
  ): Promise<void> {
    await tx.payrollClientChange.create({
      data: {
        businessId,
        payrollClientId,
        field: 'location',
        oldValue: oldValue?.slice(0, 200) ?? null,
        newValue: newValue?.slice(0, 200) ?? null,
        reason: reason ?? null,
        changedByUserId: actor.userId,
      },
    });
  }
}
