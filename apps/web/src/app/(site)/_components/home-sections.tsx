import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react/dist/ssr';
import Image, { type StaticImageData } from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ScheduleDemoButton } from './schedule-demo';
import adp from './art/integrations/adp.svg';
import googleCalendar from './art/integrations/google-calendar.png';
import gusto from './art/integrations/gusto.svg';
import onpay from './art/integrations/onpay.svg';
import outlook from './art/integrations/outlook.svg';
import paychex from './art/integrations/paychex.svg';
import paypal from './art/integrations/paypal.svg';
import quickbooks from './art/integrations/quickbooks.svg';
import square from './art/integrations/square.svg';
import stripe from './art/integrations/stripe.svg';
import xero from './art/integrations/xero.svg';
import zapier from './art/integrations/zapier.svg';
import zoom from './art/integrations/zoom.svg';

/** FIR-70 H04: How It Works, three steps. */
export function HowItWorks({ signUpHref }: { signUpHref: string }) {
  const steps = [
    { n: '01', title: 'Explore your fit', href: '/products', tone: 'text-action' },
    { n: '02', title: 'Choose your package', href: '/pricing', tone: 'text-platform-teal' },
    { n: '03', title: 'Create your workspace', href: signUpHref, tone: 'text-purple' },
  ];
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-title"
      className="bg-surface px-6 py-8"
    >
      <div className="mx-auto max-w-7xl">
        <h2 id="how-it-works-title" className="text-center text-3xl font-extrabold text-heading">
          How It Works
        </h2>
        <ol className="mt-5 grid gap-6 rounded-2xl bg-linear-to-r from-brand-50 via-accent-soft to-portal-tint-lavender px-8 py-6 sm:grid-cols-3">
          {steps.map((s) => (
            <li key={s.n}>
              <a href={s.href} className="group flex items-center gap-5">
                <span className={`text-4xl font-extrabold ${s.tone}`}>{s.n}</span>
                <span className="text-xl font-bold text-heading group-hover:text-action">
                  {s.title} <ArrowUpRight size={14} weight="bold" aria-hidden className="inline" />
                </span>
              </a>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** The example integrations, in the design's order. Not confirmed integrations. */
export const EXAMPLE_INTEGRATIONS: readonly {
  name: string;
  logo: StaticImageData;
  invert?: boolean;
}[] = [
  { name: 'QuickBooks Online', logo: quickbooks },
  { name: 'Xero', logo: xero },
  { name: 'Gusto', logo: gusto },
  { name: 'ADP', logo: adp },
  { name: 'Paychex', logo: paychex },
  { name: 'QuickBooks Payroll', logo: quickbooks },
  // The OnPay file is the white logo; the design shows it inverted on the light tile.
  { name: 'OnPay', logo: onpay, invert: true },
  { name: 'Stripe', logo: stripe },
  { name: 'Square', logo: square },
  { name: 'PayPal', logo: paypal },
  { name: 'Google Calendar', logo: googleCalendar },
  { name: 'Outlook Calendar', logo: outlook },
  { name: 'Zoom', logo: zoom },
  { name: 'Zapier', logo: zapier },
];

/**
 * FIR-70 H04: the integrations grid, marked "not confirmed" as in the design. `request` is the
 * custom-integration request control (H08), placed beside "Something else in your toolkit?".
 */
export function Integrations({ request }: { request?: ReactNode }) {
  return (
    <section
      id="integrations"
      aria-labelledby="integrations-heading"
      className="bg-surface px-6 py-10"
    >
      <div className="mx-auto max-w-7xl rounded-2xl border border-border bg-subtle px-6 py-8 sm:px-8">
        <p className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
          A more connected practice
        </p>
        <h2
          id="integrations-heading"
          className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl"
        >
          Explore the connections your firm needs
        </h2>
        <p className="mt-4 text-sm leading-relaxed text-muted">
          Calendar, accounting, payroll and payment tools can play different roles in your firm.
          Connection availability depends on the provider and the specific workflow. A provider
          shown here is an example to discuss, not a confirmed live integration.
        </p>

        <div className="mt-12 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-2xl font-bold text-heading">Example integrations</h3>
          <p className="text-xs text-muted">Connections and partnerships are not confirmed.</p>
        </div>
        <ul
          aria-label="Integration possibilities"
          className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7"
        >
          {EXAMPLE_INTEGRATIONS.map((i) => (
            <li
              key={i.name}
              className="flex min-h-22 flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface px-2 py-3 text-center"
            >
              <Image
                src={i.logo}
                alt={`${i.name} logo`}
                className={`h-9 w-auto max-w-28 ${i.invert ? 'invert' : ''}`}
              />
              <span className="text-xs font-bold text-heading">{i.name}</span>
            </li>
          ))}
        </ul>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-2xl">
            <h3 className="text-2xl font-bold text-heading">Something else in your toolkit?</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Need a custom integration? Availability depends on technical compatibility and support
              for the service you want to connect. Explore the request form below.
            </p>
          </div>
          {request}
        </div>
      </div>
    </section>
  );
}

/** FIR-70 H04: the final call to action. */
export function ClosingCta({ trialHref }: { trialHref: string }) {
  return (
    <section aria-labelledby="closing-title" className="bg-surface px-6 py-10">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-8 rounded-2xl bg-linear-to-r from-site-teal via-site-deep to-action px-8 py-9 text-white sm:px-10">
        <div>
          <p className="text-xs font-bold tracking-eyebrow text-site-mint uppercase">
            Make room for what’s next.
          </p>
          <h2 id="closing-title" className="mt-3 text-3xl font-extrabold sm:text-4xl">
            A clearer way to work.
            <br />A more connected firm.
          </h2>
          <p className="mt-3 text-sm text-white/85">
            Start with the vision. Shape the next chapter.
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-56">
          <a
            href={trialHref}
            className="inline-flex min-h-11 items-center justify-between gap-3 rounded-xl bg-surface px-5 text-sm font-bold text-action shadow-sm hover:bg-brand-50 focus-visible:outline-white"
          >
            Start a 14-day free trial <ArrowRight size={16} weight="bold" aria-hidden />
          </a>
          <Link
            href="/pricing"
            className="inline-flex min-h-11 items-center justify-between gap-3 rounded-xl bg-surface px-5 text-sm font-bold text-action shadow-sm hover:bg-brand-50 focus-visible:outline-white"
          >
            View Plans &amp; Pricing <ArrowUpRight size={16} weight="bold" aria-hidden />
          </Link>
          <ScheduleDemoButton className="inline-flex min-h-11 items-center justify-between gap-3 rounded-xl border border-white/60 px-5 text-sm font-bold text-white hover:bg-white/10 focus-visible:outline-white">
            Schedule a Demo <ArrowUpRight size={16} weight="bold" aria-hidden />
          </ScheduleDemoButton>
        </div>
      </div>
    </section>
  );
}
