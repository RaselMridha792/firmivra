/**
 * How many background jobs work at once in this API task.
 *
 * A job keeps one connection for its advisory lock while its work takes others from the same pool
 * (10). The jobs' timers all fall on the same second, so every connection could be one job's lock
 * waiting for a second one: nothing moved until the waits ran out, and users' requests waited with
 * them (Jan 1, dev). With three at once, their locks and their work leave connections for requests.
 */
export const JOB_SLOTS = 3;

/** Runs work with at most `size` at once; the rest wait their turn, in the order they came. */
export function createSlots(size: number): <T>(work: () => Promise<T>) => Promise<T> {
  let free = size;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await work();
    } finally {
      // The slot goes straight to the next in line, so nobody who comes later takes it first.
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}

/** Every timer of a background job runs its work through this (job-slots.test.ts checks). */
export const inJobSlot = createSlots(JOB_SLOTS);
