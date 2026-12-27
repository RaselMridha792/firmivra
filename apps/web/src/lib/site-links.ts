/**
 * The public website's links (FIR-70). Pages on the website itself use plain paths; the buttons
 * that leave it open the firm workspace host from APP_BASE_URL (server configuration, read on
 * every request): Log In opens firm sign-in, Sign Up and the 14-day trial open the existing firm
 * application. There is no separate website sign-up flow.
 */

export interface SiteNavItem {
  label: string;
  href: string;
}

/** The header's page links, in the design's order. */
export const SITE_NAV: readonly SiteNavItem[] = [
  { label: 'Home', href: '/' },
  { label: 'Products', href: '/products' },
  { label: 'Packages & Pricing', href: '/pricing' },
  { label: 'About', href: '/about' },
  { label: 'FAQ', href: '/faq' },
  { label: 'Contact Us', href: '/contact' },
  { label: 'Help & Support', href: '/support' },
];

export interface SiteAccountLinks {
  logIn: string;
  signUp: string;
  trial: string;
}

const DEFAULT_APP_BASE_URL = 'http://app.localhost:3000';

/** Log In, Sign Up and trial links on the firm workspace host. */
export function siteAccountLinks(
  env: Record<string, string | undefined> = process.env,
): SiteAccountLinks {
  const base = env['APP_BASE_URL'] || DEFAULT_APP_BASE_URL;
  const page = (path: string) => new URL(path, base).href;
  return {
    logIn: page('/sign-in'),
    signUp: page('/apply'),
    trial: page('/apply'),
  };
}

/** Whether a header link is the page being shown ("/pricing/" and "/pricing/x" match "/pricing"). */
export function isCurrentSitePage(href: string, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (href === '/') return path === '/';
  return path === href || path.startsWith(`${href}/`);
}

/** The footer's copyright year: the current year in UTC, read on each request. */
export function copyrightYear(now: Date = new Date()): number {
  return now.getUTCFullYear();
}
