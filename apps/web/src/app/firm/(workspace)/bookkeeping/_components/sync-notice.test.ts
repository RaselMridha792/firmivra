import { describe, expect, it } from 'vitest';
import { syncAllNotice } from './sync-notice';

describe('syncAllNotice', () => {
  it('says nothing was synced when no provider is set up', () => {
    expect(syncAllNotice(0)).toMatch(/^Nothing was synced: .*Integrations shows who acts next\.$/);
  });
  it('counts the clients it queued', () => {
    expect(syncAllNotice(1)).toBe('Sync requested for 1 connected client.');
    expect(syncAllNotice(3)).toBe('Sync requested for 3 connected clients.');
  });
});
