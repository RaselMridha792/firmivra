'use client';

import { Badge, Card } from '@firmivra/ui';
import { Megaphone } from 'lucide-react';
import { useParams, useSearchParams } from 'next/navigation';
import type { MyAnnouncement } from '@firmivra/types';
import { type ReactNode, useEffect, useRef } from 'react';
import { PageState } from '../../../../../../components/page-state';
import {
  AnnouncementText,
  useAnnouncements,
  useCountsAsViewed,
} from '../../_components/announcements';
import { PortalPageHeader } from '../../_components/portal-page-header';

/** View All Announcements: every live announcement published to the client, newest first. */
export function AnnouncementsScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const query = useAnnouncements(slug);
  // Client Portal Review 3 R05: an announcement's notice (`?announcement=<id>`) opens on it: marked
  // and scrolled to, once. One no longer live is simply not in the list.
  const focusId = useSearchParams().get('announcement');
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (!focusId || scrolledRef.current || !query.data) return;
    const card = document.getElementById('announcement-' + focusId);
    if (!card) return;
    scrolledRef.current = true;
    card.scrollIntoView({ block: 'center' });
  }, [focusId, query.data]);
  return (
    <div className="flex flex-col gap-6">
      <PortalPageHeader title="Announcements" subtitle="News and updates from your firm." />
      <PageState
        query={query}
        isEmpty={(data) => data.items.length === 0}
        empty="No announcements right now."
      >
        {(data) => (
          <ul className="grid gap-4">
            {data.items.map((announcement) => (
              <li key={announcement.id}>
                <Viewed slug={slug} announcement={announcement}>
                  <Card
                    id={'announcement-' + announcement.id}
                    aria-current={announcement.id === focusId ? 'true' : undefined}
                    className={announcement.id === focusId ? 'ring-2 ring-action' : undefined}
                  >
                    <div className="flex items-center gap-2">
                      <Megaphone aria-hidden className="size-6 shrink-0 text-purple" />
                      <Badge tone="purple">Announcement</Badge>
                    </div>
                    <AnnouncementText announcement={announcement} />
                  </Card>
                </Viewed>
              </li>
            ))}
          </ul>
        )}
      </PageState>
    </div>
  );
}

/**
 * C26, follow-up of the lead's Dec 16 review: an announcement here counts as opened by the same
 * rule as the dashboard card (half of it on screen for a second), not merely by being listed.
 */
function Viewed({
  slug,
  announcement,
  children,
}: {
  slug: string;
  announcement: MyAnnouncement;
  children: ReactNode;
}) {
  const ref = useCountsAsViewed(slug, announcement.id);
  return <div ref={ref}>{children}</div>;
}
