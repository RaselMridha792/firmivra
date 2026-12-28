import { ArrowRight } from '@phosphor-icons/react/dist/ssr';
import Image, { type StaticImageData } from 'next/image';
import Link from 'next/link';
import logo from '../../../components/app-shell/firmivra-logo.png';
import appointments from './art/appointments.svg';
import billing from './art/billing.svg';
import clients from './art/clients.svg';
import documents from './art/documents.svg';
import intake from './art/intake.svg';
import people from './art/people.webp';
import reporting from './art/reporting.svg';
import staff from './art/staff.svg';
import workflows from './art/workflows.svg';

interface Capability {
  title: string;
  note: string;
  art: StaticImageData;
}

/** The Platform's eight capability tiles, in the design's order and wording. */
export const CAPABILITIES: readonly Capability[] = [
  { title: 'Clients & CRM', note: 'Leads and client relationships', art: clients },
  { title: 'Appointments', note: 'Scheduling and shared context', art: appointments },
  { title: 'Intake Forms', note: 'A thoughtful first step', art: intake },
  { title: 'Documents', note: 'Storage and access controls', art: documents },
  { title: 'Billing & Signatures', note: 'Connected practice operations', art: billing },
  { title: 'Tasks & Workflows', note: 'Clear next steps for your work', art: workflows },
  { title: 'Staff & Team', note: 'Coordinated ownership', art: staff },
  { title: 'Reporting & Follow-up', note: 'Keep the bigger picture in view', art: reporting },
];

/** Who Firmivra is for: the audience tags under "Built around people". */
export const AUDIENCES = [
  'Professional-service businesses',
  'Tax professionals',
  'Accounting firms',
  'Bookkeeping firms',
] as const;

/** FIR-70 H02: The Platform (8 tiles). */
export function PlatformOverview() {
  return (
    <section aria-labelledby="capabilities-title" className="bg-surface px-6 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl text-center">
        <p className="text-sm font-bold tracking-eyebrow text-platform-teal uppercase">
          The Platform
        </p>
        <h2
          id="capabilities-title"
          className="mt-4 text-3xl font-extrabold text-heading sm:text-4xl lg:text-5xl"
        >
          Every part of your firm. <span className="text-action">One connected workspace.</span>
        </h2>
        <p className="mt-4 text-lg text-muted">
          Capability areas, brought into one thoughtfully connected experience.
        </p>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CAPABILITIES.map((c) => (
            <li
              key={c.title}
              className="flex flex-col items-center rounded-2xl border border-border bg-linear-to-b from-surface to-subtle px-5 pt-5 pb-6 shadow-md"
            >
              <Image src={c.art} alt="" width={72} height={72} />
              <h3 className="mt-3 text-lg font-extrabold text-heading">{c.title}</h3>
              <p className="mt-1 text-sm text-muted">{c.note}</p>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-muted">
          Module scope, availability and access depend on your selected plan and verified setup.
        </p>
      </div>
    </section>
  );
}

/** FIR-70 H02: Built around people (photo, copy, two buttons) and the audience tags. */
export function PeopleBand({ trialHref }: { trialHref: string }) {
  return (
    <>
      <section aria-labelledby="people-title" className="bg-surface px-6 pt-10 pb-8">
        <div className="mx-auto grid max-w-7xl items-end overflow-visible relative rounded-3xl bg-linear-to-r from-portal-tint-blue via-brand-50 to-subtle lg:grid-cols-2">
          <span
            aria-hidden
            className="absolute right-0 bottom-0 size-24 rounded-br-3xl bg-linear-to-br from-site-mint to-action [clip-path:polygon(100%_0,100%_100%,0_100%)]"
          />
          <div className="relative lg:-mt-16 lg:-ml-16">
            <Image
              src={people}
              alt="Two professionals gathered at a table with a Firmivra-branded laptop"
              sizes="(min-width: 1024px) 40rem, 100vw"
              className="h-auto w-full"
            />
            {/* The Firmivra logo on the laptop lid, at the angle of the photo, as in the design. */}
            <Image
              src={logo}
              alt=""
              aria-hidden
              className="absolute top-[62%] left-[44%] h-auto w-[21%] -rotate-2 -skew-x-12 opacity-90"
            />
          </div>
          <div className="px-6 py-10 sm:px-10 lg:py-14">
            <p className="text-sm font-bold tracking-eyebrow text-platform-teal uppercase">
              Built around people
            </p>
            <h2 id="people-title" className="mt-4 text-3xl font-extrabold text-heading sm:text-4xl">
              Your business. Your vision.
              <br />
              <span className="text-action">One connected workspace.</span>
            </h2>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-text">
              Bring your clients, leads, team, and work into one thoughtfully connected workspace. A
              new vision for practice management, built around the way firms work.
            </p>
            <div className="mt-7 flex flex-wrap gap-4">
              <Link
                href="/about"
                className="inline-flex min-h-11 items-center gap-3 rounded-xl bg-action px-5 text-sm font-bold text-on-action shadow-md hover:bg-action-hover"
              >
                Explore Firmivra <ArrowRight size={16} weight="bold" aria-hidden />
              </Link>
              <a
                href={trialHref}
                className="inline-flex min-h-11 items-center gap-3 rounded-xl border border-action bg-surface px-5 text-sm font-bold text-action shadow-sm hover:bg-brand-50"
              >
                Start a 14-day free trial <ArrowRight size={16} weight="bold" aria-hidden />
              </a>
            </div>
          </div>
        </div>
      </section>

      <section aria-label="Who Firmivra is for" className="bg-surface px-6 pb-16">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 rounded-2xl bg-linear-to-r from-site-teal via-site-ink to-site-deep px-6 py-6 text-white lg:flex-row lg:items-center lg:gap-6 lg:px-10">
          <p className="text-sm font-extrabold tracking-eyebrow uppercase lg:w-56 lg:shrink-0">
            Your expertise.
            <br />
            One connected vision.
          </p>
          <ul className="grid flex-1 items-center gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-5">
            {AUDIENCES.map((a) => (
              <li key={a} className="py-1 text-sm font-bold lg:border-l lg:border-white/30 lg:pl-5">
                {a}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
