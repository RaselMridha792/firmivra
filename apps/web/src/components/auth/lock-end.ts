import { ApiRequestError } from '@firmivra/types';

/**
 * When a locked email may try again, on this device's clock; null for any other error. The seconds
 * of Retry-After come first: they are right also where the device's own clock is not.
 */
export function lockEnd(error: unknown, now: number): number | null {
  if (!(error instanceof ApiRequestError) || error.status !== 429) return null;
  const details = error.rawDetails;
  const retryAt =
    typeof details === 'object' && details !== null && 'retryAt' in details
      ? details.retryAt
      : undefined;
  const at = typeof retryAt === 'string' ? Date.parse(retryAt) : Number.NaN;
  if (Number.isNaN(at)) return null;
  return error.retryAfter ? now + error.retryAfter * 1000 : at;
}

/** The whole seconds left until `until`, never below zero. */
export const secondsLeft = (until: number, now: number): number =>
  Math.max(0, Math.ceil((until - now) / 1000));

/** One moment on the device's two clocks: the wall clock, and the page's own, which nobody can set. */
export interface Moment {
  wall: number;
  page: number;
}
export const thisMoment = (): Moment => ({ wall: Date.now(), page: performance.now() });

/**
 * The seconds left of a wait that ends at `until`. The wall clock goes on while the device sleeps,
 * and the page's clock may not; the page's goes on when someone sets the wall clock back. So the
 * one that says less is right: a clock set back never makes the wait longer.
 */
export const waitLeft = (until: Moment, now: Moment): number =>
  Math.min(secondsLeft(until.wall, now.wall), secondsLeft(until.page, now.page));

/** "14:59", "0:05". */
export const clockText = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
