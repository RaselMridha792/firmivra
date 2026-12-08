'use client';

import { BEGIN_ONLINE_SERVICES, type IntakeFormKey } from '@firmivra/types';
import { Card } from '@firmivra/ui';
import * as Icons from 'lucide-react';
import Link from 'next/link';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import styles from './begin-online.module.css';

// The cards' order, descriptions and icons; the path, title, tagline and button come from the
// contract (BEGIN_ONLINE_SERVICES), so the screen and the API name each service the same way.
const cards = [
  {
    form: 'ANNUAL_TAX',
    description: 'Complete your tax intake form to get started with your TAX_YEAR tax return.',
    icon: Icons.FilePenLine,
  },
  {
    form: 'BOOKKEEPING',
    description: 'Complete the bookkeeping intake form so we can set up your customized solution.',
    icon: Icons.Calculator,
  },
  {
    form: 'PAYROLL',
    description:
      'Complete the payroll intake form to get started with your payroll setup or support.',
    icon: Icons.UsersRound,
  },
  {
    form: 'BUSINESS_DEVELOPMENT',
    description:
      'Complete the business development intake form to tell us about your goals and how we can help.',
    icon: Icons.ChartNoAxesCombined,
  },
  {
    form: 'QUARTERLY_TAX',
    description:
      'Complete the quarterly tax intake form for your business so we can prepare and file your quarterly taxes.',
    icon: Icons.CalendarDays,
  },
  {
    form: 'TAX_PLANNING',
    description:
      'Tell us about your goals so we can create a personalized tax planning strategy for you or your business.',
    icon: Icons.Lightbulb,
  },
] as const satisfies readonly { form: IntakeFormKey; description: string; icon: unknown }[];

/**
 * "Choose Your Service": a card for each form the firm offers online. Only the forms the API lists
 * (`GET .../begin/forms`) show, so a firm without one of them never links to a page that says
 * "We couldn't find this". None at all: a note pointing to an appointment. If the list can't be
 * read, every card shows (each form page still answers for itself).
 */
export function BeginServices({ firmSlug, taxYear }: { firmSlug: string; taxYear: number }) {
  const forms = useApiQuery(['begin-online', firmSlug, 'forms'], () =>
    api.beginOnline(firmSlug).forms(),
  );
  if (forms.isPending) {
    return <p className="py-6 text-center text-sm text-muted">Loading the services…</p>;
  }
  const offered = forms.data ? new Set(forms.data.map((i) => i.form)) : null;
  const shown = cards.filter((c) => !offered || offered.has(c.form));
  if (shown.length === 0) {
    return (
      <p
        data-testid="no-online-forms"
        className={`rounded-control border border-accent/15 px-5 py-4 text-center text-sm text-text ${styles.service}`}
      >
        Online intake forms aren&apos;t available yet. Schedule an appointment and we&apos;ll get
        you started.
      </p>
    );
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {shown.map(({ form, description, icon: Icon }, index) => {
        const { path: slug, title, tagline, button } = BEGIN_ONLINE_SERVICES[form];
        return (
          <Card
            key={slug}
            data-testid={`service-${slug}`}
            className={`flex min-w-0 flex-col items-center rounded-lg border-accent/15! p-2! text-center shadow-none! ${styles.service}`}
          >
            <div
              aria-hidden="true"
              className="mb-1 flex size-16 items-center justify-center rounded-full border border-accent/15 bg-accent-soft"
            >
              <Icon className="size-11" strokeWidth={2} />
            </div>
            <h3 className="font-display text-xl leading-tight font-bold tracking-tight">{title}</h3>
            <p className="text-sm leading-tight">{tagline}</p>
            <p className="mb-2 text-sm leading-tight">
              {description.replace('TAX_YEAR', String(taxYear))}
            </p>
            <Link
              href={`/${firmSlug}/begin/${slug}`}
              data-testid={`intake-${slug}`}
              className={`mt-auto flex min-h-11 w-full items-center justify-center gap-2 rounded-control px-2 py-2 text-sm font-semibold text-on-action transition-colors ${index % 2 ? styles.darkAction : styles.action}`}
            >
              {button}
              <Icons.ArrowRight aria-hidden="true" className="size-5 shrink-0" />
            </Link>
          </Card>
        );
      })}
    </div>
  );
}
