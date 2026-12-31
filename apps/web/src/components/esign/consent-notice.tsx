'use client';

import Link from 'next/link';
import { api } from '../../lib/api';
import { useApiQuery } from '../../lib/query';

/**
 * FS-008: what to do when the firm has not published its consent text. Only someone who may
 * change Signing Settings gets the link.
 */
export function PublishConsent() {
  const settings = useApiQuery(['esign', 'settings'], () => api.esign.settings.get());
  if (!settings.data) return null;
  return settings.data.canEdit ? (
    <Link href="/firm-sign/settings" className="text-link underline" data-testid="publish-consent">
      Publish it in Signing Settings
    </Link>
  ) : (
    <span data-testid="ask-consent">Ask an Owner or Admin to publish it.</span>
  );
}

/** The same, on its own, while the firm has no consent text: nothing can be sent. */
export function ConsentNotice() {
  const settings = useApiQuery(['esign', 'settings'], () => api.esign.settings.get());
  if (!settings.data || settings.data.consent) return null;
  return (
    <p
      role="status"
      data-testid="consent-notice"
      className="flex flex-wrap gap-x-2 rounded-control bg-warning-soft p-3 text-sm text-heading"
    >
      <span>Nothing can be sent yet: your firm has not published its consent text.</span>
      <PublishConsent />
    </p>
  );
}
