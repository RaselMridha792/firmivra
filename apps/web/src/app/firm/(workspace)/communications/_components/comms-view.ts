/**
 * Communications Review 3 R07: the page's tab and list view as kept in its address
 * (`?tab=sent&q=…&page=2`), each with its default (left out of the address). The dates are
 * `since`/`until`, as `from` is the origin a link carries (SH1). A plain module: the server page
 * reads it too.
 */
export const COMMS_VIEW = {
  tab: 'overview',
  q: '',
  channel: '',
  status: '',
  since: '',
  until: '',
  sort: 'newest',
  archived: '',
  page: '1',
};
export type CommsView = typeof COMMS_VIEW;
