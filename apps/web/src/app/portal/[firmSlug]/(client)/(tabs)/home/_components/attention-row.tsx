import { Badge, type BadgeTone } from '@firmivra/ui';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { type AttentionItem, daysUntil, type Resolution } from './attention';

/** R01: a done item's status on View Items. */
const RESOLVED_BADGE: Readonly<Record<Resolution, { text: string; tone: BadgeTone }>> = {
  submitted: { text: 'Submitted', tone: 'info' },
  completed: { text: 'Completed', tone: 'success' },
  canceled: { text: 'Canceled', tone: 'neutral' },
};

const dayLabel = (date: string) =>
  new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/** When an item is due, in words, with the badge tone (red overdue, amber within a day). */
export function dueBadge(
  item: AttentionItem,
  today: string,
): { text: string; tone: BadgeTone } | null {
  if (!item.dueOn) return null;
  const days = daysUntil(item.dueOn, today);
  if (item.overdue || days < 0) return { text: 'Overdue', tone: 'danger' };
  if (days === 0) return { text: 'Due today', tone: 'warning' };
  if (days === 1) return { text: 'Due tomorrow', tone: 'warning' };
  return { text: `Due ${dayLabel(item.dueOn)}`, tone: 'neutral' };
}

/** One pending item: what it is, when it is due, and the action that opens it. */
export function AttentionRow({ item, today }: { item: AttentionItem; today: string }) {
  const badge = item.resolved ? RESOLVED_BADGE[item.resolved] : dueBadge(item, today);
  return (
    <Link
      href={item.href}
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-control border border-folder-border p-3 hover:bg-folder-hover"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold break-words text-heading">{item.title}</span>
        <span className="block text-sm break-words text-muted">{item.detail}</span>
      </span>
      {badge ? <Badge tone={badge.tone}>{badge.text}</Badge> : null}
      <span className="inline-flex items-center gap-1 text-sm font-semibold text-link">
        {item.action} <ArrowRight aria-hidden className="size-4" />
      </span>
    </Link>
  );
}
