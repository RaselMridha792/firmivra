import { z } from 'zod';
import { type ApiRequest, parseInput } from '../client.js';
import { clearable, text } from '../clients/text.js';
import { CalendarDate } from '../clients/schemas.js';
import { UploadPutTicket } from '../documents/schemas.js';
import { StaffEmploymentType } from '../schemas.js';
import {
  ConfirmStaffPhotoUploadRequest,
  CreateStaffPhotoUploadRequest,
  StaffPhoto,
} from './photo.js';

// Dashboard Review 2 (R2 NEW2): My Profile's Edit Profile. The firm's Owner edits their own name
// and job title; every other role reads them (an Admin is not an Owner). The sign-in email and the
// role are never changed here (security controls stay where they are), and notification
// preferences and password stay in My Settings and the Security card. An employee's details are
// the Owner's to change, in Staff Management's Edit Staff.

const MY_PROFILE = '/business/me/profile';
const MY_PHOTO = '/business/me/photo';
const Name = text(60);

/**
 * Staff Review 3 R03: the member's own employment and workload at this firm, to read. Names, not
 * ids: nothing here is changed from My Profile (an Owner or Admin changes it in Edit Staff). Pay
 * and staff documents are never part of it.
 */
export const StaffMyEmployment = z.object({
  departments: z.array(z.string()),
  employmentType: StaffEmploymentType.nullable(),
  workStartDate: CalendarDate.nullable(),
  office: z.string().nullable(),
  supervisor: z.string().nullable(),
  workSchedule: z.string().nullable(),
  /** IANA name. */
  timeZone: z.string().nullable(),
  primaryTeam: z.string().nullable(),
  backupTeam: z.string().nullable(),
  /** The most active clients they should carry; null means no limit. */
  maxWorkload: z.number().int().nullable(),
  /** R06: off means no warning, whatever the maximum. */
  workloadLimitEnabled: z.boolean(),
  acceptsNewClients: z.boolean(),
});
export type StaffMyEmployment = z.infer<typeof StaffMyEmployment>;

/** GET /business/me/profile: the signed-in member's own details at this firm. */
export const StaffMyProfile = z.object({
  /** Their own staff record at this firm (the membership); null without one. */
  id: z.uuid().nullable(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  jobTitle: z.string().nullable(),
  /** R05: a short-lived link to their photo, or null (the initials show). */
  avatarUrl: z.string().nullable(),
  /** Only the firm's Owner edits their own profile (R2 NEW2). */
  canEdit: z.boolean(),
  employment: StaffMyEmployment,
});
export type StaffMyProfile = z.infer<typeof StaffMyProfile>;

/**
 * PATCH /business/me/profile: the Owner's own first and last name and job title (403 FORBIDDEN for
 * any other role). Audited as `profile.updated` with the field names only.
 */
export const UpdateStaffMyProfileRequest = z.strictObject({
  firstName: Name,
  lastName: Name,
  /** '' or null clears it. */
  jobTitle: clearable(text(100)),
});
export type UpdateStaffMyProfileRequest = z.input<typeof UpdateStaffMyProfileRequest>;

/** `api.staffProfile`: the signed-in member's own profile in the selected firm. */
export function createStaffMyProfileClient(request: ApiRequest) {
  return {
    get: async (): Promise<StaffMyProfile> => request(StaffMyProfile, MY_PROFILE),
    update: async (body: UpdateStaffMyProfileRequest): Promise<StaffMyProfile> =>
      request(StaffMyProfile, MY_PROFILE, {
        method: 'PATCH',
        body: parseInput(UpdateStaffMyProfileRequest, body),
      }),
    /** R05: their own photo, in three steps: a PUT ticket, the PUT, then confirm. */
    createPhotoUpload: async (body: CreateStaffPhotoUploadRequest): Promise<UploadPutTicket> =>
      request(UploadPutTicket, `${MY_PHOTO}/uploads`, {
        method: 'POST',
        body: parseInput(CreateStaffPhotoUploadRequest, body),
      }),
    confirmPhotoUpload: async (body: ConfirmStaffPhotoUploadRequest): Promise<StaffPhoto> =>
      request(StaffPhoto, `${MY_PHOTO}/uploads/confirm`, {
        method: 'POST',
        body: parseInput(ConfirmStaffPhotoUploadRequest, body),
      }),
    /** Back to the initials. Repeating is harmless. */
    removePhoto: async (): Promise<StaffPhoto> =>
      request(StaffPhoto, MY_PHOTO, { method: 'DELETE' }),
  };
}
export type StaffMyProfileClient = ReturnType<typeof createStaffMyProfileClient>;
