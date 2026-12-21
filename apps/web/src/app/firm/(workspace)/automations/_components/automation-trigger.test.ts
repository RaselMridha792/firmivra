import { describe, expect, it } from 'vitest';
import type { AutomationCatalog } from '@firmivra/types';
import { needsConnection } from './automation-trigger.js';

const event = (module: string, code = '') =>
  ({ module, code }) as unknown as AutomationCatalog['events'][number];

describe('integration trigger connection notice', () => {
  it('warns only when no provider is connected', () => {
    expect(needsConnection(event('INTEGRATIONS', 'integration.sync_failed'), [])).toContain(
      'Connect it in Integrations',
    );
    expect(needsConnection(event('INTEGRATIONS', 'integration.sync_failed'), ['quickbooks'])).toBe(
      null,
    );
    expect(needsConnection(event('INTEGRATIONS', 'integration.connected'), [])).toBeNull();
    expect(needsConnection(event('CLIENTS'), [])).toBeNull();
  });
});
