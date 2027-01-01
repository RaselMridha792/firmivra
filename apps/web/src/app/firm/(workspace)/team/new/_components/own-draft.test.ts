import { describe, expect, it } from 'vitest';
import { type OwnDraft, ownDraftAfter } from './own-draft';

// Create Staff step 1: Save as Draft puts ?draft=<id> in the address. The form that saved the
// draft must stay (its "Draft saved" note and what is typed next), and a later visit to a new
// person or another draft must still start fresh.
describe('ownDraftAfter', () => {
  const saved: OwnDraft = { id: 'draft-1', shown: false };

  it('has nothing to keep before a save', () => {
    expect(ownDraftAfter(null, undefined)).toBeNull();
    expect(ownDraftAfter(null, 'draft-1')).toBeNull();
  });

  it('keeps the form while the address catches up with the save', () => {
    expect(ownDraftAfter(saved, undefined)).toBe(saved);
  });

  it('keeps the form once the address shows its draft, and on every save after', () => {
    const shown = ownDraftAfter(saved, 'draft-1');
    expect(shown).toEqual({ id: 'draft-1', shown: true });
    expect(ownDraftAfter(shown as OwnDraft, 'draft-1')).toBe(shown);
  });

  it('starts fresh when the address then leaves the draft', () => {
    const shown: OwnDraft = { id: 'draft-1', shown: true };
    expect(ownDraftAfter(shown, undefined)).toBe('left');
    expect(ownDraftAfter(shown, 'draft-2')).toBe('left');
  });
});
