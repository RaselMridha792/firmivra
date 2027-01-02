import { ApiRequestError } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { clockText, lockEnd, secondsLeft, waitLeft } from './lock-end';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const limited = (details: unknown, retryAfter?: number) =>
  new ApiRequestError(429, 'RATE_LIMITED', 'Too many', undefined, retryAfter, undefined, details);

describe('lockEnd', () => {
  it('reads when a locked email may try again', () => {
    expect(lockEnd(limited({ retryAt: '2026-12-01T10:15:00.000Z' }), NOW)).toBe(NOW + 900_000);
  });
  it('counts from Retry-After when the device clock is wrong', () => {
    // The device is an hour ahead: the lock still lasts 15 minutes, not "already over".
    const wrong = NOW + 3_600_000;
    expect(lockEnd(limited({ retryAt: '2026-12-01T10:15:00.000Z' }, 900), wrong)).toBe(
      wrong + 900_000,
    );
  });
  it('leaves every other answer to its own message', () => {
    expect(lockEnd(limited(undefined, 60), NOW)).toBeNull();
    expect(lockEnd(limited({ retryAt: 'soon' }), NOW)).toBeNull();
    expect(lockEnd(new ApiRequestError(401, 'INVALID_CREDENTIALS', 'No'), NOW)).toBeNull();
    expect(lockEnd(new Error('offline'), NOW)).toBeNull();
  });
});

describe('the countdown', () => {
  it('shows minutes and seconds, and stops at zero', () => {
    expect(clockText(secondsLeft(NOW + 899_000, NOW))).toBe('14:59');
    expect(clockText(secondsLeft(NOW + 4_200, NOW))).toBe('0:05');
    expect(secondsLeft(NOW, NOW + 60_000)).toBe(0);
  });
  it('is right after a sleep, and when the device clock is set back', () => {
    const until = { wall: NOW + 900_000, page: 5_000 + 900_000 };
    // Ten minutes on: the page's clock stood still while the device slept.
    expect(waitLeft(until, { wall: NOW + 600_000, page: 6_000 })).toBe(300);
    // Ten minutes on, with the wall clock set back an hour: not 65 minutes.
    expect(waitLeft(until, { wall: NOW - 3_000_000, page: 605_000 })).toBe(300);
  });
});
