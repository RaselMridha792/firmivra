'use client';

import {
  ConnectIntegrationRequest,
  type IntegrationProvider,
  type IntegrationSettings,
} from '@firmivra/types';
import { useSyncExternalStore } from 'react';

export const steps = [
  { id: 'connect', label: 'Connect', description: 'Authorize and link your account', suffix: '' },
  {
    id: 'configure',
    label: 'Configure',
    description: 'Set sync preferences',
    suffix: '/configure',
  },
  {
    id: 'permissions',
    label: 'Permissions',
    description: 'Review and approve access',
    suffix: '/permissions',
  },
  { id: 'complete', label: 'Complete', description: 'Test and finish setup', suffix: '/complete' },
] as const;
export type WizardStep = (typeof steps)[number]['id'];
const event = 'integration-setup-draft';
const memory = new Map<string, string>();
function read(key: string) {
  try {
    return sessionStorage.getItem(key) ?? memory.get(key) ?? '';
  } catch {
    return memory.get(key) ?? '';
  }
}
function subscribe(listener: () => void) {
  window.addEventListener(event, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(event, listener);
    window.removeEventListener('storage', listener);
  };
}
/** Only non-secret preferences; scoped to firm, user and provider. Never credentials or tokens. */
export function useSetupDraft(key: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => '',
  );
  let draft: ConnectIntegrationRequest = {};
  try {
    const parsed = ConnectIntegrationRequest.safeParse(JSON.parse(raw));
    if (parsed.success)
      draft = {
        environment: parsed.data.environment,
        settings: parsed.data.settings,
        testAfterConnect: parsed.data.testAfterConnect,
      };
  } catch {
    /* A missing or stale draft uses the provider defaults. */
  }
  return [
    draft,
    (value: ConnectIntegrationRequest) => {
      const safe = JSON.stringify({
        environment: value.environment,
        settings: value.settings,
        testAfterConnect: value.testAfterConnect,
      });
      memory.set(key, safe);
      try {
        sessionStorage.setItem(key, safe);
      } catch {
        /* Memory still supports step navigation. */
      }
      window.dispatchEvent(new Event(event));
    },
  ] as const;
}
export function defaultSettings(provider: IntegrationProvider): IntegrationSettings {
  return {
    entities: provider.entities.filter((item) => item.defaultEnabled).map((item) => item.key),
    direction: provider.directions.includes('TWO_WAY') ? 'TWO_WAY' : provider.directions[0],
    // Flow-N7: payroll connections start manual; the firm turns on "Auto-sync Completed Payrolls".
    syncMode: provider.frequencies.length && provider.category !== 'PAYROLL_HR' ? 'AUTO' : 'MANUAL',
    syncEveryMinutes: provider.frequencies.includes(60) ? 60 : (provider.frequencies[0] ?? null),
    options: Object.fromEntries(
      provider.options
        .filter((option) => option.defaultValue !== null && !option.afterConnect)
        .map((option) => [option.key, option.defaultValue!]),
    ),
  };
}
export const directionLabels = {
  IMPORT: 'Import to Firmivra',
  EXPORT: 'Export to provider',
  TWO_WAY: 'Two-way sync',
};

/**
 * Integrations Review 3 (R03): only Save as Draft keeps setup choices. It stores a snapshot beside
 * the working draft (`<key>:saved`, with when); Cancel puts the working draft back to that
 * snapshot, or clears it when there is none, so reopening never brings back unsaved entries.
 */
const savedKey = (key: string) => `${key}:saved`;
function write(key: string, value: string | null) {
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    /* Memory still holds it for this tab. */
  }
}
export function saveSetupDraft(key: string): void {
  write(savedKey(key), JSON.stringify({ draft: read(key), at: new Date().toISOString() }));
  window.dispatchEvent(new Event(event));
}
export function cancelSetupDraft(key: string): void {
  let saved: string | null;
  try {
    saved = (JSON.parse(read(savedKey(key))) as { draft?: string }).draft ?? null;
  } catch {
    saved = null;
  }
  write(key, saved);
  window.dispatchEvent(new Event(event));
}
/** When the draft was saved with Save as Draft, or null when it never was. */
export function useSavedDraftAt(key: string): string | null {
  const raw = useSyncExternalStore(
    subscribe,
    () => read(savedKey(key)),
    () => '',
  );
  try {
    return (JSON.parse(raw) as { at?: string }).at ?? null;
  } catch {
    return null;
  }
}
