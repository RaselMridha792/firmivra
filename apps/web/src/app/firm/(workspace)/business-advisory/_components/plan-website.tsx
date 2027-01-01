'use client';

import type { AdvisoryPlanStrategy } from '@firmivra/types';
import { Select, Textarea } from '@firmivra/ui';
import { Globe } from '@phosphor-icons/react';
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
}
export const websiteForm = (s: AdvisoryPlanStrategy): WebsiteForm => ({
  brandIdentity: s.website?.brandIdentity ?? '',
  status: s.website?.status ?? '',
  objectives: s.website?.objectives ?? '',
  plannedWork: s.website?.plannedWork ?? '',
});
export const websiteBody = (f: WebsiteForm) => ({
  brandIdentity: f.brandIdentity.trim() || null,
  status: f.status || null,
  objectives: f.objectives.trim() || null,
  plannedWork: f.plannedWork.trim() || null,
});

export function WebsiteTab({
  value: f,
  onChange,
}: {
  value: WebsiteForm;
  onChange: (next: WebsiteForm) => void;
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
        subtitle="Optional. What you write here is part of the plan the client reads."
      />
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
      </div>
    </section>
  );
}
