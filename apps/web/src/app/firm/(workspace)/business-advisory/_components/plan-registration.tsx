'use client';

import { type AdvisoryPlanProfile, US_STATES } from '@firmivra/types';
import { Checkbox, Input, Select } from '@firmivra/ui';
import { Plus, Stamp, X } from '@phosphor-icons/react';
import { useState } from 'react';
import { SectionHead, card, outlined } from './ba-shared';

// Business Advisory Review 3 BP-07: the business's registration, in step 1 (Business Profile).

type Status = NonNullable<NonNullable<AdvisoryPlanProfile['registration']>['status']>;
export const REGISTRATION_STATUS: Record<Status, string> = {
  REGISTERED: 'Registered',
  IN_PROGRESS: 'Registration in progress',
  NOT_REGISTERED: 'Not registered yet',
  NOT_APPLICABLE: 'Not needed',
  NOT_SURE: 'Not sure yet',
};

export interface RegistrationForm {
  status: Status | '';
  jurisdiction: string;
  steps: { title: string; done: boolean }[];
}
export const registrationForm = (profile: AdvisoryPlanProfile | undefined): RegistrationForm => ({
  status: profile?.registration?.status ?? '',
  jurisdiction: profile?.registration?.jurisdiction ?? '',
  steps: profile?.registration?.steps ?? [],
});
/** Something may be left to do, also when nobody is sure yet. */
const hasSteps = (s: RegistrationForm['status']) =>
  s === 'IN_PROGRESS' || s === 'NOT_REGISTERED' || s === 'NOT_SURE';
export const registrationBody = (f: RegistrationForm) => ({
  status: f.status || null,
  jurisdiction: f.jurisdiction.trim() || null,
  // A registered business, or one that needs none, has nothing left to do.
  steps: hasSteps(f.status) ? f.steps : [],
});

export function RegistrationCard({
  value: f,
  onChange,
  entityType,
}: {
  value: RegistrationForm;
  onChange: (next: RegistrationForm) => void;
  /** Chosen under Business Information; shown here, changed there. */
  entityType: string;
}) {
  const [step, setStep] = useState('');
  const open = hasSteps(f.status);
  const add = () => {
    const title = step.trim();
    if (!title || f.steps.length >= 20) return;
    onChange({ ...f, steps: [...f.steps, { title, done: false }] });
    setStep('');
  };
  return (
    <section
      id="registration"
      className={card}
      aria-label="Business registration"
      data-testid="step-registration"
    >
      <SectionHead
        icon={Stamp}
        title="Business Registration"
        subtitle="Where the business is registered, and what is still to do."
      />
      {/* The one field for it is under Business Information. */}
      <p className="mb-3 text-sm text-text" data-testid="registration-entity">
        Registered as: <strong className="text-heading">{entityType || 'not set yet'}</strong> (from
        Business Information)
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Registration status (optional)"
          value={f.status}
          onChange={(e) => onChange({ ...f, status: e.target.value as RegistrationForm['status'] })}
          options={[
            { value: '', label: 'Not set' },
            ...Object.entries(REGISTRATION_STATUS).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Input
          label="State or place of registration (optional)"
          maxLength={100}
          list="registration-places"
          value={f.jurisdiction}
          onChange={(e) => onChange({ ...f, jurisdiction: e.target.value })}
        />
        <datalist id="registration-places">
          {Object.values(US_STATES).map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </div>
      {open ? (
        <div className="mt-4" data-testid="registration-steps">
          <h3 className="text-sm font-semibold text-heading">Steps still to do</h3>
          <ul className="my-2 flex flex-col gap-1">
            {f.steps.map((s) => (
              <li key={s.title} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Checkbox
                    label={s.title}
                    checked={s.done}
                    onChange={(e) =>
                      onChange({
                        ...f,
                        steps: f.steps.map((x) => (x === s ? { ...x, done: e.target.checked } : x)),
                      })
                    }
                  />
                </div>
                <button
                  type="button"
                  className="inline-flex size-11 items-center justify-center rounded-control text-danger hover:bg-brand-50"
                  aria-label={`Remove ${s.title}`}
                  onClick={() => onChange({ ...f, steps: f.steps.filter((x) => x !== s) })}
                >
                  <X aria-hidden weight="bold" className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-56 flex-1">
              <Input
                label="Add a registration step"
                maxLength={200}
                value={step}
                onChange={(e) => setStep(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  add();
                }}
              />
            </div>
            <button
              type="button"
              className={outlined}
              disabled={!step.trim() || f.steps.some((x) => x.title === step.trim())}
              onClick={add}
            >
              <Plus aria-hidden weight="bold" className="size-4 text-action" /> Add Step
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
