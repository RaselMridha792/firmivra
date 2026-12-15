import { describe, expect, it } from 'vitest';
import { clearHandedFiles, handFiles, peekHandedFiles } from './dropped-files';

const file = (name: string) => new File(['x'], name, { type: 'application/pdf' });

describe('dropped files (R06 Quick Upload)', () => {
  it('hands the dropped files and the note to the Upload page until it clears them', () => {
    handFiles([file('a.pdf'), file('b.pdf')], 'c.exe: not allowed');
    expect(peekHandedFiles().files.map((f) => f.name)).toEqual(['a.pdf', 'b.pdf']);
    expect(peekHandedFiles().problem).toBe('c.exe: not allowed');
    clearHandedFiles();
    expect(peekHandedFiles()).toEqual({ files: [], problem: null });
  });

  it('a new drop replaces files never opened', () => {
    handFiles([file('old.pdf')]);
    handFiles([file('new.pdf')]);
    expect(peekHandedFiles().files.map((f) => f.name)).toEqual(['new.pdf']);
    expect(peekHandedFiles().problem).toBeNull();
    clearHandedFiles();
  });
});
