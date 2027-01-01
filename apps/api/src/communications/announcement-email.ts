// R3-R05: an announcement reaches a client without a portal login by email. The footer text is
// shared with the composer's preview (packages/types).
export { announcementEmailHtml, announcementFooterHtml } from '@firmivra/types';

/** The portal's unsubscribe page; the token rides in the fragment, never sent with the request. */
export function announcementUnsubscribeUrl(
  portalBase: string,
  slug: string,
  token: string,
): string {
  return `${portalBase.replace(/\/+$/, '')}/${encodeURIComponent(slug)}/unsubscribe#token=${encodeURIComponent(token)}`;
}
