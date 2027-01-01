import { z } from 'zod';
import { type ApiRequest, parseInput, toQuery } from '../client.js';
import { ConfirmUploadRequest, DownloadLink, UploadPutTicket } from '../documents/schemas.js';
import {
  ConfirmEmailImageUploadRequest,
  CreateEmailImageUploadRequest,
  EmailImage,
} from '../leads/email.js';
import { OkResponse } from '../schemas.js';
import {
  ArchiveMessageTemplateRequest,
  RestoreTemplateVersionRequest,
  BulkTemplatesRequest,
  BulkTemplatesResult,
  CreateMessageTemplateRequest,
  CreateTemplateCategoryRequest,
  CustomMergeFieldId,
  ImportTemplateRequest,
  ImportTemplateResult,
  InstallStartersResult,
  MergeField,
  MergeFieldList,
  MergeTemplateCategoryRequest,
  MessageTemplateDetail,
  MessageTemplateId,
  MessageTemplatePage,
  MessageTemplatesQuery,
  PreviewTemplateRequest,
  RenderedTemplate,
  ReorderTemplateCategoriesRequest,
  SaveCustomMergeFieldRequest,
  SaveTemplateBrandingRequest,
  SetTemplateSharesRequest,
  StarterTemplatesStatus,
  StartTemplateAttachmentRequest,
  StartTemplateImportRequest,
  TemplateAttachment,
  TemplateAttachmentId,
  TemplateBranding,
  TemplateCategory,
  TemplateCategoriesQuery,
  TemplateCategoryId,
  TemplateCategoryList,
  TemplatesSummary,
  TemplateVersion,
  TemplateVersionNumber,
  TemplateVersionList,
  TestSendTemplateRequest,
  UpdateMessageTemplateRequest,
  UpdateTemplateCategoryRequest,
  SetLinkedTemplateRequest,
  TemplateStructureOptions,
  TemplateStructureOptionsQuery,
  TemplateTagList,
  TemplateTagsQuery,
  CreateEsignTemplateLinkRequest,
  EsignTemplateLinkList,
  CreatePackageTemplateLinkRequest,
  CreateServiceTemplateLinkRequest,
  ServiceTemplateLinkList,
  ServiceTemplateLinksQuery,
} from './schemas.js';

const TEMPLATES = '/business/templates';
const template = (id: string) => `${TEMPLATES}/${parseInput(MessageTemplateId, id)}`;
const category = (id: string) =>
  `/business/template-categories/${parseInput(TemplateCategoryId, id)}`;
const post = (body?: unknown) => ({ method: 'POST', ...(body === undefined ? {} : { body }) });

/**
 * `api.templates` (apps/web/src/lib/api.ts): the Templates module (contract in ./schemas.ts).
 * Everyone with the permission grid's TEMPLATES view reads the templates they may see; changes
 * need Create, Edit or Manage (403 FORBIDDEN). Bad input rejects with ApiRequestError(400,
 * 'VALIDATION_FAILED') before anything is sent. No business id is ever sent. Upload an
 * attachment with `uploadFile()` (apps/web/src/lib/upload.ts):
 *   uploadFile(file, {
 *     start: (facts) => api.templates.startAttachment(templateId, facts),
 *     finish: (uploadToken) => api.templates.confirmAttachment({ uploadToken }),
 *   })
 */
export function createTemplatesClient(request: ApiRequest) {
  return {
    // ----- Library -----
    summary: async (): Promise<TemplatesSummary> =>
      request(TemplatesSummary, `${TEMPLATES}/summary`),
    list: async (query: MessageTemplatesQuery = {}): Promise<MessageTemplatePage> =>
      request(
        MessageTemplatePage,
        `${TEMPLATES}${toQuery(parseInput(MessageTemplatesQuery, query))}`,
      ),
    get: async (id: string): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, template(id)),
    create: async (body: CreateMessageTemplateRequest): Promise<MessageTemplateDetail> =>
      request(
        MessageTemplateDetail,
        TEMPLATES,
        post(parseInput(CreateMessageTemplateRequest, body)),
      ),
    /** 409 SAVE_CONFLICT or AUTOMATION_IN_USE. */
    update: async (
      id: string,
      body: UpdateMessageTemplateRequest,
    ): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, template(id), {
        method: 'PATCH',
        body: parseInput(UpdateMessageTemplateRequest, body),
      }),
    duplicate: async (id: string): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, `${template(id)}/duplicate`, post()),
    /** 409 AUTOMATION_IN_USE until confirmed. */
    archive: async (
      id: string,
      body: ArchiveMessageTemplateRequest = {},
    ): Promise<MessageTemplateDetail> =>
      request(
        MessageTemplateDetail,
        `${template(id)}/archive`,
        post(parseInput(ArchiveMessageTemplateRequest, body)),
      ),
    restore: async (id: string): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, `${template(id)}/restore`, post()),
    /** The caller's own favourite; it never changes anyone else's. */
    favorite: async (id: string): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, `${template(id)}/favorite`, { method: 'PUT' }),
    unfavorite: async (id: string): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, `${template(id)}/favorite`, { method: 'DELETE' }),
    setShares: async (id: string, body: SetTemplateSharesRequest): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, `${template(id)}/shares`, {
        method: 'PUT',
        body: parseInput(SetTemplateSharesRequest, body),
      }),
    bulk: async (body: BulkTemplatesRequest): Promise<BulkTemplatesResult> =>
      request(
        BulkTemplatesResult,
        `${TEMPLATES}/bulk`,
        post(parseInput(BulkTemplatesRequest, body)),
      ),

    // ----- Versions -----
    versions: async (id: string): Promise<TemplateVersionList['items']> =>
      (await request(TemplateVersionList, `${template(id)}/versions`)).items,
    version: async (id: string, version: number): Promise<TemplateVersion> =>
      request(
        TemplateVersion,
        `${template(id)}/versions/${parseInput(TemplateVersionNumber, version)}`,
      ),
    /** Makes a new version from an old one; nothing is lost. 409 AUTOMATION_IN_USE until confirmed. */
    restoreVersion: async (
      id: string,
      version: number,
      body: RestoreTemplateVersionRequest = {},
    ): Promise<MessageTemplateDetail> =>
      request(
        MessageTemplateDetail,
        `${template(id)}/versions/${parseInput(TemplateVersionNumber, version)}/restore`,
        post(parseInput(RestoreTemplateVersionRequest, body)),
      ),

    // ----- Preview and test send -----
    preview: async (id: string, body: PreviewTemplateRequest = {}): Promise<RenderedTemplate> =>
      request(
        RenderedTemplate,
        `${template(id)}/preview`,
        post(parseInput(PreviewTemplateRequest, body)),
      ),
    /** To the caller's own address or number, marked as a test. 400 TEST_SEND_REFUSED. */
    testSend: async (id: string, body: TestSendTemplateRequest): Promise<OkResponse> =>
      request(
        OkResponse,
        `${template(id)}/test-send`,
        post(parseInput(TestSendTemplateRequest, body)),
      ),

    // ----- Attachments -----
    startAttachment: async (
      id: string,
      body: StartTemplateAttachmentRequest,
    ): Promise<UploadPutTicket> =>
      request(
        UploadPutTicket,
        `${template(id)}/attachments/uploads`,
        post(parseInput(StartTemplateAttachmentRequest, body)),
      ),
    /**
     * TP-F07: an image in a template's content, step 1 (the firm's email images, as a lead
     * email's: PNG, JPEG or GIF up to 2 MB). Upload it with `uploadImage()`.
     */
    createImageUpload: async (body: CreateEmailImageUploadRequest): Promise<UploadPutTicket> =>
      request(
        UploadPutTicket,
        `${TEMPLATES}/images`,
        post(parseInput(CreateEmailImageUploadRequest, body)),
      ),
    /** Step 3: the image is checked, then served at its public `url` (410 UPLOAD_EXPIRED). */
    confirmImageUpload: async (body: ConfirmEmailImageUploadRequest): Promise<EmailImage> =>
      request(
        EmailImage,
        `${TEMPLATES}/images/confirm`,
        post(parseInput(ConfirmEmailImageUploadRequest, body)),
      ),
    /** Step 3 of the upload. The template is found from the token. */
    confirmAttachment: async (body: ConfirmUploadRequest): Promise<TemplateAttachment> =>
      request(
        TemplateAttachment,
        `${TEMPLATES}/attachments/uploads/confirm`,
        post(parseInput(ConfirmUploadRequest, body)),
      ),
    attachmentLink: async (id: string, attachmentId: string): Promise<DownloadLink> =>
      request(
        DownloadLink,
        `${template(id)}/attachments/${parseInput(TemplateAttachmentId, attachmentId)}/download`,
      ),
    removeAttachment: async (id: string, attachmentId: string): Promise<OkResponse> =>
      request(
        OkResponse,
        `${template(id)}/attachments/${parseInput(TemplateAttachmentId, attachmentId)}`,
        {
          method: 'DELETE',
        },
      ),

    // ----- Import and starters -----
    /** TP-F16: step 1 of a Word document import (upload it with `uploadFile()`). */
    startImport: async (body: StartTemplateImportRequest): Promise<UploadPutTicket> =>
      request(
        UploadPutTicket,
        `${TEMPLATES}/import/uploads`,
        post(parseInput(StartTemplateImportRequest, body)),
      ),
    importTemplate: async (body: ImportTemplateRequest): Promise<ImportTemplateResult> =>
      request(
        ImportTemplateResult,
        `${TEMPLATES}/import`,
        post(parseInput(ImportTemplateRequest, body)),
      ),
    starters: async (): Promise<StarterTemplatesStatus> =>
      request(StarterTemplatesStatus, `${TEMPLATES}/starters`),
    /** TP-F08: the module template a TASK, DOCUMENT_REQUEST or INTAKE_ORGANIZER template stands for. */
    setLinkedTemplate: async (
      id: string,
      body: SetLinkedTemplateRequest,
    ): Promise<MessageTemplateDetail> =>
      request(MessageTemplateDetail, `${template(id)}/linked-template`, {
        method: 'PUT',
        body: parseInput(SetLinkedTemplateRequest, body),
      }),
    /** TP-F08: the firm's task templates, request lists or intake templates a template can stand for. */
    structureOptions: async (
      query: TemplateStructureOptionsQuery,
    ): Promise<TemplateStructureOptions> =>
      request(
        TemplateStructureOptions,
        `${TEMPLATES}/structure-options${toQuery(parseInput(TemplateStructureOptionsQuery, query))}`,
      ),
    /** Y05: every tag on the templates the caller can see (not archived), sorted. */
    tags: async (query: TemplateTagsQuery = {}): Promise<string[]> =>
      (
        await request(
          TemplateTagList,
          `${TEMPLATES}/tags${toQuery(parseInput(TemplateTagsQuery, query))}`,
        )
      ).items,
    installStarters: async (): Promise<InstallStartersResult> =>
      request(InstallStartersResult, `${TEMPLATES}/starters`, post()),

    // ----- Categories -----
    categories: async (query: TemplateCategoriesQuery = {}): Promise<TemplateCategory[]> =>
      (
        await request(
          TemplateCategoryList,
          `/business/template-categories${toQuery(parseInput(TemplateCategoriesQuery, query))}`,
        )
      ).items,
    createCategory: async (body: CreateTemplateCategoryRequest): Promise<TemplateCategory> =>
      request(
        TemplateCategory,
        '/business/template-categories',
        post(parseInput(CreateTemplateCategoryRequest, body)),
      ),
    updateCategory: async (
      id: string,
      body: UpdateTemplateCategoryRequest,
    ): Promise<TemplateCategory> =>
      // TP-F17: the API's route is PUT; a PATCH found no route (404, "We couldn't find that").
      request(TemplateCategory, category(id), {
        method: 'PUT',
        body: parseInput(UpdateTemplateCategoryRequest, body),
      }),
    reorderCategories: async (
      body: ReorderTemplateCategoriesRequest,
    ): Promise<TemplateCategory[]> =>
      (
        await request(TemplateCategoryList, '/business/template-categories/order', {
          method: 'PUT',
          body: parseInput(ReorderTemplateCategoriesRequest, body),
        })
      ).items,
    mergeCategory: async (
      id: string,
      body: MergeTemplateCategoryRequest,
    ): Promise<TemplateCategory> =>
      request(
        TemplateCategory,
        `${category(id)}/merge`,
        post(parseInput(MergeTemplateCategoryRequest, body)),
      ),
    archiveCategory: async (id: string): Promise<TemplateCategory> =>
      request(TemplateCategory, `${category(id)}/archive`, post()),
    restoreCategory: async (id: string): Promise<TemplateCategory> =>
      request(TemplateCategory, `${category(id)}/restore`, post()),

    // ----- Merge fields and branding -----
    /** The searchable panel: built-in groups and the firm's custom fields. */
    mergeFields: async (): Promise<MergeField[]> =>
      (await request(MergeFieldList, '/business/template-merge-fields')).items,
    createMergeField: async (body: SaveCustomMergeFieldRequest): Promise<MergeField> =>
      request(
        MergeField,
        '/business/template-merge-fields',
        post(parseInput(SaveCustomMergeFieldRequest, body)),
      ),
    updateMergeField: async (id: string, body: SaveCustomMergeFieldRequest): Promise<MergeField> =>
      request(MergeField, `/business/template-merge-fields/${parseInput(CustomMergeFieldId, id)}`, {
        method: 'PUT',
        body: parseInput(SaveCustomMergeFieldRequest, body),
      }),
    /** 409 FIELD_IN_USE when templates use it. */
    deleteMergeField: async (id: string): Promise<OkResponse> =>
      request(OkResponse, `/business/template-merge-fields/${parseInput(CustomMergeFieldId, id)}`, {
        method: 'DELETE',
      }),
    branding: async (): Promise<TemplateBranding> =>
      request(TemplateBranding, '/business/template-branding'),
    saveBranding: async (body: SaveTemplateBrandingRequest): Promise<TemplateBranding> =>
      request(TemplateBranding, '/business/template-branding', {
        method: 'PUT',
        body: parseInput(SaveTemplateBrandingRequest, body),
      }),
  };
}
export type TemplatesClient = ReturnType<typeof createTemplatesClient>;

/** R3-R02: `api.templateLinks` — the agreement-to-Firm-Sign handoff (T75 DB items). */
export function createTemplateLinksClient(request: ApiRequest) {
  const BASE = '/business/template-links';
  return {
    esign: async (): Promise<EsignTemplateLinkList> =>
      request(EsignTemplateLinkList, `${BASE}/esign`),
    createEsign: async (body: CreateEsignTemplateLinkRequest): Promise<{ id: string }> =>
      request(z.object({ id: z.uuid() }), `${BASE}/esign`, {
        method: 'POST',
        body: parseInput(CreateEsignTemplateLinkRequest, body),
      }),
    removeEsign: async (id: string): Promise<void> => {
      await request(
        z.object({ ok: z.literal(true) }),
        `${BASE}/esign/${parseInput(z.uuid(), id)}`,
        {
          method: 'DELETE',
        },
      );
    },
    /** R3-M18: the templates mapped to a service or a package. */
    services: async (query: ServiceTemplateLinksQuery): Promise<ServiceTemplateLinkList> =>
      request(
        ServiceTemplateLinkList,
        `${BASE}/services${toQuery(parseInput(ServiceTemplateLinksQuery, query))}`,
      ),
    addToService: async (body: CreateServiceTemplateLinkRequest): Promise<{ id: string }> =>
      request(z.object({ id: z.uuid() }), `${BASE}/services`, {
        method: 'POST',
        body: parseInput(CreateServiceTemplateLinkRequest, body),
      }),
    addToPackage: async (body: CreatePackageTemplateLinkRequest): Promise<{ id: string }> =>
      request(z.object({ id: z.uuid() }), `${BASE}/packages`, {
        method: 'POST',
        body: parseInput(CreatePackageTemplateLinkRequest, body),
      }),
    removeService: async (id: string): Promise<void> => {
      await request(OkResponse, `${BASE}/services/${parseInput(z.uuid(), id)}`, {
        method: 'DELETE',
      });
    },
  };
}
export type TemplateLinksClient = ReturnType<typeof createTemplateLinksClient>;

/** R3-R05: what an open no-login unsubscribe link says. It never names the client. */
export const AnnouncementUnsubscribeInfo = z.object({
  expiresAt: z.iso.datetime(),
  firmSlug: z.string().min(1),
});
export type AnnouncementUnsubscribeInfo = z.infer<typeof AnnouncementUnsubscribeInfo>;

/** The raw token from the email link: `{firm id}.{random}`; anything else is refused early. */
export const AnnouncementUnsubscribeToken = z
  .string()
  .regex(/^[0-9a-f-]{36}\.[0-9a-f-]{8,200}$/i, 'Not an unsubscribe link');

/**
 * R3-R05: `api.announcementUnsubscribe`, the public page behind an announcement email's
 * unsubscribe link. Opening it only checks the link; `confirm` is the one action that opts out.
 */
export function createAnnouncementUnsubscribeClient(request: ApiRequest) {
  const path = (token: string) =>
    `/announcement-unsubscribe/${encodeURIComponent(parseInput(AnnouncementUnsubscribeToken, token))}`;
  return {
    info: async (token: string): Promise<AnnouncementUnsubscribeInfo> =>
      request(AnnouncementUnsubscribeInfo, path(token)),
    confirm: async (token: string): Promise<void> => {
      await request(OkResponse, `${path(token)}/confirm`, { method: 'POST' });
    },
  };
}
export type AnnouncementUnsubscribeClient = ReturnType<typeof createAnnouncementUnsubscribeClient>;

/**
 * R3-R05: the portal client's own announcement preference (My Profile). Off records opt-outs from
 * announcements in the portal and by email; essential notices about the account are not affected.
 */
export const MyAnnouncementPreferences = z.object({ announcements: z.boolean() });
export type MyAnnouncementPreferences = z.infer<typeof MyAnnouncementPreferences>;
export const UpdateMyAnnouncementPreferences = z.strictObject({ announcements: z.boolean() });
export type UpdateMyAnnouncementPreferences = z.input<typeof UpdateMyAnnouncementPreferences>;

/** R3-R05: `api.portal(slug).announcementPreferences`, the client's own, at this firm. */
export function createMyAnnouncementPreferencesClient(request: ApiRequest, firmSlug: string) {
  const path = `/portal/${encodeURIComponent(firmSlug)}/me/announcement-preferences`;
  return {
    get: async (): Promise<MyAnnouncementPreferences> => request(MyAnnouncementPreferences, path),
    update: async (body: UpdateMyAnnouncementPreferences): Promise<MyAnnouncementPreferences> =>
      request(MyAnnouncementPreferences, path, {
        method: 'PUT',
        body: parseInput(UpdateMyAnnouncementPreferences, body),
      }),
  };
}
export type MyAnnouncementPreferencesClient = ReturnType<
  typeof createMyAnnouncementPreferencesClient
>;
