import type { Metadata } from 'next';
import { siteAccountLinks } from '../../lib/site-links';
import { Hero } from './_components/hero';
import { ClosingCta, HowItWorks, Integrations } from './_components/home-sections';
import { IntegrationRequestButton } from './_components/integration-request';
import { PeopleBand, PlatformOverview } from './_components/platform-sections';
import { PlatformVision } from './_components/platform-vision';
import { ToolStack } from './_components/tool-stack';

export const metadata: Metadata = {
  title: 'Firmivra: your firm, your workflow, connected',
  description:
    'Explore Firmivra: a connected workspace vision for modern tax, accounting, bookkeeping and professional-service firms.',
};

/** The public homepage (FIR-70), top to bottom as in the design. */
export default function HomePage() {
  const { trial, signUp } = siteAccountLinks();
  return (
    <>
      <Hero trialHref={trial} />
      <PlatformOverview />
      <PeopleBand trialHref={trial} />
      <ToolStack />
      <PlatformVision />
      <HowItWorks signUpHref={signUp} />
      <Integrations request={<IntegrationRequestButton />} />
      <ClosingCta trialHref={trial} />
    </>
  );
}
