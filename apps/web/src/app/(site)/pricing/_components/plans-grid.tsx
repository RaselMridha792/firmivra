'use client';

import { Check, PencilSimple } from '@phosphor-icons/react';
import { EmptyState, Skeleton } from '@firmivra/ui';
import Image, { type StaticImageData } from 'next/image';
import { api } from '../../../../lib/api';
import { planCards, type PlanCard } from '../../../../lib/public-plans';
import { useApiQuery } from '../../../../lib/query';
import { ScheduleDemoButton } from '../../_components/schedule-demo';
import duo from './art/duo.svg';
import grow from './art/grow.svg';
import pro from './art/pro.svg';
import scale from './art/scale.svg';
import solo from './art/solo.svg';
import team from './art/team.svg';

/** The design's icon, audience line and card tint for each v72 plan code (no prices here). */
const LOOK: Record<string, { icon: StaticImageData; audience: string; tint: string }> = {
  SOLOFIRM: { icon: solo, audience: 'For one professional', tint: 'from-brand-50' },
  SOLOFIRM_PRO: { icon: pro, audience: 'For an advanced solo practice', tint: 'from-accent-soft' },
  DUOFIRM: { icon: duo, audience: 'For two people', tint: 'from-portal-tint-lavender' },
  TEAMFIRM: { icon: team, audience: 'For a collaborative team', tint: 'from-amber-surface' },
  GROWFIRM: { icon: grow, audience: 'Business-level firm management', tint: 'from-accent-soft' },
  SCALEFIRM: { icon: scale, audience: 'Multi-firm management', tint: 'from-portal-tint-lavender' },
};

/**
 * FIR-70 H05: the plan cards, read from GET /public/plans. While loading, six card frames; with no
 * plans or no answer, the section keeps its frame with a quiet note.
 */
export function PlansGrid({ trialHref }: { trialHref: string }) {
  const query = useApiQuery(['public-plans'], () => api.publicPlans.list());

  if (query.isPending) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading packages"
        className="grid gap-6 md:grid-cols-2 xl:grid-cols-3"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-96 rounded-2xl" />
        ))}
      </div>
    );
  }
  const cards = query.data ? planCards(query.data) : [];
  if (cards.length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-subtle p-6">
        <EmptyState
          title={query.isError ? 'Packages could not be loaded' : 'No packages to show yet'}
          description={
            query.isError
              ? 'Please try again in a moment.'
              : 'Packages will appear here once they are published.'
          }
          action={
            query.isError ? (
              <button
                type="button"
                onClick={() => void query.refetch()}
                className="inline-flex min-h-11 items-center rounded-xl border border-action px-5 text-sm font-bold text-action hover:bg-brand-50"
              >
                Try again
              </button>
            ) : undefined
          }
        />
      </div>
    );
  }
  return (
    <ul aria-label="Packages" className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
      {cards.map((card) => (
        <PlanCardView key={card.code} card={card} trialHref={trialHref} />
      ))}
    </ul>
  );
}

function PlanCardView({ card, trialHref }: { card: PlanCard; trialHref: string }) {
  const look = LOOK[card.code];
  const titleId = `plan-${card.code}`;
  return (
    <li
      aria-labelledby={titleId}
      className={`flex flex-col rounded-2xl border border-border bg-linear-to-b ${look?.tint ?? 'from-subtle'} to-surface p-6 shadow-sm`}
    >
      {look ? <Image src={look.icon} alt="" width={56} height={56} /> : null}
      <h3 id={titleId} className="mt-3 text-2xl font-extrabold text-heading">
        {card.name}
      </h3>
      {look ? <p className="mt-1 text-sm text-muted">{look.audience}</p> : null}
      <p className="mt-6 flex items-baseline gap-2">
        <strong className="text-4xl font-extrabold text-heading">{card.price}</strong>
        <span className="text-sm text-muted">{card.period}</span>
      </p>
      <p className="mt-5 border-y border-border py-3 text-sm font-bold text-heading">
        {card.users}
      </p>
      <p className="mt-5 text-base font-bold text-action">{card.inherits}</p>
      <ul className="mt-3 flex-1 space-y-2 text-sm text-text">
        {card.added.map((feature) => (
          <li key={feature} className="flex gap-2">
            <Check
              size={16}
              weight="bold"
              className="mt-0.5 shrink-0 text-platform-teal"
              aria-hidden
            />
            {feature}
          </li>
        ))}
        {card.extraUsers ? (
          <li className="flex gap-2">
            <Check
              size={16}
              weight="bold"
              className="mt-0.5 shrink-0 text-platform-teal"
              aria-hidden
            />
            {card.extraUsers}
          </li>
        ) : null}
      </ul>
      <a
        href={trialHref}
        className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-action px-5 text-sm font-bold text-on-action shadow-md hover:bg-action-hover"
      >
        Start a 14-day free trial
        <PencilSimple size={16} weight="fill" aria-hidden />
        <span className="sr-only"> with {card.name}</span>
      </a>
      <ScheduleDemoButton className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-action bg-surface px-5 text-sm font-bold text-action shadow-sm hover:bg-brand-50">
        Schedule Demo<span className="sr-only"> for {card.name}</span>
      </ScheduleDemoButton>
    </li>
  );
}
