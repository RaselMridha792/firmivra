import {
  ApiRequestError,
  CALLBACK_TIMES,
  CONTACT_TOPICS,
  type AdminWebsiteInquiriesClient,
  PublicInquiry,
  type PublicInquiriesClient,
  SUPPORT_CATEGORIES,
  UpdateWebsiteInquiryRequest,
  type WebsiteInquiry,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';

/** sessionStorage key where the mock keeps each form it received, so a spec can read them. */
export const MOCK_INQUIRIES_KEY = 'fv-mock-inquiries';

/**
 * Mock for POST /public/inquiries (FIR-70 H08, H11, H12, H13): checks the body with the API's
 * schema (400 like the API), keeps it in this tab's sessionStorage and answers `{ ok: true }`.
 */
export function createPublicInquiriesMock(): PublicInquiriesClient {
  return {
    create: async (body) => {
      await mockDelay();
      const parsed = PublicInquiry.safeParse(body);
      if (!parsed.success) {
        throw new ApiRequestError(400, 'VALIDATION_FAILED', 'The request is not valid');
      }
      try {
        const kept = JSON.parse(
          window.sessionStorage.getItem(MOCK_INQUIRIES_KEY) ?? '[]',
        ) as unknown[];
        kept.push(parsed.data);
        window.sessionStorage.setItem(MOCK_INQUIRIES_KEY, JSON.stringify(kept));
      } catch {
        // No storage: the answer is the same.
      }
      return { ok: true };
    },
  };
}

const at = (daysAgo: number, hour: number) => {
  const d = new Date(Date.UTC(2026, 11, 27, hour, 0, 0));
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString();
};

const base = {
  email: null,
  phone: null,
  firmName: null,
  topic: null,
  message: null,
  productName: null,
  websiteUrl: null,
  accountEmail: null,
  status: 'NEW',
  handledAt: null,
} as const;

/** Synthetic visitors, one of each form, newest first. */
function seed(): WebsiteInquiry[] {
  return [
    {
      ...base,
      id: '0194f1a0-0000-7000-8000-000000000101',
      kind: 'INTEGRATION_REQUEST',
      name: 'Jordan Sample',
      email: 'jordan.sample@example.com',
      firmName: 'Sample Books LLC',
      accountEmail: 'owner@samplebooks.example.com',
      productName: 'Example Ledger',
      message: 'Sync paid invoices from Example Ledger into client records every night.',
      websiteUrl: 'https://ledger.example.com',
      createdAt: at(0, 15),
    },
    {
      ...base,
      id: '0194f1a0-0000-7000-8000-000000000102',
      kind: 'CONTACT',
      name: 'Riley Placeholder',
      email: 'riley@example.com',
      firmName: 'Placeholder Tax Group',
      topic: CONTACT_TOPICS.pricing,
      message: 'Which package fits a firm with three preparers and one office?',
      createdAt: at(0, 13),
    },
    {
      ...base,
      id: '0194f1a0-0000-7000-8000-000000000103',
      kind: 'CALLBACK',
      name: 'Casey Demo',
      phone: '+15550100123',
      topic: CALLBACK_TIMES.morning,
      createdAt: at(1, 18),
    },
    {
      ...base,
      id: '0194f1a0-0000-7000-8000-000000000104',
      kind: 'FAQ_QUESTION',
      name: 'Morgan Test',
      email: 'morgan.test@example.com',
      message: 'Can clients upload documents from their phone?',
      createdAt: at(2, 10),
    },
    {
      ...base,
      id: '0194f1a0-0000-7000-8000-000000000105',
      kind: 'CONTACT',
      name: 'Taylor Example',
      email: 'taylor@example.com',
      topic: `Support: ${SUPPORT_CATEGORIES['account-access']}`,
      message: 'The sign-in code does not arrive on my phone.',
      status: 'HANDLED',
      handledAt: at(2, 16),
      createdAt: at(3, 9),
    },
    {
      ...base,
      id: '0194f1a0-0000-7000-8000-000000000106',
      kind: 'INTEGRATION_REQUEST',
      name: 'Avery Sample',
      email: 'avery@example.com',
      productName: 'Example Scheduler',
      message: 'Show booked meetings on the firm calendar.',
      createdAt: at(4, 11),
    },
  ];
}

/** Mock for Super Admin's /admin/website-inquiries: the list and marking handled, in memory. */
export function createAdminWebsiteInquiriesMock(): AdminWebsiteInquiriesClient {
  let rows = seed();
  return {
    list: async (query = {}) => {
      await mockDelay();
      const items = rows.filter(
        (r) =>
          (!query.kind || r.kind === query.kind) && (!query.status || r.status === query.status),
      );
      return { items, total: items.length };
    },
    update: async (id, body) => {
      await mockDelay();
      const { status } = UpdateWebsiteInquiryRequest.parse(body);
      const row = rows.find((r) => r.id === id);
      if (!row) throw new ApiRequestError(404, 'NOT_FOUND', 'This inquiry no longer exists.');
      const next: WebsiteInquiry = {
        ...row,
        status,
        handledAt: status === 'HANDLED' ? new Date().toISOString() : null,
      };
      rows = rows.map((r) => (r.id === id ? next : r));
      return next;
    },
  };
}
