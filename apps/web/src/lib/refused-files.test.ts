import { describe, expect, it } from 'vitest';
import { refusedFiles } from './refused-files';

const MB = 1024 * 1024;

describe('refusedFiles', () => {
  it('names each refused file with its true reason and the limit of the screen', () => {
    expect(
      refusedFiles(
        [
          { file: { name: 'scan.pdf' }, reason: 'size' },
          { file: { name: 'notes.txt' }, reason: 'type' },
        ],
        { types: 'PDF, JPG or PNG', maxBytes: 25 * MB },
      ),
    ).toBe('Not uploaded: scan.pdf is larger than 25 MB. notes.txt is not a PDF, JPG or PNG file.');
  });

  it('says how many files are allowed for one too many', () => {
    const extra = [{ file: { name: 'c.pdf' }, reason: 'count' as const }];
    const rules = { types: 'PDF', maxBytes: MB };
    expect(refusedFiles(extra, rules)).toBe(
      'Not uploaded: c.pdf is more than the one file allowed.',
    );
    expect(refusedFiles(extra, { ...rules, maxFiles: 10 })).toBe(
      'Not uploaded: c.pdf is more than the 10 files allowed.',
    );
  });
});
