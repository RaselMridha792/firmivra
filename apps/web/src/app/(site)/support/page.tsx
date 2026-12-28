import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react/dist/ssr';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import hero from './_components/art/hero.webp';
import { SupportRequestButton, SupportRequestProvider } from './_components/support-request';
import { SupportTopics } from './_components/support-topics';

export const metadata: Metadata = {
  title: 'Help & Support | Firmivra',
  description:
    'Practical help for existing firms: start with the topic that fits your question and the details to prepare.',
};

/**
 * FIR-70 H13: Help & Support. Request Support (hero, each topic, closing section) sends a support
 * request to Super Admin > Leads & CRM > Website Inquiries (a contact inquiry "Support: <category>").
 * Video Tutorials stay out in this phase (no tutorial content yet).
 */
export default function SupportPage() {
  return (
    <SupportRequestProvider>
      <section
        aria-labelledby="support-title"
        className="relative -mt-19 overflow-hidden bg-[radial-gradient(ellipse_at_93%_8%,color-mix(in_srgb,var(--color-site-glow)_50%,transparent),transparent_50%),linear-gradient(115deg,var(--color-site-ink),var(--color-site-deep)_65%,var(--color-site-teal))] pt-19 text-white"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-6 py-14 lg:grid-cols-2 xl:px-0">
          <div>
            <p className="flex items-center gap-2 text-sm font-bold tracking-eyebrow text-white/90">
              <span aria-hidden className="size-2 rounded-full bg-site-mint" />
              FIRMIVRA SUPPORT
            </p>
            <h1 id="support-title" className="mt-5 text-5xl font-extrabold sm:text-6xl">
              Help &amp; Support
            </h1>
            <p className="mt-6 text-2xl font-bold sm:text-3xl">
              Practical help for existing firms.
              <br />
              <span className="text-site-mint">A clearer next step for your team.</span>
            </p>
            <p className="mt-6 max-w-xl text-lg text-white/90">
              Start with the topic that fits your question, then outline the details for a support
              request.
            </p>
            <div className="mt-7 flex flex-wrap gap-4">
              <SupportRequestButton className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-site-mint px-6 text-base font-bold text-on-site-mint shadow-md hover:bg-site-mint-hover focus-visible:outline-white">
                Request Support <ArrowRight size={16} weight="bold" aria-hidden />
              </SupportRequestButton>
              <Link
                href="/faq"
                className="inline-flex min-h-12 items-center gap-3 rounded-xl border border-white/60 px-6 text-base font-bold text-white hover:bg-white/10 focus-visible:outline-white"
              >
                Browse FAQ <ArrowUpRight size={16} weight="bold" aria-hidden />
              </Link>
            </div>
          </div>
          <Image
            src={hero}
            alt="Three call-center professionals wearing headsets while assisting customers at computer workstations."
            priority
            sizes="(min-width: 1024px) 40rem, 100vw"
            className="mx-auto h-auto w-full max-w-2xl rounded-2xl"
          />
        </div>
      </section>

      <section aria-labelledby="support-topics-title" className="bg-subtle px-6 py-16">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <p className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
                Find your starting point
              </p>
              <h2
                id="support-topics-title"
                className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl"
              >
                What can we help you clarify?
              </h2>
            </div>
            <aside
              aria-labelledby="support-select-topic-title"
              className="max-w-md rounded-2xl border border-border bg-surface p-5"
            >
              <h3 id="support-select-topic-title" className="font-bold text-heading">
                Select a topic
              </h3>
              <p className="mt-1 text-sm text-muted">
                Select a topic for useful details to prepare. Product-specific steps depend on the
                capabilities and configuration available.
              </p>
            </aside>
          </div>
          <SupportTopics />
          <p className="mt-6 flex items-center gap-2 text-sm text-muted">
            <span aria-hidden>◇</span> Keep support examples free of passwords, security codes and
            sensitive client or financial records.
          </p>
        </div>
      </section>

      <section
        aria-labelledby="support-next-title"
        className="bg-linear-to-br from-site-ink via-site-deep to-site-teal px-6 py-16 text-white"
      >
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-8 md:flex-row md:items-center">
          <div>
            <p className="text-xs font-bold tracking-eyebrow text-site-mint">
              A CLEARER WAY TO ASK
            </p>
            <h2 id="support-next-title" className="mt-3 text-3xl font-extrabold sm:text-4xl">
              Bring the question.
              <br />
              Keep the context simple.
            </h2>
            <p className="mt-4 max-w-xl text-white/85">
              Outline a support request, or explore the FAQ and contact options before your next
              conversation.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <SupportRequestButton className="inline-flex min-h-11 items-center justify-between gap-6 rounded-xl bg-site-mint px-5 font-bold text-on-site-mint hover:bg-site-mint-hover focus-visible:outline-white">
              Request Support <ArrowRight size={16} weight="bold" aria-hidden />
            </SupportRequestButton>
            <Link
              href="/faq"
              className="inline-flex min-h-11 items-center justify-between gap-6 rounded-xl border border-white/40 px-5 font-bold hover:bg-white/10 focus-visible:outline-white"
            >
              Frequently asked questions <ArrowRight size={16} weight="bold" aria-hidden />
            </Link>
            <Link
              href="/contact"
              className="inline-flex min-h-11 items-center justify-between gap-6 rounded-xl border border-white/40 px-5 font-bold hover:bg-white/10 focus-visible:outline-white"
            >
              Contact options <ArrowRight size={16} weight="bold" aria-hidden />
            </Link>
          </div>
        </div>
      </section>
    </SupportRequestProvider>
  );
}
