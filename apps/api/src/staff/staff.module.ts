import { Module } from '@nestjs/common';
import { poolSecrets } from '../auth/sealed.js';
import { SignInModule } from '../auth/sign-in.controller.js';
import { ENV } from '../config/config.module.js';
import { FieldEncryptionModule } from '../field-encryption/field-encryption.service.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';
import type { Env } from '../config/env.js';
import { DOCUMENTS_CONFIG, type DocumentsConfig, loadDocumentsConfig } from '../storage/config.js';
import {
  createS3Client,
  DOCUMENT_STORAGE,
  S3DocumentStorage,
} from '../storage/document-storage.js';
import { ScanRouterModule } from '../storage/scan-queue/scan-router.js';
import { MySecurityController } from './my-security.controller.js';
import { MySecurityService } from './my-security.service.js';
import {
  MfaPolicyController,
  MfaPolicyService,
  StaffSecurityAdminController,
} from './mfa-policy.service.js';
import { StaffActionsService } from './staff-actions.service.js';
import { StaffDocumentsController } from './staff-documents.controller.js';
import { StaffDocumentsService, StaffUploadTokens } from './staff-documents.service.js';
import { StaffDraftFilesService, StaffDraftUploadTokens } from './staff-draft-files.service.js';
import { StaffDraftScanHandler } from './staff-draft-scan-handler.js';
import { StaffDraftsController } from './staff-drafts.controller.js';
import { StaffImportService } from './staff-import.service.js';
import { StaffJobTitlesController } from './staff-job-titles.controller.js';
import { StaffJobTitlesService } from './staff-job-titles.service.js';
import { StaffWorkSchedulesController } from './staff-work-schedules.controller.js';
import { StaffWorkSchedulesService } from './staff-work-schedules.service.js';
import { MyPhotoController, StaffPhotoController } from './staff-photo.controller.js';
import { StaffPhotoService, StaffPhotoTokens } from './staff-photo.service.js';
import { StaffMfaService } from './staff-mfa.service.js';
import { StaffPermissionsService } from './staff-permissions.service.js';
import { StaffReadService } from './staff-read.service.js';
import { StaffRecordsService } from './staff-records.service.js';
import { StaffScanHandler } from './staff-scan-handler.js';
import { StaffSecurityDefaultsController } from './staff-security-defaults.controller.js';
import { StaffSecurityDefaultsService } from './staff-security-defaults.service.js';
import { StaffSecurityController } from './staff-security.controller.js';
import { StaffSecurityService } from './staff-security.service.js';
import { StaffWriteController } from './staff-write.controller.js';
import { StaffWriteService } from './staff-write.service.js';
import { StaffController } from './staff.controller.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/**
 * Staff Management (R55; contract in packages/types/src/staff): the directory and one member
 * (read), Create and Edit Staff, the account actions, a member's permissions, notes, pay and
 * drafts, Account Access & Security, staff documents, Bulk Upload Staff, the saved job titles and
 * the security defaults for new accounts. Invites and resets go through R2's InvitesService and
 * identity adapter (SignInModule). The documents controller comes first: its static import routes
 * must never meet an ':id' route.
 */
@Module({
  imports: [SignInModule, ScanRouterModule, NotificationsModule, FieldEncryptionModule],
  controllers: [
    StaffDocumentsController,
    StaffController,
    StaffWriteController,
    StaffPhotoController,
    MyPhotoController,
    StaffSecurityController,
    StaffDraftsController,
    StaffJobTitlesController,
    StaffWorkSchedulesController,
    StaffSecurityDefaultsController,
    UsersController,
    MySecurityController,
    MfaPolicyController,
    StaffSecurityAdminController,
  ],
  providers: [
    StaffMfaService,
    StaffReadService,
    StaffWriteService,
    StaffPhotoService,
    StaffActionsService,
    StaffPermissionsService,
    StaffRecordsService,
    StaffSecurityService,
    StaffDocumentsService,
    StaffScanHandler,
    StaffDraftFilesService,
    StaffDraftScanHandler,
    StaffImportService,
    StaffJobTitlesService,
    StaffWorkSchedulesService,
    StaffSecurityDefaultsService,
    UsersService,
    MySecurityService,
    MfaPolicyService,
    // The documents bucket and settings, as DocumentsModule builds them (that module exports none).
    { provide: DOCUMENTS_CONFIG, useFactory: () => loadDocumentsConfig() },
    {
      provide: DOCUMENT_STORAGE,
      inject: [DOCUMENTS_CONFIG],
      useFactory: (config: DocumentsConfig) =>
        new S3DocumentStorage(createS3Client(config), config.bucket),
    },
    {
      provide: StaffDraftUploadTokens,
      inject: [ENV],
      useFactory: (env: Env) => new StaffDraftUploadTokens(poolSecrets(env)),
    },
    {
      provide: StaffPhotoTokens,
      inject: [ENV],
      useFactory: (env: Env) => new StaffPhotoTokens(poolSecrets(env)),
    },
    {
      provide: StaffUploadTokens,
      inject: [ENV],
      useFactory: (env: Env) => new StaffUploadTokens(poolSecrets(env)),
    },
  ],
  // My Profile (staff-phone) shows the member's own photo.
  exports: [StaffPhotoService],
})
export class StaffModule {}
