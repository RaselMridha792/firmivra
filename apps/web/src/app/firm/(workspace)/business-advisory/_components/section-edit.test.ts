import { describe, expect, it } from 'vitest';
import { editedFrom, theirText } from './section-edit';

describe('a section two people write (BP-03)', () => {
  it('knows the saved words an edit started from, until it is saved itself', () => {
    expect(editedFrom(undefined, 'Saved')).toBe('Saved');
    expect(editedFrom({ text: 'Mine', from: 'Saved' }, 'Theirs')).toBe('Saved');
    expect(editedFrom({ text: 'Mine', from: 'Saved' }, 'Mine')).toBe('Mine');
  });

  it('shows what someone else saved meanwhile, and nothing when no one did', () => {
    const mine = { text: 'Mine', from: 'Saved' };
    expect(theirText(mine, 'Theirs')).toBe('Theirs');
    expect(theirText(mine, null)).toBeNull();
    expect(theirText(mine, 'Saved')).toBeUndefined();
    expect(theirText(mine, 'Mine ')).toBeUndefined();
    expect(theirText(undefined, 'Theirs')).toBeUndefined();
    expect(theirText({ text: 'New', from: null }, '')).toBeUndefined();
  });
});
