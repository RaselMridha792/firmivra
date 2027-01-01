'use client';

import type { CatalogStatus } from '@firmivra/types';
import { ChecklistCard, Skeleton } from '@firmivra/ui';
import { ListChecks } from '@phosphor-icons/react';
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { usePackageBookable } from './package-parts';

export interface PackageReadinessInput {
  name: string;
  categoryId: string;
  description: string;
  services: { included: boolean; inactive?: boolean }[];
  /** A package price is known: typed, or worked out from the discount. */
  priced: boolean;
  /** The discount's own error, if any. */
  discountError: string | null;
  /** The saved status; null for a package not saved yet. */
  status: CatalogStatus | null;
  visibleToClients: boolean;
  displayOnWebsite: boolean;
  /** The chosen Booking type's id, or ''. */
  bookingTypeId: string;
  /** The package page, where the public link is (a saved package). */
  packageId?: string | undefined;
  /**
   * The saved Package Settings (a saved package): the status line says where clients see the
   * package now, so it reads these, never the unsaved toggles (lead's Dec 16 follow-up).
   */
  saved?: { visibleToClients: boolean; displayOnWebsite: boolean } | undefined;
}

/** Everything Save & Activate needs (the API's own checks), in the order the form asks for it. */
export const activationReady = (p: PackageReadinessInput) =>
  !!p.name.trim() &&
  !!p.categoryId &&
  !!p.description.trim() &&
  p.services.length > 0 &&
  !p.services.some((s) => s.inactive) &&
  p.priced &&
  !p.discountError;

/** The Package Settings toggles, so the readiness panel can link straight to one that is off. */
export const PACKAGE_SETTING_ID = {
  visibleToClients: 'package-setting-visible',
  displayOnWebsite: 'package-setting-website',
} as const;

/** A direct link to a Package Settings toggle on the same form: scrolls to it and focuses it. */
function SettingLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <a
      href={`#${id}`}
      className="font-semibold text-link"
      onClick={(event) => {
        const toggle = document.getElementById(id);
        if (!toggle) return;
        event.preventDefault();
        toggle.scrollIntoView({ block: 'center' });
        toggle.focus();
      }}
    >
      {children}
    </a>
  );
}

/** The client-visibility settings that are off, by name, each linked to its toggle. */
const hiddenBy = (p: Pick<PackageReadinessInput, 'visibleToClients' | 'displayOnWebsite'>) =>
  (
    [
      ['Visible to Clients', p.visibleToClients, PACKAGE_SETTING_ID.visibleToClients],
      ['Display on Website/Portal', p.displayOnWebsite, PACKAGE_SETTING_ID.displayOnWebsite],
    ] as const
  ).filter(([, on]) => !on);

/**
 * Draft, Active, hidden or live (R8, Review 3 dev check Dec 15): where clients see it now and, when
 * Active but hidden, which setting keeps it hidden, with a link to that setting.
 */
function StateText({ p }: { p: PackageReadinessInput }) {
  // Where clients see it now: the saved settings. A toggle changed here applies after Save.
  const now = p.saved ?? p;
  const unsaved =
    !!p.saved &&
    (p.saved.visibleToClients !== p.visibleToClients ||
      p.saved.displayOnWebsite !== p.displayOnWebsite);
  const after = unsaved ? <> Your changes to Package Settings apply after you save.</> : null;
  if (p.status === null || p.status === 'DRAFT')
    return (
      <>
        Draft: only your team sees it. Clients can&apos;t find or book it yet. Save &amp; Activate
        once the first three are done.
      </>
    );
  if (p.status === 'ARCHIVED') return <>Archived: not offered. Restore it to offer it again.</>;
  if (p.status === 'INACTIVE')
    return <>Inactive: not offered to clients. Activate it to offer it again.</>;
  const off = hiddenBy(now);
  if (off.length)
    return (
      <>
        Active, but hidden: clients don&apos;t see it in your client portal or on its public link
        yet. Turn on{' '}
        {off.map(([label, , id], i) => (
          <Fragment key={id}>
            {i ? ' and ' : null}
            <SettingLink id={id}>{label}</SettingLink>
          </Fragment>
        ))}{' '}
        in Package Settings.{after}
      </>
    );
  return <>Live: clients can open its page from your client portal and its public link.{after}</>;
}

/**
 * Services & Pricing Review Two R8 and R11: before publishing, what the package still needs to
 * be activated and to be seen by clients, with where to set each thing up, and what Draft, Active
 * and Live mean. The API checks the same things on Save & Activate.
 */
export function PackageReadiness({
  input,
  loading = false,
  loadError = false,
}: {
  input: PackageReadinessInput;
  loading?: boolean;
  loadError?: boolean;
}) {
  const p = input;
  const bookable = usePackageBookable(p.bookingTypeId);
  const canBook = bookable && p.priced;
  if (loading)
    return (
      <div
        data-testid="package-readiness-loading"
        role="status"
        aria-busy="true"
        className="grid gap-2 rounded-lg border border-divider bg-surface p-4"
      >
        <span className="sr-only">Loading package readiness and appointment types.</span>
        <Skeleton className="h-6 w-2/5" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-4/5" />
      </div>
    );
  if (loadError)
    return (
      <p
        data-testid="package-readiness-unavailable"
        role="status"
        className="rounded-lg bg-canvas p-3 text-sm text-text"
      >
        Package or appointment type details could not be loaded. Try again before publishing.
      </p>
    );
  const items = [
    {
      id: 'details',
      label: 'Name, category and short description',
      done: !!p.name.trim() && !!p.categoryId && !!p.description.trim(),
    },
    {
      id: 'services',
      label: 'At least one service, every one of them active',
      done: p.services.length > 0 && !p.services.some((s) => s.inactive),
    },
    {
      id: 'price',
      label: 'A package price (typed, or worked out from the discount)',
      done: p.priced && !p.discountError,
    },
    // R8: a setting that is off links to its toggle.
    {
      id: 'visible',
      label: p.visibleToClients ? (
        'Visible to Clients'
      ) : (
        <SettingLink id={PACKAGE_SETTING_ID.visibleToClients}>Visible to Clients</SettingLink>
      ),
      done: p.visibleToClients,
    },
    {
      id: 'website',
      label: p.displayOnWebsite ? (
        'Display on Website/Portal'
      ) : (
        <SettingLink id={PACKAGE_SETTING_ID.displayOnWebsite}>
          Display on Website/Portal
        </SettingLink>
      ),
      done: p.displayOnWebsite,
    },
    {
      id: 'booking',
      label: (
        <>
          Optional: a Booking type clients can book online, so Book opens it (
          <Link href="/calendar/types" className="text-link">
            Appointment Types
          </Link>
          )
        </>
      ),
      done: bookable,
    },
  ];
  return (
    <div className="space-y-2" data-testid="package-readiness">
      <ChecklistCard title="Ready to Publish?" icon={ListChecks} iconTone="blue" items={items} />
      <p className="rounded-lg bg-canvas p-3 text-sm text-text" data-testid="package-state">
        <StateText p={p} />
      </p>
      <p className="text-xs text-muted">
        Clients reach a live package from your client portal (set up in{' '}
        <Link href="/settings/portal" className="text-link">
          Settings &gt; Client Portal
        </Link>
        ) and from its public link
        {p.packageId ? (
          <>
            {' '}
            on the{' '}
            <Link href={`/services-pricing/packages/${p.packageId}`} className="text-link">
              package page
            </Link>
          </>
        ) : null}
        .
      </p>
      <p className="rounded-lg bg-canvas p-3 text-sm text-text" data-testid="package-cta-summary">
        {canBook
          ? 'Clients choose “Book This Package” to open online booking for the selected appointment type.'
          : 'Clients choose “Ask About This Package” to message your firm.'}{' '}
        {p.priced
          ? 'With a price, clients can also choose “Buy This Package” to check out online. '
          : null}
        <Link href="#package-client-preview" className="font-semibold text-link">
          Preview as Client
        </Link>
      </p>
    </div>
  );
}
