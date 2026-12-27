import { ArrowDown, ArrowLeft, ArrowRight, Plus } from '@phosphor-icons/react/dist/ssr';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import logo from '../../../components/app-shell/firmivra-logo.png';
import { AboutPuzzle } from './_components/about-puzzle';
import { CoreWheel } from './_components/core-wheel';
import { ScheduleDemoButton } from '../_components/schedule-demo';

export const metadata: Metadata = {
  title: 'About | Firmivra',
  description:
    'Your clients, your people and your work are connected. Firmivra is being developed to give them a more coordinated place to come together.',
};

/** The five story notes, word for word from the design. Their ids are the wheel's link targets. */
const STORY = [
  {
    id: 'mission',
    label: 'Our mission',
    title: 'Keep the firm connected to its purpose.',
    copy: 'Help firms focus on the people they serve by making the relationships between clients, work and team responsibilities easier to understand.',
    more: 'What that means',
    detail:
      'The aim is a shared workspace where information has context and the next step has a clear place—not a promise to replace a firm’s expertise or judgment.',
    note: 'bg-warning-soft -rotate-1',
  },
  {
    id: 'problem',
    label: 'The problem we’re addressing',
    title: 'The work continues. The context can get scattered.',
    copy: 'When inquiries, documents, messages and tasks live in separate places, it can be harder to follow the client journey or see who owns the next step.',
    more: 'Look at the everyday friction',
    detail:
      'A conversation may lead to an intake form, an appointment, a document request and a team handoff. The design goal is to connect that context rather than make people rebuild it at every step.',
    note: 'bg-info-soft rotate-1 lg:self-end',
  },
  {
    id: 'approach',
    label: 'Our approach',
    title: 'Bring essential work together. Keep room for specialist tools.',
    copy: 'The planned workspace brings together leads, client relationships, intake, scheduling, documents, communication, tasks, staff coordination, billing and FirmSign.',
    more: 'Explore the connections',
    detail:
      'The broader vision includes document storage and access controls, reporting, lead follow-up and client engagement. Tax, accounting, payroll, payment and other specialist tools may remain part of a firm’s setup. Modules and integrations depend on availability and configuration.',
    note: 'bg-success-soft -rotate-1',
  },
  {
    id: 'audience',
    label: 'Who we’re designing for',
    title: 'Firms built on expertise and relationships.',
    copy: 'Tax, accounting, bookkeeping, payroll, consulting, business advisory and other professional-service firms—with their own clients, teams and ways of working.',
    more: 'A firm-centered perspective',
    detail:
      'Firmivra is a software-platform vision for the firms delivering these services. It is not a consumer tax-preparation service.',
    note: 'bg-purple-soft rotate-1 lg:self-end',
  },
  {
    id: 'vision',
    label: 'Where we’re heading',
    title: 'One workspace. A more coordinated future.',
    copy: 'The long-term vision is a connected journey from first inquiry to client relationship, organized work and clear team responsibility.',
    more: 'Where things stand today',
    detail:
      'Published package prices and allowances are listed on Packages & Pricing. Product availability and provider connections still depend on implementation and setup.',
    note: 'bg-danger-soft -rotate-1',
  },
] as const;

const darkBand =
  'bg-[radial-gradient(ellipse_at_90%_10%,color-mix(in_srgb,var(--color-site-glow)_35%,transparent),transparent_50%),var(--color-site-ink)] text-white';

/** FIR-70 H10: About. The vision, the six core areas and the story behind the platform. */
export default function AboutPage() {
  return (
    <>
      <section
        aria-labelledby="about-title"
        className="relative -mt-19 overflow-hidden bg-[radial-gradient(ellipse_at_93%_8%,color-mix(in_srgb,var(--color-site-glow)_50%,transparent),transparent_50%),linear-gradient(115deg,var(--color-site-ink),var(--color-site-deep)_65%,var(--color-site-teal))] pt-19 text-white"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-6 py-14 lg:grid-cols-2 xl:px-0">
          <div>
            <p className="text-sm font-bold tracking-eyebrow text-site-mint uppercase">
              About Firmivra
            </p>
            <h1
              id="about-title"
              className="mt-5 text-5xl leading-none font-extrabold sm:text-6xl xl:text-7xl"
            >
              A connected vision.
              <br />
              <span className="text-site-mint">Built around your firm.</span>
            </h1>
            <p className="mt-6 max-w-xl text-xl leading-relaxed font-semibold text-white/85">
              Your clients, your people and your work are connected. Firmivra is being developed to
              give them a more coordinated place to come together.
            </p>
            <a
              href="#core-vision"
              className="mt-6 inline-flex items-center gap-4 border-b border-site-mint/50 py-3 text-lg font-semibold text-white hover:text-site-mint focus-visible:outline-white"
            >
              Explore what connects us <ArrowDown size={18} weight="bold" aria-hidden />
            </a>
          </div>
          <AboutPuzzle />
        </div>
      </section>

      <section aria-labelledby="about-intro-title" className="bg-subtle px-6 py-14">
        <div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[1.15fr_1fr]">
          <div
            aria-label="Firmivra written introduction"
            role="img"
            className={`flex min-h-80 flex-col items-center justify-center gap-4 rounded-2xl border border-site-glow/60 p-7 text-center shadow-lg ${darkBand}`}
          >
            <span className="text-sm font-bold tracking-eyebrow text-site-mint uppercase">
              The Firmivra introduction
            </span>
            <span className="rounded-xl bg-brand-50 px-6 py-3">
              <Image src={logo} alt="" className="h-12 w-auto" />
            </span>
            <span className="text-2xl font-bold">Meet Firmivra</span>
            <span className="text-sm text-white/75">Your firm. Your workflow. Connected.</span>
          </div>
          <div>
            <p className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
              Meet the vision
            </p>
            <h2
              id="about-intro-title"
              className="mt-3 text-3xl leading-tight font-extrabold text-heading sm:text-4xl"
            >
              An introduction.
              <br />A more connected perspective.
            </h2>
            <p className="mt-5 leading-relaxed text-text">
              Firmivra brings a connected approach to the work behind professional services. Our
              product direction links client relationships, team responsibilities and everyday
              workflows, while leaving room for the specialist tools a firm still needs. Explore the
              product pages to see that direction in context.
            </p>
            <Link
              href="/products"
              className="mt-6 inline-flex items-center gap-3 border-b border-action/50 pb-1 text-lg font-bold text-action hover:text-action-hover"
            >
              Explore the products <ArrowRight size={16} weight="bold" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      <section
        id="core-vision"
        aria-labelledby="core-title"
        className={`scroll-mt-24 px-6 py-16 ${darkBand}`}
      >
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div>
              <p className="text-xs font-bold tracking-eyebrow text-site-mint uppercase">
                The thinking behind the platform
              </p>
              <h2
                id="core-title"
                className="mt-3 text-3xl leading-tight font-extrabold sm:text-4xl"
              >
                Different parts.
                <br />
                One shared purpose.
              </h2>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-white/75">
              Select a core area to explore the vision.
              <br />
              These connections are ideas—not percentages or measured results.
            </p>
          </div>
          <CoreWheel />
        </div>
      </section>

      <section
        aria-labelledby="story-title"
        className="bg-linear-to-b from-subtle to-brand-50 px-6 py-16"
      >
        <div className="mx-auto max-w-7xl">
          <p className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
            The story behind the vision
          </p>
          <h2 id="story-title" className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl">
            Not another place to lose the thread.
          </h2>
          <p className="mt-4 max-w-2xl text-lg leading-relaxed text-muted">
            A more connected way to think about the firm—from the first conversation to the work
            that follows.
          </p>
          <ol className="mt-10 flex flex-col gap-8">
            {STORY.map((s, i) => (
              <li
                key={s.id}
                id={s.id}
                aria-labelledby={`${s.id}-title`}
                className={`relative scroll-mt-24 rounded-xl p-7 shadow-md transition motion-reduce:transition-none max-lg:rotate-0 sm:p-10 lg:w-3/4 lg:hover:rotate-0 ${s.note}`}
              >
                <span
                  aria-hidden
                  className="absolute top-6 right-7 text-5xl font-extrabold text-heading/15"
                >
                  {String(i + 1).padStart(2, '0')}
                </span>
                <p className="pr-14 text-sm font-bold tracking-eyebrow text-platform-teal uppercase">
                  {s.label}
                </p>
                <h3
                  id={`${s.id}-title`}
                  className="mt-4 max-w-2xl text-2xl leading-tight font-extrabold text-heading sm:text-3xl"
                >
                  {s.title}
                </h3>
                <p className="mt-4 leading-relaxed text-text">{s.copy}</p>
                <details className="group mt-6 border-t border-heading/15 pt-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-bold text-heading [&::-webkit-details-marker]:hidden">
                    {s.more}
                    <Plus
                      size={20}
                      weight="bold"
                      aria-hidden
                      className="shrink-0 transition group-open:rotate-45 motion-reduce:transition-none"
                    />
                  </summary>
                  <p className="mt-4 text-sm leading-relaxed text-text">{s.detail}</p>
                </details>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="about-next-title" className={`px-6 py-16 text-center ${darkBand}`}>
        <p className="text-xs font-bold tracking-eyebrow text-site-mint uppercase">
          See the vision in context
        </p>
        <h2 id="about-next-title" className="mt-3 text-3xl font-extrabold sm:text-4xl">
          Your firm has its own way forward.
        </h2>
        <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-white/80">
          Explore the homepage’s workflows, then consider what a more connected workspace could mean
          for your firm.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-4">
          <Link
            href="/pricing"
            className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-site-mint px-6 text-sm font-bold text-on-site-mint shadow-md hover:bg-site-mint-hover focus-visible:outline-white"
          >
            View Plans &amp; Pricing <ArrowRight size={16} weight="bold" aria-hidden />
          </Link>
          <ScheduleDemoButton className="inline-flex min-h-12 items-center gap-3 rounded-xl border border-white/60 px-6 text-sm font-bold text-white hover:bg-white/10 focus-visible:outline-white">
            Schedule a Demo <ArrowRight size={16} weight="bold" aria-hidden />
          </ScheduleDemoButton>
        </div>
        <Link
          href="/"
          className="mt-7 inline-flex items-center gap-3 font-semibold text-white/80 hover:text-site-mint focus-visible:outline-white"
        >
          <ArrowLeft size={16} weight="bold" aria-hidden /> Return to the homepage
        </Link>
      </section>
    </>
  );
}
