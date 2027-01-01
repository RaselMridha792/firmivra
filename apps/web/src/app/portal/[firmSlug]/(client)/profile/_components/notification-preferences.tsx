'use client';

import {
  NOTIFICATION_CATEGORY_LABELS,
  type NotificationPreference,
  type UpdateNotificationPreferencesRequest,
} from '@firmivra/types';
import { Card, Checkbox } from '@firmivra/ui';
import { Bell, ChevronRight, Settings } from 'lucide-react';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { usePortal } from '../../../layout';

/**
 * Notification Preferences: email and (when the client has a phone) SMS per category. Email is
 * always on for notices about the client's own account or services (Client Portal guide 9.2).
 * Announcements (CP-3d) follow the firm's policy for each channel: the client's choice, always
 * sent, or never sent; a box the firm sets is disabled and says so. A Text box is the client's
 * opt-in to texts, so the card says what they agree to; after a STOP reply texts are stopped until
 * the firm turns them back on. The SMS switch only stores the choice until SMS sending is on.
 * Account notices are always sent.
 */
export function NotificationPreferencesCard({
  slug,
  textNumber = null,
}: {
  slug: string;
  /** R15: the masked number the primary login's texts go to; null names "your profile". */
  textNumber?: string | null;
}) {
  const { business } = usePortal();
  const prefs = useApiQuery(['my-notification-preferences', slug], () =>
    api.myNotifications(slug).preferences(),
  );
  const update = useApiMutation(
    (body: UpdateNotificationPreferencesRequest) =>
      api.myNotifications(slug).updatePreferences(body),
    { invalidate: ['my-notification-preferences', slug] },
  );
  // Locked rows and boxes are disabled, so a change never names a locked category or channel.
  const set = (item: NotificationPreference, channel: 'email' | 'sms', on: boolean) =>
    update.mutate({
      items: [{ category: item.category, [channel]: on }],
    } as UpdateNotificationPreferencesRequest);
  return (
    <Card className="grid min-w-0 content-start gap-3">
      <div className="flex items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-folder-surface text-firm-text">
          <Settings aria-hidden className="size-7" />
        </span>
        <div>
          <h2 className="font-display text-xl font-bold text-heading">Profile Settings</h2>
          <p className="text-sm text-muted">Update your preferences and communication settings.</p>
        </div>
      </div>
      <details className="group grid gap-3">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-control border border-border bg-surface p-3 focus-visible:outline-2 focus-visible:outline-focus">
          <Bell aria-hidden className="size-6 shrink-0 text-firm-text" />
          <span className="flex-1">
            <span className="block font-display font-bold text-heading">
              Notification Preferences
            </span>
            <span className="block text-sm text-muted">Choose how you want to be notified.</span>
          </span>
          <ChevronRight
            aria-hidden
            className="size-5 shrink-0 text-firm-text transition-transform group-open:rotate-90"
          />
        </summary>
        <PageState query={prefs} isEmpty={(p) => p.items.length === 0}>
          {(p) => (
            <>
              <ul className="grid gap-2">
                {p.items.map((item) => (
                  <PreferenceRow
                    key={item.category}
                    item={item}
                    hasSms={p.channels.includes('SMS')}
                    pending={update.isPending}
                    firmName={business.name}
                    onChange={set}
                  />
                ))}
              </ul>
              <p className="text-xs text-muted">
                Email is always on for notices about your own account and services.
              </p>
              {p.channels.includes('SMS') ? (
                <p data-testid="sms-consent" className="text-xs text-muted">
                  By checking Text, you agree to receive notification texts from {business.name} at{' '}
                  {textNumber ?? 'the phone number on your profile'}. Message and data rates may
                  apply. Reply STOP to stop.
                </p>
              ) : null}
              {p.smsStopped ? (
                <p data-testid="sms-stopped" className="text-xs text-muted">
                  You stopped text messages from {business.name}. To get texts again, ask them to
                  turn texts back on.
                </p>
              ) : null}
            </>
          )}
        </PageState>
        {update.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(update.error)}
          </p>
        ) : null}
      </details>
    </Card>
  );
}

function PreferenceRow({
  item,
  hasSms,
  pending,
  firmName,
  onChange,
}: {
  item: NotificationPreference;
  hasSms: boolean;
  pending: boolean;
  firmName: string;
  onChange: (item: NotificationPreference, channel: 'email' | 'sms', on: boolean) => void;
}) {
  const label = NOTIFICATION_CATEGORY_LABELS[item.category];
  // CP-3d: the firm's policy may set a channel of its announcements.
  const firmSets =
    item.category === 'ANNOUNCEMENTS' && (item.emailLocked || (hasSms && item.smsLocked));
  return (
    <li className="flex flex-wrap items-center gap-4 border-b border-border pb-2">
      <span className="flex-1 text-sm font-medium text-heading">
        {label}
        {item.locked && <span className="block text-xs font-normal text-muted">Always sent</span>}
        {firmSets ? (
          <span className="block text-xs font-normal text-muted">
            {firmName} sets the{' '}
            {item.emailLocked && hasSms && item.smsLocked
              ? 'email and text'
              : item.emailLocked
                ? 'email'
                : 'text'}{' '}
            choice for announcements.
          </span>
        ) : null}
      </span>
      <Checkbox
        className="[&>input]:accent-firm-primary"
        label="Email"
        aria-label={`${label} by email`}
        checked={item.email}
        disabled={item.locked || item.emailLocked || pending}
        onChange={(e) => onChange(item, 'email', e.target.checked)}
      />
      {hasSms && (
        <Checkbox
          className="[&>input]:accent-firm-primary"
          label="Text"
          aria-label={`${label} by text`}
          checked={item.sms}
          disabled={item.locked || item.smsLocked || pending}
          onChange={(e) => onChange(item, 'sms', e.target.checked)}
        />
      )}
    </li>
  );
}
