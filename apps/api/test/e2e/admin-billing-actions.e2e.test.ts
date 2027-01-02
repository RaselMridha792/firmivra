import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { BillingPaymentIssuesPage, PlatformDisputeItem } from '@firmivra/types';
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

  it('offers no payment retry or failure email, and records no attempt', async () => {
    expect((await call('post', `/invoices/${testIds.invoice}/retry`, {})).status).toBe(404);
    expect((await call('post', `/invoices/${testIds.invoice}/send-failure-email`, {})).status).toBe(
      404,
    );
    expect(ok(await call('get', `/invoices/${testIds.invoice}/attempts`))).toEqual([]);
  });

  it('POST /invoices/:id/contact-firm marks the firm contacted (SA-BIL-A2d)', async () => {
    ok(await call('post', `/invoices/${testIds.invoice}/contact-firm`));
  });

  it('suspends and closes a firm only through the shared firm action (SA-BIL-A2e)', async () => {
    expect(
      (await call('post', `/firms/${testIds.testFirm}/suspend`, { reason: 'Unpaid' })).status,
    ).toBe(404);
    expect(
      (await call('post', `/firms/${testIds.testFirm}/cancel`, { reason: 'Unpaid' })).status,
    ).toBe(404);

    const firmAction = async (action: 'suspend' | 'close', reason: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/admin/firms/${testIds.testFirm}/${action}`)
        .set('authorization', `Bearer ${await tokenFor(fx.users.admin.email)}`)
        .set('x-forwarded-for', viewer())
        .send({ reason });
    const firm = () =>
      runInScope(owner, { kind: 'platform' }, (tx) =>
        tx.business.findUniqueOrThrow({
          where: { id: testIds.testFirm },
          select: { status: true, platformFirmSubscription: { select: { status: true } } },
        }),
      );

    ok(await firmAction('suspend', 'Invoices unpaid'));
    expect(await firm()).toEqual({
      status: 'SUSPENDED',
      platformFirmSubscription: { status: 'SUSPENDED' },
    });
    ok(await firmAction('close', 'Firm asked to close'));
    expect(await firm()).toEqual({
      status: 'CLOSED',
      platformFirmSubscription: { status: 'CANCELLED' },
    });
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
