'use client';

import type { AdvisoryCoverage, AdvisoryCoverageState } from '@firmivra/types';
import { Badge, Button, Modal } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { BA_KEY, errorText, linkBtn } from './ba-shared';

// BA-09 (Business Advisory Review 3; Review Two, Section 27): the nine primary focus categories
// and the fourteen advisory offerings, checked against the firm's own Services & Pricing. The
// forms keep offering whatever Services & Pricing holds; this only shows the coverage and adds
// what is missing there.

export const COVERAGE_KEY = [...BA_KEY, 'coverage'] as const;

const STATE: Record<
  AdvisoryCoverageState,
  { label: string; tone: 'success' | 'neutral' | 'warning' }
> = {
  ACTIVE: { label: 'In Services & Pricing', tone: 'success' },
  INACTIVE: { label: 'Inactive', tone: 'neutral' },
  MISSING: { label: 'Missing', tone: 'warning' },
};

function StateBadge({ state }: { state: AdvisoryCoverageState }) {
  const s = STATE[state];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function CoverageLists({ coverage }: { coverage: AdvisoryCoverage }) {
  const liveCats = coverage.categories.filter((c) => c.state === 'ACTIVE').length;
  const liveOffers = coverage.offerings.filter((o) => o.state === 'ACTIVE').length;
  return (
    <>
      <section aria-label="Primary focus categories" className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-heading">
          Primary focus categories ({liveCats} of {coverage.categories.length})
        </h3>
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
          {coverage.categories.map((c) => (
            <li
              key={c.name}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              data-testid={`coverage-category-${c.name}`}
            >
              <span className="text-body">
                {c.name}
                {c.state === 'ACTIVE' ? (
                  <span className="text-muted"> · {plural(c.services, 'service')}</span>
                ) : null}
              </span>
              <StateBadge state={c.state} />
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Advisory offerings" className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-heading">
          Advisory offerings ({liveOffers} of {coverage.offerings.length})
        </h3>
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
          {coverage.offerings.map((o) => (
            <li
              key={o.name}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              data-testid={`coverage-offering-${o.name}`}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-body">{o.name}</span>
                <span className="text-xs text-muted">
                  {o.state === 'MISSING'
                    ? `Goes under ${o.focus}`
                    : `Under ${o.category ?? 'General Advisory'}`}
                </span>
              </span>
              <StateBadge state={o.state} />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/**
 * Service Coverage: anyone in Business Advisory sees it; Owner and Admin add the missing
 * categories and offerings to Services & Pricing (active, custom quote, staff only).
 */
export function ServiceCoverageDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (text: string) => void;
}) {
  const qc = useQueryClient();
  const q = useApiQuery(COVERAGE_KEY, () => api.advisory.coverage());
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const coverage = q.data;
  const add = async () => {
    setAdding(true);
    setError(undefined);
    try {
      const res = await api.advisory.addCoverage();
      qc.setQueryData([...COVERAGE_KEY], res.coverage);
      await qc.invalidateQueries({ queryKey: [...BA_KEY, 'services'] });
      const parts = [
        res.addedCategories.length
          ? plural(res.addedCategories.length, 'category', 'categories')
          : null,
        res.addedServices.length ? plural(res.addedServices.length, 'service') : null,
      ].filter(Boolean);
      onAdded(
        parts.length
          ? `Added ${parts.join(' and ')} to Services & Pricing.`
          : 'Nothing was missing.',
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(false);
    }
  };
  return (
    <Modal
      open
      title="Service Coverage"
      subtitle="The primary focus categories and advisory offerings, from your Services & Pricing. Additional Services are chosen from the same list, apart from the primary focus."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {coverage?.canManage && coverage.missing > 0 ? (
            <Button disabled={adding} onClick={() => void add()}>
              Add {coverage.missing} Missing to Services & Pricing
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="service-coverage">
        {error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {q.isError ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorText(q.error)}
          </p>
        ) : null}
        {coverage ? (
          <>
            <p className="text-sm text-body" data-testid="coverage-summary">
              {coverage.missing === 0
                ? 'Every category and offering is in Services & Pricing.'
                : `${coverage.missing} of ${coverage.categories.length + coverage.offerings.length} are not in Services & Pricing yet.`}{' '}
              {coverage.canManage && coverage.missing > 0
                ? 'Added ones are active with a custom quote and stay hidden from clients until you show them.'
                : null}
              {!coverage.canManage && coverage.missing > 0
                ? 'An Owner or Admin can add them.'
                : null}
            </p>
            <a
              href="/services-pricing"
              target="_blank"
              rel="noreferrer"
              className={`${linkBtn} self-start`}
            >
              Open Services & Pricing
            </a>
            <CoverageLists coverage={coverage} />
          </>
        ) : null}
        {q.isPending ? <p className="text-sm text-muted">Loading…</p> : null}
      </div>
    </Modal>
  );
}
