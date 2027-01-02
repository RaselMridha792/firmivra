import type { Area } from './hosts';

/**
 * Who may show supported public pages in a frame (booking, intake, and portal entry embeds).
 * Everything else keeps today's behaviour: no frame-ancestors on any other
 * route (the app frames its own PDF previews) and CloudFront's X-Frame-Options SAMEORIGIN.
 *
 * EMBED_ALLOWED_ORIGINS: the websites that may embed, comma separated (each trimmed, empties ignored), each a bare
 * `https://host[:port]` origin (no path, no wildcard). Read on every request, like the hosts.
 * They are added to the websites saved under Super Admin > Website Management (savedEmbedOrigins).
 */
export const EMBED_ALLOWED_ORIGINS = 'EMBED_ALLOWED_ORIGINS';

/** `/{slug}/book/{typeId}` (one optional trailing slash), nothing longer. */
const BOOKING_PATH = /^\/[A-Za-z0-9-]{1,63}\/book\/[^/]+\/?$/;
const INTAKE_PATH =
  /^\/[A-Za-z0-9-]{1,63}\/(?:begin\/[A-Za-z0-9-]{1,63}|start\/[A-Za-z0-9_-]{43})\/?$/;

/** One entry as a clean https origin, or null: no path, query, credentials, wildcard or `*`. */
function cleanOrigin(entry: string): string | null {
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(entry)) return null;
  try {
    const url = new URL(entry);
    return url.origin === entry.toLowerCase() ? url.origin : null;
  } catch {
    return null;
  }
}

/** The valid origins of EMBED_ALLOWED_ORIGINS; invalid entries are dropped, duplicates once. */
export function embedAllowedOrigins(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const entries = (env[EMBED_ALLOWED_ORIGINS] ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  return [...new Set(entries.map(cleanOrigin).filter((o): o is string => o !== null))];
}

/** How long the saved websites are kept, and how soon they are asked for again after a failure. */
const SAVED_FOR_MS = 60_000;
const FAILED_FOR_MS = 10_000;
let cached: { origins: Promise<string[]>; until: number } | null = null;

/**
 * The websites a Super Admin saved (GET /public/embed-origins), kept for a minute: none when the
 * API does not answer. API_BASE_URL in local development; in AWS the portal's own address, where
 * CloudFront sends /api/* to the API.
 */
export function savedEmbedOrigins(
  env: Record<string, string | undefined> = process.env,
): Promise<string[]> {
  if (cached && Date.now() < cached.until) return cached.origins;
  const entry = { origins: loadSavedOrigins(env), until: Date.now() + SAVED_FOR_MS };
  cached = entry;
  entry.origins = entry.origins.catch(() => {
    entry.until = Date.now() + FAILED_FOR_MS;
    return [];
  });
  return entry.origins;
}

async function loadSavedOrigins(env: Record<string, string | undefined>): Promise<string[]> {
  const base = env['API_BASE_URL'] || env['PORTAL_BASE_URL'];
  if (!base) return [];
  const res = await fetch(new URL('/api/v1/public/embed-origins', base), {
    cache: 'no-store',
    signal: AbortSignal.timeout(2000),
  });
  if (!res.ok) throw new Error(`embed origins: ${res.status}`);
  const list = (await res.json()) as unknown;
  if (!Array.isArray(list)) throw new Error('embed origins: not a list');
  return list
    .map((o) => (typeof o === 'string' ? cleanOrigin(o) : null))
    .filter((o): o is string => o !== null);
}

/** Whether the saved websites matter to this request: only the pages that may be framed. */
export const isEmbedPage = (area: Area | null, pathname: string): boolean =>
  area === 'portal' && (BOOKING_PATH.test(pathname) || INTAKE_PATH.test(pathname));

const frameAncestors = (
  env: Record<string, string | undefined>,
  saved: readonly string[],
): string => {
  const origins = [...new Set([...embedAllowedOrigins(env), ...saved])];
  return `frame-ancestors ${origins.length ? origins.join(' ') : "'none'"}`;
};

/**
 * The enforced `Content-Security-Policy` value for one request, or null when the route gets none.
 * Only the portal's booking page (`/{slug}/book/{typeId}`) gets one: `frame-ancestors` with the
 * allowed origins (the variable's and the `saved` ones), or `'none'` when there are none.
 * `pathname` is the public path (before the proxy rewrites it to the route folder).
 */
export function bookingFrameAncestors(
  area: Area | null,
  pathname: string,
  env: Record<string, string | undefined> = process.env,
  saved: readonly string[] = [],
): string | null {
  if (area !== 'portal' || !BOOKING_PATH.test(pathname)) return null;
  return frameAncestors(env, saved);
}

/** A public intake Begin Online page may be framed by a configured website. */
export function publicEmbedFrameAncestors(
  area: Area | null,
  pathname: string,
  env: Record<string, string | undefined> = process.env,
  saved: readonly string[] = [],
): string | null {
  if (area !== 'portal' || !INTAKE_PATH.test(pathname)) {
    return null;
  }
  return frameAncestors(env, saved);
}
