import { describe, expect, it } from 'vitest';
import { photoProblem, PHOTO_RULE } from './staff-photo-parts';

describe('photoProblem (Staff Review 3 R05)', () => {
  it('takes a JPG, PNG or WebP of up to 5 MB', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp'])
      expect(photoProblem({ type, size: 5 * 1024 * 1024 })).toBeNull();
  });

  it('refuses another type, an empty file and a file over 5 MB', () => {
    expect(photoProblem({ type: 'image/gif', size: 10 })).toBe('Choose a JPG, PNG or WebP image.');
    expect(photoProblem({ type: 'application/pdf', size: 10 })).toMatch(/JPG, PNG or WebP/);
    expect(photoProblem({ type: 'image/png', size: 0 })).toMatch(/empty/);
    expect(photoProblem({ type: 'image/png', size: 5 * 1024 * 1024 + 1 })).toMatch(
      /larger than 5 MB/,
    );
  });

  it('states the rule in one line', () => {
    expect(PHOTO_RULE).toBe('JPG, PNG or WebP, up to 5 MB. Shown as it is, without cropping.');
  });
});
