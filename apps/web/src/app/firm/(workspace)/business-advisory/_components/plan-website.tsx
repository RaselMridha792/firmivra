'use client';

import type { AdvisoryPlanStrategy } from '@firmivra/types';
import { Checkbox, Select, Textarea } from '@firmivra/ui';
import { Globe } from '@phosphor-icons/react';
import Link from 'next/link';
import { SectionHead, card } from './ba-shared';

// Business Advisory Review 3 BP-06: the Website & Branding tab of Goals & Strategy (step 3).

type Status = NonNullable<NonNullable<AdvisoryPlanStrategy['website']>['status']>;
export const WEBSITE_STATUS: Record<Status, string> = {
  NONE: 'No website yet',
  PLANNED: 'Planned',
  LIVE: 'Live',
  REDESIGN: 'Being redesigned',
};

export interface WebsiteForm {
  brandIdentity: string;
  status: Status | '';
  objectives: string;
  plannedWork: string;
  /** In the plan the client gets. */
  included: boolean;
  staffNotes: string;
}
export const websiteForm = (s: AdvisoryPlanStrategy): WebsiteForm => ({
  brandIdentity: s.website?.brandIdentity ?? '',
  status: s.website?.status ?? '',
  objectives: s.website?.objectives ?? '',
  plannedWork: s.website?.plannedWork ?? '',
  included: s.website?.included ?? true,
  staffNotes: s.website?.staffNotes ?? '',
});
export const websiteBody = (f: WebsiteForm) => ({
  brandIdentity: f.brandIdentity.trim() || null,
  status: f.status || null,
  objectives: f.objectives.trim() || null,
  plannedWork: f.plannedWork.trim() || null,
  included: f.included,
  staffNotes: f.staffNotes.trim() || null,
});

export function WebsiteTab({
  value: f,
  onChange,
  stepHref,
}: {
  value: WebsiteForm;
  onChange: (next: WebsiteForm) => void;
  /** The plan's Action Plan step: its tasks, resources and documents. */
  stepHref: string;
}) {
  return (
    <section
      id="website"
      className={card}
      aria-label="Website and branding"
      data-testid="step-website"
    >
      <SectionHead
        icon={Globe}
        title="Website & Branding"
        subtitle="Optional. Choose whether it is part of the plan the client reads."
      />
      <div className="mb-4">
        <Checkbox
          label="Include in the client's plan"
          checked={f.included}
          onChange={(e) => onChange({ ...f, included: e.target.checked })}
        />
        {f.included ? null : (
          <p className="pl-8 text-sm text-muted">
            Kept for your team: not in the portal, the PDF or what you send for approval.
          </p>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Textarea
          label="Brand identity"
          hint="The name, tagline, colors and tone the business uses or wants."
          rows={5}
          maxLength={2000}
          value={f.brandIdentity}
          onChange={(e) => onChange({ ...f, brandIdentity: e.target.value })}
        />
        <div className="flex flex-col gap-4">
          <Select
            label="Website status"
            value={f.status}
            onChange={(e) => onChange({ ...f, status: e.target.value as WebsiteForm['status'] })}
            options={[
              { value: '', label: 'Not set' },
              ...Object.entries(WEBSITE_STATUS).map(([value, label]) => ({ value, label })),
            ]}
          />
          <Textarea
            label="Website objectives"
            hint="What the website should do for the business."
            rows={3}
            maxLength={2000}
            value={f.objectives}
            onChange={(e) => onChange({ ...f, objectives: e.target.value })}
          />
        </div>
        <div className="lg:col-span-2">
          <Textarea
            label="Planned work"
            hint="What will be done, by whom and by when."
            rows={4}
            maxLength={2000}
            value={f.plannedWork}
            onChange={(e) => onChange({ ...f, plannedWork: e.target.value })}
          />
        </div>
        <div className="lg:col-span-2">
          <Textarea
            label="Staff notes (the client never sees these)"
            rows={3}
            maxLength={2000}
            value={f.staffNotes}
            onChange={(e) => onChange({ ...f, staffNotes: e.target.value })}
          />
        </div>
        <p className="text-sm text-text lg:col-span-2">
          Add action items, resources and documents for this work in{' '}
          <Link href={stepHref} className="font-semibold text-link hover:underline">
            Action Plan, step 4
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
