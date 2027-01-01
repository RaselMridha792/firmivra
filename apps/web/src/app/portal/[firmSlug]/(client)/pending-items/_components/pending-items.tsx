'use client';

import { Button, Card } from '@firmivra/ui';
import { ArrowLeft, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ATTENTION_FILTERS,
  type AttentionFilter,
  attentionFilter,
  matchesFilter,
} from '../../(tabs)/home/_components/attention';
import { AttentionRow } from '../../(tabs)/home/_components/attention-row';
import { useAttention } from '../../(tabs)/home/_components/use-attention';
import { useListParams } from '../../_components/list-state';

/**
 * Client Portal Review 3 R01: View Items. All by default: every item the client has to act on
 * (the same list as Home's Needs Your Attention), most urgent first, then the ones already
 * submitted, completed or canceled, so nothing done disappears. A filter by action status is kept
 * in the address, so a reload or Back keeps it. An item leaves Needs action only when its action
 * is done (the invoice is paid, the document sent, the form submitted).
 */
export function PendingItems() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const list$ = useListParams();
  const filter = attentionFilter(list$.get('status'));
  const { today, items: pending, resolved, loading, failed } = useAttention(slug);
  const items = [...pending, ...resolved];
  const count = (id: AttentionFilter) => items.filter((i) => matchesFilter(i, id, today)).length;
  const shown = items.filter((i) => matchesFilter(i, filter, today));
  const label = ATTENTION_FILTERS.find(([id]) => id === filter)?.[1] ?? 'All';

  return (
    <div className="mx-auto grid w-full max-w-4xl min-w-0 gap-4">
      <Link
        href={`/${slug}/home`}
        className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-link hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" /> Back to Home
      </Link>
      <Card className="grid min-w-0 gap-4" data-testid="pending-items" aria-busy={loading}>
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <ListChecks
            aria-hidden
            className="size-14 shrink-0 rounded-full bg-folder-surface p-3 text-firm-text"
          />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-3xl font-bold text-heading">Pending Items</h1>
            <p className="text-text">
              Everything waiting on you, most urgent first, then what you already sent and what is
              done or closed.
            </p>
          </div>
        </header>
        <div role="group" aria-label="Action status" className="flex flex-wrap gap-2">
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
            {items.length === 0 || (filter === 'needs-action' && pending.length === 0)
              ? "You're all caught up. Nothing needs your attention right now."
              : `Nothing is ${label.toLowerCase()} right now.`}
          </p>
        ) : (
          <ul aria-label={`${label} items`} className="grid gap-2">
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
