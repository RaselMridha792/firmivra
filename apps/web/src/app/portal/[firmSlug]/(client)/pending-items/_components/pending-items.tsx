'use client';

import { Button, Card } from '@firmivra/ui';
import { ArrowLeft, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ATTENTION_FILTERS,
  attentionFilter,
  attentionStatus,
} from '../../(tabs)/home/_components/attention';
import { AttentionRow } from '../../(tabs)/home/_components/attention-row';
import { useAttention } from '../../(tabs)/home/_components/use-attention';
import { useListParams } from '../../_components/list-state';

/**
 * Client Portal Review 3 R01: View Items. Every pending item the client has to act on (the same
 * list as Home's Needs Your Attention), All first, with a filter by where each stands kept in the
 * address so a reload or Back keeps it. An item clears only when its action is done (the invoice
 * is paid, the document sent, the form submitted): there is no way to hide one that is not.
 */
export function PendingItems() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const list$ = useListParams();
  const filter = attentionFilter(list$.get('status'));
  const { today, items, loading, failed } = useAttention(slug);
  const count = (id: (typeof ATTENTION_FILTERS)[number][0]) =>
    id === 'all' ? items.length : items.filter((i) => attentionStatus(i, today) === id).length;
  const shown =
    filter === 'all' ? items : items.filter((i) => attentionStatus(i, today) === filter);
  const label = ATTENTION_FILTERS.find(([id]) => id === filter)?.[1] ?? 'All';

  return (
    <div className="mx-auto grid w-full max-w-4xl min-w-0 gap-4">
      <Link
        href={`/${slug}/home`}
        className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-link hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" /> Back to Home
      </Link>
      <Card className="grid min-w-0 gap-4" data-testid="pending-items">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <ListChecks
            aria-hidden
            className="size-14 shrink-0 rounded-full bg-folder-surface p-3 text-firm-text"
          />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-3xl font-bold text-heading">Pending Items</h1>
            <p className="text-text">
              Everything waiting on you, most urgent first. An item leaves this list once it is
              done.
            </p>
          </div>
        </header>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {ATTENTION_FILTERS.map(([id, text]) => (
            <Button
              key={id}
              variant={filter === id ? 'primary' : 'secondary'}
              aria-pressed={filter === id}
              onClick={() => list$.set({ status: id === 'all' ? null : id })}
            >
              {text} ({count(id)})
            </Button>
          ))}
        </div>
        {failed ? (
          <p role="alert" className="text-sm text-danger">
            Some of your items couldn&apos;t be loaded. Please reload the page.
          </p>
        ) : null}
        {loading && items.length === 0 ? (
          <p className="text-muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="rounded-control border border-dashed border-folder-border p-4 text-center text-text">
            {items.length === 0
              ? "You're all caught up. Nothing needs your attention right now."
              : `Nothing is ${label.toLowerCase()} right now.`}
          </p>
        ) : (
          <ul aria-label={`${label} pending items`} className="grid gap-2">
            {shown.map((item) => (
              <li key={item.key}>
                <AttentionRow item={item} today={today} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
