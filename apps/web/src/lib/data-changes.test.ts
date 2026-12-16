import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  announceChange,
  announcingFetch,
  announcingTasksMock,
  areaOfWrite,
  onDataChange,
} from './data-changes';

// Dashboard Review 3 R03: a saved change names its area for this tab and the browser's others.
describe('areaOfWrite', () => {
  it('names the area of a write to the firm API', () => {
    expect(areaOfWrite('/api/v1/business/tasks/abc/complete', 'POST')).toBe('tasks');
    expect(areaOfWrite('/api/v1/business/tasks?x=1', 'PATCH')).toBe('tasks');
    expect(areaOfWrite('http://app.localhost:3000/api/v1/business/messages', 'POST')).toBe(
      'messages',
    );
  });
  it('is null for a read or a path outside the firm API', () => {
    expect(areaOfWrite('/api/v1/business/tasks', 'GET')).toBeNull();
    expect(areaOfWrite('/api/v1/business/tasks', 'HEAD')).toBeNull();
    expect(areaOfWrite('/api/v1/auth/sign-out', 'POST')).toBeNull();
  });
});

/** Lets the channel deliver what was posted (it does so on a later task). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('the change signal', () => {
  beforeEach(() => vi.stubGlobal('window', new EventTarget()));
  afterEach(() => vi.unstubAllGlobals());

  it('reaches this tab once and another tab, and stops when unsubscribed', async () => {
    const here: string[] = [];
    const stop = onDataChange((area) => here.push(area));
    const other = new BroadcastChannel('firmivra-data-changes');
    const there: unknown[] = [];
    other.onmessage = (event: MessageEvent<unknown>) => there.push(event.data);
    announceChange('tasks');
    await settle();
    expect(here).toEqual(['tasks']);
    expect(there).toEqual(['tasks']);
    stop();
    announceChange('tasks');
    await settle();
    expect(here).toEqual(['tasks']);
    other.close();
  });

  it('falls back to a window event without BroadcastChannel', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const here: string[] = [];
    const stop = onDataChange((area) => here.push(area));
    announceChange('messages');
    await settle();
    expect(here).toEqual(['messages']);
    stop();
  });

  it('is announced after a successful write only', async () => {
    const heard: string[] = [];
    const stop = onDataChange((area) => heard.push(area));
    const answer = (status: number) => vi.fn(async () => new Response(null, { status }));
    await announcingFetch(answer(200))('/api/v1/business/tasks/1', { method: 'PATCH' });
    await announcingFetch(answer(200))('/api/v1/business/tasks', { method: 'GET' });
    await announcingFetch(answer(400))('/api/v1/business/appointments', { method: 'POST' });
    await settle();
    expect(heard).toEqual(['tasks']);
    stop();
  });

  it('a mock tasks client announces its writes, not its reads', async () => {
    const heard: string[] = [];
    const stop = onDataChange((area) => heard.push(area));
    const client = announcingTasksMock({
      list: async () => [],
      complete: async (id: string) => ({ id }),
    });
    await client.list();
    await settle();
    expect(heard).toEqual([]);
    await expect(client.complete('t1')).resolves.toEqual({ id: 't1' });
    await settle();
    expect(heard).toEqual(['tasks']);
    stop();
  });
});
