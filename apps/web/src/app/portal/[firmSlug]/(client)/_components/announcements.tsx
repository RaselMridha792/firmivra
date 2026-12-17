'use client';

import type { AnnouncementPlace, MyAnnouncement } from '@firmivra/types';
import { Badge, Card } from '@firmivra/ui';
import { ChevronRight, Megaphone, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useMe } from '../../../../../components/signed-in';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';

// Announcements from Communications in the portal (Client Portal guide 3; the design's preview in
// docs/mockups/firm-workspace/settings/review-2026-10-20/client-portal/
// client-portal-announcements-dashboard.jpg): the newest one in a card with an Announcement badge,
// a dismiss button and View All Announcements.

export const useAnnouncements = (slug: string) =>
  useApiQuery(['my-announcements', slug], () => api.myAnnouncements(slug).list());

const dateText = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** Dismissed cards, per firm, in this browser only: View All still lists them. */
const storageKey = (slug: string) => `firmivra:dismissed-announcements:${slug}`;
function readDismissed(slug: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(slug)) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Announcements already counted as viewed in this page session (the API records once), by the
 * signed-in account: another client signing in on the same browser is counted too.
 */
const viewed = new Set<string>();

/**
 * Communications Review 3 R02: a card counts as a view once it has been on the client's screen
 * (at least half of it) for a second: the firm's Results then show it opened. Recorded once. The
 * dashboard card and the Announcements page use the same rule.
 */
export function useCountsAsViewed(slug: string, id: string) {
  const ref = useRef<HTMLDivElement>(null);
  const account = useMe().me.user.id;
  useEffect(() => {
    const el = ref.current;
    const key = `${account}:${slug}:${id}`;
    if (!el || viewed.has(key) || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          timer ??= setTimeout(() => {
            if (viewed.has(key)) return;
            viewed.add(key);
            observer.disconnect();
            void api
              .myAnnouncements(slug)
              .opened(id)
              .catch(() => viewed.delete(key));
          }, 1000);
        } else if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [account, slug, id]);
  return ref;
}

/**
 * The newest live announcement for this place (its own page, or the dashboard: every My Client
 * Portal tab) that the client has not dismissed here. Nothing when there is none.
 */
export function AnnouncementCard({ slug, place }: { slug: string; place: AnnouncementPlace }) {
  const query = useAnnouncements(slug);
  const [dismissed, setDismissed] = useState(() => readDismissed(slug));
  const first = (query.data?.items ?? []).find(
    (a) => (a.where === place || a.where === 'dashboard') && !dismissed.includes(a.id),
  );
  if (!first) return null;
  return <Announcement slug={slug} first={first} dismissed={dismissed} onDismiss={setDismissed} />;
}

function Announcement({
  slug,
  first,
  dismissed,
  onDismiss: setDismissed,
}: {
  slug: string;
  first: MyAnnouncement;
  dismissed: string[];
  onDismiss: (ids: string[]) => void;
}) {
  const ref = useCountsAsViewed(slug, first.id);
  const dismiss = () => {
    const next = [...dismissed, first.id].slice(-50);
    setDismissed(next);
    try {
      localStorage.setItem(storageKey(slug), JSON.stringify(next));
    } catch {
      // No storage (private window): the card comes back on the next visit.
    }
  };
  return (
    <div ref={ref}>
      <Card data-testid="announcement-card" className="relative">
        <div className="flex items-center gap-2 pr-10">
          <Megaphone aria-hidden className="size-6 shrink-0 text-purple" />
          <Badge tone="purple">Announcement</Badge>
        </div>
        <button
          type="button"
          aria-label="Dismiss announcement"
          onClick={dismiss}
          className="absolute top-4 right-4 grid size-9 place-items-center rounded-control text-muted hover:bg-folder-surface focus-visible:outline-2 focus-visible:outline-focus"
        >
          <X aria-hidden className="size-5" />
        </button>
        <AnnouncementText announcement={first} clamp />
        <Link
          href={`/${slug}/announcements`}
          className="mt-4 flex min-h-11 items-center justify-between gap-2 rounded-control border border-action px-4 text-sm font-semibold text-action hover:bg-accent-soft"
        >
          View All Announcements
          <ChevronRight aria-hidden className="size-4 shrink-0" />
        </Link>
      </Card>
    </div>
  );
}

/**
 * An announcement's title, date and text. The dashboard card (`clamp`) shows a snippet of the
 * plain text; the announcement's own page shows it as the firm formatted it (CM-F08), from the
 * HTML the API cleaned for the portal (alignment, the content fonts, links, button links and the
 * firm's own images; nothing that runs).
 */
export function AnnouncementText({
  announcement,
  clamp = false,
}: {
  announcement: MyAnnouncement;
  clamp?: boolean;
}) {
  return (
    <>
      <h2 className="mt-3 font-display text-xl font-bold text-heading">
        {announcement.title ?? 'Announcement'}
      </h2>
      <p className="mt-1 text-xs text-muted">Posted {dateText(announcement.publishedAt)}</p>
      {clamp || !announcement.html ? (
        <p className={`mt-2 text-sm whitespace-pre-line text-text ${clamp ? 'line-clamp-5' : ''}`}>
          {announcement.body}
        </p>
      ) : (
        <div
          className="mt-2 text-sm text-text [&_a]:text-link [&_a]:underline [&_a.fv-button]:my-1 [&_a.fv-button]:inline-block [&_a.fv-button]:rounded-control [&_a.fv-button]:bg-action [&_a.fv-button]:px-4 [&_a.fv-button]:py-2 [&_a.fv-button]:font-semibold [&_a.fv-button]:text-on-action [&_a.fv-button]:no-underline [&_blockquote]:border-l-4 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_h3]:text-lg [&_h3]:font-bold [&_h4]:font-semibold [&_img]:inline-block [&_img]:max-w-full [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mb-2 [&_ul]:list-disc [&_ul]:pl-6"
          data-testid="announcement-html"
          // Cleaned by the API's portal allowlist (apps/api/src/templates/html.ts, sanitizeForPortal).
          dangerouslySetInnerHTML={{ __html: announcement.html }}
        />
      )}
    </>
  );
}
