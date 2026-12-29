import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { PublicPlan, PublicPlanList } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';

// FIR-70 H05: the website's Packages & Pricing reads the active plans here, signed out.
const fx = inject('fixtures');
const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const tag = randomUUID().slice(0, 8).toUpperCase();
const ACTIVE = `WEB_ACTIVE_${tag}`;
const INACTIVE = `WEB_RETIRED_${tag}`;

let app: INestApplication;

beforeAll(async () => {
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    await tx.platformPlan.create({
      data: {
        code: ACTIVE,
        name: 'Website Test Plan',
        basePriceCents: 12_345,
        includedSeats: 3,
        maxSeats: 6,
        overagePriceCentsPerSeat: 2_500,
        includedLocations: 1,
        displayOrder: 1_000_000,
        isActive: true,
        features: {
          create: [
            {
              featureKey: 'first',
              label: 'First line',
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
              featureKey: 'second',
              label: 'Second line',
              createdAt: new Date('2026-01-01T00:00:00.001Z'),
            },
          ],
        },
      },
    });
    await tx.platformPlan.create({
      data: {
        code: INACTIVE,
        name: 'Retired Test Plan',
        basePriceCents: 100,
        includedSeats: 1,
        maxSeats: 1,
        includedLocations: 1,
        displayOrder: 901,
        isActive: false,
        features: { create: [{ featureKey: 'old', label: 'Old line' }] },
      },
    });
  });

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
});

afterAll(async () => {
  await app.close();
  await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.platformPlan.deleteMany({ where: { code: { in: [ACTIVE, INACTIVE] } } }),
  );
  await owner.$disconnect();
});

describe('GET /api/v1/public/plans', () => {
  it('lists an active plan to a signed-out visitor, with its feature lines in order', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/public/plans').expect(200);
    const { items } = PublicPlanList.parse(res.body);
    const plan = items.find((p) => p.code === ACTIVE);
    expect(plan).toEqual({
      code: ACTIVE,
      name: 'Website Test Plan',
      priceCents: 12_345,
      billingCycle: 'MONTHLY',
      includedSeats: 3,
      maxSeats: 6,
      seatPriceCents: 2_500,
      includedLocations: 1,
      features: ['First line', 'Second line'],
    });
  });

  it('never lists an inactive (retired) plan', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/public/plans').expect(200);
    const { items } = PublicPlanList.parse(res.body);
    expect(items.map((p) => p.code)).not.toContain(INACTIVE);
  });

  it('returns only the public plan fields: no ids, firms, subscriptions or counts', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/public/plans').expect(200);
    const body = res.body as { items: Record<string, unknown>[] };
    expect(Object.keys(body)).toEqual(['items']);
    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual(Object.keys(PublicPlan.shape).sort());
    }
  });

  it('lists plans in display order', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/public/plans').expect(200);
    const codes = PublicPlanList.parse(res.body).items.map((p) => p.code);
    expect(codes).toContain(ACTIVE);
    // Other test files add active plans at the same time, so compare with the stored order of the
    // plans returned, not with a fixed last place.
    const stored = await runInScope(owner, { kind: 'platform' }, (tx) =>
      tx.platformPlan.findMany({
        where: { code: { in: codes } },
        select: { code: true, displayOrder: true, basePriceCents: true },
      }),
    );
    const rank = new Map(stored.map((p) => [p.code, [p.displayOrder, p.basePriceCents] as const]));
    const keys = codes.map((code) => rank.get(code) ?? [Infinity, Infinity]);
    for (let i = 1; i < keys.length; i++) {
      const [order, price] = keys[i]!;
      const [prevOrder, prevPrice] = keys[i - 1]!;
      expect(order > prevOrder || (order === prevOrder && price >= prevPrice)).toBe(true);
    }
  });
});
