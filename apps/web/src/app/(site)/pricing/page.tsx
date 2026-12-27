import { PencilSimple } from '@phosphor-icons/react/dist/ssr';
import type { Metadata } from 'next';
import Image from 'next/image';
import logo from '../../../components/app-shell/firmivra-logo.png';
import { siteAccountLinks } from '../../../lib/site-links';
import people from './_components/art/pricing-people.webp';
import { PlansGrid } from './_components/plans-grid';
import { ScheduleDemoButton } from '../_components/schedule-demo';

export const metadata: Metadata = {
  title: 'Packages & Pricing | Firmivra',
  description:
    'Six Firmivra packages designed to grow with your firm. Compare pricing, users and features.',
};

/** FIR-70 H05: Packages & Pricing. Every plan, price and feature line comes from the plans API. */
export default function PricingPage() {
  const { trial } = siteAccountLinks();
  return (
    <>
      <section
        aria-labelledby="plans-title"
        className="relative -mt-19 overflow-hidden bg-[radial-gradient(ellipse_at_93%_8%,color-mix(in_srgb,var(--color-site-glow)_50%,transparent),transparent_50%),linear-gradient(115deg,var(--color-site-ink),var(--color-site-deep)_65%,var(--color-site-teal))] pt-19 text-white"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-6 py-14 lg:grid-cols-2 xl:px-0">
          <div>
            <p className="flex items-center gap-3 text-sm font-bold tracking-eyebrow uppercase">
              <i aria-hidden className="size-1.5 rounded-pill bg-site-mint" />
              Built around your firm
            </p>
            <h1 id="plans-title" className="mt-5 text-5xl font-extrabold sm:text-6xl">
              Packages &amp; <span className="text-site-mint">Pricing</span>
            </h1>
            <p className="mt-8 text-2xl">
              A structure for the way you work.
              <br />
              <span className="text-site-mint">A conversation about what comes next.</span>
            </p>
            <p className="mt-6 max-w-xl text-lg text-white/90">
              Six packages designed to grow with your firm. Compare pricing, features and the right
              level of support for your practice.
            </p>
            <div className="mt-7 flex flex-wrap gap-4">
              <a
                href={trial}
                className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-action px-6 text-base font-bold text-on-action shadow-md hover:bg-action-hover focus-visible:outline-white"
              >
                Start a 14-day free trial <PencilSimple size={18} weight="fill" aria-hidden />
              </a>
              <ScheduleDemoButton className="inline-flex min-h-12 items-center gap-3 rounded-xl border border-white/60 px-6 text-base font-bold text-white hover:bg-white/10 focus-visible:outline-white">
                Book a Demo
              </ScheduleDemoButton>
            </div>
          </div>
          <figure className="relative mx-auto w-full max-w-2xl">
            <Image
              src={people}
              alt="Two professionals comparing a plan sheet with a calculator beside a Firmivra laptop."
              priority
              sizes="(min-width: 1024px) 40rem, 100vw"
              className="h-auto w-full"
            />
            <Image
              src={logo}
              alt=""
              aria-hidden
              className="absolute top-[60%] right-[6%] h-auto w-[18%] -rotate-6 opacity-90"
            />
          </figure>
        </div>
      </section>

      <section id="packages" aria-labelledby="packages-title" className="bg-surface px-6 py-16">
        <div className="mx-auto max-w-7xl">
          <p className="text-sm font-bold tracking-eyebrow text-platform-teal uppercase">
            One connected workspace. Six ways to start.
          </p>
          <h2 id="packages-title" className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl">
            Choose the right fit for your firm.
          </h2>
          <p className="mt-6 max-w-3xl rounded-xl border-l-4 border-action bg-brand-50 px-5 py-4 text-sm leading-relaxed text-text">
            Each upgrade builds on the previous package&apos;s core features. The user counts and
            allowances shown are the new plan&apos;s totals, not amounts added to the previous plan.
          </p>
          <div className="mt-8">
            <PlansGrid trialHref={trial} />
          </div>
        </div>
      </section>
    </>
  );
}
