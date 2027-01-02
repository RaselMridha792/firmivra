import { type ApiDownload, type ApiFile, type ApiRequest, parseInput, toQuery } from '../client.js';
import { UploadPutTicket } from '../documents/schemas.js';
import {
  BrandAssetKind,
  BrandingSettings,
  ConfirmBrandAssetUploadRequest,
  CreateBrandAssetUploadRequest,
  ResetBrandingRequest,
  UpdateBrandingRequest,
} from './branding.js';
import { SettingsOverview } from './overview.js';
import { SecurityAlerts } from './security-alerts.js';
import {
  FirmUserList,
  InviteUserRequest,
  InviteUserResponse,
  MfaEnrollment,
  UsersQuery,
  UsersSummary,
} from './users.js';

const post = (body?: unknown) => ({ method: 'POST', ...(body === undefined ? {} : { body }) });

/** `api.settingsOverview`: Settings > Overview. Owner and Admin only. */
export function createSettingsOverviewClient(request: ApiRequest) {
  return {
    get: async (): Promise<SettingsOverview> =>
      request(SettingsOverview, '/business/settings/overview'),
    /** The Security Alerts the Overview counts, newest first (Security & Access, the badge). */
    securityAlerts: async (): Promise<SecurityAlerts> =>
      request(SecurityAlerts, '/business/settings/security-alerts'),
  };
}
export type SettingsOverviewClient = ReturnType<typeof createSettingsOverviewClient>;

/**
 * `api.branding`: Company Profile & Branding beyond api.settings (see branding.ts). Owner and
 * Admin only. The company logo stays api.settings.createLogoUpload.
 */
export function createBrandingClient(request: ApiRequest) {
  return {
    get: async (): Promise<BrandingSettings> => request(BrandingSettings, '/business/branding'),
    /** Save Changes. 409 SAVE_CONFLICT; 400 LOW_CONTRAST. */
    update: async (body: UpdateBrandingRequest): Promise<BrandingSettings> =>
      request(BrandingSettings, '/business/branding', {
        method: 'PATCH',
        body: parseInput(UpdateBrandingRequest, body),
      }),
    createAssetUpload: async (body: CreateBrandAssetUploadRequest): Promise<UploadPutTicket> =>
      request(
        UploadPutTicket,
        '/business/branding/assets/uploads',
        post(parseInput(CreateBrandAssetUploadRequest, body)),
      ),
    /** Checks the stored file and makes it active; the previous one stays until this succeeds. */
    confirmAssetUpload: async (body: ConfirmBrandAssetUploadRequest): Promise<BrandingSettings> =>
      request(
        BrandingSettings,
        '/business/branding/assets/uploads/confirm',
        post(parseInput(ConfirmBrandAssetUploadRequest, body)),
      ),
    /** Remove (falls back to the default). Repeating is harmless. */
    removeAsset: async (kind: BrandAssetKind): Promise<BrandingSettings> =>
      request(BrandingSettings, `/business/branding/assets/${parseInput(BrandAssetKind, kind)}`, {
        method: 'DELETE',
      }),
    reset: async (body: ResetBrandingRequest): Promise<BrandingSettings> =>
      request(
        BrandingSettings,
        '/business/branding/reset',
        post(parseInput(ResetBrandingRequest, body)),
      ),
  };
}
export type BrandingClient = ReturnType<typeof createBrandingClient>;

/**
 * `api.users`: Settings > Users & Roles' table and Invite User. Owner and Admin only. `download`
 * fetches the export with the session (lib/api.ts passes createDownload).
 */
export function createUsersClient(request: ApiRequest, download: ApiDownload) {
  /** The query as URL values: a selection's ids go as one comma-separated value. */
  const values = (query: UsersQuery) => {
    const { ids, ...rest } = parseInput(UsersQuery, query);
    return { ...rest, ...(ids ? { ids: ids.join(',') } : {}) };
  };
  return {
    list: async (query: UsersQuery = {}): Promise<FirmUserList> =>
      request(FirmUserList, `/business/users${toQuery(values(query))}`),
    summary: async (): Promise<UsersSummary> => request(UsersSummary, '/business/users/summary'),
    /** Who has two-factor sign-in set up. 503 MFA_CHECK_FAILED when it could not be checked. */
    mfaEnrollment: async (): Promise<MfaEnrollment> =>
      request(MfaEnrollment, '/business/users/mfa-enrollment'),
    /**
     * Export: the CSV with the same filters (or the chosen `ids`), audited by the API. A refusal
     * (an ended session, 403, 500) is an ApiRequestError, never a file.
     */
    export: async (query: UsersQuery = {}): Promise<ApiFile> => {
      const { page: _page, pageSize: _size, ...filters } = values(query);
      return download(`/business/users/export${toQuery(filters)}`, 'users.csv');
    },
    invite: async (body: InviteUserRequest): Promise<InviteUserResponse> =>
      request(
        InviteUserResponse,
        '/business/users/invite',
        post(parseInput(InviteUserRequest, body)),
      ),
  };
}
export type UsersClient = ReturnType<typeof createUsersClient>;
