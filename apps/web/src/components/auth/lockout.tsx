'use client';

import { useEffect, useState } from 'react';
import { clockText, lockEnd, type Moment, thisMoment, waitLeft } from './lock-end';

interface Lock {
  /** When it ends, on this device's clocks. */
  until: Moment;
  /** The email it is for, as typed. */
  account: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The wait after too many tries (429 with `details.retryAt`): `locked` keeps the button off until
 * it ends. The end is kept, not a count, so a page that was asleep shows the right time as soon as
 * it is looked at. The lock is one email's: with another email typed (`account`), signing in works.
 */
export function useLockout(account: string) {
  const [lock, setLock] = useState<Lock | null>(null);
  const [left, setLeft] = useState(0);
  const until = lock?.until;
  useEffect(() => {
    if (until === undefined) return;
    const tick = () => {
      const seconds = waitLeft(until, thisMoment());
      setLeft(seconds);
      if (!seconds) clearInterval(timer);
    };
    const timer = setInterval(tick, 500);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('pageshow', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
      window.removeEventListener('pageshow', tick);
    };
  }, [until]);
  const mine = lock !== null && same(lock.account, account);
  return {
    locked: mine && left > 0,
    /** What to show above the button, or null. */
    note: mine ? <LockoutNote left={left} until={lock.until.wall} /> : null,
    /** Takes a failed try: true when it was this wait, which then has its own note. */
    start(error: unknown, email: string): boolean {
      const now = thisMoment();
      const end = lockEnd(error, now.wall);
      if (end === null) return false;
      const until = { wall: end, page: now.page + (end - now.wall) };
      setLeft(waitLeft(until, now));
      setLock({ until, account: email });
      return true;
    },
    clear: () => setLock(null),
  };
}

/** Read once by a screen reader, with the time it ends; the seconds are for the eyes only. */
function LockoutNote({ left, until }: { left: number; until: number }) {
  const time = new Date(until).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return (
    <div data-testid="lockout" className="text-sm">
      {left ? (
        <>
          <p role="alert" className="sr-only">{`Too many tries. Try again at ${time}.`}</p>
          <p aria-hidden className="text-danger">
            Too many tries. Try again in <span className="tabular-nums">{clockText(left)}</span>
          </p>
        </>
      ) : (
        <p role="status" className="text-text">
          You can try again now.
        </p>
      )}
    </div>
  );
}
