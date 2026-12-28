import { ArrowUpRight } from '@phosphor-icons/react/dist/ssr';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import hero from './_components/art/hero.webp';
import { ContactChannels } from './_components/contact-channels';

export const metadata: Metadata = {
  title: 'Contact Us | Firmivra',
  description:
    'Choose a way to start the conversation about your firm’s questions, priorities and workflows.',
};

/**
 * FIR-70 H12: Contact Us. Phone details, the contact form, the automated guide with Request a
 * Call, and Request a Demo. Both forms are kept as website inquiries for Super Admin > Leads &
 * CRM > Website Inquiries (POST /public/inquiries).
 */
export default function ContactPage() {
  return (
    <>
      <section
        aria-labelledby="contact-title"
        className="relative -mt-19 overflow-hidden bg-[radial-gradient(ellipse_at_93%_8%,color-mix(in_srgb,var(--color-site-glow)_50%,transparent),transparent_50%),linear-gradient(115deg,var(--color-site-ink),var(--color-site-deep)_65%,var(--color-site-teal))] pt-19 text-white"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-6 py-14 lg:grid-cols-2 xl:px-0">
          <div>
            <h1 id="contact-title" className="text-5xl font-extrabold sm:text-6xl">
              CONTACT FIRMIVRA
            </h1>
            <p className="mt-6 text-2xl font-bold sm:text-3xl">
              A clearer conversation.
              <br />
              <span className="text-site-mint">About your firm.</span>
            </p>
            <p className="mt-6 max-w-xl text-lg text-white/90">
              Choose a way to start the conversation about your firm’s questions, priorities and
              workflows.
            </p>
          </div>
          <Image
            src={hero}
            alt="A professional smiling during a phone conversation, with a Firmivra laptop nearby."
            priority
            sizes="(min-width: 1024px) 40rem, 100vw"
            className="mx-auto h-auto w-full max-w-2xl rounded-2xl"
          />
        </div>
      </section>

      <section aria-labelledby="contact-channels-title" className="bg-subtle px-6 py-16">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <p className="text-xs font-bold tracking-eyebrow text-platform-teal">LET’S CONNECT</p>
              <h2
                id="contact-channels-title"
                className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl"
              >
                Start your way.
              </h2>
            </div>
            <p className="text-muted">Choose the contact option that fits your question.</p>
          </div>
          <ContactChannels />
        </div>
      </section>

      <section
        aria-labelledby="contact-next-title"
        className="bg-linear-to-br from-site-ink via-site-deep to-site-teal px-6 py-16 text-white"
      >
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-8 md:flex-row md:items-center">
          <div>
            <p className="text-xs font-bold tracking-eyebrow text-site-mint">KEEP EXPLORING</p>
            <h2 id="contact-next-title" className="mt-3 text-3xl font-extrabold sm:text-4xl">
              Get to know Firmivra.
            </h2>
            <p className="mt-4 max-w-xl text-white/85">
              Explore the Firmivra platform and find answers to common questions.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/about"
              className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-site-mint px-6 font-bold text-on-site-mint shadow-md hover:bg-site-mint-hover focus-visible:outline-white"
            >
              About Firmivra <ArrowUpRight size={16} weight="bold" aria-hidden />
            </Link>
            <Link
              href="/faq"
              className="inline-flex min-h-12 items-center gap-3 rounded-xl border border-white/60 px-6 font-bold hover:bg-white/10 focus-visible:outline-white"
            >
              Read the FAQ <ArrowUpRight size={16} weight="bold" aria-hidden />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
