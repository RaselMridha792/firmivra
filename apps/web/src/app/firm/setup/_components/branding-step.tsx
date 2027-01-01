'use client';

import type { FirmSettings } from '@firmivra/types';
import { Input } from '@firmivra/ui';
import { Palette } from 'lucide-react';
import { BrandPreview } from './brand-preview';
import { ColorField } from './fields';
import { LogoField, LogoReuploadNote } from './logo-field';
import type { StepProps } from './shared';
import { LockedName, type StepForm, StepFrame, useStepForm } from './step-form';

export const brandingValues = (firm: FirmSettings) => ({
  portalName: firm.portalName ?? '',
  primaryColor: firm.primaryColor ?? '',
  accentColor: firm.accentColor ?? '',
  sidebarSlogan: firm.sidebarSlogan ?? '',
  sidebarMotto: firm.sidebarMotto ?? '',
});

/** Step 1: portal name, logo and colours, with a live preview. Every firm starts with Firmivra's. */
export function BrandingStep({ firm, onBack, onNext }: StepProps & { firm: FirmSettings }) {
  const stepForm = useStepForm('branding', brandingValues(firm), onNext);
  return (
    <StepFrame title="Branding" icon={Palette} stepForm={stepForm} onBack={onBack}>
      <BrandingFields form={stepForm.form} firm={firm} />
    </StepFrame>
  );
}

/** Also Settings > Branding, which has the colours (and their preview) in cards of their own. */
export function BrandingFields({
  form,
  firm,
  colours = true,
}: {
  form: StepForm;
  firm: FirmSettings;
  colours?: boolean;
}) {
  const [portalName, primary, accent] = form.watch(['portalName', 'primaryColor', 'accentColor']);
  const defaultName = `${firm.name} Client Portal`;

  return (
    <>
      <LockedName firm={firm} />
      <Input
        label="Portal name"
        placeholder={defaultName}
        error={form.formState.errors.portalName?.message}
        {...form.register('portalName')}
      />
      {colours ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <ColorField form={form} name="primaryColor" label="Primary colour" />
          <ColorField form={form} name="accentColor" label="Accent colour" />
        </div>
      ) : null}
      <LogoReuploadNote firm={firm} />
      <LogoField firm={firm} variant="dark" label="Logo for dark backgrounds (sidebar)" />
      <LogoField
        firm={firm}
        variant="light"
        label="Logo for light backgrounds (footer, portal, emails)"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Sidebar slogan"
          maxLength={80}
          error={form.formState.errors.sidebarSlogan?.message}
          {...form.register('sidebarSlogan')}
        />
        <Input
          label="Sidebar motto (words split by |)"
          maxLength={80}
          error={form.formState.errors.sidebarMotto?.message}
          {...form.register('sidebarMotto')}
        />
      </div>
      {colours ? (
        <BrandPreview
          name={portalName || defaultName}
          logoUrl={firm.logoLightUrl}
          primary={primary}
          accent={accent}
          header={firm.portalHeader}
          welcome={firm.welcomeMessage}
          signUp={firm.clientSignUpEnabled}
        />
      ) : null}
    </>
  );
}
