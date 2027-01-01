import type { ReactNode } from 'react';

/**
 * The title above a portal page's content. Clients Review 3 R24 (required design change, first
 * pass): one plain header on every page, as the My Client Portal tab designs draw it (R61): the
 * title and sub-line on the page background, with no band, leaves or script line.
 */
export function PortalPageHeader({
  title,
  subtitle,
  titleAs: Title = 'h1',
}: {
  title: ReactNode;
  /** Left out where a page has nothing to say under the title. */
  subtitle?: ReactNode;
  /** "p" where each tab's own card holds the page's h1. */
  titleAs?: 'h1' | 'p';
  /** R24: every header is plain now; kept so the pages that ask for it need no change. */
  plain?: boolean;
}) {
  const titleSize = Title === 'p' ? 'text-5xl md:text-6xl' : 'text-4xl md:text-5xl';
  return (
    <header data-testid="portal-page-header">
      <Title className={`font-display ${titleSize} leading-tight font-bold text-heading`}>
        {title}
      </Title>
      {subtitle ? <p className="mt-1 text-xl text-text">{subtitle}</p> : null}
    </header>
  );
}
