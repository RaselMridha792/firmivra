import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CSP_HEADER } from './lib/csp';
import { proxy } from './proxy';

// The CSP (report-only) on every page the proxy serves: a fresh nonce on the request (Next.js
// stamps it on its scripts) and the same policy on the response. Nothing enforces it.
// The proxy picks the site from the Host header, as behind CloudFront.
const get = (url: string) => proxy(new NextRequest(url, { headers: { host: new URL(url).host } }));

describe('proxy: Content-Security-Policy-Report-Only', () => {
  it('puts the policy with a nonce on a page of each site, and never an enforcing header', async () => {
    for (const url of [
      'http://app.localhost/clients',
      'http://admin.localhost/',
      'http://portal.localhost/lvp/home',
    ]) {
      const res = await get(url);
      const policy = res.headers.get(CSP_HEADER);
      expect(policy, url).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{24}'/);
      expect(res.headers.get('content-security-policy'), url).toBeNull();
      // The request Next.js renders carries the same policy and nonce.
      const forwarded = res.headers.get('x-middleware-request-content-security-policy-report-only');
      expect(forwarded, url).toBe(policy);
      const nonce = res.headers.get('x-middleware-request-x-nonce');
      expect(policy, url).toContain(`'nonce-${nonce}'`);
    }
  });

  it('makes a new nonce for every request', async () => {
    const a = (await get('http://app.localhost/')).headers.get('x-middleware-request-x-nonce');
    const b = (await get('http://app.localhost/')).headers.get('x-middleware-request-x-nonce');
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });

  it('leaves the 404s as they were', async () => {
    const res = await get('http://portal.localhost/%2Fevil.com/home');
    expect(res.status).toBe(404);
    expect(res.headers.get(CSP_HEADER)).toBeNull();
  });
});

describe('proxy: frame-ancestors on the booking page only (EMBED_ALLOWED_ORIGINS)', () => {
  const BOOK = 'http://portal.localhost/lvp/book/0199b6c2-0000-7000-8000-000000000001';
  afterEach(() => vi.unstubAllEnvs());

  it('enforces the allowed origins on the booking page, next to the report-only policy', async () => {
    vi.stubEnv('EMBED_ALLOWED_ORIGINS', 'https://site.example.test, https://*.bad.test');
    const res = await get(BOOK);
    expect(res.headers.get('content-security-policy')).toBe(
      'frame-ancestors https://site.example.test',
    );
    expect(res.headers.get(CSP_HEADER)).toMatch(/script-src/);
  });

  it("is frame-ancestors 'none' there while no origin is set", async () => {
    vi.stubEnv('EMBED_ALLOWED_ORIGINS', '');
    expect((await get(BOOK)).headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
  });

  it('adds nothing to any other route', async () => {
    vi.stubEnv('EMBED_ALLOWED_ORIGINS', 'https://site.example.test');
    for (const url of [
      `${BOOK}/extra`,
      'http://portal.localhost/lvp/begin',
      'http://portal.localhost/lvp/home',
      'http://app.localhost/lvp/book/1',
      'http://app.localhost/calendar',
      'http://admin.localhost/',
    ]) {
      expect((await get(url)).headers.get('content-security-policy'), url).toBeNull();
    }
  });
});

describe('proxy: the websites saved by the Super Admin', () => {
  const BOOK = 'http://portal.localhost/lvp/book/0199b6c2-0000-7000-8000-000000000001';
  const FORM = 'http://portal.localhost/lvp/begin/annual-tax';
  const api = vi.fn<typeof fetch>();
  /** The proxy with an empty cache, and the frame policy it answers for a page. */
  async function fresh() {
    vi.resetModules();
    const { proxy: p } = await import('./proxy');
    return async (url: string) =>
      (await p(new NextRequest(url, { headers: { host: new URL(url).host } }))).headers.get(
        'content-security-policy',
      );
  }
  beforeEach(() => {
    api.mockReset();
    vi.stubGlobal('fetch', api);
    vi.stubEnv('EMBED_ALLOWED_ORIGINS', '');
    vi.stubEnv('API_BASE_URL', '');
    vi.stubEnv('PORTAL_BASE_URL', 'https://portal.example.test');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('may frame the booking and intake pages, asked for once a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    api.mockImplementation(() => Promise.resolve(Response.json(['https://site.example.test'])));
    const policy = await fresh();
    expect(await policy(BOOK)).toBe('frame-ancestors https://site.example.test');
    expect(await policy(FORM)).toBe('frame-ancestors https://site.example.test');
    expect(api).toHaveBeenCalledTimes(1);
    expect(String(api.mock.calls[0]![0])).toBe(
      'https://portal.example.test/api/v1/public/embed-origins',
    );
    // Removed from the list: refused a minute later.
    api.mockImplementation(() => Promise.resolve(Response.json([])));
    vi.setSystemTime(Date.now() + 61_000);
    expect(await policy(BOOK)).toBe("frame-ancestors 'none'");
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('are added to the variable, and only exact https addresses count', async () => {
    vi.stubEnv('EMBED_ALLOWED_ORIGINS', 'https://own.example.test');
    api.mockResolvedValue(
      Response.json([
        'https://site.example.test',
        'https://own.example.test',
        'http://plain.example.test',
        'https://*.example.test',
        'https://x.example.test/; script-src *',
        null,
      ]),
    );
    const policy = await fresh();
    expect(await policy(BOOK)).toBe(
      'frame-ancestors https://own.example.test https://site.example.test',
    );
  });

  it('allow nobody while the list cannot be read, and are asked for again soon', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const policy = await fresh();
    api.mockRejectedValueOnce(new Error('down'));
    expect(await policy(BOOK)).toBe("frame-ancestors 'none'");
    expect(await policy(BOOK)).toBe("frame-ancestors 'none'");
    expect(api).toHaveBeenCalledTimes(1);
    for (const answer of [new Response(null, { status: 503 }), Response.json({ items: [] })]) {
      api.mockResolvedValueOnce(answer);
      vi.setSystemTime(Date.now() + 11_000);
      expect(await policy(BOOK)).toBe("frame-ancestors 'none'");
    }
    api.mockResolvedValueOnce(Response.json(['https://site.example.test']));
    vi.setSystemTime(Date.now() + 11_000);
    expect(await policy(BOOK)).toBe('frame-ancestors https://site.example.test');
  });

  it('are not asked for on any other page', async () => {
    const policy = await fresh();
    for (const url of ['http://portal.localhost/lvp/home', 'http://app.localhost/lvp/book/1']) {
      expect(await policy(url)).toBeNull();
    }
    expect(api).not.toHaveBeenCalled();
  });
});
