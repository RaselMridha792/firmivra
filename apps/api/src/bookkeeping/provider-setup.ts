import type { IntegrationNextStep, IntegrationReadiness } from '@firmivra/types';
import { readinessOf } from '../integrations/catalog.js';
import type { ProviderRegistry } from '../integrations/provider-registry.js';

/**
 * Bookkeeping Review 3 (I01): the setup in Firmivra of each provider these connections use, as
 * Integrations shows it. A provider outside the catalog has no entry.
 */
export function providerSetupOf(providers: ProviderRegistry, keys: Iterable<string>) {
  const out: Record<string, { readiness: IntegrationReadiness; nextStep: IntegrationNextStep }> =
    {};
  for (const key of new Set(keys)) {
    const p = providers.get(key);
    if (!p) continue;
    out[key] =
      p.readiness && p.nextStep
        ? { readiness: p.readiness, nextStep: p.nextStep }
        : readinessOf(p, !p.comingSoon);
  }
  return out;
}

/** The provider's name when it is in the catalog but not set up in Firmivra yet; else null. */
export function providerNotReady(providers: ProviderRegistry, key: string): string | null {
  const setup = providerSetupOf(providers, [key])[key];
  return setup && setup.readiness !== 'READY' ? (providers.get(key)?.name ?? key) : null;
}
