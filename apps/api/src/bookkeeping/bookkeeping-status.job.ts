import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { inJobSlot } from '../common/job-slots.js';
import { DATABASE } from '../database/database.module.js';
import { errorName } from '../notifications/notifier.js';
import { BookkeepingStatusService } from './bookkeeping-status.service.js';

/** The job's advisory lock key: fixed, in a range no other module uses (0x5238). */
export const BOOKKEEPING_STATUS_LOCK_KEY = 0x5238_0001;
/** Hourly, so each firm's new day is seen within the hour after its midnight. */
export const BOOKKEEPING_STATUS_INTERVAL_MS = 60 * 60_000;
const BUDGET_MS = 20_000;

/**
 * BOOKKEEPING_STATUS_JOBS=on|off: run the job in this API task. Default on, off under
 * NODE_ENV=test (tests call `run()` themselves). Any other value is refused at boot.
 */
export function bookkeepingStatusJobsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env['BOOKKEEPING_STATUS_JOBS'];
  if (value === undefined || value === '') return env.NODE_ENV !== 'test';
  if (value === 'on' || value === 'off') return value === 'on';
  throw new Error('BOOKKEEPING_STATUS_JOBS must be "on" or "off"');
}

export interface BookkeepingStatusJobOptions {
  now?: Date;
  /** Only these firms (tests); otherwise every ACTIVE firm. */
  businessIds?: string[];
}
export type BookkeepingStatusJobResult =
  { skipped: true } | { skipped: false; checked: number; changed: number };

/**
 * Keeps the automatic bookkeeping statuses current as days pass (a close or report past its date,
 * a document request past the firm's waiting days, a connection gone stale), one client at a time
 * in a short transaction of its own. In-process like the other jobs: each run takes the advisory
 * lock, so only one API task works at a time. A run that reaches its time limit goes on from
 * there the next time. Logs carry ids only.
 */
@Injectable()
export class BookkeepingStatusJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('BookkeepingStatusJob');
  private timers: NodeJS.Timeout[] = [];
  private running = false;
  /** Where a run that ran out of time stopped. */
  private resume: { businessId: string; profileId: string | null } | null = null;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly status: BookkeepingStatusService,
  ) {}

  onApplicationBootstrap(): void {
    if (bookkeepingStatusJobsOn()) this.start();
  }

  onModuleDestroy(): void {
    this.stop();
  }

  start(intervalMs = BOOKKEEPING_STATUS_INTERVAL_MS): void {
    if (this.timers.length > 0) return;
    this.timers = [
      setTimeout(() => void this.tick(), 90_000),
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
  async run(options: BookkeepingStatusJobOptions = {}): Promise<BookkeepingStatusJobResult> {
    const now = options.now ?? new Date();
    return this.database.withScope(
      { kind: 'platform' },
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${BOOKKEEPING_STATUS_LOCK_KEY}::bigint) AS locked`;
        if (!row?.locked) return { skipped: true } as const;
        const deadline = Date.now() + BUDGET_MS;
        const from = this.resume;
        this.resume = null;
        const firms = await this.database.forPlatform().business.findMany({
          where: {
            status: 'ACTIVE',
            id: {
              ...(options.businessIds ? { in: options.businessIds } : {}),
              ...(from ? { gte: from.businessId } : {}),
            },
          },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        let checked = 0;
        let changed = 0;
        for (const { id: businessId } of firms) {
          try {
            const after = from?.businessId === businessId ? from.profileId : null;
            const due = await this.database.forBusiness(businessId).bookkeepingProfile.findMany({
              where: {
                businessId,
                archivedAt: null,
                pausedAt: null,
                statusSource: 'AUTOMATIC',
                ...(after ? { id: { gt: after } } : {}),
              },
              select: { id: true, engagementId: true },
              orderBy: { id: 'asc' },
            });
            for (const p of due) {
              if (Date.now() > deadline) break;
              // One client's trouble never stops the others; ids only.
              const moved = await this.status
                .refreshOne(businessId, p.engagementId, now)
                .catch((e: unknown) => {
                  this.logger.warn(`client ${p.id} failed (${errorName(e)})`);
                  return false;
                });
              checked += 1;
              if (moved) changed += 1;
              if (Date.now() > deadline) this.resume = { businessId, profileId: p.id };
            }
          } catch (error) {
            this.logger.warn(`firm ${businessId} failed (${errorName(error)})`);
          }
          if (Date.now() > deadline) {
            this.resume ??= { businessId, profileId: null };
            break;
          }
        }
        return { skipped: false, checked, changed } as const;
      },
      { timeout: 30_000 },
    );
  }
}
