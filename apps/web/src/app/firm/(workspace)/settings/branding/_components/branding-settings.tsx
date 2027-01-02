'use client';

import { BrandingFields, brandingValues } from '../../../../setup/_components/branding-step';
import { SettingsForm, SettingsScreen } from '../../../../setup/_components/settings-form';
import {
  BrandActionsCard,
  BrandCardFrame,
  BrandColorsCard,
  FaviconCard,
  LivePreviewCard,
  LoginPageCard,
  ThemeColorsCard,
  ThemeOptionsCard,
} from '../../_components/brand-cards';
import { useBrandDraft } from '../../_components/brand-draft';

/**
 * Settings > Branding, the one page that changes how the firm looks (Review One PRF-B6 to B8): the
 * portal name, logos and side menu lines from setup, then the favicon, colours, theme and sign-in
 * page, with the live preview of the unsaved values.
 */
export function BrandingSettings() {
  return (
    <SettingsScreen title="Branding" intro="How your client portal looks to your clients.">
      {(firm) => {
        // The colours have their own card below, with the preview.
        const { primaryColor: _primary, accentColor: _accent, ...values } = brandingValues(firm);
        return (
          <div className="flex min-w-0 flex-col gap-4">
            <SettingsForm defaults={values}>
              {(form) => <BrandingFields form={form} firm={firm} colours={false} />}
            </SettingsForm>
            <BrandLook />
          </div>
        );
      }}
    </SettingsScreen>
  );
}

function BrandLook() {
  const state = useBrandDraft();
  const firm = state.settings.data;
  const branding = state.branding.data;
  if (!firm || !branding)
    return (
      <BrandCardFrame
        title="Brand Colors"
        loading={state.settings.isPending || state.branding.isPending}
      />
    );
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <FaviconCard firm={firm} branding={branding} />
        <BrandColorsCard state={state} />
        <ThemeColorsCard state={state} />
        <ThemeOptionsCard state={state} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <LoginPageCard state={state} firm={firm} branding={branding} />
        <LivePreviewCard state={state} firm={firm} branding={branding} />
        <BrandActionsCard state={state} firm={firm} branding={branding} />
      </div>
    </div>
  );
}
