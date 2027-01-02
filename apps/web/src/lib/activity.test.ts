import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// SEC-4: the browser's side of the idle sign-out. Each test starts with a fresh page.
const minutes = (n: number) => n * 60_000;
const page = async () => {
  vi.resetModules();
  return import('./activity');
};

/** A browser whose tabs share what they store. */
const storage = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
};

describe('the idle sign-out (SEC-4)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { localStorage: storage() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('warns in the last 2 of the 15 minutes, in every tab', async () => {
    const first = await page();
    const second = await page();
    first.noteCounted();
    vi.advanceTimersByTime(minutes(13) - 1);
    expect([first.idleState(), second.idleState()]).toEqual(['active', 'active']);
    vi.advanceTimersByTime(1);
    expect([first.idleState(), second.idleState()]).toEqual(['ending', 'ending']);
    // A request the API counted in one tab keeps the other one in too.
    second.noteCounted();
    expect([first.idleState(), second.idleState()]).toEqual(['active', 'active']);
    vi.advanceTimersByTime(minutes(15));
    expect(first.idleState()).toBe('ended');
  });

  it('tells the API of activity that sent no request, at most once a minute', async () => {
    const tab = await page();
    const request = vi.fn().mockResolvedValue(undefined);
    const stop = tab.keepSession(request);
    tab.noteCounted();
    // The API counted something within the minute: nothing to add.
    vi.advanceTimersByTime(30_000);
    tab.acted();
    expect(request).not.toHaveBeenCalled();
    vi.advanceTimersByTime(minutes(13));
    expect(tab.idleState()).toBe('ending');
    tab.acted();
    tab.acted();
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tab.idleState()).toBe('active');
    // A screen that is gone sends nothing.
    stop();
    vi.advanceTimersByTime(minutes(5));
    tab.acted();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not count a failed request, and tries again with the next activity', async () => {
    const tab = await page();
    const request = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    tab.keepSession(request);
    tab.noteCounted();
    vi.advanceTimersByTime(minutes(13));
    tab.acted();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tab.idleState()).toBe('ending');
    tab.acted();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('takes nothing as background before a page is watched, nor a still pointer as activity', async () => {
    const tab = await page();
    vi.advanceTimersByTime(minutes(30));
    expect(tab.isBackground()).toBe(false);
    const target = new EventTarget();
    tab.watchActivity(target);
    vi.advanceTimersByTime(minutes(2));
    const move = (movementX: number) =>
      Object.assign(new Event('pointermove'), { movementX, movementY: 0 });
    target.dispatchEvent(move(0));
    expect(tab.isBackground()).toBe(true);
    target.dispatchEvent(move(3));
    expect(tab.isBackground()).toBe(false);
  });
});
