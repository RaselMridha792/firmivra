import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import { inJobSlot } from '../common/job-slots.js';
import { DATABASE } from '../database/database.module.js';
import { IntegrationsService } from './integrations.service.js';
import { ProviderRegistry } from './provider-registry.js';

/** The job's advisory lock key: fixed, in a range no other module uses ("R55" = 0x5537). */
export const INTEGRATION_SYNC_LOCK_KEY = 0x5537_0055;
/** How often the job looks for connections whose automatic sync is due. */
export const INTEGRATION_SYNC_JOB_INTERVAL_MS = 5 * 60_000;
/** Connections queued per firm and run; the rest wait for the next run. */
const BATCH = 25;
/** The lock's transaction is capped at 30 s; a run stops queueing here. */
const BUDGET_MS = 20_000;

/**
 * INTEGRATION_SYNC_JOBS=on|off: run the job in this API task. Default on, off under NODE_ENV=test
 * (tests call `run()` themselves). Any other value is refused at boot.
 */
export function integrationSyncJobsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.INTEGRATION_SYNC_JOBS;
  if (value === undefined || value === '') return env.NODE_ENV !== 'test';
  if (value === 'on' || value === 'off') return value === 'on';
  throw new Error('INTEGRATION_SYNC_JOBS must be "on" or "off"');
}

export interface IntegrationSyncJobOptions {
  now?: Date;
  /** Only these firms (tests); otherwise every ACTIVE firm. */
  businessIds?: string[];
  /** Wait for the queued syncs to finish (tests); otherwise they run in the background. */
  wait?: boolean;
}
export type IntegrationSyncJobResult = { skipped: true } | { skipped: false; queued: number };

/**
 * Automatic sync (Payroll Review 3 Flow-N7, and every provider on a schedule): a connection set to
 * sync on a schedule (sync mode AUTO, e.g. Payroll's "Auto-sync Completed Payrolls") is synced when
 * its next sync time comes, through its provider's adapter, exactly like Sync Now but with no
 * person behind it (runs marked automatic, audited as integration.sync_scheduled). Under a Postgres
 * advisory lock, so one API task queues; the syncs themselves run after the lock's transaction, and
 * a connection with a run still QUEUED or RUNNING is skipped (the run set is the guard). Nothing
 * syncs before a connection's first sync (its next sync time stays empty until then, R05), and a
 * paused, disconnected or failing connection, or one whose provider has no adapter that syncs, is
 * never picked. A firm's trouble is logged with ids only and never stops the others.
 */
@Injectable()
export class IntegrationSyncJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('IntegrationSyncJob');
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly integrations: IntegrationsService,
    private readonly registry: ProviderRegistry,
  ) {}

  onApplicationBootstrap(): void {
    if (integrationSyncJobsOn()) this.start();
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  start(intervalMs = INTEGRATION_SYNC_JOB_INTERVAL_MS): void {
    if (this.timers.length > 0) return;
    this.timers = [
      setTimeout(() => void this.tick(), 60_000),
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
      this.logger.error(`tick failed (${error instanceof Error ? error.name : 'Error'})`);
    } finally {
      this.running = false;
    }
  }

  async run(options: IntegrationSyncJobOptions = {}): Promise<IntegrationSyncJobResult> {
    const queued: { businessId: string; id: string; runs: { id: string; entity: string }[] }[] = [];
    const locked = await this.database.withScope(
      { kind: 'platform' },
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${INTEGRATION_SYNC_LOCK_KEY}::bigint) AS locked`;
        if (!row?.locked) return false;
        const now = options.now ?? new Date();
        const deadline = Date.now() + BUDGET_MS;
        const firms = await this.database.forPlatform().business.findMany({
          where: {
            status: 'ACTIVE',
            ...(options.businessIds ? { id: { in: options.businessIds } } : {}),
          },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        for (const { id: businessId } of firms) {
          if (Date.now() > deadline) break;
          try {
            queued.push(...(await this.queueFirm(businessId, now, deadline)));
          } catch (error) {
            this.logger.warn(
              `firm ${businessId} failed (${error instanceof Error ? error.name : 'Error'})`,
            );
          }
        }
        return true;
      },
      { timeout: 30_000 },
    );
    if (!locked) return { skipped: true };
    const syncs = queued.map((q) =>
      this.integrations.execute(q.businessId, q.id, q.runs).catch((error: unknown) => {
        this.logger.error(`Sync of ${q.id} failed to run: ${(error as Error).name}`);
      }),
    );
    if (options.wait) await Promise.all(syncs);
    return { skipped: false, queued: queued.length };
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  /** One firm's due connections, each queued in its own transaction (one refusal skips only it). */
  private async queueFirm(businessId: string, now: Date, deadline: number) {
    await this.inFirm(businessId, (tx) => this.integrations.closeLostRuns(tx, businessId));
    const due = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findMany({
        where: { businessId, status: 'CONNECTED', syncMode: 'AUTO', nextSyncAt: { lte: now } },
        select: { id: true, provider: true },
        orderBy: { nextSyncAt: 'asc' },
        take: BATCH,
      }),
    );
    const out: { businessId: string; id: string; runs: { id: string; entity: string }[] }[] = [];
    for (const c of due) {
      if (Date.now() > deadline) break;
      if (!this.registry.adapter(c.provider)?.sync) continue;
      try {
        const runs = await this.inFirm(businessId, (tx) =>
          this.integrations.queueRuns(tx, businessId, c.id, {
            requestedByUserId: null,
            manual: false,
          }),
        );
        out.push({ businessId, id: c.id, runs });
      } catch (error) {
        // A run already queued or running, or nothing switched on: next time.
        this.logger.debug(
          `connection ${c.id} not queued (${error instanceof Error ? error.name : 'Error'})`,
        );
      }
    }
    return out;
  }
}
