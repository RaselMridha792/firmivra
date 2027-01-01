import {
  type ClientServiceSchedules,
  type ComplianceClient,
  type ComplianceDeadline,
  type ComplianceSettings,
  effectiveSchedule,
  type FirmServiceScheduleList,
  parseInput,
  type ReminderNowPreview,
  type ReminderSend,
  type ScheduleService,
  SendReminderNowRequest,
  type SendReminderNowResult,
  ServiceSchedule,
} from '@firmivra/types';
import { mockMe } from './appointments';
import { CLIENTS, fail, nowIso, uuid } from './compliance-base';
import type { mockScheduledTarget, MockSchedule } from './compliance-targets';

/**
 * The calls Compliance Review 3 adds for D01 (schedules), D04 (reminders from the firm default)
 * and Send Reminder Now, as the API answers them, over the same store as mocks/compliance.ts.
 */
interface Context {
  run: <T>(work: () => T) => Promise<T>;
  find: (deadlineId: string) => ComplianceDeadline;
  touch: (d: ComplianceDeadline) => ComplianceDeadline;
  settings: () => ComplianceSettings;
  /** 403 FORBIDDEN for Staff. */
  staffBlocked: () => void;
  officialDueOn: (d: ComplianceDeadline) => string;
  scheduledTarget: (
    d: ComplianceDeadline,
    item: MockSchedule,
  ) => ReturnType<typeof mockScheduledTarget>;
}

const SERVICES: ScheduleService[] = [
  { id: uuid('5c00', 1), name: 'Annual Tax Preparation' },
  { id: uuid('5c00', 2), name: 'Bookkeeping' },
  { id: uuid('5c00', 3), name: 'Payroll' },
];
const [TAX, BOOKS, PAYROLL] = SERVICES as [ScheduleService, ScheduleService, ScheduleService];
const SERVICE_OF_TYPE: Partial<Record<ComplianceDeadline['type'], ScheduleService>> = {
  TAX_FILING: TAX,
  BOOKKEEPING: BOOKS,
  PAYROLL,
};
const servicesOf = (clientId: string) => {
  const client = CLIENTS.find((c) => c.id === clientId);
  if (!client) throw fail(404, 'NOT_FOUND', 'That client was not found.');
  return client.accountType === 'BUSINESS' ? SERVICES : [TAX];
};

/**
 * A spec's switch (sessionStorage 'firmivra-mock:compliance-schedule-ran' = 'on'): the scheduled
 * reminder of the deadline went out before.
 */
const scheduleRan = () =>
  typeof window !== 'undefined' &&
  window.sessionStorage.getItem('firmivra-mock:compliance-schedule-ran') === 'on';

/**
 * A spec's switch (sessionStorage 'firmivra-mock:compliance-other-person' = 'on'): someone else
 * reassigned the deadline and saved a Payroll default while this page was open.
 */
const otherPerson = () =>
  typeof window !== 'undefined' &&
  sessionStorage.getItem('firmivra-mock:compliance-other-person') === 'on';

type Source = 'portal' | 'client' | 'intake';
const OPEN: readonly string[] = ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'];

/** D04: the reminders a deadline has, as the API: the firm default while it follows it and is open. */
export const followDefault = (deadlines: ComplianceDeadline[], settings: ComplianceSettings) => {
  for (const d of deadlines) {
    if (d.remindersInherited && !d.archived && OPEN.includes(d.status)) {
      d.reminders = structuredClone(settings.defaultReminders);
    }
  }
};

export function createSchedulesMock({
  run,
  find,
  touch,
  settings,
  staffBlocked,
  officialDueOn: officialDueOf,
  scheduledTarget,
}: Context) {
  const firm = new Map<string, ServiceSchedule>([
    [BOOKS.id, { cadence: 'MONTHLY', dayOfMonth: 15 }],
  ]);
  const clients = new Map<string, ServiceSchedule>();
  const key = (clientId: string, serviceId: string, source: Source) =>
    `${clientId}:${serviceId}:${source}`;
  // Acme chose its bookkeeping day in the portal; another business answered its intake.
  clients.set(key(CLIENTS[5]!.id, BOOKS.id, 'portal'), { cadence: 'MONTHLY', dayOfMonth: 10 });
  clients.set(key(CLIENTS[3]!.id, BOOKS.id, 'intake'), { cadence: 'QUARTERLY', dayOfMonth: 31 });

  const itemOf = (clientId: string, service: ScheduleService) => {
    const from = (source: Source) => clients.get(key(clientId, service.id, source)) ?? null;
    const all = {
      portal: from('portal'),
      client: from('client'),
      intake: from('intake'),
      firmDefault: firm.get(service.id) ?? null,
    };
    return { service, ...all, ...effectiveSchedule(all) };
  };
  /** The schedule that counts for a deadline, by the service its type is for. */
  const scheduleOf = (d: ComplianceDeadline) => {
    const wanted = SERVICE_OF_TYPE[d.type];
    return wanted && servicesOf(d.client.id).includes(wanted)
      ? itemOf(d.client.id, wanted)
      : { service: null, source: 'AUTHORITY' as const, schedule: null };
  };
  const clientList = (clientId: string): ClientServiceSchedules => ({
    clientId,
    items: servicesOf(clientId).map((s) => itemOf(clientId, s)),
  });
  const firmList = (): FirmServiceScheduleList => ({
    items: SERVICES.map((service) => ({
      service,
      schedule:
        firm.get(service.id) ??
        (otherPerson() && service.id === PAYROLL.id
          ? { cadence: 'QUARTERLY' as const, dayOfMonth: 20 }
          : null),
      updatedAt: null,
    })),
  });
  const known = (list: ScheduleService[], serviceId: string) => {
    if (!list.some((s) => s.id === serviceId)) {
      throw fail(404, 'NOT_FOUND', 'That service was not found.');
    }
  };

  // ---------- Send Reminder Now ----------
  const history = new Map<string, ReminderSend[]>();
  const requests = new Map<string, SendReminderNowResult>();
  const email = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@firm.test`;
  let sent = 0;
  const staffOf = (who: { userId: string; name: string } | null): ReminderNowPreview['staff'] =>
    who && {
      id: who.userId,
      name: who.name,
      email: email(who.name),
      channels: ['IN_APP', 'EMAIL'],
    };
  const assigneeOf = (d: ComplianceDeadline) =>
    d.assignedTo && otherPerson()
      ? { userId: uuid('5e00', 1), name: 'Nora Newowner (fake)' }
      : d.assignedTo;
  const sentOnSchedule = (d: ComplianceDeadline): ReminderSend[] =>
    d.assignedTo && scheduleRan()
      ? (['IN_APP', 'EMAIL'] as const).map((channel, i) => ({
          id: uuid('5d01', i + 1),
          sentAt: '2026-12-29T14:00:00.000Z',
          sentBy: null,
          to: 'STAFF',
          recipient: d.assignedTo!.name,
          channel,
          status: 'SENT',
          deliveredLaterAt: null,
        }))
      : [];
  const preview = (d: ComplianceDeadline): ReminderNowPreview => ({
    deadlineId: d.id,
    blocked: d.archived
      ? 'ARCHIVED'
      : !OPEN.includes(d.status)
        ? 'CLOSED'
        : d.assignedTo
          ? null
          : 'NO_ASSIGNEE',
    staff: staffOf(assigneeOf(d)),
    client: d.clientVisible
      ? {
          id: d.client.id,
          name: d.client.displayName,
          email: 'main.login@client.test',
          channels: ['IN_APP', 'EMAIL'],
        }
      : null,
    clientBlocked: d.clientVisible ? null : 'NOT_VISIBLE',
    history: [...(history.get(d.id) ?? []), ...sentOnSchedule(d)],
  });
  const restoreDefaultReminders = (deadlineId: string) =>
    run(() => {
      const d = find(deadlineId);
      d.remindersInherited = true;
      d.reminders = structuredClone(settings().defaultReminders);
      return touch(d);
    });

  const calls = {
    firmSchedules: () => run(firmList),
    saveFirmSchedule: (serviceId, body) =>
      run(() => {
        staffBlocked();
        known(SERVICES, serviceId);
        firm.set(serviceId, parseInput(ServiceSchedule, body));
        return firmList();
      }),
    removeFirmSchedule: (serviceId) =>
      run(() => {
        staffBlocked();
        known(SERVICES, serviceId);
        firm.delete(serviceId);
        return firmList();
      }),
    clientSchedules: (clientId) => run(() => clientList(clientId)),
    saveClientSchedule: (clientId, serviceId, body) =>
      run(() => {
        staffBlocked();
        known(servicesOf(clientId), serviceId);
        clients.set(key(clientId, serviceId, 'client'), parseInput(ServiceSchedule, body));
        return clientList(clientId);
      }),
    removeClientSchedule: (clientId, serviceId) =>
      run(() => {
        staffBlocked();
        known(servicesOf(clientId), serviceId);
        clients.delete(key(clientId, serviceId, 'client'));
        return clientList(clientId);
      }),
    deadlineTarget: (deadlineId) =>
      run(() => {
        const d = find(deadlineId);
        const officialDueOn = officialDueOf(d);
        const item = scheduleOf(d);
        const target = scheduledTarget(d, item) ?? { on: officialDueOn, source: item.source };
        return {
          deadlineId: d.id,
          service: item.service,
          source: target.source,
          schedule: item.schedule,
          targetOn: target.on,
          officialDueOn,
        };
      }),
    useDefaultReminders: restoreDefaultReminders,
    reminderNowPreview: (deadlineId) => run(() => preview(find(deadlineId))),
    sendReminderNow: (deadlineId, body) =>
      run(() => {
        staffBlocked();
        const input = parseInput(SendReminderNowRequest, body);
        const p = preview(find(deadlineId));
        const before = requests.get(input.requestId);
        if (before) return before;
        if (p.blocked || !p.staff) {
          throw fail(409, 'REMINDER_BLOCKED', 'This reminder cannot be sent.');
        }
        if (
          p.staff.id !== input.staffUserId ||
          (input.clientAccountId !== null && p.client?.id !== input.clientAccountId)
        ) {
          throw fail(409, 'RECIPIENT_CHANGED', 'Who gets this reminder changed.');
        }
        const to = [
          { to: 'STAFF' as const, who: p.staff },
          ...(input.clientAccountId && p.client ? [{ to: 'CLIENT' as const, who: p.client }] : []),
        ];
        const result: SendReminderNowResult = {
          requestId: input.requestId,
          results: to.flatMap(({ to: side, who }) =>
            who.channels.map((channel) => ({
              to: side,
              recipient: who.name,
              channel,
              status: 'SENT' as const,
            })),
          ),
          failed: 0,
        };
        requests.set(input.requestId, result);
        history.set(deadlineId, [
          ...result.results.map((r) => ({
            id: uuid('5d00', (sent += 1)),
            sentAt: nowIso(),
            sentBy: mockMe.name,
            to: r.to,
            recipient: r.recipient,
            channel: r.channel,
            status: r.status,
            deliveredLaterAt: null,
          })),
          ...(history.get(deadlineId) ?? []),
        ]);
        return result;
      }),
  } satisfies Partial<ComplianceClient>;
  return { calls, scheduleOf };
}
