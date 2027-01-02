import { type AnnouncementUnsubscribeInfo, AnnouncementUnsubscribeToken } from '@firmivra/types';

/**
 * R3-R05: the token rides in the link's fragment (`#token=…`), so it is never sent with the
 * page request. Anything that is not an unsubscribe token reads as no token.
 */
export function unsubscribeToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token && AnnouncementUnsubscribeToken.safeParse(token).success ? token : null;
}

/** A link opens only on its own firm's portal address; elsewhere it reads as ended. */
export function linkFits(
  info: Pick<AnnouncementUnsubscribeInfo, 'firmSlug'>,
  firmSlug: string,
): boolean {
  return info.firmSlug === firmSlug;
}
