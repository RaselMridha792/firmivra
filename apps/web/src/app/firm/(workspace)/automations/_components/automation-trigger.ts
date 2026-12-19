import type { AutomationCatalog } from '@firmivra/types';

type CatalogEvent = AutomationCatalog['events'][number];

/** An integration trigger is blocked only when the firm has no connected provider. */
export const needsConnection = (
  event: CatalogEvent,
  connectedProviders: readonly string[] = [],
): string | null =>
  event.module === 'INTEGRATIONS' &&
  event.code !== 'integration.connected' &&
  connectedProviders.length === 0
    ? 'Needs a connected app. Connect it in Integrations first, or this trigger never starts.'
    : null;
