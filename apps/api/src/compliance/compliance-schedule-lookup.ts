import type { Prisma } from '@firmivra/db';
import {
  type ClientServiceSchedule,
  type DeadlineType,
  effectiveSchedule,
  type ServiceKind,
  type ServiceSchedule,
} from '@firmivra/types';
import type { Db } from './compliance.mappers.js';

// Compliance Review 3, D01: which schedule counts for a deadline or a client's service, read once
// for every row asked about. The dates themselves are worked out in serviceTargetOn (types).

export const serviceSelect = { id: true, name: true } as const;
/** The engagements a schedule can be for: work under way or waiting to start. */
export const CURRENT = { status: { in: ['ACTIVE' as const, 'PENDING' as const] } };

/** The service whose own work a deadline of this type is, when it has the same meaning. */
const KIND_OF_TYPE: Partial<Record<DeadlineType, ServiceKind>> = {
  TAX_FILING: 'ANNUAL_TAX',
  ESTIMATED_TAX: 'QUARTERLY_TAX',
  BOOKKEEPING: 'BOOKKEEPING',
  PAYROLL: 'PAYROLL',
};

/** What the schedule of a deadline is found by. */
export const scheduleSelect = {
  id: true,
  clientId: true,
  type: true,
  engagement: { select: { service: { select: serviceSelect } } },
} satisfies Prisma.ComplianceDeadlineSelect;
type ScheduledDeadline = Prisma.ComplianceDeadlineGetPayload<{ select: typeof scheduleSelect }>;

/** A deadline's service (null: it is not tied to one) and the schedule that counts for it. */
export type DeadlineSchedule = Pick<ClientServiceSchedule, 'source' | 'schedule'> & {
  service: ClientServiceSchedule['service'] | null;
};

type Row = { cadence: ServiceSchedule['cadence']; dayOfPeriod: number };
export const scheduleOf = (row: Row | null | undefined): ServiceSchedule | null =>
  row ? { cadence: row.cadence, dayOfMonth: row.dayOfPeriod } : null;

type ItemOf = (
  clientId: string,
  service: ClientServiceSchedule['service'],
) => ClientServiceSchedule;

/** Every schedule on file for these clients, and the firm's defaults, as a lookup by service. */
export async function loadSchedules(
  db: Db,
  businessId: string,
  clientIds: readonly string[],
): Promise<ItemOf> {
  const [rows, defaults] = await Promise.all([
    db.clientServiceSchedule.findMany({
      where: { businessId, clientId: { in: [...new Set(clientIds)] } },
    }),
    db.firmServiceScheduleDefault.findMany({ where: { businessId } }),
  ]);
  const key = (clientId: string, serviceId: string, source: string) =>
    `${clientId}:${serviceId}:${source}`;
  const saved = new Map(rows.map((r) => [key(r.clientId, r.serviceId, r.source), r]));
  const firm = new Map(defaults.map((d) => [d.serviceId, d]));
  return (clientId, service) => {
    const from = (source: 'PORTAL' | 'STAFF' | 'INTAKE') =>
      scheduleOf(saved.get(key(clientId, service.id, source)));
    const all = {
      portal: from('PORTAL'),
      client: from('STAFF'),
      intake: from('INTAKE'),
      firmDefault: scheduleOf(firm.get(service.id)),
    };
    return { service, ...all, ...effectiveSchedule(all) };
  };
}

/**
 * The schedule of each deadline, by its id. A deadline with no engagement (one a rule made) takes
 * the client's one current service of the matching kind: with none, or more than one, it has no
 * schedule until it is linked.
 */
export async function deadlineSchedules(
  db: Db,
  businessId: string,
  deadlines: readonly ScheduledDeadline[],
): Promise<Map<string, DeadlineSchedule>> {
  if (deadlines.length === 0) return new Map();
  const unlinked = deadlines.filter((d) => !d.engagement && KIND_OF_TYPE[d.type]);
  const clients = { in: [...new Set(unlinked.map((d) => d.clientId))] };
  const [itemOf, engagements] = await Promise.all([
    loadSchedules(
      db,
      businessId,
      deadlines.map((d) => d.clientId),
    ),
    unlinked.length === 0
      ? []
      : db.engagement.findMany({
          where: {
            businessId,
            clientId: clients,
            ...CURRENT,
            service: { kind: { in: [...new Set(unlinked.map((d) => KIND_OF_TYPE[d.type]!))] } },
          },
          select: { clientId: true, service: { select: { ...serviceSelect, kind: true } } },
        }),
  ]);
  const onlyService = (d: ScheduledDeadline) => {
    const kind = KIND_OF_TYPE[d.type];
    const found = new Map(
      engagements
        .filter((e) => kind && e.clientId === d.clientId && e.service.kind === kind)
        .map((e) => [e.service.id, { id: e.service.id, name: e.service.name }]),
    );
    return found.size === 1 ? [...found.values()][0]! : null;
  };
  return new Map(
    deadlines.map((d): [string, DeadlineSchedule] => {
      const service = d.engagement?.service ?? onlyService(d);
      if (!service) return [d.id, { service: null, source: 'AUTHORITY', schedule: null }];
      const { source, schedule } = itemOf(d.clientId, service);
      return [d.id, { service, source, schedule }];
    }),
  );
}
