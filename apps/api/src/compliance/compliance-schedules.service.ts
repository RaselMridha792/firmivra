import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import {
  type ClientServiceSchedule,
  type ClientServiceSchedules,
  type ComplianceTarget,
  type DeadlineType,
  effectiveSchedule,
  type FirmServiceScheduleList,
  type MyServiceSchedules,
  type ServiceKind,
  type ServiceSchedule,
  serviceTargetOn,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { clientReach, type ComplianceActor, reachWhere } from './compliance.mappers.js';
import { officialDueOnOf, officialDueSelect } from './compliance-overview.js';
import { errors, inFirm } from './compliance.shared.js';

const serviceSelect = { id: true, name: true } as const;
const byName = (a: { service: { name: string } }, b: { service: { name: string } }) =>
  a.service.name.localeCompare(b.service.name);
/** The engagements a schedule can be for: work under way or waiting to start. */
const CURRENT = { status: { in: ['ACTIVE' as const, 'PENDING' as const] } };

/** The service whose own work a deadline of this type is, when it has the same meaning. */
const KIND_OF_TYPE: Partial<Record<DeadlineType, ServiceKind>> = {
  TAX_FILING: 'ANNUAL_TAX',
  ESTIMATED_TAX: 'QUARTERLY_TAX',
  BOOKKEEPING: 'BOOKKEEPING',
  PAYROLL: 'PAYROLL',
};

type Row = { cadence: ServiceSchedule['cadence']; dayOfPeriod: number };
const scheduleOf = (row: Row | null | undefined): ServiceSchedule | null =>
  row ? { cadence: row.cadence, dayOfMonth: row.dayOfPeriod } : null;
/** An audit entry's before and after, as words a reader can tell apart. */
const auditText = (s: ServiceSchedule | null) => (s ? `${s.cadence}_${s.dayOfMonth}` : null);

/** Who changed a client's schedule: a member (STAFF) or the client's main login (PORTAL). */
type Changer = { source: 'STAFF' | 'PORTAL'; userId: string };

/**
 * Compliance Review 3, D01: how often and by which day the work on each service is done, for the
 * firm (its default) and for one client (the portal preference, what staff set and the intake
 * answer). It gives a deadline the firm's own target date and never touches the statutory,
 * official or payment dates. Every read and change of a client's schedule is audited.
 */
@Injectable()
export class ComplianceSchedulesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  // ---------- The firm's defaults ----------

  firm(businessId: string): Promise<FirmServiceScheduleList> {
    return inFirm(this.database, businessId, (tx) => this.firmList(tx, businessId));
  }

  /** Saves (`schedule`) or removes (null) the firm's default for a service (Compliance edit right). */
  saveFirm(
    businessId: string,
    actor: ComplianceActor,
    serviceId: string,
    schedule: ServiceSchedule | null,
  ): Promise<FirmServiceScheduleList> {
    return inFirm(this.database, businessId, async (tx) => {
      await this.requireService(tx, businessId, serviceId);
      const where = { businessId_serviceId: { businessId, serviceId } };
      const before = scheduleOf(await tx.firmServiceScheduleDefault.findUnique({ where }));
      if (auditText(before) !== auditText(schedule)) {
        if (schedule) {
          const data = {
            cadence: schedule.cadence,
            dayOfPeriod: schedule.dayOfMonth,
            updatedByUserId: actor.userId,
          };
          await tx.firmServiceScheduleDefault.upsert({
            where,
            create: { businessId, serviceId, ...data },
            update: data,
          });
        } else {
          await tx.firmServiceScheduleDefault.deleteMany({ where: { businessId, serviceId } });
        }
        await this.audit.logIn(
          tx,
          schedule ? 'compliance.service-schedule.saved' : 'compliance.service-schedule.removed',
          { type: 'service', id: serviceId },
          { changes: { schedule: { from: auditText(before), to: auditText(schedule) } } },
        );
      }
      return this.firmList(tx, businessId);
    });
  }

  private async firmList(tx: TxClient, businessId: string): Promise<FirmServiceScheduleList> {
    const [services, defaults] = await Promise.all([
      tx.service.findMany({
        where: {
          businessId,
          OR: [{ archivedAt: null }, { scheduleDefault: { isNot: null } }],
        },
        select: serviceSelect,
      }),
      tx.firmServiceScheduleDefault.findMany({ where: { businessId } }),
    ]);
    const saved = new Map(defaults.map((d) => [d.serviceId, d]));
    return {
      items: services
        .map((service) => ({
          service,
          schedule: scheduleOf(saved.get(service.id)),
          updatedAt: saved.get(service.id)?.updatedAt.toISOString() ?? null,
        }))
        .sort(byName),
    };
  }

  private async requireService(tx: TxClient, businessId: string, serviceId: string) {
    const found = await tx.service.findFirst({
      where: { businessId, id: serviceId },
      select: serviceSelect,
    });
    if (!found) throw errors.notFound();
    return found;
  }

  // ---------- One client's schedules (staff) ----------

  client(
    businessId: string,
    actor: ComplianceActor,
    clientId: string,
  ): Promise<ClientServiceSchedules> {
    return inFirm(this.database, businessId, async (tx) => {
      const id = await this.reached(tx, businessId, actor, clientId);
      const items = await this.clientItems(tx, businessId, id);
      await this.viewed(tx, id, 'STAFF');
      return { clientId: id, items };
    });
  }

  /** Staff save or remove the client's schedule for one of its services (Compliance edit right). */
  saveClient(
    businessId: string,
    actor: ComplianceActor,
    clientId: string,
    serviceId: string,
    schedule: ServiceSchedule | null,
  ): Promise<ClientServiceSchedules> {
    return inFirm(this.database, businessId, async (tx) => {
      const id = await this.reached(tx, businessId, actor, clientId);
      await this.write(tx, businessId, id, serviceId, schedule, {
        source: 'STAFF',
        userId: actor.userId,
      });
      return { clientId: id, items: await this.clientItems(tx, businessId, id) };
    });
  }

  // ---------- The client's own preference (portal) ----------

  /** The session's own client: a spouse login reads, an authorized login does not. */
  mine(businessId: string, clientAccountId: string): Promise<MyServiceSchedules> {
    return inFirm(this.database, businessId, async (tx) => {
      const { clientId } = await this.myClient(tx, businessId, clientAccountId, false);
      await this.viewed(tx, clientId, 'PORTAL');
      return this.myItems(tx, businessId, clientId);
    });
  }

  saveMine(
    businessId: string,
    clientAccountId: string,
    serviceId: string,
    schedule: ServiceSchedule | null,
  ): Promise<MyServiceSchedules> {
    return inFirm(this.database, businessId, async (tx) => {
      const { clientId, userId } = await this.myClient(tx, businessId, clientAccountId, true);
      await this.write(tx, businessId, clientId, serviceId, schedule, {
        source: 'PORTAL',
        userId,
      });
      return this.myItems(tx, businessId, clientId);
    });
  }

  private async myItems(
    tx: TxClient,
    businessId: string,
    clientId: string,
  ): Promise<MyServiceSchedules> {
    const items = await this.clientItems(tx, businessId, clientId);
    return { items: items.map((i) => ({ service: i.service, preference: i.portal })) };
  }

  private async myClient(
    tx: TxClient,
    businessId: string,
    clientAccountId: string,
    change: boolean,
  ): Promise<{ clientId: string; userId: string }> {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId },
      select: { clientId: true, userId: true, portalRole: true },
    });
    if (!account?.clientId) throw errors.notFound();
    if (account.portalRole === 'AUTHORIZED' || (change && account.portalRole !== 'PRIMARY')) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only the main login of this account can change this',
      });
    }
    return { clientId: account.clientId, userId: account.userId };
  }

  // ---------- A deadline's target date ----------

  /** The firm's target date for a deadline and the schedule behind it (same reach as the deadline). */
  target(businessId: string, actor: ComplianceActor, id: string): Promise<ComplianceTarget> {
    return inFirm(this.database, businessId, async (tx) => {
      const d = await tx.complianceDeadline.findFirst({
        where: { AND: [{ businessId, id }, reachWhere(actor)] },
        select: {
          id: true,
          clientId: true,
          type: true,
          ...officialDueSelect,
          engagement: { select: { service: { select: serviceSelect } } },
        },
      });
      if (!d) throw errors.notFound();
      const officialDueOn = officialDueOnOf(d);
      const service =
        d.engagement?.service ?? (await this.onlyService(tx, businessId, d.clientId, d.type));
      const item = service
        ? await this.itemOf(tx, businessId, d.clientId, service)
        : { source: 'AUTHORITY' as const, schedule: null };
      await this.audit.logIn(
        tx,
        'compliance.deadline.target-viewed',
        { type: 'compliance_deadline', id: d.id },
        { clientId: d.clientId, source: item.source },
      );
      return {
        deadlineId: d.id,
        service,
        source: item.source,
        schedule: item.schedule,
        targetOn: item.schedule ? serviceTargetOn(item.schedule, officialDueOn) : officialDueOn,
        officialDueOn,
      };
    });
  }

  /**
   * A deadline with no engagement (one a rule made): the client's one current service of the
   * matching kind. None, or more than one, and the deadline has no schedule until it is linked.
   */
  private async onlyService(
    tx: TxClient,
    businessId: string,
    clientId: string,
    type: DeadlineType,
  ) {
    const kind = KIND_OF_TYPE[type];
    if (!kind) return null;
    const found = await tx.service.findMany({
      where: {
        businessId,
        kind,
        engagements: { some: { businessId, clientId, ...CURRENT } },
      },
      select: serviceSelect,
      take: 2,
    });
    return found.length === 1 ? found[0]! : null;
  }

  // ---------- Shared ----------

  /** The client, when the member reaches it (Staff: assigned to them); 404 otherwise. */
  private async reached(tx: TxClient, businessId: string, actor: ComplianceActor, id: string) {
    const client = await tx.client.findFirst({
      where: { businessId, id, ...clientReach(actor) },
      select: { id: true },
    });
    if (!client) throw errors.notFound();
    return client.id;
  }

  private viewed(tx: TxClient, clientId: string, via: 'STAFF' | 'PORTAL') {
    return this.audit.logIn(
      tx,
      'client.service-schedule.viewed',
      { type: 'client', id: clientId },
      { clientId, via },
    );
  }

  /** The client's current services, and any other that still has a schedule on file. */
  private async clientItems(
    tx: TxClient,
    businessId: string,
    clientId: string,
  ): Promise<ClientServiceSchedule[]> {
    const services = await tx.service.findMany({
      where: {
        businessId,
        OR: [
          { engagements: { some: { businessId, clientId, ...CURRENT } } },
          { clientSchedules: { some: { businessId, clientId } } },
        ],
      },
      select: serviceSelect,
    });
    const items: ClientServiceSchedule[] = [];
    for (const service of services) {
      items.push(await this.itemOf(tx, businessId, clientId, service));
    }
    return items.sort(byName);
  }

  private async itemOf(
    tx: TxClient,
    businessId: string,
    clientId: string,
    service: { id: string; name: string },
  ): Promise<ClientServiceSchedule> {
    const rows = await tx.clientServiceSchedule.findMany({
      where: { businessId, clientId, serviceId: service.id },
    });
    const firm = await tx.firmServiceScheduleDefault.findUnique({
      where: { businessId_serviceId: { businessId, serviceId: service.id } },
    });
    const from = (source: 'PORTAL' | 'STAFF' | 'INTAKE') =>
      scheduleOf(rows.find((r) => r.source === source));
    const all = {
      portal: from('PORTAL'),
      client: from('STAFF'),
      intake: from('INTAKE'),
      firmDefault: scheduleOf(firm),
    };
    return { service, ...all, ...effectiveSchedule(all) };
  }

  /** Saves or removes one source's schedule; the service must be one of the client's (404). */
  private async write(
    tx: TxClient,
    businessId: string,
    clientId: string,
    serviceId: string,
    schedule: ServiceSchedule | null,
    by: Changer,
  ): Promise<void> {
    const items = await this.clientItems(tx, businessId, clientId);
    const item = items.find((i) => i.service.id === serviceId.toLowerCase());
    if (!item) throw errors.notFound();
    const before = by.source === 'PORTAL' ? item.portal : item.client;
    if (auditText(before) === auditText(schedule)) return;
    await saveClientSchedule(tx, { businessId, clientId, serviceId: item.service.id }, schedule, {
      source: by.source,
      updatedByUserId: by.userId,
      intakeSubmissionId: null,
    });
    await this.audit.logIn(
      tx,
      schedule ? 'client.service-schedule.saved' : 'client.service-schedule.removed',
      { type: 'client', id: clientId },
      {
        clientId,
        serviceId: item.service.id,
        via: by.source,
        changes: { schedule: { from: auditText(before), to: auditText(schedule) } },
      },
    );
  }
}

/** Writes (or, with null, removes) a client's schedule from one source. The caller audits it. */
export async function saveClientSchedule(
  tx: TxClient,
  of: { businessId: string; clientId: string; serviceId: string },
  schedule: ServiceSchedule | null,
  by: {
    source: 'PORTAL' | 'INTAKE' | 'STAFF';
    updatedByUserId: string | null;
    intakeSubmissionId: string | null;
  },
): Promise<void> {
  const { source, updatedByUserId, intakeSubmissionId } = by;
  if (!schedule) {
    await tx.clientServiceSchedule.deleteMany({ where: { ...of, source } });
    return;
  }
  const data = {
    cadence: schedule.cadence,
    dayOfPeriod: schedule.dayOfMonth,
    updatedByUserId,
    intakeSubmissionId,
  };
  await tx.clientServiceSchedule.upsert({
    where: { businessId_clientId_serviceId_source: { ...of, source } },
    create: { ...of, source, ...data },
    update: data,
  });
}
