import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSlots } from '../../src/common/job-slots.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('job slots', () => {
  it('runs at most the given number at once, in the order they came', async () => {
    const slot = createSlots(2);
    const started: number[] = [];
    let now = 0;
    let most = 0;
    const done = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        slot(async () => {
          started.push(n);
          most = Math.max(most, ++now);
          await tick();
          now -= 1;
          return n;
        }),
      ),
    );
    expect(done).toEqual([1, 2, 3, 4, 5]);
    expect(started).toEqual([1, 2, 3, 4, 5]);
    expect(most).toBe(2);
  });

  it('gives the slot back when the work fails', async () => {
    const slot = createSlots(1);
    await expect(slot(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    await expect(slot(() => Promise.resolve('next'))).resolves.toBe('next');
  });

  it('is used by every background job that keeps an advisory lock on a timer', () => {
    const src = join(import.meta.dirname, '../../src');
    const jobs = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => ({ f, text: readFileSync(join(src, f), 'utf8') }))
      .filter(
        ({ text }) => /setInterval\(/.test(text) && /(advisory_xact_lock|withJobLock)/.test(text),
      );
    expect(jobs.length).toBeGreaterThan(15);
    expect(jobs.filter(({ text }) => !text.includes('inJobSlot(')).map(({ f }) => f)).toEqual([]);
  });
});
