'use client';

import type { PublicPackage } from '@firmivra/types';
import { Badge, Button, Card, Input, Modal, Select } from '@firmivra/ui';
import { ArrowLeft, ExternalLink, MessageSquarePlus } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { usePortal } from '../../../../layout';
import { ButtonLink } from '../../../../(public)/_components/button-link';
import { useMessagesAllowed } from '../../../_components/my-contact';

type Live = PublicPackage & { details: NonNullable<PublicPackage['details']> };

const price = (cents: number | null) =>
  cents === null
    ? 'Quote needed'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

/** Asking about a package opens a message; it never enrolls or charges (R12). */
const askHref = (slug: string, name: string) =>
  `/${slug}/messages?${new URLSearchParams({ askPackage: '1', packageName: name }).toString()}`;

/**
 * Client Portal Review 3 R12: Request a New Service inside the portal. The firm's live packages
 * with search, a category filter, details, and a price or "Quote needed". Ask About This Package
 * and Request Something Else start a message to the firm: nothing is enrolled or charged here.
 * Go to Website is separate.
 */
export function RequestServiceScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const { business } = usePortal();
  const canMessage = useMessagesAllowed(slug);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [open, setOpen] = useState<Live | null>(null);
  const term = useDeferredValue(search.trim().toLocaleLowerCase());
  const packages = useApiQuery(['portal-packages', slug], () => api.publicPackages(slug).list());
  const custom = `/${slug}/messages?${new URLSearchParams({
    support: '1',
    page: 'Request a New Service',
  }).toString()}`;

  return (
    <div className="grid min-w-0 gap-4">
      <Link
        href={`/${slug}/services`}
        className="inline-flex items-center gap-2 text-sm font-medium text-firm-text hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" /> Back to My Services
      </Link>
      <header className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-4xl leading-tight font-bold text-heading">
            Request a New Service
          </h1>
          <p className="mt-1 text-text">
            Browse what {business.name} offers. Asking about a service sends a message to your firm.
            Nothing is added to your account and nothing is charged until your firm confirms it with
            you.
          </p>
        </div>
        <Link
          href={`/${slug}/begin`}
          className="inline-flex items-center gap-2 text-sm font-medium text-firm-text underline"
        >
          Go to Website <ExternalLink aria-hidden className="size-4" />
        </Link>
      </header>
      <PageState query={packages} isEmpty={() => false}>
        {(all) => {
          const live = all.filter((p): p is Live => p.details !== null);
          const categories = [
            ...new Set(live.map((p) => p.details.category).filter((c): c is string => !!c)),
          ].sort((a, b) => a.localeCompare(b));
          const shown = live.filter(
            (p) =>
              (!category || p.details.category === category) &&
              (!term ||
                `${p.details.name} ${p.details.shortDescription} ${p.details.category ?? ''}`
                  .toLocaleLowerCase()
                  .includes(term)),
          );
          return (
            <>
              <div className="grid gap-3 rounded-card border border-folder-border bg-folder-surface p-3 sm:grid-cols-2">
                <Input
                  label="Search services"
                  type="search"
                  placeholder="Search services…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <Select
                  label="Category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  options={[
                    { value: '', label: 'All Categories' },
                    ...categories.map((c) => ({ value: c, label: c })),
                  ]}
                />
              </div>
              {shown.length === 0 ? (
                <Card className="border-dashed text-center" data-testid="catalog-empty">
                  <p className="font-semibold text-heading">
                    {live.length === 0
                      ? `${business.name} has not listed any services here yet.`
                      : 'No service matches your search.'}
                  </p>
                </Card>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="catalog">
                  {shown.map((p) => (
                    <li key={p.id} className="min-w-0">
                      <Card className="grid h-full content-start gap-2">
                        <span className="flex flex-wrap items-start gap-2">
                          <h2 className="min-w-0 flex-1 font-display text-lg font-bold break-words text-heading">
                            {p.details.name}
                          </h2>
                          {p.details.category ? (
                            <Badge tone="info">{p.details.category}</Badge>
                          ) : null}
                        </span>
                        <p className="text-sm break-words text-text">
                          {p.details.shortDescription}
                        </p>
                        <p className="font-semibold text-heading">
                          {price(p.details.packagePriceCents)}
                        </p>
                        <Button
                          variant="secondary"
                          className="justify-self-start border-firm-primary text-firm-text hover:bg-folder-surface"
                          onClick={() => setOpen(p)}
                        >
                          View Details
                        </Button>
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
              <Card className="grid gap-2">
                <h2 className="font-display text-lg font-bold text-heading">
                  Need something not listed?
                </h2>
                <p className="text-sm text-text">
                  Tell your firm what you need. They will reply with the details and any price
                  before anything starts.
                </p>
                {canMessage ? (
                  <ButtonLink href={custom} className="justify-self-start">
                    <MessageSquarePlus aria-hidden className="size-4" /> Request Something Else
                  </ButtonLink>
                ) : (
                  <p className="text-sm text-muted">Contact {business.name} to ask.</p>
                )}
              </Card>
            </>
          );
        }}
      </PageState>
      <Modal open={open !== null} title={open?.details.name ?? ''} onClose={() => setOpen(null)}>
        {open ? (
          <div className="grid gap-3 text-sm text-text" data-testid="package-details">
            <p>{open.details.shortDescription}</p>
            <p className="font-semibold text-heading">
              Price: {price(open.details.packagePriceCents)}
              {open.details.savingsCents ? ` (you save ${price(open.details.savingsCents)})` : ''}
            </p>
            {open.details.included.length > 0 ? (
              <div>
                <h3 className="font-semibold text-heading">Included</h3>
                <ul className="list-disc pl-5">
                  {open.details.included.map((i) => (
                    <li key={i.name}>{i.name}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {open.details.notIncluded.length > 0 ? (
              <div>
                <h3 className="font-semibold text-heading">Not included</h3>
                <ul className="list-disc pl-5">
                  {open.details.notIncluded.map((i) => (
                    <li key={i.name}>{i.name}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="text-muted">
              Asking sends a message to your firm. You are not signed up or charged.
            </p>
            {canMessage ? (
              <ButtonLink href={askHref(slug, open.details.name)}>
                Ask About This Service
              </ButtonLink>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
