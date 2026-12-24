import {
  ApiRequestError,
  megabytes,
  STAFF_PHOTO_FIELD,
  STAFF_PHOTO_LIMITS,
  STAFF_PHOTO_NOT_AN_IMAGE,
} from '@firmivra/types';
import { errorMessage } from '../../../../../lib/errors';

/** What the photo control says under its buttons. */
export const PHOTO_RULE = `JPG, PNG or WebP, up to ${megabytes(STAFF_PHOTO_LIMITS.maxBytes)}. Shown as it is, without cropping.`;

/**
 * Staff Review 3 R05: why a chosen file cannot be the profile photo, said before anything is
 * sent; null when it can go up. The API checks the same again, by the file's real content.
 */
export function photoProblem(file: { type: string; size: number }): string | null {
  if (!(STAFF_PHOTO_LIMITS.types as readonly string[]).includes(file.type))
    return STAFF_PHOTO_NOT_AN_IMAGE;
  if (file.size === 0) return 'This file is empty. Choose another image.';
  if (file.size > STAFF_PHOTO_LIMITS.maxBytes)
    return `This photo is larger than ${megabytes(STAFF_PHOTO_LIMITS.maxBytes)}. Choose a smaller one.`;
  return null;
}

/** The photo was not saved, and the reason is not one the list below names. */
export const PHOTO_NOT_SAVED = 'This photo could not be saved. Choose the image again.';

/**
 * R05: what the photo field says when the API refuses the upload. A file that is not an image
 * inside (a text file renamed .png passes the check above) reads the same as a wrong type chosen
 * here. There is one field, so a refusal never points at "the highlighted fields".
 */
export function photoFailure(error: unknown): string {
  const notAnImage =
    error instanceof ApiRequestError &&
    error.code === 'VALIDATION_FAILED' &&
    (error.details ?? []).some((d) => d.path === STAFF_PHOTO_FIELD || d.path === 'contentType');
  return errorMessage(error, {
    VALIDATION_FAILED: notAnImage ? STAFF_PHOTO_NOT_AN_IMAGE : PHOTO_NOT_SAVED,
    UPLOAD_EXPIRED: PHOTO_NOT_SAVED,
  });
}
