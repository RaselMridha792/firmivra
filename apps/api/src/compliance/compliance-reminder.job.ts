import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type { ComplianceReminderOut } from '@firmivra/types';
import { inJobSlot } from '../common/job-slots.js';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { addDays, zonedDate, zonedInstant } from '../appointments/calendar.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { effectiveReminders, loadSettings } from './compliance.mappers.js';
import {
  CLIENT_EVENT,
  CREATED_EVENT,
  managerTargets,
  nameId,
  PAST_DUE_EVENT,
  reminderAudience,
  reminderItem,
  STAFF_EVENT,
  type Target,
} from './compliance-reminder-audience.js';
import {
  DAY_MS,
  dateSelect,
  daysBetween,
  effectiveDue,
  inFirm,
  isoDay,
  OPEN_STATUSES,
  parseDay,
} from './compliance.shared.js';

/** The job's advisory lock key: fixed, in a range no other module uses. */
export const COMPLIANCE_REMINDER_LOCK_KEY = 0x5291_0001;
/** A reminder goes out on its day from this time (the firm's time zone), not at midnight. */
export const COMPLIANCE_REMINDER_FROM_MINUTES = 9 * 60;
export const COMPLIANCE_REMINDER_INTERVAL_MS = 15 * 60_000;
/** Deadlines read at once. */
const PAGE = 100;
/** The lock's transaction is capped at 30 s; a run stops starting work here. */
const BUDGET_MS = 20_000;
/** A past due notice missed on its day (or switched on later) still goes out this long after. */
const PAST_DUE_CATCH_UP_DAYS = 30;
/** A new recurring deadline is announced while it is this new. */
const NEW_FOR_MS = 2 * DAY_MS;

/**
 * COMPLIANCE_JOBS=on|off: run the job in this API task. Default on, off under NODE_ENV=test (tests
 * call `run()` themselves). Any other value is refused at boot, so a typo never leaves it on.
 */
export function complianceJobsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.COMPLIANCE_JOBS;
  if (value === undefined || value === '') return env.NODE_ENV !== 'test';
  if (value === 'on' || value === 'off') return value === 'on';
  throw new Error('COMPLIANCE_JOBS must be "on" or "off"');
}

export interface ComplianceReminderJobOptions {
  now?: Date;
  /** Only these firms (tests); otherwise every ACTIVE firm. */
  businessIds?: string[];
}
export type ComplianceReminderJobResult = { skipped: true } | { skipped: false; reminded: number };

/** A deadline whose reminder falls on the firm's day, or that is past due. */
interface Due {
  id: string;
  clientId: string;
  /** The date the reminders count back from (YYYY-MM-DD). */
  countFrom: string;
  /** The same key never reaches a person twice. */
  key: string;
  channels: ComplianceReminderOut['channels'];
  /** What the audit entry says of it. */
  detail: { daysBefore: number } | { notice: Notice; daysPastDue: number };
  remindClient: boolean;
  notice?: Notice;
}
type Notice = 'PAST_DUE' | 'ESCALATED';
type Outcome = {
  channel: 'IN_APP' | 'EMAIL' | 'SMS';
  status: 'SENT' | 'FAILED';
  errorCode: string | null;
};

/**
 * Compliance Review 3: sends the reminders saved on each open deadline, or the firm's default while
 * the deadline inherits it, on the firm's own day from COMPLIANCE_REMINDER_FROM_MINUTES. The day
 * counts back from the extended filing date, else the due date, as the deadline's page shows it.
 *
 * It reaches who Send Reminder Now reaches: the assigned member and, only when the recurring
 * definition says to remind the client, the client's main login while they can see the deadline.
 * Each gets a bell item, and an email unless the reminder is in-app only. The bell item is what
 * makes it go once, so an email reminder has one too. There is no text for it yet: a reminder by
 * SMS is recorded as not sent, and the bell item still goes out.
 *
 * Once per deadline, date, reminder day and person: the Notifier's key names all four, and each
 * record's id is made from them. So nothing depends on the reminder's row, which is replaced each
 * time reminders are saved. An email that failed is retried by the outbox; a later run adds the
 * record that it was sent. A day that has passed is not caught up.
 *
 * When the firm's settings or the recurring definition ask for them, it also sends the past due
 * notice (the assigned member, or the Owners and Admins when nobody can get it), the escalation to
 * the Owners and Admins after the firm's number of days, and a bell item for a new recurring
 * deadline. Each goes once per deadline and date, and only while the deadline is open.
 */
@Injectable()
export class ComplianceReminderJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ComplianceReminderJob');
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
  ) {}

  onApplicationBootstrap(): void {
    if (complianceJobsOn()) this.start();
  }

  onModuleDestroy(): void {
    this.stop();
  }

  start(intervalMs = COMPLIANCE_REMINDER_INTERVAL_MS): void {
    if (this.timers.length > 0) return;
    this.timers = [
      setTimeout(() => void this.tick(), 45_000),
      setInterval(() => void this.tick(), intervalMs),
    ];
    for (const timer of this.timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  /** A timer's run: never rejects. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await inJobSlot(() => this.run());
    } catch (error) {
      this.logger.error(`tick failed (${errorName(error)})`);
    } finally {
      this.running = false;
    }
  }

  /** One run under the lock; `{ skipped: true }` when another task holds it. */
  async run(options: ComplianceReminderJobOptions = {}): Promise<ComplianceReminderJobResult> {
    const now = options.now ?? new Date();
    return this.database.withScope(
      { kind: 'platform' },
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${COMPLIANCE_REMINDER_LOCK_KEY}::bigint) AS locked`;
        if (!row?.locked) return { skipped: true } as const;
        const stop = Date.now() + BUDGET_MS;
        const firms = await this.database.forPlatform().business.findMany({
          where: {
            status: 'ACTIVE',
            ...(options.businessIds ? { id: { in: options.businessIds } } : {}),
          },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        let reminded = 0;
        for (const { id: businessId } of firms) {
          if (Date.now() > stop) break;
          try {
            for (const list of [this.dueToday(businessId, now), this.pastDue(businessId, now)]) {
              for await (const due of list) {
                if (Date.now() > stop) break;
                reminded += await this.remind(businessId, due).catch((error: unknown) => {
                  this.logger.warn(`deadline ${due.id} failed (${errorName(error)})`);
                  return 0;
                });
              }
            }
            await this.announceNew(businessId, now, stop);
          } catch (error) {
            // One firm's trouble never stops the others; ids only.
            this.logger.warn(`firm ${businessId} failed (${errorName(error)})`);
          }
        }
        return { skipped: false, reminded } as const;
      },
      { timeout: 30_000 },
    );
  }

  /** The firm's open deadlines with a reminder on its today, page by page. */
  private async *dueToday(businessId: string, now: Date): AsyncGenerator<Due> {
    const firm = await inFirm(this.database, businessId, async (tx) => {
      const today = await openDay(tx, businessId, now);
      if (!today) return null;
      const settings = await loadSettings(tx, businessId);
      const own = await tx.complianceDeadlineReminder.findMany({
        where: { businessId },
        distinct: ['daysBefore'],
        select: { daysBefore: true },
      });
      const days = new Set([...own, ...settings.defaultReminders].map((r) => r.daysBefore));
      return { today, settings, dates: [...days].map((n) => parseDay(addDays(today, n))) };
    });
    if (!firm || firm.dates.length === 0) return;
    const where: Prisma.ComplianceDeadlineWhereInput = {
      businessId,
      archivedAt: null,
      status: { in: [...OPEN_STATUSES] },
      client: { archivedAt: null },
      OR: [
        { extendedDueOn: { in: firm.dates } },
        { extendedDueOn: null, dueOn: { in: firm.dates } },
      ],
    };
    for (let after: string | null = null; ;) {
      const rows: DueRow[] = await this.database
        .forBusiness(businessId)
        .complianceDeadline.findMany({
          where: after ? { AND: [where, { id: { gt: after } }] } : where,
          select: dueSelect,
          orderBy: { id: 'asc' },
          take: PAGE,
        });
      for (const d of rows) {
        const countFrom = isoDay(d.extendedDueOn ?? d.dueOn);
        const rule = effectiveReminders(d, firm.settings).find(
          (r) => addDays(countFrom, -r.daysBefore) === firm.today,
        );
        if (!rule) continue;
        yield {
          id: d.id,
          clientId: d.clientId,
          countFrom,
          key: `compliance-deadline.scheduled:${d.id}:${countFrom}:${rule.daysBefore}`,
          channels: rule.channels,
          detail: { daysBefore: rule.daysBefore },
          remindClient: d.recurrence?.remindClient ?? false,
        };
      }
      if (rows.length < PAGE) return;
      after = rows.at(-1)!.id;
    }
  }

  /** The firm's open deadlines past due on its today that somebody is still to be told about. */
  private async *pastDue(businessId: string, now: Date): AsyncGenerator<Due> {
    const firm = await inFirm(this.database, businessId, async (tx) => {
      const today = await openDay(tx, businessId, now);
      return today && { today: parseDay(today), settings: await loadSettings(tx, businessId) };
    });
    if (!firm) return;
    const { today, settings } = firm;
    const { escalateAfterDays } = settings;
    const passed = {
      gte: new Date(today.getTime() - (escalateAfterDays + PAST_DUE_CATCH_UP_DAYS) * DAY_MS),
      lt: today,
    };
    const where: Prisma.ComplianceDeadlineWhereInput = {
      businessId,
      archivedAt: null,
      status: { in: [...OPEN_STATUSES] },
      client: { archivedAt: null },
      OR: [{ extendedDueOn: passed }, { extendedDueOn: null, dueOn: passed }],
      ...(settings.sendPastDueNotice || settings.escalateToManager
        ? {}
        : { recurrence: { OR: [{ sendPastDueNotice: true }, { escalateToManager: true }] } }),
    };
    for (let after: string | null = null; ;) {
      const db = this.database.forBusiness(businessId);
      const rows: PastDueRow[] = await db.complianceDeadline.findMany({
        where: after ? { AND: [where, { id: { gt: after } }] } : where,
        select: pastDueSelect,
        orderBy: { id: 'asc' },
        take: PAGE,
      });
      const found = rows.flatMap((d): Due[] => {
        const due = effectiveDue(d);
        const daysPastDue = daysBetween(due, today);
        const countFrom = isoDay(due);
        const item = (notice: Notice): Due => ({
          id: d.id,
          clientId: d.clientId,
          countFrom,
          key: `compliance-deadline.${notice === 'PAST_DUE' ? 'past-due' : 'escalated'}:${d.id}:${countFrom}`,
          channels: ['EMAIL'],
          detail: { notice, daysPastDue },
          remindClient: false,
          notice,
        });
        const on = (from: number) =>
          daysPastDue >= from && daysPastDue < from + PAST_DUE_CATCH_UP_DAYS;
        return [
          ...(on(1) && (settings.sendPastDueNotice || d.recurrence?.sendPastDueNotice)
            ? [item('PAST_DUE')]
            : []),
          ...(on(escalateAfterDays) &&
          (settings.escalateToManager || d.recurrence?.escalateToManager)
            ? [item('ESCALATED')]
            : []),
        ];
      });
      // Told on an earlier day: done. Told today: looked at again, as a reminder is on its day.
      const told = found.length
        ? await db.notification.findMany({
            where: {
              businessId,
              eventKey: { in: found.map((x) => x.key) },
              createdAt: { lt: new Date(now.getTime() - DAY_MS) },
            },
            select: { eventKey: true },
          })
        : [];
      const done = new Set(told.map((x) => x.eventKey));
      yield* found.filter((x) => !done.has(x.key));
      if (rows.length < PAGE) return;
      after = rows.at(-1)!.id;
    }
  }

  /** A bell item for each new deadline of a recurring definition that says to notify the team. */
  private async announceNew(businessId: string, now: Date, stop: number): Promise<void> {
    const db = this.database.forBusiness(businessId);
    const key = (id: string) => `compliance-deadline.created:${id}`;
    const rows = await db.complianceDeadline.findMany({
      where: {
        businessId,
        archivedAt: null,
        status: { in: [...OPEN_STATUSES] },
        client: { archivedAt: null },
        createdAt: { gte: new Date(now.getTime() - NEW_FOR_MS) },
        recurrence: { notifyTeam: true },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (rows.length === 0) return;
    const told = await db.notification.findMany({
      where: { businessId, eventKey: { in: rows.map((d) => key(d.id)) } },
      select: { eventKey: true },
    });
    const done = new Set(told.map((x) => x.eventKey));
    for (const { id } of rows) {
      if (Date.now() > stop) return;
      if (done.has(key(id))) continue;
      await this.notifier.notify({
        businessId,
        event: CREATED_EVENT,
        recordId: id,
        eventKey: key(id),
      });
    }
  }

  /** Sends one deadline's reminder to each person it has not reached; how many it newly reached. */
  private async remind(businessId: string, due: Due): Promise<number> {
    const { who, managers } = await inFirm(this.database, businessId, async (tx) => {
      const who = await reminderAudience(tx, businessId, { businessId, id: due.id });
      const escalate = due.notice === 'ESCALATED' || (due.notice && !who?.staff);
      return { who, managers: escalate ? await managerTargets(tx, businessId) : null };
    });
    if (!who || who.blocked === 'CLOSED' || who.blocked === 'ARCHIVED') return 0;
    let reached = 0;
    for (const target of managers ?? [who.staff, due.remindClient ? who.client : null]) {
      if (target && (await this.reach(businessId, due, target))) reached++;
    }
    return reached;
  }

  /** True when this call wrote the person's bell item. */
  private async reach(businessId: string, due: Due, target: Target): Promise<boolean> {
    const { id, key, channels } = due;
    const email = channels.includes('EMAIL');
    let item = await reminderItem(this.database, businessId, key, target.userId);
    let written = false;
    if (!item) {
      const staff = target.to === 'STAFF';
      const result = await this.notifier.notify({
        businessId,
        event: due.notice ? PAST_DUE_EVENT : staff ? STAFF_EVENT : CLIENT_EVENT,
        recordId: id,
        eventKey: key,
        channels: { inApp: true, email, sms: false },
        ...(staff ? { toUserIds: [target.userId] } : {}),
      });
      written = result.written > 0;
      item = await reminderItem(this.database, businessId, key, target.userId);
      // Not written (the database failed, or it closed meanwhile): the next run looks again.
      if (!item) return false;
    }
    const outcomes: Outcome[] = [{ channel: 'IN_APP', status: 'SENT', errorCode: null }];
    const delivery = item.delivery?.status;
    if (item.delivery?.taken) {
      outcomes.push({ channel: 'EMAIL', status: 'SENT', errorCode: null });
    } else if (delivery === 'FAILED' || delivery === 'SKIPPED') {
      const errorCode = delivery === 'SKIPPED' ? 'SKIPPED' : 'NOT_DELIVERED';
      outcomes.push({ channel: 'EMAIL', status: 'FAILED', errorCode });
    }
    if (channels.includes('SMS')) {
      outcomes.push({ channel: 'SMS', status: 'FAILED', errorCode: 'NOT_AVAILABLE' });
    }
    await this.record(businessId, due, target, outcomes);
    return written;
  }

  /** Adds the records that are not there yet, with one audit entry for them. */
  private async record(
    businessId: string,
    due: Due,
    target: Target,
    outcomes: Outcome[],
  ): Promise<void> {
    const rows = outcomes.map((o) => ({
      id: nameId([due.key, target.id, o.channel, o.errorCode ?? 'SENT']),
      businessId,
      deadlineId: due.id,
      kind: 'SCHEDULED' as const,
      firedFor: parseDay(due.countFrom),
      ...o,
      ...(target.to === 'STAFF'
        ? { recipientUserId: target.id }
        : { recipientClientAccountId: target.id }),
    }));
    await inFirm(this.database, businessId, async (tx) => {
      const added = await tx.complianceReminderSend.createManyAndReturn({
        data: rows,
        skipDuplicates: true,
        select: { channel: true, status: true },
      });
      if (added.length === 0) return;
      await this.audit.logIn(
        tx,
        'compliance.deadline.reminder-sent',
        { type: 'compliance_deadline', id: due.id },
        {
          actor: 'job',
          clientId: due.clientId,
          to: target.to,
          recipientId: target.id,
          ...due.detail,
          outcomes: added,
        },
        { businessId },
      );
    });
  }
}

const dueSelect = {
  id: true,
  clientId: true,
  dueOn: true,
  extendedDueOn: true,
  status: true,
  archivedAt: true,
  remindersInherited: true,
  reminders: { select: { daysBefore: true, inApp: true, channels: true } },
  recurrence: { select: { remindClient: true } },
} satisfies Prisma.ComplianceDeadlineSelect;
type DueRow = Prisma.ComplianceDeadlineGetPayload<{ select: typeof dueSelect }>;

const pastDueSelect = {
  ...dateSelect,
  id: true,
  clientId: true,
  recurrence: { select: { holidayRule: true, sendPastDueNotice: true, escalateToManager: true } },
} satisfies Prisma.ComplianceDeadlineSelect;
type PastDueRow = Prisma.ComplianceDeadlineGetPayload<{ select: typeof pastDueSelect }>;

/** The firm's today once reminders may go out (COMPLIANCE_REMINDER_FROM_MINUTES), else null. */
async function openDay(tx: TxClient, businessId: string, now: Date): Promise<string | null> {
  const timeZone = await firmTimeZone(tx, businessId);
  const today = zonedDate(timeZone, now.getTime());
  const from = zonedInstant(timeZone, today, COMPLIANCE_REMINDER_FROM_MINUTES);
  return now.getTime() < from ? null : today;
}
