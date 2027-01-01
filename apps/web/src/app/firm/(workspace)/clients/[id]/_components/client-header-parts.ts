import type { ClientOverviewSummary, ClientService } from '@firmivra/types';
// No import of the list's parts: they bring the JSX ones, and these helpers stay plain (unit tests).
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
/** Cents as $1,290.00, as the list's money(). */
const money = (cents: number) => usd.format(cents / 100);

const open = (s: ClientService) => s.status === 'PENDING' || s.status === 'ACTIVE';

/**
 * Clients Review 3 R21: the client's current service for the header, "Bookkeeping" or
 * "Bookkeeping +2": the newest active one, else the newest requested one ("(requested)"). Null when
 * nothing is open.
 */
export function currentService(items: ClientService[] | undefined): string | null {
  const all = (items ?? []).filter(open);
  const active = all.filter((s) => s.status === 'ACTIVE');
  const first = active[0] ?? all[0];
  if (!first) return null;
  const name = first.status === 'ACTIVE' ? first.service.name : `${first.service.name} (requested)`;
  const others = new Set(all.map((s) => s.service.id));
  others.delete(first.service.id);
  return others.size ? `${name} +${others.size}` : name;
}

export type Attention = { key: string; text: string; href: string };

/** R21: what the summary says needs doing, in words; nothing when all is clear. */
export function attentionItems(s: ClientOverviewSummary, clientId: string): Attention[] {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const base = `/clients/${clientId}`;
  return [
    s.balanceDueCents > 0
      ? { key: 'balance', text: `${money(s.balanceDueCents)} due`, href: `${base}/invoices` }
      : null,
    s.missingDocuments > 0
      ? {
          key: 'documents',
          text: n(s.missingDocuments, 'missing document', 'missing documents'),
          href: `${base}/documents?requests=open#document-requests`,
        }
      : null,
    s.unreadMessages > 0
      ? {
          key: 'messages',
          text: n(s.unreadMessages, 'unread message', 'unread messages'),
          href: `${base}/messages?unread=1`,
        }
      : null,
    s.openIntakeForms > 0
      ? {
          key: 'intake',
          text: n(s.openIntakeForms, 'open intake form', 'open intake forms'),
          href: `${base}/intake-forms`,
        }
      : null,
  ].filter((a): a is Attention => a !== null);
}
