'use client';

import type { MyTaxReturn } from '@firmivra/types';
import { Badge, Card } from '@firmivra/ui';
import Link from 'next/link';
import { CalendarCheck, CreditCard } from 'lucide-react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { ButtonLink } from '../../../../(public)/_components/button-link';
import { day, money } from '../../invoices/_components/invoice-parts';

/**
 * Each tax year's status as the firm set it (the firm's own status names), with its note.
 * Client Portal Review 3 R09: a year with a return but no firm status shows its returns' status,
 * so the card never says "no status" beside a return that is In Progress. A year the firm set a
 * status for also shows its returns' own status, so the two never seem to disagree unexplained.
 */
export function TaxYearStatus({
  slug,
  returns = [],
  returnStatus,
}: {
  slug: string;
  returns?: MyTaxReturn[];
  returnStatus?: (status: MyTaxReturn['status']) => string;
}) {
  const years = useApiQuery(['my-profile', slug, 'tax-years'], () =>
    api.myProfile(slug).taxYears(),
  );
  return (
    <Card className="grid min-w-0 content-start gap-3">
      <h2 className="flex items-center gap-2 font-display text-xl font-bold text-heading">
        <CalendarCheck aria-hidden className="size-6 text-firm-text" /> Where Your Taxes Stand
      </h2>
      <PageState query={years} isEmpty={() => false}>
        {(items) => {
          const set = new Set(items.map((y) => y.taxYear));
          const fromReturns = [...new Set(returns.map((r) => r.taxYear))]
            .filter((year) => !set.has(year))
            .map((year) => ({
              taxYear: year,
              statuses: [
                ...new Set(
                  returns
                    .filter((r) => r.taxYear === year)
                    .map((r) => returnStatus?.(r.status) ?? r.status),
                ),
              ],
            }));
          const returnsOf = (year: number) => [
            ...new Set(
              returns
                .filter((r) => r.taxYear === year)
                .map((r) => returnStatus?.(r.status) ?? r.status),
            ),
          ];
          const rows = [
            ...items.map((y) => ({
              taxYear: y.taxYear,
              status: y.status,
              note: y.clientNote,
              returns: returnsOf(y.taxYear),
            })),
            ...fromReturns.map((y) => ({
              taxYear: y.taxYear,
              status: y.statuses.join(', '),
              note: 'From your tax returns below.',
              returns: [] as string[],
            })),
          ].sort((a, b) => b.taxYear - a.taxYear);
          if (rows.length === 0)
            return (
              <p className="text-sm text-muted" data-testid="page-empty">
                No tax year has a status or a return yet.
              </p>
            );
          return (
            <ul aria-label="Tax year status" className="grid gap-2">
              {rows.map((y) => (
                <li key={y.taxYear} className="grid gap-1 border-b border-border pb-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="flex-1 font-semibold text-heading">{y.taxYear}</span>
                    <Badge tone="info">{y.status}</Badge>
                  </span>
                  {y.note ? <span className="text-sm text-text">{y.note}</span> : null}
                  {y.returns.length > 0 ? (
                    <span className="text-sm text-text" data-testid="year-return-status">
                      Your {y.taxYear} return status: {y.returns.join(', ')}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          );
        }}
      </PageState>
    </Card>
  );
}

/**
 * "Tax Return Payment": every invoice still to pay (Client Portal Review 3 R09: all of the client's
 * invoices, Payroll included, not only the soonest), each opening its own invoice.
 */
export function TaxPaymentCard({ slug }: { slug: string }) {
  const due = useApiQuery(['my-invoices', slug, { view: 'DUE', section: 'CURRENT' }], () =>
    api.myInvoices(slug).list({ view: 'DUE', section: 'CURRENT', limit: 100 }),
  );
  const open = due.data?.items ?? [];
  const next = open[0];
  return (
    <Card className="grid min-w-0 content-start gap-3">
      <h2 className="flex flex-wrap items-center gap-2 font-display text-xl font-bold text-heading">
        <CreditCard aria-hidden className="size-6 text-firm-text" />
        <span className="flex-1">Tax Return Payment</span>
        {next ? <Badge tone="info">Payment Due</Badge> : null}
      </h2>
      {next ? (
        <>
          <ul
            aria-label="Invoices to pay"
            className="grid gap-2"
            data-testid="tax-payment-invoices"
          >
            {open.map((i) => (
              <li key={i.id} className="grid gap-0.5 border-b border-border pb-2">
                <Link
                  href={`/${slug}/invoices/${i.id}`}
                  className="font-semibold break-words text-action hover:underline"
                >
                  {i.number}: {i.title}
                </Link>
                <span className="flex flex-wrap justify-between gap-2 text-sm text-text">
                  <span className="font-semibold text-heading">
                    {money(i.balanceDueCents, i.currency)}
                  </span>
                  {i.dueOn ? <span>Due by {day(i.dueOn)}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          <ButtonLink
            href={open.length === 1 ? `/${slug}/invoices/${next.id}` : `/${slug}/invoices?show=DUE`}
            className="bg-firm-button! hover:bg-firm-button-hover!"
          >
            {open.length === 1 ? 'Pay This Invoice' : 'See All Invoices to Pay'}
          </ButtonLink>
        </>
      ) : (
        <p className="text-sm text-text">
          {due.isPending
            ? 'Loading…'
            : due.isError
              ? "We couldn't load your invoices. Open Receipts & Invoices to try again."
              : 'Nothing to pay right now.'}
        </p>
      )}
    </Card>
  );
}
