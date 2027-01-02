// Where a person is in the Staff Directory (Staff Management Review 3, R02): the search, the
// department, the status, the page and its size, kept in the list's address so a summary card
// opens its own list, and Back, Cancel and the browser's Back bring the same list back.

export const STAFF_PAGE_SIZES = [10, 25, 50, 100];
/** The session key that remembers the last directory address, for the way back from a person. */
export const LAST_STAFF_LIST = 'firmivra:staff:last-list';
/** Staff Management; the directory's own page (/team/directory) starts with it too. */
export const STAFF_HOME = '/team';

/** The statuses the directory lists; `drafts` is Create Staff's saved drafts (Owner and Admin). */
export const STAFF_VIEWS = ['all', 'active', 'invited', 'locked', 'inactive', 'drafts'] as const;
export type StaffView = (typeof STAFF_VIEWS)[number];

export interface StaffPlace {
  search: string;
  departmentId: string;
  /** LOC-OV-24: the office whose staff are listed, '' for all. */
  locationId: string;
  view: StaffView;
  page: number;
  pageSize: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Param = string | string[] | undefined;
const one = (v: Param) => (typeof v === 'string' ? v : '');

/** The place an address names; anything unknown or malformed is left at its default. */
export function staffPlaceFrom(params: Record<string, Param>): StaffPlace {
  const department = one(params['department']);
  const location = one(params['location']);
  const page = Number(one(params['page']));
  const pageSize = Number(one(params['size']));
  return {
    search: one(params['search']).slice(0, 100),
    departmentId: UUID.test(department) ? department : '',
    locationId: UUID.test(location) ? location : '',
    view: STAFF_VIEWS.find((v) => v === one(params['status'])) ?? 'all',
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
    pageSize: STAFF_PAGE_SIZES.includes(pageSize) ? pageSize : (STAFF_PAGE_SIZES[0] ?? 10),
  };
}

/** The address's query for a place, without the defaults ('' for the plain list). */
export function staffPlaceQuery(place: StaffPlace): string {
  const q = new URLSearchParams();
  if (place.search) q.set('search', place.search);
  if (place.departmentId) q.set('department', place.departmentId);
  if (place.locationId) q.set('location', place.locationId);
  if (place.view !== 'all') q.set('status', place.view);
  if (place.page > 1) q.set('page', String(place.page));
  if (place.pageSize !== STAFF_PAGE_SIZES[0]) q.set('size', String(place.pageSize));
  return q.toString();
}

/** A list's address: `home` with the place's query, when it has one. */
export function staffPlaceHref(home: string, place: StaffPlace): string {
  const query = staffPlaceQuery(place);
  return query ? `${home}?${query}` : home;
}
