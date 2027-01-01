/**
 * Dashboard Review 3 (R03, refs V4): a change saved in one tab reaches the firm's other open tabs
 * of the same browser, so an open Dashboard updates without a reload. A successful write to the
 * API (anything but GET or HEAD) names its area, the first path part after `/business/` ("tasks",
 * "messages", "appointments"…), on a BroadcastChannel that this tab and the others listen to. Only
 * the area travels: never a record, a name or an id.
 */
const CHANNEL = 'firmivra-data-changes';
const EVENT = 'firmivra:data-change';

/** The area a request writes, or null for a read or a path outside the firm's API. */
export function areaOfWrite(url: string, method = 'GET'): string | null {
  if (method === 'GET' || method === 'HEAD') return null;
  const path = url.startsWith('http') ? new URL(url).pathname : (url.split('?')[0] ?? '');
  const area = /^\/api\/v1\/business\/([a-z-]+)/.exec(path)?.[1];
  return area ?? null;
}

/**
 * Tells this tab and the browser's other tabs that `area` changed. A message on a new channel
 * object reaches every other listening one, this tab's too, so the window event is only the
 * fallback for a browser without BroadcastChannel (never both: a listener hears it once).
 */
export function announceChange(area: string): void {
  if (typeof window === 'undefined') return;
  if (typeof BroadcastChannel === 'undefined') {
    window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: area }));
    return;
  }
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(area);
  channel.close();
}

/** Calls `listener` with each changed area, from this tab or another; returns the unsubscribe. */
export function onDataChange(listener: (area: string) => void): () => void {
  const here = (event: Event) => {
    const area = (event as CustomEvent<unknown>).detail;
    if (typeof area === 'string') listener(area);
  };
  window.addEventListener(EVENT, here);
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  if (channel)
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') listener(event.data);
    };
  return () => {
    window.removeEventListener(EVENT, here);
    channel?.close();
  };
}

/** `fetch` that announces each successful write (lib/api.ts wraps the session fetch with it). */
export function announcingFetch(inner: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await inner(input, init);
    if (res.ok) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (
        init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')
      ).toUpperCase();
      const area = areaOfWrite(url, method);
      if (area) announceChange(area);
    }
    return res;
  };
}

/** The task methods that save something, for the mock clients (they never reach fetch). */
const TASK_WRITES = new Set([
  'create',
  'update',
  'complete',
  'reopen',
  'cancel',
  'setProgress',
  'duplicate',
  'archive',
  'restore',
  'bulk',
  'completeItem',
  'reopenItem',
]);

/** A mock tasks client that announces "tasks" after each saved change, as the API's writes do. */
export function announcingTasksMock<T extends object>(client: T): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || typeof prop !== 'string' || !TASK_WRITES.has(prop))
        return value;
      return (...args: unknown[]) =>
        Promise.resolve((value as (...a: unknown[]) => unknown).apply(target, args)).then(
          (answer) => {
            announceChange('tasks');
            return answer;
          },
        );
    },
  });
}
