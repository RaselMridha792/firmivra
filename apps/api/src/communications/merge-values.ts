import type { TxClient } from '@firmivra/db';

/** The person a campaign's merge fields are filled for: a client or a lead. */
export interface MergePerson {
  name: string;
  email: string | null;
  phone: string | null;
}

/** The firm a campaign's merge fields are filled from. */
export interface MergeFirm {
  name: string;
  slug: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  /** The address as the firm typed it, in one line; null without any part. */
  address: string | null;
  /** The address once it can be written to (street and city); every campaign email carries it. */
  postalAddress: string | null;
  /** The firm's portal address, or null where a text holds no links (a notice's title). */
  portal: string | null;
  /** The member who made the campaign (the Staff fields); an announcement has none. */
  staff?: { name: string; email: string; phone: string | null } | null;
}

/** The firm's own values, read in its scope. `portalBase` is PORTAL_BASE_URL. */
export async function mergeFirm(
  tx: Pick<TxClient, 'business' | 'businessSettings'>,
  businessId: string,
  portalBase: string | null,
): Promise<MergeFirm> {
  const [firm, s] = await Promise.all([
    tx.business.findUnique({ where: { id: businessId }, select: { name: true, slug: true } }),
    tx.businessSettings.findUnique({
      where: { businessId },
      select: {
        contactPhone: true,
        contactEmail: true,
        website: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
      },
    }),
  ]);
  const line = (parts: (string | null | undefined)[], by: string) =>
    parts
      .map((x) => x?.trim())
      .filter(Boolean)
      .join(by);
  const address =
    line([s?.addressLine1, s?.addressLine2, s?.city, line([s?.state, s?.postalCode], ' ')], ', ') ||
    null;
  return {
    name: firm?.name ?? '',
    slug: firm?.slug ?? '',
    phone: s?.contactPhone?.trim() || null,
    email: s?.contactEmail?.trim() || null,
    website: s?.website?.trim() || null,
    address,
    postalAddress: s?.addressLine1?.trim() && s.city?.trim() ? address : null,
    portal: portalBase && firm ? `${portalBase.replace(/\/+$/, '')}/${firm.slug}` : null,
  };
}

/**
 * The values a person gives to a campaign's merge fields, keyed by lower-cased field name: the
 * firm's custom fields (their fallbacks, by name and by label), the firm's own details and links
 * and the person's own fields. Shared by every send and by the portal's announcements (C25), so
 * each fills the same way.
 */
export function mergeValues(
  p: MergePerson | null,
  firm: MergeFirm,
  custom: readonly { key: string; label: string; fallback: string | null }[],
): Map<string, string> {
  const m = new Map<string, string>();
  const put = (key: string, value: string | null) => {
    if (value) m.set(key.toLowerCase(), value);
  };
  // A field's own name wins over another field's label.
  for (const f of custom) put(f.label, f.fallback);
  for (const f of custom) put(f.key, f.fallback);
  put('Business Name', firm.name);
  put('Company Phone', firm.phone);
  put('Company Email', firm.email);
  put('Company Website', firm.website);
  put('Company Address', firm.address);
  if (firm.portal) {
    put('Client Portal Link', firm.portal);
    put('Portal Message Link', `${firm.portal}/messages`);
    put('Reschedule Link', `${firm.portal}/appointments`);
    put('Document Upload Link', `${firm.portal}/documents`);
  }
  if (firm.staff) {
    for (const key of ['Staff Name', 'Preparer Name', 'Advisor Name']) put(key, firm.staff.name);
    put('Staff Email', firm.staff.email);
    put('Staff Phone', firm.staff.phone);
  }
  if (p) {
    const [first = '', ...rest] = p.name.trim().split(/\s+/);
    put('Client First Name', first);
    put('Client Last Name', rest.join(' '));
    put('Client Full Name', p.name);
    put('Email Address', p.email);
    put('Phone Number', p.phone);
  }
  return m;
}
