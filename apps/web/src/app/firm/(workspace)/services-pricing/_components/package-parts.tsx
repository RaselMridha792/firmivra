'use client';

import { CheckCircle, Eye, Flask, PlusCircle, Warning } from '@phosphor-icons/react';
import type { PackagePricing } from '@firmivra/types';
import { Badge, Button, Checkbox, Modal } from '@firmivra/ui';
import { useState, type ReactNode } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { IconTile, money } from './catalog-shared';

export interface PreviewData {
  name: string;
  icon: string | null;
  priceCents: number | null;
  description: string;
  /** The included services; a Custom Quote one is marked "Quote required". */
  included: { name: string; quoteRequired: boolean }[];
  addOns: { name: string; priceCents: number; description?: string | null }[];
  /** "Allow Client to Add Optional Add-Ons": the full page lets the client tick them. */
  allowClientAddOns?: boolean;
  /** The selected booking type is currently bookable by clients. */
  bookable?: boolean;
}

export function usePackageBookable(bookingTypeId: string | null | undefined): boolean {
  const types = useApiQuery(['appointment-types', 'active'], () => api.appointmentTypes.list());
  return !!types.data?.find((type) => type.id === bookingTypeId)?.clientBookable;
}

/** The package as a client sees it: name, price, what is included and the optional add-ons. Never the internal notes. */
export function PackagePreview({ data }: { data: PreviewData }) {
  return (
    <div
      className="rounded-xl border border-divider bg-surface p-4"
      data-testid="package-client-preview"
      id="package-client-preview"
    >
      <div className="flex items-start gap-3">
        <IconTile icon={data.icon} size="lg" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-display text-xl font-bold text-heading">
            {data.name || 'Package name'}
          </p>
          <p className="text-2xl font-bold text-action">
            {data.priceCents === null ? 'Price not set' : money(data.priceCents)}
          </p>
          <p className="text-sm text-muted">{data.description || 'No description yet.'}</p>
        </div>
      </div>
      <h3 className="mt-4 text-base font-bold text-heading">What&apos;s Included:</h3>
      {data.included.length === 0 ? (
        <p className="text-sm text-muted">No services are included yet.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {data.included.map((s) => (
            <li key={s.name} className="flex items-center gap-2 text-sm text-heading">
              <CheckCircle aria-hidden weight="fill" className="size-5 shrink-0 text-action" />
              {s.name}
              {s.quoteRequired ? (
                <span className="text-xs text-muted">(Quote required)</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <h3 className="mt-4 border-t border-divider pt-4 text-base font-bold text-heading">
        Optional Add-Ons:
      </h3>
      {data.addOns.length === 0 ? (
        <p className="text-sm text-muted">No optional add-ons.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {data.addOns.map((a) => (
            <li key={a.name} className="flex items-center gap-2 text-sm text-heading">
              <PlusCircle aria-hidden weight="fill" className="size-5 shrink-0 text-action" />
              {a.name} (+{money(a.priceCents)})
            </li>
          ))}
        </ul>
      )}
      <PreviewActions data={data} className="mt-4" />
    </div>
  );
}

/**
 * The full client page (Octavia's S8), from what is on the form now: the package, each included
 * service (a Custom Quote one says so), and the offered add-ons. When clients may add add-ons they
 * tick them here and the total follows. Never the internal notes; nothing is booked or bought.
 */
function FullPage({ data }: { data: PreviewData }) {
  const [picked, setPicked] = useState<string[]>([]);
  const extra = data.addOns
    .filter((a) => picked.includes(a.name))
    .reduce((sum, a) => sum + a.priceCents, 0);
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="package-full-preview">
      <div className="flex items-start gap-3">
        <IconTile icon={data.icon} size="lg" />
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="wrap-break-word font-display text-2xl font-bold text-heading">
            {data.name || 'Package name'}
          </h3>
          <p className="text-2xl font-bold text-action">
            {data.priceCents === null ? 'Price not set' : money(data.priceCents)}
          </p>
          <p className="wrap-break-word text-sm text-text">
            {data.description || 'No description yet.'}
          </p>
        </div>
      </div>
      <section>
        <h4 className="text-base font-bold text-heading">What&apos;s Included:</h4>
        {data.included.length === 0 ? (
          <p className="text-sm text-muted">No services are included yet.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {data.included.map((s) => (
              <li key={s.name} className="flex flex-wrap items-center gap-2 text-sm text-heading">
                <CheckCircle aria-hidden weight="fill" className="size-5 shrink-0 text-action" />
                <span className="wrap-break-word">{s.name}</span>
                {s.quoteRequired ? <Badge tone="warning">Quote required</Badge> : null}
              </li>
            ))}
          </ul>
        )}
        {data.included.some((s) => s.quoteRequired) ? (
          <p className="mt-2 text-xs text-muted">
            A service marked Quote required is priced after the firm reviews your needs.
          </p>
        ) : null}
      </section>
      <section className="border-t border-divider pt-4">
        <h4 className="text-base font-bold text-heading">Optional Add-Ons:</h4>
        {data.addOns.length === 0 ? (
          <p className="text-sm text-muted">No optional add-ons.</p>
        ) : data.allowClientAddOns ? (
          <ul className="mt-2 flex flex-col gap-3">
            {data.addOns.map((a) => (
              <li key={a.name} className="flex min-w-0 flex-col gap-1">
                <Checkbox
                  label={`${a.name} (+${money(a.priceCents)})`}
                  checked={picked.includes(a.name)}
                  onChange={(e) =>
                    setPicked((now) =>
                      e.target.checked ? [...now, a.name] : now.filter((n) => n !== a.name),
                    )
                  }
                />
                {a.description ? <p className="pl-7 text-xs text-muted">{a.description}</p> : null}
              </li>
            ))}
          </ul>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {data.addOns.map((a) => (
              <li key={a.name} className="flex items-center gap-2 text-sm text-heading">
                <PlusCircle aria-hidden weight="fill" className="size-5 shrink-0 text-action" />
                {a.name} (+{money(a.priceCents)})
              </li>
            ))}
          </ul>
        )}
      </section>
      {data.allowClientAddOns && data.addOns.length > 0 && data.priceCents !== null ? (
        <p className="text-base text-text" data-testid="full-preview-total">
          Total with the add-ons ticked: <strong>{money(data.priceCents + extra)}</strong>
        </p>
      ) : null}
      {/* Drawn as clients see it; checkout is not part of this staff preview. */}
      <PreviewActions data={data} />
    </div>
  );
}

/**
 * View Full Page, for a preview panel's header: opens the full client page in a dialog. With
 * `onTestCheckout` (a saved package, Review 3 R9) the preview offers a labeled Test Checkout: it
 * closes the preview and starts the package's test order, which charges and sends nothing.
 */
export function ViewFullPage({
  data,
  onTestCheckout,
}: {
  data: PreviewData;
  onTestCheckout?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        className="shrink-0 text-xs whitespace-nowrap"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        <Eye aria-hidden weight="fill" className="size-4" />
        Preview as Client
      </Button>
      <Modal
        open={open}
        title="Package Preview (Client View)"
        onClose={() => setOpen(false)}
        footer={
          onTestCheckout ? (
            <div
              className="flex w-full flex-wrap items-center justify-between gap-3"
              data-testid="preview-test-checkout"
            >
              <p className="flex min-w-0 flex-1 basis-56 items-center gap-2 text-sm text-text">
                <Badge tone="warning">Test mode</Badge>
                Try the checkout a client gets. No charge is made and the client is not told.
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  onTestCheckout();
                }}
                data-testid="preview-test-checkout-open"
              >
                <Flask aria-hidden weight="bold" className="size-4" /> Test Checkout
              </Button>
            </div>
          ) : undefined
        }
      >
        {open ? <FullPage data={data} /> : null}
      </Modal>
    </>
  );
}

/** "Total of Selected Services": none when a service needs a quote, never $0 (Octavia's S9). */
export const selectedTotal = (pricing: PackagePricing | null | undefined) =>
  pricing?.quoteRequired ? 'Unavailable: quote required' : money(pricing?.totalSelectedCents);

/** The warning beside the pricing when an included service needs a quote (S9). */
export function QuoteRequiredNote() {
  return (
    <p
      role="status"
      className="mt-3 flex items-center gap-2 rounded-lg bg-warning-soft p-3 text-sm text-text"
      data-testid="quote-required-note"
    >
      <Warning aria-hidden weight="fill" className="size-5 shrink-0 text-gold" />A service in this
      package needs a quote, so there is no total to compare and no savings to show. Clients see the
      package price.
    </p>
  );
}

/** A numbered or iconed card of the builder and the detail page. */
export function Panel({
  title,
  step,
  aside,
  children,
  testId,
}: {
  title: string;
  step?: number;
  aside?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="min-w-0 rounded-xl bg-surface p-4 shadow-md" data-testid={testId}>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {step ? (
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-action text-sm font-bold text-on-action"
            >
              {step}
            </span>
          ) : null}
          <h2 className="text-lg font-bold text-heading">{title}</h2>
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

/**
 * The package page's buttons as clients see them: Buy This Package once it has a price (Review 3:
 * clients check out online), then Book or Ask. Drawn only; nothing here is clickable.
 */
function PreviewActions({ data, className = '' }: { data: PreviewData; className?: string }) {
  const priced = data.priceCents !== null;
  const base = 'flex min-h-11 items-center justify-center rounded-control text-base font-medium';
  return (
    <div className={`flex flex-col gap-2 ${className}`} data-testid="preview-actions">
      {priced ? <span className={`${base} bg-action text-on-action`}>Buy This Package</span> : null}
      <span
        className={`${base} ${priced ? 'border border-action bg-surface text-action' : 'bg-action text-on-action'}`}
      >
        {data.bookable ? 'Book This Package' : 'Ask About This Package'}
      </span>
    </div>
  );
}
