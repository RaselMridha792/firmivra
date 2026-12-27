import { describe, expect, it } from 'vitest';
import { dropMessageDrafts, MESSAGE_DRAFT_PREFIX } from './message-drafts';

describe('dropMessageDrafts (Client Portal Review 3 R11)', () => {
  it('removes every kept message and nothing else', () => {
    const kept = new Map([
      [`${MESSAGE_DRAFT_PREFIX}acme.u1.new`, 'a'],
      ['another-key', 'b'],
      [`${MESSAGE_DRAFT_PREFIX}acme.u1.t1`, 'c'],
    ]);
    dropMessageDrafts({
      get length() {
        return kept.size;
      },
      key: (n) => [...kept.keys()][n] ?? null,
      removeItem: (key) => void kept.delete(key),
    });
    expect([...kept.keys()]).toEqual(['another-key']);
  });

  it('does nothing where there is no storage', () => {
    expect(() => dropMessageDrafts(null)).not.toThrow();
  });
});
