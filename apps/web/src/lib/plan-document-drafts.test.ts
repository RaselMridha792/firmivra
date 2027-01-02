import { type PlanDoc } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  dropPlanDraft,
  dropPlanDrafts,
  keepPlanDraft,
  PLAN_DRAFT_PREFIX,
  readPlanDraft,
} from './plan-document-drafts';

const memory = (full = false) => {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (n: number) => [...map.keys()][n] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      map.set(k, v);
    },
    removeItem: (k: string) => void map.delete(k),
  };
};
const document: PlanDoc = {
  sections: [
    { id: '0199d000-0000-7000-8000-000000000001', title: 'Fake', newPage: false, blocks: [] },
  ],
};
const draft = { document, revision: 4, at: '2027-01-02T10:00:00.000Z' };

describe('BP-13: the copy of unsaved changes', () => {
  it('gives a person their own copy of a plan back, and nobody else’s', () => {
    const store = memory();
    expect(keepPlanDraft('me', 'plan', draft, store)).toBe(true);
    expect(readPlanDraft('me', 'plan', store)).toEqual(draft);
    expect(readPlanDraft('other', 'plan', store)).toBeNull();
    expect(readPlanDraft('me', 'plan-2', store)).toBeNull();
    dropPlanDraft('me', 'plan', store);
    expect(readPlanDraft('me', 'plan', store)).toBeNull();
  });

  it('gives nothing for a copy it cannot read, and says so when it cannot keep one', () => {
    const store = memory();
    for (const bad of ['{', '{"document":{"sections":1}}', JSON.stringify({ ...draft, at: 'x' })]) {
      store.map.set(`${PLAN_DRAFT_PREFIX}me.plan`, bad);
      expect(readPlanDraft('me', 'plan', store)).toBeNull();
    }
    expect(keepPlanDraft('me', 'plan', draft, memory(true))).toBe(false);
    expect(keepPlanDraft('me', 'plan', draft, null)).toBe(false);
  });

  it('is all removed on sign-out, and nothing else is', () => {
    const store = memory();
    keepPlanDraft('me', 'a', draft, store);
    keepPlanDraft('me', 'b', draft, store);
    store.map.set('other', '1');
    dropPlanDrafts(store);
    expect([...store.map.keys()]).toEqual(['other']);
  });
});
