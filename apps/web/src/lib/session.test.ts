import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { acted, BACKGROUND_HEADER, idleState, watchActivity } from './activity';
import { claimCache, releaseCache, sessionFetch, setSession } from './session';

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A signed-in page: its refresh, its API sign-out and where the browser went. */
function signedIn() {
  const replace = vi.fn();
  vi.stubGlobal('window', { location: { replace } });
  const refresh = vi.fn().mockResolvedValue(undefined);
  const end = vi.fn().mockResolvedValue(undefined);
  setSession({ refresh, end, signInPath: '/sign-in' });
  return { replace, refresh, end };
}

describe('sessionFetch (SM4)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setSession(null);
  });

  it('signs out at once on 401 SESSION_REVOKED: no refresh, the API sign-out, then sign-in', async () => {
    const page = signedIn();
    const fetch = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(answer(401, { error: { code: 'SESSION_REVOKED', message: 'Signed out' } })),
      );
    vi.stubGlobal('fetch', fetch);
    // Two requests at once: one sign-out.
    const [a, b] = await Promise.all([
      sessionFetch('/api/v1/business/clients'),
      sessionFetch('/api/v1/business/tasks'),
    ]);
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(page.refresh).not.toHaveBeenCalled();
    expect(page.end).toHaveBeenCalledTimes(1);
    expect(page.replace).toHaveBeenCalledWith('/sign-in');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(['SESSION_EXPIRED', 'SESSION_IDLE'])(
    'signs out at once on 401 %s (SEC-4), without a refresh',
    async (code) => {
      const page = signedIn();
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(answer(401, { error: { code, message: 'Signed out' } })),
      );
      const res = await sessionFetch('/api/v1/business/clients');
      expect(res.status).toBe(401);
      expect(page.refresh).not.toHaveBeenCalled();
      expect(page.end).toHaveBeenCalledTimes(1);
      expect(page.replace).toHaveBeenCalledWith('/sign-in');
    },
  );

  it('refreshes once on any other 401 and sends the request again', async () => {
    const page = signedIn();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(answer(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }))
      .mockResolvedValueOnce(answer(200, { ok: true }));
    vi.stubGlobal('fetch', fetch);
    const res = await sessionFetch('/api/v1/business/clients');
    expect(res.status).toBe(200);
    expect(page.refresh).toHaveBeenCalledTimes(1);
    expect(page.end).not.toHaveBeenCalled();
    expect(page.replace).not.toHaveBeenCalled();
  });

  it('signs out when the request sent again after a refresh is SESSION_REVOKED', async () => {
    const page = signedIn();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(answer(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }))
        .mockResolvedValueOnce(answer(401, { error: { code: 'SESSION_REVOKED', message: 'x' } })),
    );
    await sessionFetch('/api/v1/business/clients');
    expect(page.end).toHaveBeenCalledTimes(1);
    expect(page.replace).toHaveBeenCalledWith('/sign-in');
  });
});

describe('the data cache follows its owner (Dashboard Review Two V4)', () => {
  const cached = (client: QueryClient) => client.getQueryData(['dashboard', 'summary']);

  it('keeps the cache for the same user and firm, and empties it when either changes', () => {
    const client = new QueryClient();
    releaseCache(client);
    claimCache(client, 'user', 'user-1');
    claimCache(client, 'firm', 'firm-a');
    client.setQueryData(['dashboard', 'summary'], { n: 1 });
    // The same person in the same firm: the dashboard's numbers stay.
    claimCache(client, 'user', 'user-1');
    claimCache(client, 'firm', 'firm-a');
    expect(cached(client)).toEqual({ n: 1 });
    // Another firm: nothing of the first firm's is shown.
    claimCache(client, 'firm', 'firm-b');
    expect(cached(client)).toBeUndefined();
    client.setQueryData(['dashboard', 'summary'], { n: 2 });
    // Another person on the same tab: empty again.
    claimCache(client, 'user', 'user-2');
    expect(cached(client)).toBeUndefined();
  });

  it('empties the cache and forgets its owners on sign-out', () => {
    const client = new QueryClient();
    claimCache(client, 'user', 'user-1');
    client.setQueryData(['dashboard', 'summary'], { n: 1 });
    releaseCache(client);
    expect(cached(client)).toBeUndefined();
    // After sign-out the next person's first claim keeps what they load.
    claimCache(client, 'user', 'user-2');
    client.setQueryData(['dashboard', 'summary'], { n: 3 });
    claimCache(client, 'user', 'user-2');
    expect(cached(client)).toEqual({ n: 3 });
  });
});

describe("sessionFetch with the page's first script's answers (Dashboard V8)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setSession(null);
  });

  /** The page's first script sent this GET and left its answer on the window. */
  const early = (url: string, response: Promise<Response>) => {
    response.catch(() => undefined);
    (window as unknown as { __fvEarly: unknown }).__fvEarly = {
      at: Date.now(),
      calls: [{ url, response }],
    };
  };

  it('uses the early answer once, without sending the GET again', async () => {
    signedIn();
    const fetch = vi.fn().mockResolvedValue(answer(200, { again: true }));
    vi.stubGlobal('fetch', fetch);
    early('/api/v1/me', Promise.resolve(answer(200, { early: true })));
    await expect((await sessionFetch('/api/v1/me')).json()).resolves.toEqual({ early: true });
    await expect((await sessionFetch('/api/v1/me')).json()).resolves.toEqual({ again: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('treats an early 401 as any 401: one refresh, then the GET is sent again', async () => {
    const page = signedIn();
    const fetch = vi.fn().mockResolvedValue(answer(200, { fresh: true }));
    vi.stubGlobal('fetch', fetch);
    early('/api/v1/business', Promise.resolve(answer(401, { error: { code: 'UNAUTHORIZED' } })));
    const res = await sessionFetch('/api/v1/business');
    expect(res.status).toBe(200);
    expect(page.refresh).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('before the session is known, hands the early 401 to the caller, who asks again', async () => {
    vi.stubGlobal('window', { location: { replace: vi.fn() } });
    const fetch = vi.fn().mockResolvedValue(answer(200, {}));
    vi.stubGlobal('fetch', fetch);
    early('/api/v1/me', Promise.resolve(answer(401, { error: { code: 'UNAUTHORIZED' } })));
    expect((await sessionFetch('/api/v1/me')).status).toBe(401);
    // <SignedIn> then refreshes and asks again: a real request this time.
    expect((await sessionFetch('/api/v1/me')).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends the GET itself when the early one failed, and never uses one for another method', async () => {
    signedIn();
    const fetch = vi.fn().mockResolvedValue(answer(200, { sent: true }));
    vi.stubGlobal('fetch', fetch);
    early('/api/v1/me', Promise.reject(new TypeError('Failed to fetch')));
    await expect((await sessionFetch('/api/v1/me')).json()).resolves.toEqual({ sent: true });
    early('/api/v1/business', Promise.resolve(answer(200, { early: true })));
    await sessionFetch('/api/v1/business', { method: 'POST', body: '{}' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('sessionFetch says when nobody is there (SEC-4)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setSession(null);
  });

  /** Whether each request sent so far carried the header. */
  const marked = (fetch: ReturnType<typeof vi.fn>) =>
    fetch.mock.calls.map(([, init]) =>
      new Headers((init as RequestInit | undefined)?.headers).get(BACKGROUND_HEADER),
    );

  it("marks a screen's refresh once the person has done nothing for a minute, never their own request", async () => {
    signedIn();
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(answer(200, {})));
    vi.stubGlobal('fetch', fetch);
    const page = new EventTarget();
    watchActivity(page);
    const poll = () =>
      sessionFetch('/api/v1/business/dashboard', { headers: { accept: 'application/json' } });
    // Opening the page, and a minute after it.
    await poll();
    vi.advanceTimersByTime(60_000);
    await poll();
    // Nobody has done anything since: the same refresh is marked, with its own headers kept.
    vi.advanceTimersByTime(60_000);
    await poll();
    expect(marked(fetch)).toEqual([null, null, '1']);
    const last = new Headers((fetch.mock.lastCall?.[1] as RequestInit).headers);
    expect(last.get('accept')).toBe('application/json');
    // Any key or click counts again at once.
    page.dispatchEvent(new Event('keydown'));
    await poll();
    expect(marked(fetch).at(-1)).toBeNull();
  });

  it('keeps the mark when the request is sent again after a refresh', async () => {
    const page = signedIn();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(answer(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } }))
      .mockResolvedValueOnce(answer(200, {}));
    vi.stubGlobal('fetch', fetch);
    acted();
    vi.advanceTimersByTime(5 * 60_000);
    expect((await sessionFetch('/api/v1/business/messages/threads')).status).toBe(200);
    expect(page.refresh).toHaveBeenCalledTimes(1);
    expect(marked(fetch)).toEqual(['1', '1']);
  });

  it("never marks an open in-person signing's check: the signer is in another tab", async () => {
    signedIn();
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(answer(200, {})));
    vi.stubGlobal('fetch', fetch);
    acted();
    // The staff member's last click was long ago; the kiosk still asks every minute.
    for (let minute = 0; minute < 20; minute++) {
      vi.advanceTimersByTime(60_000);
      await sessionFetch('/api/v1/esign/in-person');
    }
    expect(marked(fetch)).toEqual(Array.from({ length: 20 }, () => null));
    // The API counted them, so no tab of this browser warns of an idle sign-out.
    expect(idleState()).toBe('active');
    // Any other Firm Sign refresh is still a background one.
    await sessionFetch('/api/v1/esign/requests');
    expect(marked(fetch).at(-1)).toBe('1');
  });
});
