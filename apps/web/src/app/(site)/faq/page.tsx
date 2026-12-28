import type { Metadata } from 'next';
import Image from 'next/image';
import { AskQuestion } from './_components/ask-question';
import { FaqLibrary } from './_components/faq-library';
import hero from './_components/art/hero.webp';

export const metadata: Metadata = {
  title: 'FAQ | Firmivra',
  description:
    'Frequently Asked Questions about the Firmivra platform for professional-service firms.',
};

/**
 * FIR-70 H11: FAQ. The question library with search and topic filters, and Ask a Question, which
 * sends a question to Super Admin > Leads & CRM > Website Inquiries.
 */
export default function FaqPage() {
  return (
    <>
      <section
        aria-labelledby="faq-page-title"
        className="relative -mt-19 overflow-hidden bg-[radial-gradient(ellipse_at_93%_8%,color-mix(in_srgb,var(--color-site-glow)_50%,transparent),transparent_50%),linear-gradient(115deg,var(--color-site-ink),var(--color-site-deep)_65%,var(--color-site-teal))] pt-19 text-white"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-6 py-14 lg:grid-cols-2 xl:px-0">
          <div>
            <h1 id="faq-page-title" className="text-5xl font-extrabold text-site-mint sm:text-6xl">
              FAQ
            </h1>
            <p className="mt-6 text-3xl font-extrabold sm:text-4xl">Frequently Asked Questions</p>
            <p className="mt-6 max-w-xl text-lg text-white/90">
              Have a question about your firm’s workflow? Start here.
            </p>
          </div>
          <Image
            src={hero}
            alt="A professional with glasses explaining a question with a tablet and an open-hand gesture."
            priority
            sizes="(min-width: 1024px) 40rem, 100vw"
            className="mx-auto h-auto w-full max-w-2xl"
          />
        </div>
      </section>

      <section aria-labelledby="faq-library-title" className="bg-subtle px-6 py-16">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
            <div>
              <p className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
                Frequently Asked Questions
              </p>
              <h2
                id="faq-library-title"
                className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl"
              >
                A question at a time.
              </h2>
            </div>
            <p className="text-muted">Open any card for the answer.</p>
          </div>
          <FaqLibrary />
        </div>
      </section>

      <AskQuestion />
    </>
  );
}
