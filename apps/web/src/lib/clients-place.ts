// Where a person is in the Clients list (Octavia's E7): filters, search, sort, page and page size, kept
// in the list's address so Back and Return to Clients bring the same list back, while a new
// visit to /clients starts fresh. Plain values, so the server page reads them too.

/** The list's filters as the address keeps them; '' is "any". */
export interface ClientsPlace {
  search: string;
  serviceId: string;
  /** Clients Review 3 R07: More Filters' several services, `id,id` (never with serviceId). */
  serviceIds: string;
  clientStatus: string;
  assignedUserId: string;
  from: string;
  to: string;
  records: 'active' | 'archived' | 'all';
  owes: '' | 'DOCUMENTS' | 'BALANCE';
  /**
   * With `serviceId` (D4, a dashboard service card): clients with an engagement of that service in
   * this status, and completed on these days. '' is "any open one", as the service tab.
   */
  engagementStatus: '' | 'PENDING' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  completedFrom: string;
  completedTo: string;
  /** The books at the end of this day (a past period's dashboard card, Review 2 K1). */
  asOf: string;
  // Octavia's E2 additions: Added Last 30 Days and More Filters.
  addedFrom: string;
  deadlineFrom: string;
  deadlineTo: string;
  appointmentFrom: string;
  appointmentTo: string;
  accountType: '' | 'INDIVIDUAL' | 'BUSINESS';
  /** A two-letter state code. */
  state: string;
  /** Part of the city or county. */
  area: string;
  balance: '' | 'DUE' | 'NONE';
  documents: '' | 'MISSING' | 'NONE';
  tagId: string;
  /** A lead source code. */
  source: string;
  priority: '' | 'HIGH' | 'MEDIUM' | 'LOW';
  /** Sort by (G12); '' is the default, Newest first. */
  sort: '' | 'OLDEST' | 'NAME_ASC' | 'NAME_DESC';
  page: number;
  limit: number;
}

export const CLIENT_PAGE_SIZES = [8, 25, 50, 100];
const STAGES = ['NEW', 'PENDING_DOCUMENTS', 'IN_PROGRESS', 'ACTIVE', 'ON_HOLD', 'INACTIVE'];
const ENGAGEMENT_STATUSES = ['PENDING', 'ACTIVE', 'COMPLETED', 'CANCELLED'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STATE = /^[A-Z]{2}$/;
const SOURCE = /^[A-Z_]{2,30}$/;

/** The session key that remembers the last list address, for Return to Clients. */
export const LAST_CLIENTS_LIST = 'firmivra:clients:last-list';

type Param = string | string[] | undefined;
const one = (v: Param) => (typeof v === 'string' ? v : '');

/** The place an address names; anything unknown or malformed is left at its default. */
export function clientsPlaceFrom(params: Record<string, Param>): ClientsPlace {
  const pick = (key: string, ok: (v: string) => boolean) => {
    const v = one(params[key]);
    return ok(v) ? v : '';
  };
  const records = one(params['records']);
  const owes = one(params['owes']);
  const page = Number(one(params['page']));
  const limit = Number(one(params['limit']));
  const serviceId = pick('service', (v) => UUID.test(v));
  // R07: two to ten services, each once; a single service is `service`.
  const serviceIds = serviceId
    ? ''
    : pick('services', (v) => {
        const ids = v.split(',');
        return (
          ids.length >= 2 &&
          ids.length <= 10 &&
          new Set(ids).size === ids.length &&
          ids.every((id) => UUID.test(id))
        );
      });
  // The engagement filters go with a service only.
  const withService = (key: string, ok: (v: string) => boolean) => (serviceId ? pick(key, ok) : '');
  return {
    search: one(params['search']).slice(0, 100),
    serviceId,
    serviceIds,
    clientStatus: pick('stage', (v) => STAGES.includes(v)),
    assignedUserId: pick('staff', (v) => UUID.test(v)),
    from: pick('from', (v) => DAY.test(v)),
    to: pick('to', (v) => DAY.test(v)),
    records: records === 'archived' || records === 'all' ? records : 'active',
    owes: owes === 'DOCUMENTS' || owes === 'BALANCE' ? owes : '',
    engagementStatus: withService('engagement', (v) =>
      ENGAGEMENT_STATUSES.includes(v),
    ) as ClientsPlace['engagementStatus'],
    completedFrom: withService('completedFrom', (v) => DAY.test(v)),
    completedTo: withService('completedTo', (v) => DAY.test(v)),
    asOf: pick('asOf', (v) => DAY.test(v)),
    addedFrom: pick('added', (v) => DAY.test(v)),
    deadlineFrom: pick('dueFrom', (v) => DAY.test(v)),
    deadlineTo: pick('dueTo', (v) => DAY.test(v)),
    appointmentFrom: pick('visitFrom', (v) => DAY.test(v)),
    appointmentTo: pick('visitTo', (v) => DAY.test(v)),
    accountType: pick('type', (v) => v === 'INDIVIDUAL' || v === 'BUSINESS') as
      '' | 'INDIVIDUAL' | 'BUSINESS',
    state: pick('state', (v) => STATE.test(v)),
    area: one(params['area']).slice(0, 100),
    balance: pick('balance', (v) => v === 'DUE' || v === 'NONE') as ClientsPlace['balance'],
    documents: pick('docs', (v) => v === 'MISSING' || v === 'NONE') as ClientsPlace['documents'],
    tagId: pick('tag', (v) => UUID.test(v)),
    source: pick('source', (v) => SOURCE.test(v)),
    priority: pick('priority', (v) =>
      ['HIGH', 'MEDIUM', 'LOW'].includes(v),
    ) as ClientsPlace['priority'],
    sort: pick('sort', (v) =>
      ['OLDEST', 'NAME_ASC', 'NAME_DESC'].includes(v),
    ) as ClientsPlace['sort'],
    page: Number.isInteger(page) && page > 1 && page <= 10_000 ? page : 1,
    limit: CLIENT_PAGE_SIZES.includes(limit) ? limit : (CLIENT_PAGE_SIZES[0] ?? 8),
  };
}

/** The address's query for a place, without the defaults ('' for the plain list). */
export function clientsPlaceQuery(place: ClientsPlace): string {
  const q = new URLSearchParams();
  const set = (key: string, value: string) => value && q.set(key, value);
  set('search', place.search);
  set('service', place.serviceId);
  set('services', place.serviceIds);
  set('stage', place.clientStatus);
  set('staff', place.assignedUserId);
  set('from', place.from);
  set('to', place.to);
  if (place.records !== 'active') q.set('records', place.records);
  set('owes', place.owes);
  set('engagement', place.engagementStatus);
  set('completedFrom', place.completedFrom);
  set('completedTo', place.completedTo);
  set('asOf', place.asOf);
  set('added', place.addedFrom);
  set('dueFrom', place.deadlineFrom);
  set('dueTo', place.deadlineTo);
  set('visitFrom', place.appointmentFrom);
  set('visitTo', place.appointmentTo);
  set('type', place.accountType);
  set('state', place.state);
  set('area', place.area);
  set('balance', place.balance);
  set('docs', place.documents);
  set('tag', place.tagId);
  set('source', place.source);
  set('priority', place.priority);
  set('sort', place.sort);
  if (place.page > 1) q.set('page', String(place.page));
  if (place.limit !== CLIENT_PAGE_SIZES[0]) q.set('limit', String(place.limit));
  return q.toString();
}
