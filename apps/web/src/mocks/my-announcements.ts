import { ApiRequestError, type MyAnnouncementsClient, MyAnnouncementList } from '@firmivra/types';

const LIVE = ['01a14ebc-7954-75a4-be30-0ba529ae3a02', '01a14ebc-7954-75a4-be30-0ba529ae3a01'];

/**
 * `api.myAnnouncements(slug)` in mock mode: two live announcements published to the sample
 * client from Communications (synthetic). Built on first use.
 */
export function myAnnouncementsMock(): MyAnnouncementsClient {
  return {
    list: async () =>
      MyAnnouncementList.parse({
        items: [
          {
            id: '01a14ebc-7954-75a4-be30-0ba529ae3a02',
            title: 'Pay invoices online',
            body: 'You can now pay any open invoice from Receipts & Invoices.',
            html: '<p>You can now pay any open invoice from <strong>Receipts &amp; Invoices</strong>.</p>',
            where: 'billing',
            publishedAt: '2026-10-20T14:00:00.000Z',
            endsAt: null,
          },
          {
            id: '01a14ebc-7954-75a4-be30-0ba529ae3a01',
            title: 'Extended Office Hours',
            body: 'We will be open extended hours during tax season to better serve you.\nSaturdays 10 AM - 2 PM through April 15.',
            html: '<p>We will be open extended hours during tax season to better serve you.</p><p style="text-align:center"><span style="font-family:Georgia, serif">Saturdays 10 AM - 2 PM through April 15.</span></p>',
            where: 'dashboard',
            publishedAt: '2026-10-18T14:00:00.000Z',
            endsAt: '2027-04-15T23:00:00.000Z',
          },
        ],
      }),
    // As the API (C26): only one of the client's live announcements can be opened.
    opened: async (id: string) => {
      if (!LIVE.includes(id)) throw new ApiRequestError(404, 'NOT_FOUND', 'Not found');
      // Communications Review 3 R02: each view the portal records, in order, for the browser check.
      if (typeof window !== 'undefined') {
        const w = window as unknown as { __fvAnnouncementViews?: string[] };
        w.__fvAnnouncementViews = [...(w.__fvAnnouncementViews ?? []), id];
      }
      return { ok: true as const };
    },
  };
}
