'use client';

import { useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { HtmlFrame } from '../../templates/_components/html-preview';
import { announcementHtml, type AnnouncementView } from './announcement-view';

/** The Portal / Email switch over an announcement's preview. */
export function AnnouncementViewSwitch({
  view,
  onChange,
}: {
  view: AnnouncementView;
  onChange: (v: AnnouncementView) => void;
}) {
  return (
    <div
      className="flex overflow-hidden rounded-control border border-border"
      role="group"
      aria-label="Preview as"
      data-testid="announcement-view"
    >
      {(['portal', 'email'] as const).map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={view === k}
          onClick={() => onChange(k)}
          className={`min-h-9 px-3 text-xs font-medium ${view === k ? 'bg-action text-on-action' : 'text-heading hover:bg-canvas'}`}
        >
          {k === 'portal' ? 'Portal' : 'Email'}
        </button>
      ))}
    </div>
  );
}

/** Review & Send: the portal and email previews of an announcement, one after the other. */
export function AnnouncementPreviews({ body }: { body: string }) {
  const { firm } = useFirm();
  const [view, setView] = useState<AnnouncementView>('portal');
  return (
    <div className="flex flex-col gap-2" data-testid="announcement-previews">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted">
          {view === 'portal'
            ? 'As clients with a portal login see it.'
            : 'As clients without a portal login get it by email.'}
        </p>
        <AnnouncementViewSwitch view={view} onChange={setView} />
      </div>
      <HtmlFrame
        html={announcementHtml(view, body, firm.name)}
        title={view === 'portal' ? 'Portal preview' : 'Email preview'}
        className="h-48"
        testId={view === 'portal' ? 'review-preview' : 'review-preview-email'}
      />
    </div>
  );
}
