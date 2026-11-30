import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { EmbedOriginsListResponse, PlatformEmbedOriginItem } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const BASE = '/api/v1/admin/website/embed-origins';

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
    [method](path.startsWith('/api/v1') ? path : `${BASE}${path}`)
    .set('authorization', `Bearer ${await tokenFor(email)}`)
    .set('x-forwarded-for', viewer());
  return body === undefined ? req : req.send(body);
}

const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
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
});

afterAll(async () => {
  await app.close();
});

describe('Super Admin Website Management: Embed Origins API', () => {
  it('GET /admin/website/embed-origins lists authorized origins', async () => {
    const res = await call('get', '');
    const data = EmbedOriginsListResponse.parse(ok(res));
    expect(data.items).toBeInstanceOf(Array);
  });

  it('POST /admin/website/embed-origins creates an authorized origin and rejects duplicates and invalid syntax', async () => {
    const origin = `https://site-${randomUUID().slice(0, 8)}.example.test`;
    const res = await call('post', '', {
      origin,
      firmSlug: 'lvp',
      firmName: 'LVP Accounting & Taxes',
      allowedWidgets: ['booking', 'intake'],
      notes: 'Main WordPress portal embed',
    });
    const created = PlatformEmbedOriginItem.parse(ok(res, 201));
    expect(created.origin).toBe(origin);
    expect(created.firmSlug).toBe('lvp');
    expect(created.status).toBe('ACTIVE');

    // Duplicate check
    const dupRes = await call('post', '', {
      origin,
      firmSlug: 'lvp',
    });
    expect(dupRes.status).toBe(409);
    expect((dupRes.body as { error: { code: string } }).error.code).toBe('ORIGIN_ALREADY_EXISTS');

    // Syntax validation: reject non-bare HTTPS
    for (const bad of [
      'http://insecure.test',
      'https://wildcard.*.test',
      'https://haspath.test/book',
      'https://trailing.test/',
    ]) {
      const badRes = await call('post', '', { origin: bad });
      expect(badRes.status).toBe(400);
    }

    // Public endpoint returns active origin
    const pubRes = await request(app.getHttpServer())
      .get('/api/v1/public/embed-origins')
      .expect(200);
    expect(pubRes.body).toContain(origin);

    // Delete
    await call('delete', `/${created.id}`).then((r) => ok(r, 200));

    // After deletion, origin is gone from public list
    const pubResAfter = await request(app.getHttpServer())
      .get('/api/v1/public/embed-origins')
      .expect(200);
    expect(pubResAfter.body).not.toContain(origin);
  });
});
