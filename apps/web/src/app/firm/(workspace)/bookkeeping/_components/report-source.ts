import {
  type BookkeepingFigureSource,
  BookkeepingTxnKind,
  BookkeepingTxnStatus,
} from '@firmivra/types';

/**
 * Bookkeeping Review 3 (Flow-N11): where a report row's source lines are: the client's
 * Transactions tab, filtered as the row was made (one category, one account, the uncategorized
 * lines or the transfers) over the report's dates. The tab reads these from the address.
 */
export const SOURCE_PARAMS = ['status', 'kind', 'accountId', 'categoryId', 'from', 'to'] as const;

export function sourceHref(
  bookkeepingClientId: string,
  source: BookkeepingFigureSource,
  period: { start: string; end: string },
): string {
  const q = new URLSearchParams({ tab: 'transactions' });
  if (source.status) q.set('status', source.status);
  if (source.kind) q.set('kind', source.kind);
  if (source.accountId) q.set('accountId', source.accountId);
  if (source.categoryId) q.set('categoryId', source.categoryId);
  q.set('from', period.start);
  q.set('to', period.end);
  return `/bookkeeping/clients/${bookkeepingClientId}?${q.toString()}`;
}

/** The Transactions filters an address gives (only the ones a report row sets). */
export function sourceFilters(params: { get: (k: string) => string | null }) {
  const out: Partial<Record<(typeof SOURCE_PARAMS)[number], string>> = {};
  for (const k of SOURCE_PARAMS) {
    const v = params.get(k);
    if (v) out[k] = v;
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Review 3 follow-up (Dec 17): from the enum, so a new status is never left out.
const STATUSES = new Set(BookkeepingTxnStatus.options as readonly string[]);
const KINDS = new Set(BookkeepingTxnKind.options as readonly string[]);

/**
 * The address's filters the Transactions tab can use: a status or kind it offers, ids that are
 * ids and days that are days. Anything else is left out, so a hand-edited link never errors.
 */
export function linkedFilters(params: { get: (k: string) => string | null }) {
  const f = sourceFilters(params);
  const ok = (k: keyof typeof f, test: (v: string) => boolean) =>
    f[k] !== undefined && test(f[k]) ? { [k]: f[k] } : {};
  return {
    ...ok('status', (v) => STATUSES.has(v)),
    ...ok('kind', (v) => KINDS.has(v)),
    ...ok('accountId', (v) => UUID.test(v)),
    ...ok('categoryId', (v) => UUID.test(v)),
    ...ok('from', (v) => DAY.test(v)),
    ...ok('to', (v) => DAY.test(v)),
  } as Partial<Record<(typeof SOURCE_PARAMS)[number], string>>;
}
