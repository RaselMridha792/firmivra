/**
 * What the person does in this browser, for SEC-4's idle sign-out: the API ends a firm session
 * after 15 minutes without activity. A screen that refreshes on a timer is not activity, so
 * lib/session.ts marks each request sent when the person has done nothing for a minute, and the
 * firm workspace (<IdleWarning>) tells the API when they did something that sent no request.
 */

/** The API answers a request with this header as any other, but does not count it as activity. */
export const BACKGROUND_HEADER = 'x-firmivra-background';

const MINUTE = 60_000;
/** The warning comes 2 minutes before the API's 15 minutes end the session. */
const WARN_MS = 13 * MINUTE;
const END_MS = 15 * MINUTE;
/** The API records activity at most once a minute; a second more keeps this side behind it. */
const COUNT_MS = MINUTE + 1_000;
/** At most one request of `keepSession` in this time, also while they fail. */
const SEND_MS = 10_000;
/** When the API last counted activity, for every tab of this browser (they share the session). */
const COUNTED_KEY = 'firmivra.session.counted';

/** When the person last did something here; null where nothing watches: every request counts. */
let lastAct: number | null = null;
/** This tab's copy of COUNTED_KEY, and all there is where storage is unavailable. */
let counted = 0;
let send: (() => Promise<unknown>) | null = null;
let sentAt = 0;

function lastCounted(): number {
  try {
    const kept = Number(window.localStorage.getItem(COUNTED_KEY));
    if (kept > counted && kept <= Date.now()) counted = kept;
  } catch {
    // This tab's own.
  }
  return counted;
}

/** The API counted a request as activity now. */
export function noteCounted(): void {
  const now = Date.now();
  const last = lastCounted();
  if (last <= now && now - last < COUNT_MS) return;
  counted = now;
  try {
    window.localStorage.setItem(COUNTED_KEY, String(now));
  } catch {
    // This tab's own.
  }
}

/** The person did something: the session goes on, with a request of its own when none has gone. */
export function acted(): void {
  const now = Date.now();
  lastAct = now;
  if (!send || now - counted < COUNT_MS || now - sentAt < SEND_MS) return;
  if (now - lastCounted() < COUNT_MS) return;
  sentAt = now;
  send().then(noteCounted, () => undefined);
}

/** Whether a request sent now is a screen's own refresh: nobody has done anything for a minute. */
export const isBackground = (): boolean => lastAct !== null && Date.now() - lastAct > MINUTE;

/** While a screen is open, `request` tells the API of activity that sent no request by itself. */
export function keepSession(request: () => Promise<unknown>): () => void {
  send = request;
  return () => {
    if (send === request) send = null;
  };
}

/** Where the session stands: 'ending' in its last 2 minutes, 'ended' once the 15 are over. */
export function idleState(): 'active' | 'ending' | 'ended' {
  const idle = Date.now() - lastCounted();
  if (idle >= END_MS) return 'ended';
  return idle >= WARN_MS ? 'ending' : 'active';
}

/** Follows the person's own events on `target`; opening the page is the first. */
export function watchActivity(target: EventTarget): void {
  lastAct = Date.now();
  const options = { capture: true, passive: true };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'click', 'input'])
    target.addEventListener(type, acted, options);
  target.addEventListener(
    'pointermove',
    (event) => {
      // The browser also sends one when the page moves under a still pointer.
      const { movementX, movementY } = event as PointerEvent;
      if (movementX !== 0 || movementY !== 0) acted();
    },
    options,
  );
  target.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'visible') acted();
    },
    options,
  );
}

if (typeof document !== 'undefined') watchActivity(document);
