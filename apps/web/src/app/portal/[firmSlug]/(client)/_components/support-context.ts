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
};

/**
 * Client Portal Review 3 R13: what Contact Support may put in a new message. The page's name always;
 * a reference to the record open on it (the page's address, never its content) only when the
 * client ticks it. The client sees and can change both in the message before sending.
 */
export function supportContext(
  pathname: string,
  slug: string,
): { page: string; reference: string | null } {
  const parts = pathname.split('/').filter(Boolean);
  const rest = parts[0]?.toLowerCase() === slug.toLowerCase() ? parts.slice(1) : parts;
  const page = PAGE_NAMES[rest[0] ?? ''] ?? 'the portal';
  return { page, reference: rest.length > 1 ? `/${rest.join('/')}` : null };
}

/** The Messages address that opens a support message with this context. */
export function supportHref(
  slug: string,
  context: { page: string; reference: string | null },
  withReference: boolean,
): string {
  const query = new URLSearchParams({ support: '1', page: context.page });
  if (withReference && context.reference) query.set('ref', context.reference);
  return `/${slug}/messages?${query.toString()}`;
}
