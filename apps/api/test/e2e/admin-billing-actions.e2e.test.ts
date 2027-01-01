import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  BillingPaymentIssuesPage,
  BillingInvoiceDetail,
  PlatformPaymentAttemptItem,
  PlatformDisputeItem,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const BASE = '/api/v1/admin/billing';
const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.67.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .set('x-forwarded-for', viewer())
    .send({ email })
    .expect(200);
  const token = (res.body as { token: string }).token;
  tokens.set(email, token);
  return token;
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
async function call(
  method: Method,
  path: string,
  body?: object,
  email = fx.users.admin.email,
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`${BASE}${path}`)
    .set('authorization', `Bearer ${await tokenFor(email)}`)
    .set('x-forwarded-for', viewer());
  return body === undefined ? req : req.send(body);
}

const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};

const testIds = {
  invoice: randomUUID(),
  dispute: randomUUID(),
  testFirm: randomUUID(),
};

beforeAll(async () => {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: () => Promise.resolve() })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    // Dedicated firm for test actions
    await tx.business.create({
      data: {
        id: testIds.testFirm,
        slug: `firm-act-${testIds.testFirm.slice(0, 8)}`,
        name: 'Action Test Firm',
        status: 'ACTIVE',
      },
    });

    const plan =
      (await tx.platformPlan.findFirst()) ??
      (await tx.platformPlan.create({
        data: {
          code: 'TEAMFIRM',
          name: 'TeamFirm',
          basePriceCents: 19900,
          includedSeats: 5,
          maxSeats: 10,
          includedLocations: 1,
          displayOrder: 1,
          isActive: true,
        },
      }));
    await tx.platformFirmSubscription.create({
      data: {
        businessId: testIds.testFirm,
        planId: plan.id,
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        seatsIncluded: plan.includedSeats,
        locationsIncluded: plan.includedLocations,
      },
    });

    // Create an overdue invoice for testFirm
    const now = new Date();
    const invoiceDate = new Date(now.getTime() - 30 * 86_400_000);
    const dueDate = new Date(now.getTime() - 5 * 86_400_000);
    await tx.platformInvoice.create({
      data: {
        id: testIds.invoice,
        businessId: testIds.testFirm,
        invoiceDate,
        dueDate,
        billToName: 'Action Test Contact',
        billToEmail: 'test-action@firm.test',
        createdByUserId: fx.users.admin.id,
        lines: {
          create: [
            {
              description: 'Team Subscription',
              quantity: 1,
              unitCents: 20_000,
              taxRateBps: 0,
              sortOrder: 0,
            },
          ],
        },
      },
    });
    await tx.platformInvoice.update({
      where: { id: testIds.invoice },
      data: { status: 'SENT', sentAt: invoiceDate },
    });

    // Create a Dispute for testFirm
    await tx.platformDispute.create({
      data: {
        id: testIds.dispute,
        businessId: testIds.testFirm,
        invoiceId: testIds.invoice,
        processorRef: `dp_act_${testIds.dispute.slice(0, 8)}`,
        amountCents: 20_000,
        currency: 'usd',
        status: 'NEEDS_RESPONSE',
        reason: 'FRAUDULENT',
        evidenceDueBy: new Date(now.getTime() + 7 * 86_400_000),
        createdByUserId: fx.users.admin.id,
      },
    });
  });
});

afterAll(async () => {
  await app.close();
  await owner.$disconnect();
});

describe('SA-BIL-A2 Payment Issues & Action Endpoints', () => {
  it('GET /payment-issues lists issues and provides summary counts (SA-BIL-A2)', async () => {
    const res = await call('get', '/payment-issues');
    const page = BillingPaymentIssuesPage.parse(ok(res));

    expect(page.summary).toMatchObject({
      total: expect.any(Number),
      overdue: expect.any(Number),
      failed: expect.any(Number),
      disputes: expect.any(Number),
    });
    expect(page.items.length).toBeGreaterThan(0);

    // Test filter by DISPUTES
    const disputeRes = await call('get', '/payment-issues?issueType=DISPUTES');
    const disputePage = BillingPaymentIssuesPage.parse(ok(disputeRes));
    expect(disputePage.items.every((i) => i.kind === 'DISPUTE')).toBe(true);
  });

  it('POST /invoices/:id/retry records attempts and enforces 4-attempt cap (SA-BIL-A2a, A2b)', async () => {
    // Attempt 1
    const r1 = ok(await call('post', `/invoices/${testIds.invoice}/retry`)) as {
      attempt: PlatformPaymentAttemptItem;
      invoice: BillingInvoiceDetail;
    };
    expect(r1.attempt.attemptNumber).toBe(1);
    expect(r1.attempt.status).toBe('FAILED');

    // Attempt 2
    const r2 = ok(await call('post', `/invoices/${testIds.invoice}/retry`)) as {
      attempt: PlatformPaymentAttemptItem;
    };
    expect(r2.attempt.attemptNumber).toBe(2);

    // Attempt 3
    const r3 = ok(await call('post', `/invoices/${testIds.invoice}/retry`)) as {
      attempt: PlatformPaymentAttemptItem;
    };
    expect(r3.attempt.attemptNumber).toBe(3);

    // Attempt 4
    const r4 = ok(await call('post', `/invoices/${testIds.invoice}/retry`)) as {
      attempt: PlatformPaymentAttemptItem;
    };
    expect(r4.attempt.attemptNumber).toBe(4);

    // Attempt 5 (exceeds cap -> 409 RETRY_LIMIT_EXCEEDED)
    const r5 = await call('post', `/invoices/${testIds.invoice}/retry`);
    expect(r5.status).toBe(409);
    expect((r5.body as { error: { code: string } }).error.code).toBe('RETRY_LIMIT_EXCEEDED');

    // Check GET /invoices/:id/attempts
    const attempts = ok(
      await call('get', `/invoices/${testIds.invoice}/attempts`),
    ) as PlatformPaymentAttemptItem[];
    expect(attempts).toHaveLength(4);
    expect(attempts.map((a) => a.attemptNumber)).toEqual([1, 2, 3, 4]);
  });

  it('POST /invoices/:id/send-failure-email & /contact-firm actions (SA-BIL-A2c, A2d)', async () => {
    ok(
      await call('post', `/invoices/${testIds.invoice}/send-failure-email`, {
        recipientEmail: 'owner@testfirm.test',
      }),
    );
    ok(await call('post', `/invoices/${testIds.invoice}/contact-firm`));
  });

  it('POST /firms/:id/suspend & /cancel manual actions with reason (SA-BIL-A2e)', async () => {
    // Suspend
    ok(
      await call('post', `/firms/${testIds.testFirm}/suspend`, {
        reason: 'Payment retry attempts exhausted',
      }),
    );
    const sub = await owner.platformFirmSubscription.findFirst({
      where: { businessId: testIds.testFirm },
    });
    expect(sub?.status).toBe('SUSPENDED');
    expect(sub?.suspendedReason).toBe('Payment retry attempts exhausted');

    // Cancel
    ok(
      await call('post', `/firms/${testIds.testFirm}/cancel`, {
        reason: 'Firm requested closure',
      }),
    );
    const cancelledSub = await owner.platformFirmSubscription.findFirst({
      where: { businessId: testIds.testFirm },
    });
    expect(cancelledSub?.status).toBe('CANCELLED');
    expect(cancelledSub?.cancelReason).toBe('Firm requested closure');
  });

  it('Disputes lifecycle endpoints (SA-BIL-A2f, A2g)', async () => {
    // List disputes
    const list = ok(await call('get', '/disputes')) as PlatformDisputeItem[];
    expect(list.length).toBeGreaterThan(0);

    // Detail dispute
    const detail = ok(await call('get', `/disputes/${testIds.dispute}`)) as PlatformDisputeItem;
    expect(detail.id).toBe(testIds.dispute);

    // Add note
    const noted = ok(
      await call('post', `/disputes/${testIds.dispute}/notes`, {
        notes: 'Contacted firm regarding transaction legitimacy',
      }),
    ) as PlatformDisputeItem;
    expect(noted.notes).toContain('Contacted firm regarding transaction');

    // Upload evidence
    const evidence = ok(
      await call('post', `/disputes/${testIds.dispute}/evidence`, {
        name: 'invoice-copy.pdf',
        url: 'https://storage.firmivra.com/disputes/invoice-copy.pdf',
        description: 'Signed billing agreement and invoice record',
      }),
    ) as PlatformDisputeItem;
    expect(evidence.evidence).toHaveLength(1);

    // Challenge dispute
    const challenged = ok(
      await call('post', `/disputes/${testIds.dispute}/challenge`, {
        reason: 'Firm confirmed active utilization of service',
      }),
    ) as PlatformDisputeItem;
    expect(challenged.status).toBe('UNDER_REVIEW');

    // Sync dispute
    ok(await call('post', `/disputes/${testIds.dispute}/sync`));

    // Accept dispute
    const accepted = ok(
      await call('post', `/disputes/${testIds.dispute}/accept`, {
        reason: 'Authorized refund of disputed amount',
      }),
    ) as PlatformDisputeItem;
    expect(accepted.status).toBe('ACCEPTED');
    expect(accepted.closedAt).not.toBeNull();
  });
});
