import { describe, expect, it } from 'vitest';
import type { AutomationCatalog } from '@firmivra/types';
import { needsConnection } from './automation-trigger.js';

const event = (module: string) => ({ module }) as unknown as AutomationCatalog['events'][number];

describe('integration trigger connection notice', () => {
  it('warns only when no provider is connected', () => {
    expect(needsConnection(event('INTEGRATIONS'), [])).toContain('Connect it in Integrations');
    expect(needsConnection(event('INTEGRATIONS'), ['QUICKBOOKS'])).toBeNull();
    expect(needsConnection(event('CLIENTS'), [])).toBeNull();
  });
});
