import {
  ConfirmStaffDocumentUploadRequest,
  ConfirmStaffPhotoUploadRequest,
  CreateStaffPhotoUploadRequest,
  CreateStaffDocumentUploadRequest,
  CreateStaffDraftUploadRequest,
  CreateStaffRequest,
  LockStaffRequest,
  SaveStaffDraftRequest,
  SaveStaffJobTitleRequest,
  ApplyStaffSecurityDefaultsRequest,
  SaveStaffSecurityDefaultsRequest,
  SaveStaffWorkScheduleRequest,
  SendStaffInvitationRequest,
  SetStaffNoteRequest,
  SetStaffOverridesRequest,
  SetStaffPermissionsRequest,
  StaffAccessInput,
  StaffCompensationInput,
  StaffCursorQuery,
  StaffDocumentId,
  StaffDraftAttachmentId,
  StaffDraftId,
  StaffId,
  StaffImportPreviewRequest,
  StaffImportRequest,
  StaffJobTitleId,
  StaffJobTitleListQuery,
  StaffListQuery,
  StaffSecurityActionRequest,
  StaffSessionId,
  UpdateStaffDocumentRequest,
  UpdateStaffRequest,
  StaffWorkScheduleId,
  StaffWorkScheduleListQuery,
  UsersQuery,
  ChangeMyPasswordRequest,
  SignOutOtherSessionsRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { badTextPaths } from '../workspaces/input.js';

// The contract's schemas, plus what Postgres cannot hold, refused as 400 VALIDATION_FAILED: a NUL
// character or half of a surrogate pair in any string.

const clean = <S extends z.ZodType>(schema: S): S =>
  schema.superRefine((value, ctx) => {
    for (const path of badTextPaths(value)) {
      ctx.addIssue({ code: 'custom', path, message: 'Remove the special characters' });
    }
  });

export const StaffIdParam = StaffId;
export const StaffListQ = clean(StaffListQuery);
export const UsersQ = clean(UsersQuery);
export const StaffDraftIdParam = StaffDraftId;
export const StaffDraftAttachmentIdParam = StaffDraftAttachmentId;
export const CreateStaffBody = clean(CreateStaffRequest);
export const UpdateStaffBody = clean(UpdateStaffRequest);
export const LockStaffBody = clean(LockStaffRequest);
export const StaffActionBody = clean(StaffSecurityActionRequest);
export const SetStaffNoteBody = clean(SetStaffNoteRequest);
export const StaffCompensationBody = clean(StaffCompensationInput);
/** Review 3, R01: Send Invitation with the confirmed recipient. */
export const SendStaffInvitationBody = clean(SendStaffInvitationRequest);
export const SaveStaffDraftBody = clean(SaveStaffDraftRequest);
export const SetStaffPermissionsBody = clean(SetStaffPermissionsRequest);
export const SetStaffOverridesBody = clean(SetStaffOverridesRequest);
export const StaffSessionIdParam = StaffSessionId;
export const StaffAccessBody = clean(StaffAccessInput);
export const StaffCursorQ = clean(StaffCursorQuery);
export const StaffDocumentIdParam = StaffDocumentId;
export const CreateStaffDocumentUploadBody = clean(CreateStaffDocumentUploadRequest);
export const ConfirmStaffDocumentUploadBody = clean(ConfirmStaffDocumentUploadRequest);
/** SM17: Save under Remove, step 1. */
export const CreateStaffDraftUploadBody = clean(CreateStaffDraftUploadRequest);
// Staff Review 3 R05: the profile photo.
export const StaffPhotoUploadBody = clean(CreateStaffPhotoUploadRequest);
export const ConfirmStaffPhotoBody = clean(ConfirmStaffPhotoUploadRequest);
export const UpdateStaffDocumentBody = clean(UpdateStaffDocumentRequest);
export const StaffImportPreviewBody = clean(StaffImportPreviewRequest);
export const StaffImportBody = clean(StaffImportRequest);
export const StaffJobTitleIdParam = StaffJobTitleId;
export const StaffJobTitleListQ = StaffJobTitleListQuery;
export const SaveStaffJobTitleBody = clean(SaveStaffJobTitleRequest);
export const StaffWorkScheduleIdParam = StaffWorkScheduleId;
export const StaffWorkScheduleListQ = StaffWorkScheduleListQuery;
export const SaveStaffWorkScheduleBody = clean(SaveStaffWorkScheduleRequest);
export const SaveStaffSecurityDefaultsBody = clean(SaveStaffSecurityDefaultsRequest);
export const ApplyStaffSecurityDefaultsBody = clean(ApplyStaffSecurityDefaultsRequest);

// SM14 part B: My Profile's Security card.
export const SignOutOthersBody = clean(SignOutOtherSessionsRequest);
export const ChangeMyPasswordBody = clean(ChangeMyPasswordRequest);
