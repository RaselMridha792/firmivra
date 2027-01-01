import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import { notificationLink, type ReportRunReasonCode } from '@firmivra/types';
import { inJobSlot } from '../common/job-slots.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { NOTIFY_SERVICE, type NotifyService } from '../notify/notify.types.js';
import { ReportAccessService, type ReportTarget } from './report-access.service.js';
import { ReportsExportService } from './reports-export.service.js';
import { ruleOf } from './schedule-math.js';
import { nextFree, reportNameOf, scheduleInclude, type ScheduleShape } from './schedule-rows.js';

/** The job's advisory lock key: fixed, in a range no other module uses ("RS" = 0x5253). */
export const REPORT_SCHEDULE_LOCK_KEY = 0x5253_0001;
export const REPORT_SCHEDULE_INTERVAL_MS = 60_000;
/** A run later than this (the job was off) is skipped, never sent late. */
export const REPORT_MISSED_AFTER_MS = 60 * 60_000;
/** A run still not finished after this was cut off (a stopped task). */
export const REPORT_STUCK_AFTER_MS = 15 * 60_000;
export const REPORT_DELIVERY_ATTEMPTS = 5;
export const REPORT_DELIVERY_RETRY_MS = 5 * 60_000;
/** A delivery still waiting this long after its report was made is not sent any more. */
export const REPORT_DELIVERY_LATE_MS = 2 * 60 * 60_000;
const BATCH = 50;
const BUDGET_MS = 20_000;

/**
 * REPORT_SCHEDULES=on|off: run the job in this API task. Default on, off under NODE_ENV=test
 * (tests call `run()` themselves). Any other value is refused at boot.
 */
export function reportSchedulesOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env['REPORT_SCHEDULES'];
  if (value === undefined || value === '') return env.NODE_ENV !== 'test';
  if (value === 'on' || value === 'off') return value === 'on';
  throw new Error('REPORT_SCHEDULES must be "on" or "off"');
}

export interface ReportScheduleOptions {
  now?: Date;
  /** Only these firms (tests); otherwise every ACTIVE firm. */
  businessIds?: string[];
}
export type ReportScheduleResult =
  { skipped: true } | { skipped: false; made: number; missed: number; sent: number };

/** A run that cannot be made, with the code its history shows. */
class RunRefused extends Error {
  constructor(readonly code: ReportRunReasonCode) {
    super(code);
  }
}

const targetOf = (r: { definitionId: string | null; systemKey: string | null }): ReportTarget =>
  r.definitionId ? { kind: 'SAVED', id: r.definitionId } : { kind: 'SYSTEM', key: r.systemKey! };

/**
 * Scheduled reports (Reports Review 3 rows 02 and 03): makes each report when its time comes, as
 * the schedule's owner, then tells its recipients. Every minute, under an advisory lock, so one
 * API task runs it at a time.
 *
 * - One time, one run: taking a time moves the schedule on to its next one in the same
 *   transaction, and a schedule's time has at most one run (unique in the database).
 * - No pile of old reports: a time more than an hour past is recorded as skipped and never sent;
 *   the times between are passed over.
 * - Making and delivering are kept apart: each recipient and channel has its own row. Whether the
 *   recipient may still open the report is asked again before each send.
 * - Nobody is sent the file or a figure: the notice and the email link to the app, where the
 *   report opens under the reader's own access (Staff see only their own clients).
 * - An email the provider took is SENT; only a saved bell item is DELIVERED at once.
 * Logs carry ids and codes only.
 */
@Injectable()
export class ReportScheduleJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ReportScheduleJob');
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(NOTIFY_SERVICE) private readonly mail: NotifyService,
    @Inject(ENV) private readonly env: Env,
    private readonly notifier: Notifier,
    private readonly access: ReportAccessService,
    private readonly exports: ReportsExportService,
  ) {}

  onApplicationBootstrap(): void {
    if (reportSchedulesOn()) this.start();
  }

  onModuleDestroy(): void {
    this.stop();
  }

  start(intervalMs = REPORT_SCHEDULE_INTERVAL_MS): void {
    if (this.timers.length > 0) return;
    this.timers = [setInterval(() => void this.tick(), intervalMs)];
    for (const timer of this.timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.timers) clearInterval(timer);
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
  async run(options: ReportScheduleOptions = {}): Promise<ReportScheduleResult> {
    const now = options.now ?? new Date();
    return this.database.withScope(
      { kind: 'platform' },
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${REPORT_SCHEDULE_LOCK_KEY}::bigint) AS locked`;
        if (!row?.locked) return { skipped: true } as const;
        const deadline = Date.now() + BUDGET_MS;
        const firms = await this.database.forPlatform().business.findMany({
          where: {
            status: 'ACTIVE',
            ...(options.businessIds ? { id: { in: options.businessIds } } : {}),
          },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        const total = { made: 0, missed: 0, sent: 0 };
        for (const { id } of firms) {
          if (Date.now() > deadline) break;
          try {
            await this.runFirm(id, now, deadline, total);
          } catch (error) {
            // One firm's trouble never stops the others.
            this.logger.warn(`firm ${id} failed (${errorName(error)})`);
          }
        }
        return { skipped: false, ...total } as const;
      },
      { timeout: 30_000 },
    );
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  private async runFirm(
    businessId: string,
    now: Date,
    deadline: number,
    total: { made: number; missed: number; sent: number },
  ): Promise<void> {
    await this.closeStuck(businessId, now);
    const due = await this.inFirm(businessId, (tx) =>
      tx.reportSchedule.findMany({
        where: { businessId, active: true, deletedAt: null, nextRunAt: { lte: now } },
        orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }],
        take: BATCH,
        include: scheduleInclude,
      }),
    );
    for (const s of due) {
      if (Date.now() > deadline) return;
      try {
        const taken = await this.take(businessId, s, now);
        if (taken === 'missed') total.missed += 1;
        else if (taken && (await this.make(businessId, s, taken.runId, now))) total.made += 1;
      } catch (error) {
        // One schedule's trouble never holds up the rest.
        this.logger.warn(`schedule ${s.id} failed (${errorName(error)})`);
      }
    }
    total.sent += await this.deliver(businessId, now, deadline);
  }

  /** A run cut off by a stopped task: failed, so the history never says Queued for good. */
  private async closeStuck(businessId: string, now: Date): Promise<void> {
    const stuck = await this.inFirm(businessId, (tx) =>
      tx.reportRun.findMany({
        where: {
          businessId,
          kind: 'SCHEDULED',
          status: { in: ['QUEUED', 'RUNNING'] },
          createdAt: { lt: new Date(now.getTime() - REPORT_STUCK_AFTER_MS) },
        },
        select: { id: true, scheduleId: true },
        take: BATCH,
      }),
    );
    for (const r of stuck) await this.failRun(businessId, r.scheduleId!, r.id, 'interrupted', now);
  }

  /**
   * Takes the schedule's time: moves it on and queues its run with one delivery per recipient and
   * channel. Null when it was changed, paused or canceled meanwhile.
   */
  private take(
    businessId: string,
    s: ScheduleShape,
    now: Date,
  ): Promise<{ runId: string } | 'missed' | null> {
    const at = s.nextRunAt!;
    const missed = now.getTime() - at.getTime() > REPORT_MISSED_AFTER_MS;
    return this.inFirm(businessId, async (tx) => {
      const next = await nextFree(tx, s, ruleOf(s), now);
      const { count } = await tx.reportSchedule.updateMany({
        where: { businessId, id: s.id, active: true, deletedAt: null, nextRunAt: at },
        data: {
          nextRunAt: next,
          ...(missed
            ? { lastStatus: 'FAILED' as const, consecutiveFailures: { increment: 1 } }
            : {}),
        },
      });
      if (count !== 1) return null;
      const before = await tx.reportRun.findFirst({
        where: { businessId, scheduleId: s.id, scheduledFor: at },
        select: { id: true },
      });
      if (before) return null;
      const run = await tx.reportRun.create({
        data: {
          businessId,
          definitionId: s.definitionId,
          systemKey: s.systemKey,
          scheduleId: s.id,
          kind: 'SCHEDULED',
          scheduledFor: at,
          requestedByUserId: s.ownerUserId,
          format: s.formats[0] ?? 'CSV',
          definitionSnapshot: { title: reportNameOf(s) },
          sensitive: true,
          ...(missed
            ? {
                status: 'FAILED' as const,
                errorCode: 'missed' satisfies ReportRunReasonCode,
                finishedAt: now,
              }
            : { status: 'QUEUED' as const }),
        },
        select: { id: true },
      });
      if (missed) return 'missed';
      const members = await tx.membership.findMany({
        where: {
          businessId,
          OR: [
            { userId: { in: s.recipients.flatMap((r) => (r.userId ? [r.userId] : [])) } },
            // An address kept from before is only ever the member who signs in with it.
            {
              user: {
                email: {
                  in: s.recipients.flatMap((r) => (r.email ? [r.email] : [])),
                  mode: 'insensitive',
                },
              },
            },
          ],
        },
        select: { userId: true },
      });
      const channels = [
        ...(s.deliverInApp ? (['IN_APP'] as const) : []),
        ...(s.deliverEmail ? (['EMAIL'] as const) : []),
      ];
      await tx.reportDelivery.createMany({
        data: members.flatMap(({ userId }) =>
          channels.map((channel) => ({
            businessId,
            runId: run.id,
            recipientUserId: userId,
            channel,
          })),
        ),
      });
      return { runId: run.id };
    });
  }

  /** Makes the report as the schedule's owner may see it now. */
  private async make(
    businessId: string,
    s: ScheduleShape,
    runId: string,
    now: Date,
  ): Promise<boolean> {
    try {
      const tenant = await this.inFirm(businessId, async (tx) => {
        if (s.definitionId) {
          const live = await tx.reportDefinition.count({
            where: { businessId, id: s.definitionId, archivedAt: null },
          });
          if (live === 0) throw new RunRefused('report_unavailable');
        }
        return this.access.tenantOf(tx, businessId, s.ownerUserId);
      });
      if (!tenant) throw new RunRefused('owner_not_active');
      await this.exports.generate(
        businessId,
        tenant,
        s.ownerUserId,
        {
          target: targetOf(s),
          date: { rule: 'ROLLING', preset: s.datePreset as never },
        } as never,
        undefined,
        {
          kind: 'SCHEDULED',
          scheduleId: s.id,
          format: s.formats[0] ?? 'CSV',
          moreFormats: s.formats.slice(1),
          runId,
        },
      );
    } catch (error) {
      const code: ReportRunReasonCode =
        error instanceof RunRefused
          ? error.code
          : error instanceof ForbiddenException
            ? 'report_not_allowed'
            : error instanceof HttpException && error.getStatus() < 500
              ? 'report_unavailable'
              : 'generation_failed';
      this.logger.warn(`run ${runId} not made (${code}, ${errorName(error)})`);
      await this.failRun(businessId, s.id, runId, code, now);
      return false;
    }
    await this.inFirm(businessId, (tx) =>
      tx.reportSchedule.updateMany({
        where: { businessId, id: s.id },
        data: { lastRunAt: now, lastStatus: 'SUCCEEDED', consecutiveFailures: 0 },
      }),
    );
    return true;
  }

  /** The run failed (unless it already says why), and nothing of it is sent. */
  private failRun(
    businessId: string,
    scheduleId: string,
    runId: string,
    code: ReportRunReasonCode,
    now: Date,
  ): Promise<void> {
    return this.inFirm(businessId, async (tx) => {
      await tx.reportRun.updateMany({
        where: { businessId, id: runId, status: { in: ['QUEUED', 'RUNNING'] } },
        data: { status: 'FAILED', errorCode: code, finishedAt: now },
      });
      await tx.reportDelivery.updateMany({
        where: { businessId, runId, status: 'QUEUED' },
        data: {
          status: 'FAILED',
          errorCode: 'report_failed' satisfies ReportRunReasonCode,
          failedAt: now,
        },
      });
      await tx.reportSchedule.updateMany({
        where: { businessId, id: scheduleId },
        data: { lastRunAt: now, lastStatus: 'FAILED', consecutiveFailures: { increment: 1 } },
      });
    });
  }

  // ---------- Delivery ----------

  private async deliver(businessId: string, now: Date, deadline: number): Promise<number> {
    const waiting = await this.inFirm(businessId, (tx) =>
      tx.reportDelivery.findMany({
        where: {
          businessId,
          status: 'QUEUED',
          run: { status: 'SUCCEEDED' },
          OR: [
            { attempts: 0 },
            { updatedAt: { lte: new Date(now.getTime() - REPORT_DELIVERY_RETRY_MS) } },
          ],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: BATCH,
        include: {
          run: { include: { schedule: { select: { deliveryMessage: true } } } },
          recipient: { select: { user: { select: { name: true, email: true } } } },
        },
      }),
    );
    let sent = 0;
    for (const d of waiting) {
      if (Date.now() > deadline) break;
      try {
        if (await this.deliverOne(businessId, d, now)) sent += 1;
      } catch (error) {
        this.logger.warn(`delivery ${d.id} failed (${errorName(error)})`);
      }
    }
    return sent;
  }

  private async deliverOne(businessId: string, d: Waiting, now: Date): Promise<boolean> {
    // Claimed first, so two runs never both send it.
    const { count } = await this.inFirm(businessId, (tx) =>
      tx.reportDelivery.updateMany({
        where: { businessId, id: d.id, status: 'QUEUED', attempts: d.attempts },
        data: { attempts: { increment: 1 } },
      }),
    );
    if (count !== 1) return false;
    const set = (data: Prisma.ReportDeliveryUncheckedUpdateManyInput) =>
      this.inFirm(businessId, (tx) =>
        tx.reportDelivery.updateMany({ where: { businessId, id: d.id, status: 'QUEUED' }, data }),
      );
    const fail = async (errorCode: ReportRunReasonCode) => {
      await set({ status: 'FAILED', errorCode, failedAt: now });
      return false;
    };
    if (now.getTime() - d.run.finishedAt!.getTime() > REPORT_DELIVERY_LATE_MS)
      return fail('too_late');
    const refusal = await this.inFirm(businessId, (tx) =>
      this.access.recipientRefusal(tx, businessId, d.recipientUserId, targetOf(d.run)),
    );
    if (refusal) return fail(refusal);
    // Tried again later, up to REPORT_DELIVERY_ATTEMPTS times.
    const last = d.attempts + 1 >= REPORT_DELIVERY_ATTEMPTS;

    if (d.channel === 'IN_APP') {
      const eventKey = `report.scheduled:${d.runId}`;
      const { failed } = await this.notifier.notify({
        businessId,
        event: 'report.scheduled',
        recordId: d.runId,
        toUserIds: [d.recipientUserId],
        eventKey,
      });
      // The saved item itself is the proof (one saved by an earlier try counts too).
      const saved =
        !failed &&
        (await this.inFirm(businessId, (tx) =>
          tx.notification.count({
            where: { businessId, recipientUserId: d.recipientUserId, eventKey },
          }),
        )) > 0;
      if (saved) {
        await set({ status: 'DELIVERED', sentAt: now, deliveredAt: now });
        return true;
      }
      return last ? fail('bell_failed') : false;
    }

    const day = (at: Date | null) => at!.toISOString().slice(0, 10);
    const { title } = d.run.definitionSnapshot as { title: string };
    const page = notificationLink(
      { kind: 'report_run', id: d.runId, clientId: null },
      { site: 'firm' },
    )!;
    let accepted: Awaited<ReturnType<NotifyService['send']>>;
    try {
      accepted = await this.mail.send({
        template: 'report.scheduled',
        to: d.recipient.user.email,
        businessId,
        recipient: { userId: d.recipientUserId },
        data: {
          name: d.recipient.user.name,
          title,
          from: day(d.run.rangeFrom),
          to: day(d.run.rangeTo),
          // Templates Review 3 M17: the firm's own message, as the schedule has it now.
          ...(d.run.schedule?.deliveryMessage ? { message: d.run.schedule.deliveryMessage } : {}),
          link: `${this.env.APP_BASE_URL.replace(/\/+$/, '')}${page}`,
        },
      });
    } catch (error) {
      this.logger.warn(`email of delivery ${d.id} not sent (${errorName(error)})`);
      return last ? fail('email_failed') : false;
    }
    // Nothing went out: the person turned these emails off, or this site only logs them.
    if (!accepted) return fail('email_off');
    await set({ status: 'SENT', sentAt: now, providerMessageId: accepted.providerMessageId });
    return true;
  }
}

type Waiting = Prisma.ReportDeliveryGetPayload<{
  include: {
    run: { include: { schedule: { select: { deliveryMessage: true } } } };
    recipient: { select: { user: { select: { name: true; email: true } } } };
  };
}>;
