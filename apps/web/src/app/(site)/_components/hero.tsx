import { CaretRight, PencilSimple } from '@phosphor-icons/react/dist/ssr';
import Image from 'next/image';
import logo from '../../../components/app-shell/firmivra-logo.png';
import laptop from './art/dashboard-laptop.webp';

/**
 * The homepage hero (FIR-70 H01): headline, lead text, the 14-day trial button, the audience line
 * and the laptop with the client-portal phone beside it. It starts under the see-through header
 * (-mt-19 is the header's height), as in the design.
 */
export function Hero({ trialHref }: { trialHref: string }) {
  return (
    <section
      aria-labelledby="hero-title"
      className="relative -mt-19 overflow-hidden bg-[radial-gradient(ellipse_at_93%_8%,color-mix(in_srgb,var(--color-site-glow)_50%,transparent),transparent_50%),linear-gradient(115deg,var(--color-site-ink),var(--color-site-deep)_65%,var(--color-site-teal))] pt-19 text-white"
    >
      <div className="mx-auto max-w-7xl px-6 pt-8 xl:px-0">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold tracking-eyebrow uppercase">
          <span className="flex items-center gap-3">
            <i aria-hidden className="size-1.5 rounded-pill bg-site-mint" />
            The connected firm, reimagined
          </span>
          <span className="text-white/70 max-md:hidden">One platform. A clearer way forward.</span>
        </div>

        <div className="grid items-center gap-10 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:py-8">
          <div>
            <h1
              id="hero-title"
              className="text-5xl leading-tight font-extrabold tracking-tight sm:text-6xl"
            >
              Your firm<span className="text-site-mint">.</span>
              <br />
              Your workflow<span className="text-site-mint">.</span>
              <br />
              <span className="text-site-mint">Connected.</span>
            </h1>
            <p className="mt-8 max-w-xl text-xl leading-relaxed text-white/90 sm:text-2xl">
              A new vision for practice management. Bring your clients, leads, team, and work into
              one thoughtfully connected workspace.
            </p>
            <div className="mt-7 flex flex-wrap gap-4">
              <a
                href={trialHref}
                className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-action px-6 text-base font-bold text-on-action shadow-md hover:bg-action-hover focus-visible:outline-white"
              >
                Start a 14-day free trial
                <PencilSimple size={18} weight="fill" aria-hidden />
              </a>
            </div>
            <p className="mt-6 max-w-lg text-sm leading-relaxed text-white/85">
              Built for tax, accounting, bookkeeping, payroll, consulting, business advisory firms,
              and professional service companies.
            </p>
          </div>

          <figure
            className="relative mx-auto w-full max-w-3xl"
            aria-label="Laptop displaying the Firmivra dashboard"
          >
            <Image
              src={laptop}
              alt="A modern laptop displaying the Firmivra dashboard, with client pipeline, practice metrics, messages, tasks and appointments."
              priority
              sizes="(min-width: 1024px) 44rem, 100vw"
              className="h-auto w-full"
            />
            <PhonePreview />
            <figcaption className="mt-1 text-center text-xs font-bold tracking-eyebrow text-white/70 uppercase">
              Dashboard <span aria-hidden>·</span>{' '}
              <span className="normal-case">Your connected workspace</span>
            </figcaption>
          </figure>
        </div>

        <div className="border-t border-white/15 py-6">
          <p className="text-lg font-bold tracking-eyebrow uppercase sm:text-xl">
            Built around the way firms work
          </p>
        </div>
      </div>
    </section>
  );
}

/** The client portal on a phone, drawn in HTML beside the laptop as in the design. */
function PhonePreview() {
  const items = ['Documents', 'Appointments', 'Messages', 'Your account'];
  return (
    <div
      role="img"
      aria-label="Firmivra mobile client portal with documents, appointments and messages. Your connected workspace."
      className="absolute right-0 bottom-[12%] w-[27%] min-w-32 rounded-3xl border-4 border-platform-navy bg-platform-navy p-1 shadow-lg max-sm:hidden"
    >
      <div className="rounded-2xl bg-surface px-3 pt-5 pb-3 text-heading">
        <Image src={logo} alt="" className="mx-auto h-auto w-3/4" />
        <p className="mt-3 text-center text-xs leading-tight font-bold tracking-tight text-platform-teal uppercase">
          Your connected space
        </p>
        <p className="text-center text-sm font-extrabold">Client Portal</p>
        <div className="mt-3 rounded-lg bg-brand-50 px-2 py-2">
          <p className="text-xs font-bold">Everything in view.</p>
          <p className="text-xs text-muted">Your firm, wherever you are.</p>
        </div>
        <ul className="mt-2 divide-y divide-divider">
          {items.map((item) => (
            <li key={item} className="flex items-center justify-between py-1.5 text-xs">
              {item}
              <CaretRight size={10} weight="bold" aria-hidden />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
