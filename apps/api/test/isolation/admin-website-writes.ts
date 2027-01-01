import { randomUUID } from 'node:crypto';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { Fixtures } from '../global-setup.js';
import { records, type SupportWrite } from './admin-support-writes.js';

export async function prepareWebsite(fx: Fixtures): Promise<void> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    await runInScope(owner, { kind: 'platform' }, async (tx) => {
      const origin = `https://isolation-${randomUUID().slice(0, 8)}.example.test`;
      const row = await tx.platformEmbedOrigin.create({
        data: {
          origin,
          firmSlug: fx.firmA.slug,
          firmName: 'Firm A',
          allowedWidgets: ['booking', 'intake'],
          createdByUserId: fx.users.admin.id,
        },
        select: { id: true },
      });
      records.websiteOrigin = row.id;
      const inquiry = await tx.websiteInquiry.create({
        data: {
          kind: 'FAQ_QUESTION',
          name: 'Fake Visitor',
          email: 'visitor@example.test',
          message: 'Fake question',
        },
        select: { id: true },
      });
      records.websiteInquiry = inquiry.id;
    });
  } finally {
    await owner.$disconnect();
  }
}

export function websiteWrites(): Record<string, SupportWrite> {
  const origin = () => `https://scope-${randomUUID().slice(0, 8)}.example.test`;
  return {
    ['POST /api/v1/admin/website/embed-origins']: {
      body: () => Promise.resolve({ origin: origin(), allowedWidgets: ['booking', 'intake'] }),
    },
    ['DELETE /api/v1/admin/website/embed-origins/:id']: {
      record: 'websiteOrigin',
      body: {},
    },
    // FIR-70: a visitor's form marked handled.
    ['PATCH /api/v1/admin/website-inquiries/:id']: {
      record: 'websiteInquiry',
      body: { status: 'HANDLED' },
    },
  };
}
