import { Inject, Injectable, Optional } from '@nestjs/common';
import type { IntegrationProvider } from '@firmivra/types';
import { setProviderEventTypes } from '../automations/catalog.js';
import { PROVIDERS, readinessOf } from './catalog.js';
import { INTEGRATION_ADAPTERS, type ProviderAdapter } from './provider-adapter.js';

/**
 * The catalog joined with the adapters that are registered: a provider is connectable when its
 * entry is live (a built-in one that needs no outside account) or an adapter is registered for it.
 * Everything else is "coming soon".
 */
@Injectable()
export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();

  constructor(@Optional() @Inject(INTEGRATION_ADAPTERS) adapters: ProviderAdapter[] | null) {
    for (const a of adapters ?? []) this.adapters.set(a.provider, a);
    // Automations Review 3 R03: Automations offers "Provider event received" with exactly the
    // client events the registered adapters report, each with its provider, and not at all when
    // none does.
    setProviderEventTypes(
      [...this.adapters.values()].flatMap((a) =>
        (a.automationEvents ?? []).map((e) => ({ ...e, provider: a.provider })),
      ),
    );
  }

  /** Automations Review 3 R03: does this provider's adapter report this client event? */
  reportsEvent(provider: string, type: string): boolean {
    return !!this.adapters.get(provider)?.automationEvents?.some((e) => e.type === type);
  }

  adapter(provider: string): ProviderAdapter | undefined {
    return this.adapters.get(provider);
  }

  private resolved(p: IntegrationProvider): IntegrationProvider {
    // I-UA05: a registered adapter makes it Ready, whatever the catalog's table says.
    return this.adapters.has(p.provider) ? { ...p, comingSoon: false, ...readinessOf(p, true) } : p;
  }

  all(): IntegrationProvider[] {
    return PROVIDERS.map((p) => this.resolved(p));
  }

  get(key: string): IntegrationProvider | undefined {
    const p = PROVIDERS.find((x) => x.provider === key);
    return p ? this.resolved(p) : undefined;
  }
}
