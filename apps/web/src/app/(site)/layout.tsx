import type { ReactNode } from 'react';
import { siteAccountLinks } from '../../lib/site-links';
import { SiteFooter } from './_components/site-footer';
import { SiteHeader } from './_components/site-header';
import { ScheduleDemoProvider } from './_components/schedule-demo';

// The public website on the bare host (FIR-70). Rendered per request so the account links come
// from the running APP_BASE_URL, not from the build.
export const dynamic = 'force-dynamic';

export default function SiteLayout({ children }: { children: ReactNode }) {
  const links = siteAccountLinks();
  return (
    <ScheduleDemoProvider>
      <div className="min-h-screen bg-surface">
        <a
          href="#main"
          className="sr-only z-50 rounded-control bg-surface px-4 py-2 font-bold text-action focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <SiteHeader links={links} />
        <main id="main" tabIndex={-1} className="focus:outline-none">
          {children}
        </main>
        <SiteFooter links={links} />
      </div>
    </ScheduleDemoProvider>
  );
}
