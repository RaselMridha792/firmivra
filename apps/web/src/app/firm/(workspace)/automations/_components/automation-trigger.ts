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

/**
 * Automations Review 3 R03 (#81, Dec 26): whether a trigger category lists this event: its own
 * module, or another it is offered under too (the firm's custom triggers under Custom).
 */
export const listedIn = (event: CatalogEvent, module: string): boolean =>
  event.module === module || event.alsoIn.includes(module as CatalogEvent['module']);
