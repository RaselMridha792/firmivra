import { describe, expect, it } from 'vitest';
import { draftKey, filledDraftKey, readDraft, untouched, writeDraft } from './message-draft';

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    size: () => m.size,
  };
};

describe('message drafts (R11)', () => {
  it('keeps one draft per conversation and one for a new message', () => {
    expect(draftKey('acme', 'u1', 't1')).not.toBe(draftKey('acme', 'u1', 't2'));
    expect(draftKey('acme', 'u1', null)).toBe('firmivra.portal.message-draft.acme.u1.new');
    expect(draftKey('acme', 'u1', 't1')).not.toBe(draftKey('other', 'u1', 't1'));
  });

  it('is only the login’s own: another login on the same tab has its own keys', () => {
    expect(draftKey('acme', 'u1', null)).not.toBe(draftKey('acme', 'u2', null));
  });

  it('keeps a message the screen filled in apart, and only once it was changed', () => {
    const home = { subject: 'Help with Home', body: 'I need help with Home.' };
    const taxes = { subject: 'Help with Tax Returns', body: 'I need help with Tax Returns.' };
    expect(filledDraftKey('acme', 'u1', home)).not.toBe(filledDraftKey('acme', 'u1', taxes));
    expect(filledDraftKey('acme', 'u1', home)).not.toBe(draftKey('acme', 'u1', null));
    expect(untouched({ ...home, files: [] }, home)).toBe(true);
    expect(untouched({ ...home, body: `${home.body} More.`, files: [] }, home)).toBe(false);
    expect(untouched({ ...home, files: [{ id: 'd1', fileName: 'a.pdf' }] }, home)).toBe(false);
  });

  it('gives back what was written, files included', () => {
    const store = memory();
    const key = draftKey('acme', 'u1', 't1');
    const draft = {
      subject: 'Hi',
      body: 'Half written',
      files: [{ id: 'd1', fileName: 'w2.pdf' }],
    };
    writeDraft(store, key, draft);
    expect(readDraft(store, key)).toEqual(draft);
  });

  it('removes a draft once sent or emptied', () => {
    const store = memory();
    const key = draftKey('acme', 'u1', 't1');
    writeDraft(store, key, { body: 'x', files: [] });
    writeDraft(store, key, null);
    expect(store.size()).toBe(0);
    writeDraft(store, key, { body: 'x', files: [] });
    writeDraft(store, key, { subject: ' ', body: '  ', files: [] });
    expect(store.size()).toBe(0);
  });

  it('ignores a broken or foreign value, and no storage at all', () => {
    const store = memory();
    store.setItem('k', '{not json');
    expect(readDraft(store, 'k')).toBeNull();
    store.setItem('k', JSON.stringify({ body: 5, files: [] }));
    expect(readDraft(store, 'k')).toBeNull();
    store.setItem(
      'k',
      JSON.stringify({ body: 'ok', files: [{ id: 1 }, { id: 'a', fileName: 'b' }] }),
    );
    expect(readDraft(store, 'k')).toEqual({ body: 'ok', files: [{ id: 'a', fileName: 'b' }] });
    expect(readDraft(null, 'k')).toBeNull();
    expect(() => writeDraft(null, 'k', { body: 'x', files: [] })).not.toThrow();
  });
});
