'use client';

import { Card, Checkbox } from '@firmivra/ui';
import { Megaphone } from 'lucide-react';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { usePortal } from '../../../layout';

/**
 * R3-R05: the client's own choice to get the firm's announcements (news and updates), apart from
 * the notices about their account and services, which always reach them. Off stops
 * announcements in the portal and by email; an email's unsubscribe link turns it off too.
 */
export function AnnouncementPreferencesCard({ slug }: { slug: string }) {
  const { business } = usePortal();
  const key = ['my-announcement-preferences', slug];
  const prefs = useApiQuery(key, () => api.myAnnouncementPreferences(slug).get());
  const update = useApiMutation(
    (announcements: boolean) => api.myAnnouncementPreferences(slug).update({ announcements }),
    { invalidate: key },
  );
  return (
    <Card className="grid min-w-0 content-start gap-3" data-testid="announcement-preferences">
      <div className="flex items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-folder-surface text-firm-text">
          <Megaphone aria-hidden className="size-7" />
        </span>
        <div>
          <h2 className="font-display text-xl font-bold text-heading">Announcements</h2>
          <p className="text-sm text-muted">News and updates from {business.name}.</p>
        </div>
      </div>
      <PageState query={prefs} isEmpty={() => false}>
        {(p) => (
          <div className="grid gap-2">
            <Checkbox
              className="[&>input]:accent-firm-primary"
              label="Send me announcements"
              checked={p.announcements}
              disabled={update.isPending}
              onChange={(e) => update.mutate(e.target.checked)}
            />
            <p className="text-sm text-muted" data-testid="announcement-preferences-note">
              {p.announcements
                ? 'You see them in your portal, or get them by email if you stop using the portal.'
                : 'You will not get announcements in your portal or by email.'}{' '}
              Notices about your account and services always reach you.
            </p>
            {update.error ? (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(update.error)}
              </p>
            ) : null}
          </div>
        )}
      </PageState>
    </Card>
  );
}
