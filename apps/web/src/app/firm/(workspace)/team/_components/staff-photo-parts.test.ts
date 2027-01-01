import { ApiRequestError } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { PHOTO_NOT_SAVED, photoFailure, photoProblem, PHOTO_RULE } from './staff-photo-parts';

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

describe('photoFailure (Staff Review 3 R05, live check)', () => {
  const refusal = (path: string) =>
    new ApiRequestError(400, 'VALIDATION_FAILED', 'x', undefined, undefined, [
      { path, message: 'x' },
    ]);

  it('names a file that is not an image inside as a wrong type', () => {
    // A text file renamed .png: the API finds it on confirm, on the photo field.
    expect(photoFailure(refusal('photo'))).toBe('Choose a JPG, PNG or WebP image.');
    expect(photoFailure(refusal('contentType'))).toBe('Choose a JPG, PNG or WebP image.');
  });

  it('never points at highlighted fields: the photo is the only field', () => {
    for (const error of [
      refusal('uploadToken'),
      new ApiRequestError(400, 'VALIDATION_FAILED', 'x'),
      new ApiRequestError(410, 'UPLOAD_EXPIRED', 'x'),
    ]) {
      expect(photoFailure(error)).toBe(PHOTO_NOT_SAVED);
      expect(photoFailure(error)).not.toMatch(/highlighted/);
    }
  });

  it('keeps the shared words for everything else', () => {
    expect(photoFailure(new ApiRequestError(403, 'FORBIDDEN', 'x'))).toBe(
      "You don't have permission to do this.",
    );
    expect(photoFailure(new TypeError('offline'))).toMatch(/can't reach Firmivra/);
  });
});
