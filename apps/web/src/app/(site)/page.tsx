import type { Metadata } from 'next';
import { siteAccountLinks } from '../../lib/site-links';
import { Hero } from './_components/hero';

export const metadata: Metadata = {
  title: 'Firmivra: your firm, your workflow, connected',
  description:
    'Explore Firmivra: a connected workspace vision for modern tax, accounting, bookkeeping and professional-service firms.',
};

/** The public homepage (FIR-70). Sections are added top to bottom, one row at a time. */
export default function HomePage() {
  return <Hero trialHref={siteAccountLinks().trial} />;
}
