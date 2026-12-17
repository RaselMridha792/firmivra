// Exact-origin Back (Octavia's SH1, Oct 25 review): a link out of a service workspace carries
// `?from=` with the exact path and query it left (list, client, tab, filters, search, period), and
// the page it opens shows Back to that place (components/origin-bar.tsx), where the scroll position
// comes back too. Only a path on this site is ever followed: never another host or scheme.

export const ORIGIN_PARAM = 'from';
/** Bookkeeping Review 3 (N05): the recurring task a form just saved, on the page it returned to. */
export const SAVED_SERIES_PARAM = 'savedSeries';
const SCROLL_KEY = 'fv-origin-scroll';
const MAX_LENGTH = 2000;

/** The place a Back should return to, or null when `value` is not a path on this site. */
export function safeOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > MAX_LENGTH) return null;
  const control = [...value].some((c) => c.charCodeAt(0) < 32);
  if (value.startsWith('//') || value.startsWith('/\\') || control) {
    return null;
  }
  try {
    const url = new URL(value, 'https://firmivra.invalid');
    if (url.origin !== 'https://firmivra.invalid') return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

/** `href` with `from=` set to `origin` (the current page by default). */
export function withOrigin(href: string, origin: string): string {
  const safe = safeOrigin(origin);
  if (!safe) return href;
  const [path = '', hash] = href.split('#');
  const [base = '', query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.set(ORIGIN_PARAM, safe);
  return `${base}?${params.toString()}${hash === undefined ? '' : `#${hash}`}`;
}

/** The page a recurring form returns to, naming the series it saved (any hash kept last). */
export function withSavedSeries(origin: string, id: string): string {
  const [path = '', hash] = origin.split('#');
  const [base = '', query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.set(SAVED_SERIES_PARAM, id);
  return `${base}?${params.toString()}${hash === undefined ? '' : `#${hash}`}`;
}

const LABELS: Record<string, string> = {
  payroll: 'Payroll',
  bookkeeping: 'Bookkeeping',
  'tax-returns': 'Tax Returns',
  'business-advisory': 'Business Advisory',
  'tax-planning': 'Tax Planning',
  clients: 'Client',
  documents: 'Documents',
  tasks: 'Tasks',
  messages: 'Messages',
  calendar: 'Appointments',
  integrations: 'Integrations',
  compliance: 'Compliance & Deadlines',
  reports: 'Reports',
  templates: 'Templates',
  invoices: 'Invoices & Payments',
  // Services & Pricing Review Two R6: a service opened from the list goes back to its filters.
  'services-pricing': 'Services & Pricing',
  // SM01 (Staff Management Review 2): a report opened from Staff Management goes back to it.
  team: 'Staff Management',
};

/** Communications' list tabs by their `?tab=` (R07). */
const COMMS_TABS: Record<string, string> = {
  campaigns: 'Bulk Campaigns',
  announcements: 'Announcements',
  scheduled: 'Scheduled',
  sent: 'Sent History',
};

/** "Payroll", "Bookkeeping"…: the place the origin path belongs to. */
export function originLabel(origin: string): string {
  // Dashboard Review 2 (R2 NEW6): a page the dashboard opened goes back to it, with its periods.
  if (/^\/(?:[?#]|$)/.test(origin)) return 'Dashboard';
  // RP-F03: a report opened from the library goes back to that tab and page.
  if (/^\/reports\/library(?:[/?#]|$)/.test(origin)) return 'Report Library';
  // CD-F16: a record opened from Compliance's Logs or Manage goes back to that tab.
  if (/^\/compliance\/recurring(?:[/?#]|$)/.test(origin)) return 'Recurring Deadline Setup';
  // TP-F01: a template opened from a library goes back to that library's filters and page.
  if (/^\/templates\/library\/[a-z-]+(?:[?#]|$)/.test(origin)) return 'Template Library';
  // Communications Review 3 R07: a communication opened from a list goes back to that list.
  const comms = /^\/communications(?:\?([^#]*))?(?:#|$)/.exec(origin);
  if (comms)
    return COMMS_TABS[new URLSearchParams(comms[1] ?? '').get('tab') ?? ''] ?? 'Communications';
  const first = origin.split(/[/?#]/)[1] ?? '';
  return LABELS[first] ?? 'Previous Page';
}

/** Remembers where the page was scrolled when the member left it through an origin link. */
export function rememberScroll(origin: string, y: number): void {
  write({ origin, y, returning: false });
}

/** The member chose Back to `origin`: its remembered scroll position is used once it opens. */
export function markReturn(origin: string): void {
  const saved = read();
  if (saved?.origin === origin) write({ ...saved, returning: true });
}

/** The scroll position to restore on `origin`, once, only when Back opened it. */
export function takeScroll(origin: string): number | null {
  const saved = read();
  if (!saved?.returning || saved.origin !== origin) return null;
  try {
    sessionStorage.removeItem(SCROLL_KEY);
  } catch {
    // Storage blocked: nothing was kept.
  }
  return saved.y;
}

type Saved = { origin: string; y: number; returning: boolean };
function read(): Saved | null {
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<Saved>) : null;
    return saved && typeof saved.origin === 'string' && typeof saved.y === 'number'
      ? { origin: saved.origin, y: saved.y, returning: saved.returning === true }
      : null;
  } catch {
    return null;
  }
}
function write(saved: Saved): void {
  try {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify(saved));
  } catch {
    // Storage blocked: Back still returns to the place, at its top.
  }
}
