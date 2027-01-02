import {
  type AnnouncementUnsubscribeClient,
  AnnouncementUnsubscribeToken,
  ApiRequestError,
  type MyAnnouncementPreferencesClient,
  UpdateMyAnnouncementPreferences,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';

/** The one live link in mock mode (an LVP announcement email's link). Synthetic. */
export const MOCK_UNSUBSCRIBE_TOKEN =
  '0199c0f0-0000-7000-8000-000000000001.1b4e28ba-2fa1-41d2-883f-0016d3cca4271b4e28ba-2fa1-41d2-883f-0016d3cca427';
/** A campaign email's link in mock mode: it has no end, and a second confirm changes nothing. */
export const MOCK_CAMPAIGN_UNSUBSCRIBE_TOKEN = `0199c0f0-0000-7000-8000-000000000001.0199c0f0-0000-7000-8000-00000000c600${'ab'.repeat(32)}`;
const DAY_MS = 24 * 60 * 60 * 1000;

const gone = () => new ApiRequestError(404, 'NOT_FOUND', 'Not found');

/**
 * R3-R05: the no-login unsubscribe link in mock mode. The link belongs to LVP; opening it
 * changes nothing, confirming uses it up (a second confirm is the same 404 as an ended link).
 * Kept in memory only, like the API's single-use token.
 */
export function announcementUnsubscribeMock(): AnnouncementUnsubscribeClient {
  let used = false;
  const check = (token: string) => {
    AnnouncementUnsubscribeToken.parse(token);
    if (token !== MOCK_UNSUBSCRIBE_TOKEN || used) throw gone();
  };
  return {
    info: async (token) => {
      await mockDelay();
      if (token === MOCK_CAMPAIGN_UNSUBSCRIBE_TOKEN)
        return { kind: 'CAMPAIGN', expiresAt: null, firmSlug: 'lvp' };
      check(token);
      return {
        kind: 'ANNOUNCEMENT',
        expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
        firmSlug: 'lvp',
      };
    },
    confirm: async (token) => {
      await mockDelay();
      if (token === MOCK_CAMPAIGN_UNSUBSCRIBE_TOKEN) return;
      check(token);
      used = true;
    },
  };
}

/** R3-R05: the portal client's own announcement preference in mock mode, kept in memory. */
let saved: Map<string, boolean> | undefined;
const myPrefs = () => (saved ??= new Map<string, boolean>());
export function myAnnouncementPreferencesMock(firmSlug: string): MyAnnouncementPreferencesClient {
  return {
    get: async () => {
      await mockDelay();
      return { announcements: myPrefs().get(firmSlug) ?? true };
    },
    update: async (body) => {
      await mockDelay();
      const announcements = UpdateMyAnnouncementPreferences.parse(body).announcements;
      myPrefs().set(firmSlug, announcements);
      return { announcements };
    },
  };
}
