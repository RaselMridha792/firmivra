import {
  ApiRequestError,
  ConfirmStaffPhotoUploadRequest,
  CreateStaffPhotoUploadRequest,
  parseInput,
  type StaffMyProfile,
  type StaffMyProfileClient,
  UpdateStaffMyProfileRequest,
} from '@firmivra/types';
import { MOCK_PHOTO_URL, mockPhotoToken, refuseMockPhoto } from './staff-management';

/**
 * An in-memory `api.staffProfile` (Dashboard Review 2, R2 NEW2): the signed-in member's own name,
 * email and job title. Only the Owner edits them; any other role gets 403, as the API answers.
 */
export function createStaffProfileMock({
  role = 'OWNER',
}: { role?: string } = {}): StaffMyProfileClient {
  const owner = role === 'OWNER';
  const s: StaffMyProfile = {
    firstName: 'Mock',
    lastName: 'Owner',
    email: 'owner@lvp.test',
    jobTitle: 'Managing Partner (fake)',
    canEdit: owner,
    avatarUrl: null,
    // The mock Owner is the staff mock's first member (their own staff record).
    id: '0199c0a0-0a00-7000-8000-000000000001',
    employment: {
      departments: ['Tax (fake)'],
      employmentType: 'FULL_TIME',
      workStartDate: '2024-03-15',
      office: 'Atlanta Office (fake)',
      supervisor: null,
      workSchedule: 'Full-Time',
      timeZone: 'America/New_York',
      primaryTeam: 'Individual Tax (fake)',
      backupTeam: null,
      maxWorkload: 50,
      workloadLimitEnabled: true,
      acceptsNewClients: true,
    },
  };
  const pause = () => new Promise((r) => setTimeout(r, 150));
  return {
    get: async () => {
      await pause();
      return { ...s };
    },
    update: async (body) => {
      await pause();
      if (!owner)
        throw new ApiRequestError(403, 'FORBIDDEN', "Your firm's Owner changes these details.");
      const next = parseInput(UpdateStaffMyProfileRequest, body);
      Object.assign(s, {
        firstName: next.firstName,
        lastName: next.lastName,
        ...(next.jobTitle !== undefined ? { jobTitle: next.jobTitle } : {}),
      });
      return { ...s };
    },
    // Staff Review 3 R05: every member changes their own photo.
    createPhotoUpload: async (body) => {
      await pause();
      const input = parseInput(CreateStaffPhotoUploadRequest, body);
      return {
        uploadToken: mockPhotoToken('mock-my-photo', input.fileName),
        method: 'PUT',
        url: 'mock:staff-photo/me',
        headers: { 'content-type': input.contentType },
        expiresAt: new Date(Date.now() + 4 * 60_000).toISOString(),
      };
    },
    confirmPhotoUpload: async (body) => {
      await pause();
      refuseMockPhoto(parseInput(ConfirmStaffPhotoUploadRequest, body).uploadToken);
      s.avatarUrl = MOCK_PHOTO_URL;
      return { avatarUrl: s.avatarUrl };
    },
    removePhoto: async () => {
      await pause();
      s.avatarUrl = null;
      return { avatarUrl: null };
    },
  };
}
