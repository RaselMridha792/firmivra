import { megabytes, STAFF_PHOTO_LIMITS } from '@firmivra/types';

/** What the photo control says under its buttons. */
export const PHOTO_RULE = `JPG, PNG or WebP, up to ${megabytes(STAFF_PHOTO_LIMITS.maxBytes)}. Shown as it is, without cropping.`;

/**
 * Staff Review 3 R05: why a chosen file cannot be the profile photo, said before anything is
 * sent; null when it can go up. The API checks the same again, by the file's real content.
 */
export function photoProblem(file: { type: string; size: number }): string | null {
  if (!(STAFF_PHOTO_LIMITS.types as readonly string[]).includes(file.type))
    return 'Choose a JPG, PNG or WebP image.';
  if (file.size === 0) return 'This file is empty. Choose another image.';
  if (file.size > STAFF_PHOTO_LIMITS.maxBytes)
    return `This photo is larger than ${megabytes(STAFF_PHOTO_LIMITS.maxBytes)}. Choose a smaller one.`;
  return null;
}
