import { MESSAGE_DRAFT_PREFIX } from '../../../../../lib/message-drafts';

/** The portal pages by their first path part, as the client knows them. */
const PAGE_NAMES: Record<string, string> = {
  home: 'Home',
  business: 'Business Documents & Resources',
  documents: 'My Documents',
  requests: 'Document Requests',
  taxes: 'Tax Returns',
  invoices: 'Receipts & Invoices',
  messages: 'Messages',
  intake: 'Intake Forms',
  appointments: 'Appointments',
  services: 'My Services',
  profile: 'My Profile',
  calculator: 'Calculators',
  'tax-plans': 'Tax Plans',
  signatures: 'Signatures',
  notifications: 'Notifications',
  announcements: 'Announcements',
  resources: 'Resources',
  'pending-items': 'Pending Items',
};

/** The portal page a client asks for help with, by its address: its name, never what is on it. */
export function supportPage(pathname: string, slug: string): string {
  const parts = pathname.split('/').filter(Boolean);
  const rest = parts[0]?.toLowerCase() === slug.toLowerCase() ? parts.slice(1) : parts;
  return PAGE_NAMES[rest[0] ?? ''] ?? 'the portal';
}

/**
 * Client Portal Review 3 R13: the Messages address that opens a support message naming the page.
 * `withReference` only says that the client asked to mention the open record; the record's name
 * itself is kept in this tab (`keepReference`), never in the address.
 */
export function supportHref(slug: string, page: string, withReference = false): string {
  const query = new URLSearchParams({ support: '1', page });
  if (withReference) query.set('ref', '1');
  return `/${slug}/messages?${query.toString()}`;
}

/** Under the unsent messages' prefix, so signing out removes it with them; one per login. */
const referenceKey = (slug: string, userId: string) =>
  `${MESSAGE_DRAFT_PREFIX}${slug}.${userId}.reference`;

/** Keeps the record the client asked to mention, until the next one. */
export function keepReference(
  store: Pick<Storage, 'setItem'> | null,
  slug: string,
  userId: string,
  reference: string,
): void {
  try {
    store?.setItem(referenceKey(slug, userId), reference);
  } catch {
    // Storage full or blocked: the message starts without the reference.
  }
}

/** The record the client asked to mention, or null. */
export function keptReference(
  store: Pick<Storage, 'getItem'> | null,
  slug: string,
  userId: string,
): string | null {
  try {
    return store?.getItem(referenceKey(slug, userId))?.slice(0, 200) || null;
  } catch {
    return null;
  }
}
