import { z } from 'zod';

// Staff Review 3 R05 (owner decision, Dec 23): a staff member's profile photo. JPG, PNG or WebP,
// at most 5 MB, no crop. Every staff member adds, replaces or removes their own from My Profile
// (/business/me/photo); someone with Staff Management EDIT does it for another member from Edit
// Staff (/business/staff/{id}/photo). Both change the same record, and every staff contract's
// `avatarUrl` is a short-lived link to it (null: the initials show).

/** The staff photo: JPG, PNG or WebP, at most 5 MB. */
export const STAFF_PHOTO_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  types: ['image/jpeg', 'image/png', 'image/webp'],
} as const;

/**
 * A chosen file that is not a JPG, PNG or WebP image, whatever its name says. The screen says it
 * before sending by the file's type; the API says it on confirm by the file's content, as a
 * VALIDATION_FAILED detail on `STAFF_PHOTO_FIELD`, so it shows under the photo field.
 */
export const STAFF_PHOTO_FIELD = 'photo';
export const STAFF_PHOTO_NOT_AN_IMAGE = 'Choose a JPG, PNG or WebP image.';

/** Step 1 of three (a PUT ticket, the PUT, then confirm), as the location photo. */
export const CreateStaffPhotoUploadRequest = z.strictObject({
  fileName: z.string().trim().min(1).max(200),
  contentType: z.enum(STAFF_PHOTO_LIMITS.types, 'Upload a JPG, PNG or WebP image'),
  sizeBytes: z
    .number()
    .int()
    .min(1, 'The file is empty')
    .max(STAFF_PHOTO_LIMITS.maxBytes, 'The photo is larger than 5 MB'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Not a SHA-256'),
});
export type CreateStaffPhotoUploadRequest = z.input<typeof CreateStaffPhotoUploadRequest>;

export const ConfirmStaffPhotoUploadRequest = z.strictObject({
  uploadToken: z.string().min(1).max(8192),
});
export type ConfirmStaffPhotoUploadRequest = z.input<typeof ConfirmStaffPhotoUploadRequest>;

/** The member's photo after a confirm or a remove: a short-lived link, or null (initials). */
export const StaffPhoto = z.object({ avatarUrl: z.string().nullable() });
export type StaffPhoto = z.infer<typeof StaffPhoto>;
