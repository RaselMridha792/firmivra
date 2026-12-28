import { describe, expect, it } from 'vitest';
import { startingNote } from './starting-note';

const none = { templateMemo: null, defaultMemo: null, saved: undefined };

describe('startingNote', () => {
  it("is the firm's Default memo, or empty when it has none", () => {
    expect(startingNote({ ...none, defaultMemo: 'Thank you (fake)' })).toBe('Thank you (fake)');
    expect(startingNote(none)).toBe('');
  });

  it("gives way to the template's own memo, so the two never both print", () => {
    const both = { ...none, templateMemo: 'Template memo', defaultMemo: 'Thank you (fake)' };
    expect(startingNote(both)).toBe('');
    expect(startingNote({ ...both, templateMemo: '  ' })).toBe('Thank you (fake)');
  });

  it('is not known until the settings load, then what the first save answered', () => {
    expect(startingNote({ ...none, defaultMemo: undefined })).toBeUndefined();
    expect(startingNote({ ...none, defaultMemo: undefined, saved: 'Kept (fake)' })).toBe(
      'Kept (fake)',
    );
  });
});
