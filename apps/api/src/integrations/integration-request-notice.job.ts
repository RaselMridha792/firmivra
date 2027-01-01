import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import type { IntegrationRequestNoticeSkip, IntegrationRequestStatus } from '@firmivra/types';
import { inJobSlot } from '../common/job-slots.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import {
  INTEGRATION_REQUEST_ACTIONS as ACTIONS,
  INTEGRATION_REQUEST_ENTITY as ENTITY,
  INTEGRATION_REQUEST_NOTICE_EVENT as EVENT,
  NoticeMeta,
  StatusChangeMeta,
} from './integration-request-notices.js';

/** The job's advisory lock key: fixed, in a range no other module uses ("R55" = 0x5537). */
export const INTEGRATION_REQUEST_NOTICE_LOCK_KEY = 0x5537_0056;
/** How often the job looks for decisions whose notice is due. */
export const INTEGRATION_REQUEST_NOTICE_INTERVAL_MS = 60_000;
/** A decision older than this is never told any more (the job was down that long). */
export const INTEGRATION_REQUEST_NOTICE_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** Decisions read per run; the rest wait for the next one. */
const BATCH = 200;
/** The lock's transaction is capped at 30 s; a run stops starting work here. */
const BUDGET_MS = 20_000;

/**
 * INTEGRATION_REQUEST_NOTICE_JOBS=on|off: run the job in this API task. Default on, off under
 * NODE_ENV=test (tests call `run()` themselves). Any other value is refused at boot.
 */
export function integrationRequestNoticeJobsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.INTEGRATION_REQUEST_NOTICE_JOBS;
  if (value === undefined || value === '') return env.NODE_ENV !== 'test';
  if (value === 'on' || value === 'off') return value === 'on';
  throw new Error('INTEGRATION_REQUEST_NOTICE_JOBS must be "on" or "off"');
}

export interface IntegrationRequestNoticeJobOptions {
  now?: Date;
  /** Only these requests (tests); otherwise every due decision. */
  requestIds?: string[];
}
export type IntegrationRequestNoticeJobResult =
  { skipped: true } | { skipped: false; sent: number; notSent: number };

/** A decision whose notice is due: a status change to Available or Declined, not yet answered. */
interface DueDecision {
  id: string;
  requestId: string;
  businessId: string;
  to: IntegrationRequestStatus;
  label: string | null;
  /** A later decision on the same request answers for it. */
  superseded: boolean;
  /** The status the requester was last told, if any. */
  lastTold: IntegrationRequestStatus | null;
}

type Outcome =
  | { sent: true; recipient: string; notificationId: string }
  | { sent: false; recipient: string | null; reason: IntegrationRequestNoticeSkip };

/**
 * Integrations Review 3 (R07, O13): tells a firm's requester when Firmivra marks their integration
 * request Available or Declined, and only then. A Super Admin's change is saved in admin scope with
 * a platform audit row (AdminIntegrationRequestsService); the admin site never opens a firm's
 * scope, so this job, the platform's, sends the notice in the firm's own scope through the
 * Notifier: one bell item for the requester while they are an ACTIVE member, no email, keyed by the
 * decision so a retry never writes a second. Each due decision gets exactly one answer in the
 * audit trail: notice_sent (recipient, event, channel, the bell item) or notice_skipped with the
 * reason: the requester is no longer an active member, the status moved on before it went out
 * (the later change decides), or they were already told that status. Under a Postgres advisory
 * lock, so one API task runs it; a request's trouble is logged with ids only and never stops the
 * others.
 */
@Injectable()
export class IntegrationRequestNoticeJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('IntegrationRequestNoticeJob');
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly notifier: Notifier,
  ) {}

  onApplicationBootstrap(): void {
    if (integrationRequestNoticeJobsOn()) this.start();
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  start(intervalMs = INTEGRATION_REQUEST_NOTICE_INTERVAL_MS): void {
    if (this.timers.length > 0) return;
    this.timers = [
      setTimeout(() => void this.tick(), 15_000),
      setInterval(() => void this.tick(), intervalMs),
    ];
    for (const timer of this.timers) timer.unref();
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

  async run(
    options: IntegrationRequestNoticeJobOptions = {},
  ): Promise<IntegrationRequestNoticeJobResult> {
    const result = await this.database.withScope(
      { kind: 'platform' },
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${INTEGRATION_REQUEST_NOTICE_LOCK_KEY}::bigint) AS locked`;
        if (!row?.locked) return null;
        const deadline = Date.now() + BUDGET_MS;
        const due = await this.dueDecisions(tx, options.now ?? new Date(), options.requestIds);
        let sent = 0;
        let notSent = 0;
        for (const decision of due) {
          if (Date.now() > deadline) break;
          try {
            const outcome = await this.answer(decision);
            if (!outcome) continue;
            await this.record(decision, outcome);
            if (outcome.sent) sent += 1;
            else notSent += 1;
          } catch (error) {
            // Not answered: the next run tries again (the bell item's key keeps it to one).
            this.logger.warn(
              `decision ${decision.id} on request ${decision.requestId} failed (${errorName(error)})`,
            );
          }
        }
        return { sent, notSent };
      },
      { timeout: 30_000 },
    );
    return result ? { skipped: false, ...result } : { skipped: true };
  }

  /** The decisions still to answer, oldest first, from the platform's own audit rows. */
  private async dueDecisions(
    tx: TxClient,
    now: Date,
    requestIds?: string[],
  ): Promise<DueDecision[]> {
    const decisions = await tx.auditLog.findMany({
      where: {
        businessId: null,
        category: 'INTEGRATION',
        action: ACTIONS.statusChanged,
        entityType: ENTITY,
        createdAt: { gte: new Date(now.getTime() - INTEGRATION_REQUEST_NOTICE_WINDOW_MS) },
        metadata: { path: ['noticeDue'], equals: true },
        ...(requestIds ? { entityId: { in: requestIds } } : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: BATCH,
      select: {
        id: true,
        entityId: true,
        subjectBusinessId: true,
        metadata: true,
        targetLabel: true,
      },
    });
    if (decisions.length === 0) return [];
    const ids = [...new Set(decisions.map((d) => d.entityId).filter((id): id is string => !!id))];
    const notices = await tx.auditLog.findMany({
      where: {
        businessId: null,
        category: 'INTEGRATION',
        action: { in: [ACTIONS.noticeSent, ACTIONS.noticeSkipped] },
        entityType: ENTITY,
        entityId: { in: ids },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { action: true, entityId: true, parentEventId: true, metadata: true },
    });
    const answered = new Set(notices.map((n) => n.parentEventId));
    const lastTold = new Map<string, IntegrationRequestStatus>();
    for (const n of notices) {
      const meta = NoticeMeta.safeParse(n.metadata);
      if (n.action === ACTIONS.noticeSent && n.entityId && meta.success)
        lastTold.set(n.entityId, meta.data.status);
    }
    // Oldest first, so the last one seen for a request is its latest decision.
    const latest = new Map<string, string>();
    for (const d of decisions) if (d.entityId) latest.set(d.entityId, d.id);
    return decisions.flatMap((d) => {
      const meta = StatusChangeMeta.safeParse(d.metadata);
      if (answered.has(d.id) || !d.entityId || !d.subjectBusinessId || !meta.success) return [];
      return [
        {
          id: d.id,
          requestId: d.entityId,
          businessId: d.subjectBusinessId,
          to: meta.data.to,
          label: d.targetLabel,
          superseded: latest.get(d.entityId) !== d.id,
          lastTold: lastTold.get(d.entityId) ?? null,
        },
      ];
    });
  }

  /** The request's status and requester now, in the firm's own scope. */
  private state(businessId: string, requestId: string) {
    return this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      const r = await tx.integrationRequest.findFirst({
        where: { id: requestId, businessId },
        select: { status: true, requestedByUserId: true },
      });
      if (!r) return null;
      const member = await tx.membership.findFirst({
        where: { businessId, userId: r.requestedByUserId, status: 'ACTIVE' },
        select: { id: true },
      });
      return { status: r.status, requester: r.requestedByUserId, active: member !== null };
    });
  }

  /** Sends the decision's notice or says why not; null when it must be tried again. */
  private async answer(d: DueDecision): Promise<Outcome | null> {
    const before = await this.state(d.businessId, d.requestId);
    const requester = before?.requester ?? null;
    if (d.superseded || !before || before.status !== d.to)
      return { sent: false, recipient: requester, reason: 'STATUS_CHANGED' };
    if (d.lastTold === d.to) return { sent: false, recipient: requester, reason: 'ALREADY_TOLD' };
    if (!before.active) return { sent: false, recipient: requester, reason: 'REQUESTER_INACTIVE' };

    const eventKey = `${EVENT}:${d.id}`;
    const result = await this.notifier.notify({
      businessId: d.businessId,
      event: EVENT,
      recordId: d.requestId,
      eventKey,
    });
    if (result.failed) return null;
    // Written now, or by an earlier run whose answer was not recorded.
    const item = await this.database.forBusiness(d.businessId).notification.findFirst({
      where: { businessId: d.businessId, recipientUserId: before.requester, eventKey },
      select: { id: true },
    });
    if (item) return { sent: true, recipient: before.requester, notificationId: item.id };
    // Nobody was reached: the status or the membership changed meanwhile.
    const after = await this.state(d.businessId, d.requestId);
    if (!after || after.status !== d.to)
      return { sent: false, recipient: requester, reason: 'STATUS_CHANGED' };
    if (!after.active) return { sent: false, recipient: requester, reason: 'REQUESTER_INACTIVE' };
    return null;
  }

  /** The decision's answer in the audit trail: a platform row naming the decision it answers. */
  private async record(d: DueDecision, outcome: Outcome): Promise<void> {
    const metadata: NoticeMeta = outcome.sent
      ? { status: d.to, event: EVENT, channel: 'IN_APP', notificationId: outcome.notificationId }
      : { status: d.to, reason: outcome.reason };
    await this.database.forPlatform().auditLog.create({
      data: {
        businessId: null,
        actorUserId: null,
        action: outcome.sent ? ACTIONS.noticeSent : ACTIONS.noticeSkipped,
        entityType: ENTITY,
        entityId: d.requestId,
        metadata,
        category: 'INTEGRATION',
        severity: 'INFO',
        outcome: 'SUCCESS',
        actorType: 'SYSTEM',
        actorName: 'Firmivra platform',
        actorRole: 'System',
        targetLabel: d.label,
        subjectBusinessId: d.businessId,
        subjectUserId: outcome.recipient,
        parentEventId: d.id,
      },
    });
  }
}
