import { describe, expect, it } from 'vitest';
import type { AutomationCatalog } from '@firmivra/types';
import { listedIn, needsConnection } from './automation-trigger.js';

const event = (module: string, code = '', alsoIn: string[] = []) =>
  ({ module, code, alsoIn }) as unknown as AutomationCatalog['events'][number];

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

describe('Automations Review 3 R03: the categories a trigger is listed in (#81, Dec 26)', () => {
  it('lists a custom trigger under its own category and under Custom, any other only under its own', () => {
    const custom = event('CLIENTS', 'client.custom_event', ['CUSTOM']);
    expect(listedIn(custom, 'CLIENTS')).toBe(true);
    expect(listedIn(custom, 'CUSTOM')).toBe(true);
    expect(listedIn(custom, 'LEADS')).toBe(false);
    expect(listedIn(event('CLIENTS', 'client.created'), 'CUSTOM')).toBe(false);
  });
});
