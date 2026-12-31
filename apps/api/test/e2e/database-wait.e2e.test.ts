// The API's database limits: work that finds every connection busy waits its turn. With Prisma's
// default (2 s) it failed with P2028 when the background jobs all started in the same second.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { createDatabase } from '@firmivra/db';
import { createSlots, JOB_SLOTS } from '../../src/common/job-slots.js';
import { DATABASE_LIMITS, OUTSIDE_CALL_LIMITS } from '../../src/database/database.module.js';

const fx = inject('fixtures');
// One connection stands for a pool the jobs have filled.
const busy = createDatabase(fx.appUrl, {
  maxConnections: 1,
  transactionOptions: DATABASE_LIMITS,
});
const scope = { kind: 'business', businessId: randomUUID() } as const;

afterAll(async () => {
  await busy.disconnect();
});

describe('a busy connection pool', () => {
  it('makes a transaction wait longer than 2 s for its turn, not fail', async () => {
    const holding = busy.withScope(scope, (tx) => tx.$queryRaw`SELECT 1 AS ok FROM pg_sleep(3)`);
    const next = busy.withScope(scope, (tx) => tx.$queryRaw`SELECT 2 AS ok`);
    // A caller with its own time to run keeps the same wait.
    const own = busy.withScope(scope, (tx) => tx.$queryRaw`SELECT 3 AS ok`, OUTSIDE_CALL_LIMITS);
    await expect(Promise.all([holding, next, own])).resolves.toEqual([
      [{ ok: 1 }],
      [{ ok: 2 }],
      [{ ok: 3 }],
    ]);
  }, 30_000);
});

describe('background jobs that start in the same second', () => {
  // As the real jobs do: one connection keeps the lock while the work takes another.
  const jobs = (db: typeof busy, slot: ReturnType<typeof createSlots>) =>
    Promise.allSettled(
      Array.from({ length: 12 }, () =>
        slot(() =>
          db.withScope({ kind: 'platform' }, async () => {
            await db.withScope(scope, (tx) => tx.$queryRaw`SELECT 1 AS ok FROM pg_sleep(0.05)`);
          }),
        ),
      ),
    );
  const failed = (all: PromiseSettledResult<void>[]) =>
    all.filter((r) => r.status === 'rejected').length;

  it('finish, and a request gets a connection meanwhile; without slots they hold each other up', async () => {
    const db = createDatabase(fx.appUrl, {
      maxConnections: 10,
      transactionOptions: { maxWait: 1_000, timeout: 5_000 },
    });
    try {
      expect(failed(await jobs(db, createSlots(12)))).toBeGreaterThan(0);

      const running = jobs(db, createSlots(JOB_SLOTS));
      await expect(
        db.withScope(scope, (tx) => tx.$queryRaw`SELECT 1 AS ok`, { maxWait: 500 }),
      ).resolves.toEqual([{ ok: 1 }]);
      expect(failed(await running)).toBe(0);
    } finally {
      await db.disconnect();
    }
  }, 30_000);
});
