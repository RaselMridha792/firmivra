import { announcementEmailHtml, type AudienceSummary } from '@firmivra/types';

export type AnnouncementView = 'portal' | 'email';

/**
 * R3-R05: an announcement as each client gets it. Clients with a portal login see it in the
 * portal; clients without one get it by email, with the unsubscribe footer (a sample link here).
 */
export function announcementHtml(view: AnnouncementView, body: string, firmName: string): string {
  return view === 'email' ? announcementEmailHtml(body, firmName, '#') : body;
}

/** R3-R05: how many see it in the portal and how many by email, when the summary has it. */
export function reachText(reach: AudienceSummary['reach']): string | null {
  if (!reach) return null;
  return `In the portal: ${reach.portal} · By email: ${reach.email}`;
}
