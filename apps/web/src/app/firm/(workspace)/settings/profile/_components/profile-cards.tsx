'use client';

import type { BrandingSettings, FirmSettings } from '@firmivra/types';
import { publicItemUrl, publicPortalEntryUrl } from '@firmivra/types';
import { Badge, Button, Modal } from '@firmivra/ui';
import {
  Check,
  Copy,
  Eye,
  FloppyDisk,
  type Icon,
  PaintBrush,
  Palette,
  PencilSimple,
} from '@phosphor-icons/react';
import Image from 'next/image';
import Link from 'next/link';
import { createElement, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiQuery } from '../../../../../../lib/query';
import { LogoReuploadNote } from '../../../../setup/_components/logo-field';
import { FIRM_SETTINGS } from '../../../../setup/_components/shared';
import { BRAND_ERRORS, LoginPreview } from '../../_components/brand-cards';
import type { BrandDraftState } from '../../_components/brand-draft';
import { BrandCard } from '../../_components/brand-frame';
import { Loaded, Quiet } from '../../_components/settings-parts';

// Settings Review One, Company Profile (PRF-B5 to B9): the company's public links to copy, and what
// its branding is now. The branding itself is changed on one page, Branding.

const BRANDING_PAGE = '/settings/branding';
const outlined =
  'inline-flex min-h-10 w-fit items-center gap-2 rounded-control border border-action px-4 text-sm font-semibold text-action hover:bg-folder-surface';

/** One public address: its name, the address itself and Copy. */
function CopyRow({ label, url }: { label: string; url: string }) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
      <span className="min-w-0 flex-1 basis-48">
        <span className="block text-sm font-semibold text-heading">{label}</span>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="block text-xs break-all text-link hover:underline"
        >
          {url}
        </a>
      </span>
      <Button
        type="button"
        variant="outline"
        className="min-h-9"
        aria-label={`Copy the ${label} link`}
        onClick={() =>
          void Promise.resolve()
            .then(() => navigator.clipboard.writeText(url))
            .then(
              () => setResult('copied'),
              () => setResult('failed'),
            )
        }
      >
        {createElement(result === 'copied' ? Check : Copy, {
          'aria-hidden': true,
          weight: 'bold',
          className: 'size-4',
        })}
        {result === 'copied' ? 'Copied' : 'Copy'}
      </Button>
      {result === 'failed' ? (
        <p role="alert" className="w-full text-xs text-danger">
          The link could not be copied. Select it and copy it yourself.
        </p>
      ) : null}
    </li>
  );
}

/** The sign-up page's link, or what it still needs: clients sign up once both texts are published. */
function SignUpLink({ url }: { url: string }) {
  const terms = useApiQuery([...FIRM_SETTINGS, 'legal', 'terms'], () =>
    api.settings.getLegal('terms'),
  );
  const privacy = useApiQuery([...FIRM_SETTINGS, 'legal', 'privacy'], () =>
    api.settings.getLegal('privacy'),
  );
  const open =
    terms.data && privacy.data ? !!terms.data.current && !!privacy.data.current : undefined;
  if (open) return <CopyRow label="New client sign-up" url={url} />;
  return (
    <li className="flex flex-col gap-1 py-2.5 text-sm">
      <span className="font-semibold text-heading">New client sign-up</span>
      <Loaded
        query={{
          isPending: terms.isPending || privacy.isPending,
          data: open,
          refetch: () => Promise.all([terms.refetch(), privacy.refetch()]),
        }}
        lines="h-5"
      >
        {() => (
          <span className="text-muted">
            Closed for now.{' '}
            <Link href="/settings/legal" className="text-link hover:underline">
              Publish your Terms and Privacy first
            </Link>
          </span>
        )}
      </Loaded>
    </li>
  );
}

/**
 * Company Links (PRF-B5): the portal, the intake forms, and each appointment type and package a
 * client can open now. Every address is on the portal host from config; none carries a token.
 */
export function CompanyLinksCard({ firm, portalBase }: { firm: FirmSettings; portalBase: string }) {
  const types = useApiQuery(['appointment-types', 'active'], () => api.appointmentTypes.list());
  const packages = useApiQuery(['catalog', 'packages', 'links'], () =>
    api.servicesPricing.packages({ status: 'active' }),
  );
  const slug = firm.business.slug;
  const page = (path: string) =>
    `${portalBase.replace(/\/+$/, '')}/${encodeURIComponent(slug)}${path}`;
  const group = 'text-xs font-semibold tracking-wide text-muted uppercase';
  return (
    <BrandCard
      title="Company Links"
      subtitle="Share these with clients, or put them on your website."
      testId="company-links"
    >
      {!portalBase ? (
        <Quiet>The portal address is not set up here yet.</Quiet>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-divider">
            <CopyRow label="Client portal" url={publicPortalEntryUrl(portalBase, slug)} />
            {firm.clientSignUpEnabled ? <SignUpLink url={page('/sign-up')} /> : null}
            <CopyRow label="Intake forms" url={page('/begin')} />
          </ul>
          <h3 className={group}>Booking</h3>
          <Loaded query={types} lines="h-10">
            {(list) => {
              const open = list.filter(
                (t) => t.clientBookable && !t.archivedAt && !t.serviceInactive,
              );
              return open.length ? (
                <ul className="flex flex-col divide-y divide-divider">
                  {open.map((t) => (
                    <CopyRow
                      key={t.id}
                      label={t.name}
                      url={publicItemUrl(portalBase, slug, 'APPOINTMENT_TYPE', t.id)}
                    />
                  ))}
                </ul>
              ) : (
                <Quiet>No appointment type is open for clients to book.</Quiet>
              );
            }}
          </Loaded>
          <h3 className={group}>Services</h3>
          <Loaded query={packages} lines="h-10">
            {(list) => {
              const open = list.filter((p) => p.linkLive);
              return open.length ? (
                <ul className="flex flex-col divide-y divide-divider">
                  {open.map((p) => (
                    <CopyRow
                      key={p.id}
                      label={p.name}
                      url={publicItemUrl(portalBase, slug, 'PACKAGE', p.id)}
                    />
                  ))}
                </ul>
              ) : (
                <Quiet>No package is shown to clients yet.</Quiet>
              );
            }}
          </Loaded>
        </>
      )}
    </BrandCard>
  );
}

/** One image's state: shown with its picture, or Not added. */
function Shown({ label, url, used }: { label: string; url: string | null; used: string }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="flex h-12 w-20 shrink-0 items-center justify-center rounded-lg border border-divider bg-surface p-1">
        {url ? (
          <Image
            unoptimized
            src={url}
            alt=""
            width={72}
            height={40}
            className="h-auto max-h-10 w-auto max-w-full object-contain"
          />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 text-sm">
        <span className="block font-semibold text-heading">{label}</span>
        <span className="block text-xs text-muted">{used}</span>
      </span>
      <Badge tone={url ? 'success' : 'neutral'}>{url ? 'Added' : 'Not added'}</Badge>
    </li>
  );
}

/** Logo (PRF-B6): what is added and where it shows; Go to Branding changes it. */
export function LogoStatusCard({
  firm,
  branding,
}: {
  firm: FirmSettings;
  branding: BrandingSettings;
}) {
  const email = branding.email.logoUrl ?? firm.logoLightUrl;
  return (
    <BrandCard
      title="Logo"
      subtitle="Your logo and favicon, and where clients see them."
      testId="logo-status"
    >
      <LogoReuploadNote firm={firm} />
      <ul className="flex flex-col divide-y divide-divider">
        <Shown
          label="Company logo"
          url={firm.logoLightUrl}
          used="Client portal, sign-in page and documents"
        />
        <Shown label="Sidebar logo" url={firm.logoUrl} used="The dark side menu" />
        <Shown label="Favicon" url={branding.faviconUrl} used="The browser tab of your portal" />
        <Shown label="Email logo" url={email} used="The top of emails to clients" />
      </ul>
      <Link href={BRANDING_PAGE} className={outlined}>
        Go to Branding
      </Link>
    </BrandCard>
  );
}

/** Brand Color (PRF-B7): the saved colours, shown only; Customize Theme opens Branding. */
export function BrandColorStatusCard({ state }: { state: BrandDraftState }) {
  const d = state.draft;
  if (!d) return null;
  const colours: [string, string][] = [
    ['Primary', d.primaryColor],
    ['Secondary', d.secondaryColor],
    ['Accent', d.accentColor],
    ['Background', d.backgroundColor],
  ];
  return (
    <BrandCard
      title="Brand Color"
      subtitle="The colors of your workspace and client portal."
      testId="brand-color-status"
    >
      <dl className="grid grid-cols-2 gap-3">
        {colours.map(([label, hex]) => (
          <div key={label} className="flex items-center gap-2">
            <svg aria-hidden className="size-8 shrink-0 rounded-lg border border-border">
              <rect width="100%" height="100%" fill={hex || 'none'} />
            </svg>
            <div className="text-sm">
              <dt className="text-muted">{label}</dt>
              <dd className="font-semibold text-heading uppercase">{hex || 'Default'}</dd>
            </div>
          </div>
        ))}
      </dl>
      <Link href={`${BRANDING_PAGE}#theme`} className={outlined}>
        Customize Theme
      </Link>
    </BrandCard>
  );
}

/** Login Page (PRF-B8): the sign-in page as clients see it; Customize opens Branding. */
export function LoginStatusCard({
  state,
  firm,
  branding,
}: {
  state: BrandDraftState;
  firm: FirmSettings;
  branding: BrandingSettings;
}) {
  const d = state.draft;
  if (!d) return null;
  return (
    <BrandCard
      title="Login Page"
      subtitle="What your clients see when they sign in."
      testId="login-status"
    >
      <LoginPreview d={d} firm={firm} branding={branding} />
      <Link href={`${BRANDING_PAGE}#login`} className={outlined}>
        Customize Login Page
      </Link>
    </BrandCard>
  );
}

/** Quick Actions (PRF-B9), with the page's own Save Changes. */
export function QuickActionsCard({
  state,
  firm,
  branding,
}: {
  state: BrandDraftState;
  firm: FirmSettings;
  branding: BrandingSettings;
}) {
  const [previewing, setPreviewing] = useState(false);
  const row =
    'flex min-h-11 w-full items-center gap-3 rounded-control px-2 text-left text-sm font-semibold text-action hover:bg-canvas';
  const line = (icon: Icon, text: string) => (
    <>
      {createElement(icon, { 'aria-hidden': true, weight: 'fill', className: 'size-5 shrink-0' })}
      {text}
    </>
  );
  return (
    <BrandCard title="Quick Actions" testId="quick-actions">
      <Button
        type="button"
        className="min-h-12 text-base"
        disabled={state.save.isPending}
        onClick={state.submit}
      >
        <FloppyDisk aria-hidden weight="fill" className="size-5" />
        {state.save.isPending ? 'Saving…' : 'Save Changes'}
      </Button>
      {state.save.error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(state.save.error, BRAND_ERRORS)}
        </p>
      ) : state.saved ? (
        <p role="status" data-testid="brand-saved" className="text-sm text-success">
          {state.saved}
        </p>
      ) : Object.keys(state.errors).length ? (
        <p role="alert" className="text-sm text-danger">
          Check the highlighted fields.
        </p>
      ) : state.dirty ? (
        <p className="text-sm text-muted">Unsaved changes</p>
      ) : null}
      <ul className="flex flex-col divide-y divide-divider">
        <li>
          <button
            type="button"
            className={row}
            onClick={() => {
              const card = document.getElementById('contact-information');
              card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              card?.querySelector('input')?.focus({ preventScroll: true });
            }}
          >
            {line(PencilSimple, 'Edit Contact Information')}
          </button>
        </li>
        <li>
          <Link href={BRANDING_PAGE} className={row}>
            {line(PaintBrush, 'Go to Branding')}
          </Link>
        </li>
        <li>
          <Link href={`${BRANDING_PAGE}#theme`} className={row}>
            {line(Palette, 'Customize Theme')}
          </Link>
        </li>
        <li>
          <button type="button" className={row} onClick={() => setPreviewing(true)}>
            {line(Eye, 'Preview Login Page')}
          </button>
        </li>
      </ul>
      {previewing && state.draft ? (
        <Modal
          open
          title="Login Page Preview"
          subtitle="As your clients see it."
          onClose={() => setPreviewing(false)}
        >
          <LoginPreview d={state.draft} firm={firm} branding={branding} />
        </Modal>
      ) : null}
    </BrandCard>
  );
}
