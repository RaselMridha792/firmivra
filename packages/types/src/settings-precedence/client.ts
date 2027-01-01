import { type ApiRequest, parseInput } from '../client.js';
import {
  FirmSettingPolicyItem,
  FirmSettingPolicyList,
  ResetFirmSettingPolicyRequest,
  SetFirmSettingPolicyRequest,
} from './schemas.js';

const BASE = '/business/setting-policies';

/**
 * `api.settingPolicies` (apps/web/src/lib/api.ts): SA-SYS-F8, the firm's own value and lock for
 * each governed setting (the settings catalog). Owner and Admin; the firm comes from the session.
 * A save names the version it loaded (null for a new one): 409 SAVE_CONFLICT when someone saved
 * first, 409 SETTING_LOCKED while a platform restriction is in place. Bad input rejects with
 * ApiRequestError(400, 'VALIDATION_FAILED') before anything is sent.
 */
export function createSettingPoliciesClient(request: ApiRequest) {
  return {
    /** Each catalog setting, with any platform restriction over it and the firm's own policy. */
    list: async (): Promise<FirmSettingPolicyList> => request(FirmSettingPolicyList, BASE),
    /** Sets or locks the firm's value. */
    set: async (body: SetFirmSettingPolicyRequest): Promise<FirmSettingPolicyItem> =>
      request(FirmSettingPolicyItem, BASE, {
        method: 'PUT',
        body: parseInput(SetFirmSettingPolicyRequest, body),
      }),
    /** Back to inherit: the firm's row is removed. */
    reset: async (body: ResetFirmSettingPolicyRequest): Promise<FirmSettingPolicyItem> =>
      request(FirmSettingPolicyItem, `${BASE}/reset`, {
        method: 'POST',
        body: parseInput(ResetFirmSettingPolicyRequest, body),
      }),
  };
}

export type SettingPoliciesClient = ReturnType<typeof createSettingPoliciesClient>;
