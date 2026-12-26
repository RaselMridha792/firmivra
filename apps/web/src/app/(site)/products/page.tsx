import { ArrowLeft, ArrowRight, Check } from '@phosphor-icons/react/dist/ssr';
import type { Metadata } from 'next';
import Image, { type StaticImageData } from 'next/image';
import Link from 'next/link';
import logo from '../../../components/app-shell/firmivra-logo.png';
import laptop from '../_components/art/dashboard-laptop.webp';
import hero from './_components/art/hero.webp';
import idCrm from './_components/art/id-crm.webp';
import idForms from './_components/art/id-forms.webp';
import idMeet from './_components/art/id-meet.webp';
import idSign from './_components/art/id-sign.webp';
import idVoice from './_components/art/id-voice.webp';
import idWorkspace from './_components/art/id-workspace.webp';
import peopleCrm from './_components/art/people-crm.webp';
import peopleForms from './_components/art/people-forms.webp';
import peopleMeet from './_components/art/people-meet.webp';
import peopleSign from './_components/art/people-sign.webp';
import peopleVoice from './_components/art/people-voice.webp';
import walking from './_components/art/walking.webp';

export const metadata: Metadata = {
  title: 'Products | Firmivra',
  description:
    'Explore the comprehensive Firmivra workspace for your business, or ask about a focused standalone product.',
};

interface Product {
  id: string;
  name: string;
  identity: StaticImageData;
  /** The CRM logo file has more space around it, so it is drawn taller. */
  identityClass?: string;
  photo: StaticImageData;
  photoAlt: string;
  tagline: string;
  summary: string;
  points: string[];
  note: string;
  /** The small diagram the design draws over the photo, as text. */
  flow?: string[];
}

/** The standalone products, word for word from the design. */
const PRODUCTS: readonly Product[] = [
  {
    id: 'firmsign',
    name: 'Firm Sign',
    identity: idSign,
    photo: peopleSign,
    photoAlt:
      'A professional offers a tablet to a man and woman, who both use electronic pens to sign.',
    tagline: 'Signing, made personal.',
    summary:
      'Prepare and send signing requests, follow progress and access signed copies in a focused electronic-signing product.',
    points: ['Reusable forms and signing requests', 'Progress, reminders and signing records'],
    note: 'Workspace signing quotas are separate from standalone-product allowances.',
  },
  {
    id: 'firmcrm',
    name: 'Firm CRM',
    identity: idCrm,
    identityClass: 'h-20',
    photo: peopleCrm,
    photoAlt:
      'A business professional types on a laptop angled naturally toward her, with the back of its screen toward the viewer.',
    tagline: 'From first hello to what’s next.',
    summary:
      'Bring your business’s relationships into focus with planned website lead capture, communication, appointment scheduling, campaigns and workflow automations.',
    points: [
      'Website inquiries into your own CRM',
      'Communication, campaigns and follow-ups',
      'Appointment scheduling included in the package',
      'Automated marketing and workflow automations',
    ],
    note: 'Communication and appointment scheduling are included across the CRM plans. Compare Basic CRM, Pro CRM and Business CRM.',
    flow: ['Website', 'Leads', 'Communicate', 'Campaigns', 'Follow-ups', 'Scheduling'],
  },
  {
    id: 'firmmeet',
    name: 'Firm Meet',
    identity: idMeet,
    photo: peopleMeet,
    photoAlt:
      'A professional seated at a desk talks to two people in separate locations on a large video screen.',
    tagline: 'A face-to-face connection. Anywhere.',
    summary:
      'A planned video-meeting and internet-audio product, with automatic meeting notes and summaries, plus space for manual notes.',
    points: ['Video meetings and internet audio', 'Automatic summaries and manual notes'],
    note: 'Not available to purchase yet. Explore the intended standalone tiers and annual pricing.',
  },
  {
    id: 'firmvoice',
    name: 'Firm Voice',
    identity: idVoice,
    photo: peopleVoice,
    photoAlt:
      'A woman takes a phone call while standing outside beside the open door of a parked car.',
    tagline: 'Keep the conversation going.',
    summary:
      'A planned business-phone product with a business number and phone calling, designed for the moments your work takes you beyond the desk.',
    points: ['A dedicated business number', 'Phone calling for your business'],
    note: 'Compare Basic Voice, Pro Voice, Business Voice and Enterprise Voice.',
  },
  {
    id: 'firmforms',
    name: 'Firm Forms',
    identity: idForms,
    photo: peopleForms,
    photoAlt:
      'A professional shows a tablet with the Firm Forms logo and Intake Form title, while the laptop retains the original Firmivra logo.',
    tagline: 'A better beginning for every intake.',
    summary:
      'Create business forms and intake agreements, organize document-collection requests and give incoming information a clear place to start.',
    points: ['Business forms and intake agreements', 'Document requests and form submissions'],
    note: 'Compare Basic Forms, Pro Forms, Business Forms and Enterprise.',
  },
];

/** FIR-70 H09: Products. The workspace packages and the standalone products. */
export default function ProductsPage() {
  return (
    <>
      <section
        aria-labelledby="products-title"
        className="relative -mt-19 overflow-hidden bg-[radial-gradient(ellipse_at_93%_8%,color-mix(in_srgb,var(--color-site-glow)_50%,transparent),transparent_50%),linear-gradient(115deg,var(--color-site-ink),var(--color-site-deep)_65%,var(--color-site-teal))] pt-19 text-white"
      >
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-6 py-14 lg:grid-cols-2 xl:px-0">
          <div>
            <h1 id="products-title" className="text-5xl font-extrabold text-site-mint sm:text-6xl">
              Products
            </h1>
            <p className="mt-8 text-3xl font-extrabold sm:text-4xl">
              Choose how you
              <br />
              work with Firmivra.
            </p>
            <p className="mt-6 max-w-xl text-lg text-white/90">
              Explore the comprehensive workspace for your business, or ask about a focused
              standalone product.
            </p>
            <Link
              href="/pricing"
              className="mt-8 inline-flex min-h-12 items-center gap-3 rounded-xl border border-site-mint/60 bg-platform-teal px-6 text-sm font-bold text-white shadow-md hover:bg-site-teal focus-visible:outline-white"
            >
              <ArrowLeft size={16} weight="bold" aria-hidden /> Back to Packages &amp; Pricing
            </Link>
          </div>
          <Image
            src={hero}
            alt="Two professionals standing together and exploring a tablet, with a Firmivra laptop in front of them."
            priority
            sizes="(min-width: 1024px) 40rem, 100vw"
            className="mx-auto h-auto w-full max-w-2xl"
          />
        </div>
      </section>

      <nav
        aria-label="Products on this page"
        className="border-b border-border bg-subtle px-6 py-5"
      >
        <ul className="mx-auto grid max-w-7xl grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <li>
            <a
              href="#workspace"
              className="flex h-18 items-center justify-center gap-2 rounded-xl border border-border bg-brand-50 px-3 text-base leading-tight font-bold text-heading shadow-sm hover:bg-brand-100"
            >
              <Image src={idWorkspace} alt="" width={28} height={28} />
              <span>
                Firm
                <br />
                Workspace
              </span>
            </a>
          </li>
          {PRODUCTS.map((p) => (
            <li key={p.id}>
              <a
                href={`#${p.id}`}
                className="flex h-18 items-center justify-center rounded-xl border border-border bg-surface px-3 shadow-sm hover:bg-brand-50"
              >
                <Image src={p.identity} alt={p.name} className="h-10 w-auto max-w-full" />
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="bg-surface px-6 pt-10">
        {/* The pair walks in front of the original Firmivra logo, as in the design. */}
        <div className="relative mx-auto max-w-5xl">
          <Image
            src={logo}
            alt=""
            aria-hidden
            sizes="(min-width: 1280px) 64rem, 100vw"
            className="absolute inset-x-0 top-[2%] h-auto w-full"
          />
          <Image
            src={walking}
            alt="A woman and man walking together in front of the original Firmivra logo. She carries a handbag and laptop bag with coffee; he carries a rolling suitcase and coffee."
            sizes="(min-width: 1280px) 68rem, 100vw"
            className="relative h-auto w-full"
          />
        </div>
      </div>

      <section
        id="workspace"
        aria-labelledby="workspace-title"
        className="scroll-mt-24 bg-surface px-6 py-12"
      >
        <div className="mx-auto max-w-7xl">
          <h2 id="workspace-title" className="text-3xl font-extrabold text-heading sm:text-4xl">
            Comprehensive Workspace
          </h2>
          <div className="mt-8 grid items-center gap-8 rounded-3xl bg-linear-to-br from-brand-50 to-accent-soft px-6 py-10 shadow-sm sm:px-11 lg:grid-cols-2">
            <div>
              <p className="inline-block rounded-pill border border-border bg-surface px-3 py-1 text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
                Six workspace packages
              </p>
              <h3 className="mt-4 text-2xl font-bold text-heading">Firm Workspace</h3>
              <p className="mt-4 leading-relaxed text-text">
                A connected workspace for managing client relationships, documents, intake forms,
                appointments, tasks and invoicing, with team collaboration where included in your
                plan. Choose from the six existing Firmivra packages to match your business’s
                workflow, users and required capabilities.
              </p>
              <ul className="mt-5 space-y-2 text-text">
                {[
                  'SoloFirm, SoloFirm Pro and DuoFirm',
                  'TeamFirm, GrowFirm and ScaleFirm',
                  'Coordinate work from client intake through service delivery and invoicing',
                  'Compare plan-specific capabilities, user limits, allowances and optional add-ons',
                ].map((line) => (
                  <li key={line} className="flex gap-3">
                    <Check
                      size={16}
                      weight="bold"
                      className="mt-1 shrink-0 text-action"
                      aria-hidden
                    />
                    {line}
                  </li>
                ))}
              </ul>
              <Link
                href="/pricing#packages"
                className="mt-7 inline-flex min-h-12 items-center gap-3 rounded-xl bg-action px-6 text-sm font-bold text-on-action shadow-md hover:bg-action-hover"
              >
                View Workspace Packages <ArrowRight size={16} weight="bold" aria-hidden />
              </Link>
              <p className="mt-4 text-sm text-muted">
                This is the existing six-package workspace—not an additional subscription tier.
              </p>
            </div>
            <Image
              src={laptop}
              alt="Firmivra dashboard displayed on a laptop, showing connected client work."
              sizes="(min-width: 1024px) 36rem, 100vw"
              className="h-auto w-full"
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="standalone-title" className="bg-surface px-6 pt-6 pb-16">
        <div className="mx-auto max-w-7xl">
          <p className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
            Tools for the way you work
          </p>
          <h2
            id="standalone-title"
            className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl"
          >
            Stand Alone Products
          </h2>
          <p className="mt-3 text-lg text-muted">
            Focused tools. Familiar connections. One Firmivra family.
          </p>

          <ul className="mt-10 grid gap-8 lg:grid-cols-2">
            {PRODUCTS.map((p) => (
              <li
                key={p.id}
                id={p.id}
                aria-labelledby={`${p.id}-name`}
                className="scroll-mt-24 overflow-hidden rounded-3xl border border-border bg-linear-to-b from-brand-50 to-surface"
              >
                <div className="relative">
                  <Image
                    src={p.photo}
                    alt={p.photoAlt}
                    sizes="(min-width: 1024px) 38rem, 100vw"
                    className="h-auto w-full"
                  />
                  {p.flow ? (
                    <ol
                      aria-label={`${p.name} flow`}
                      className="absolute top-4 left-6 flex flex-col items-center gap-2 max-sm:hidden"
                    >
                      {p.flow.map((step) => (
                        <li
                          key={step}
                          className="w-28 rounded-lg border border-accent bg-accent-soft py-1 text-center text-xs font-bold text-heading shadow-sm"
                        >
                          {step}
                        </li>
                      ))}
                    </ol>
                  ) : null}
                </div>
                <div className="px-8 pt-6 pb-9">
                  <h3 id={`${p.id}-name`}>
                    <Image
                      src={p.identity}
                      alt={p.name}
                      className={`${p.identityClass ?? 'h-14'} w-auto`}
                    />
                  </h3>
                  <p className="mt-3 text-sm text-muted">by Firmivra</p>
                  <p className="mt-3 inline-block rounded-pill border border-border px-3 py-1 text-xs font-bold tracking-eyebrow text-muted uppercase">
                    Coming soon
                  </p>
                  <p className="mt-5 text-lg font-bold text-heading">{p.tagline}</p>
                  <p className="mt-3 leading-relaxed text-text">{p.summary}</p>
                  <ul className="mt-4 list-disc space-y-2 pl-5 text-sm text-text marker:text-action">
                    {p.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                  <p className="mt-5 text-sm text-muted">{p.note}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-sm text-muted">
            Standalone options do not remove benefits included in your workspace package. Workspace
            features remain subject to each package’s allowances and availability.
          </p>
        </div>
      </section>
    </>
  );
}
