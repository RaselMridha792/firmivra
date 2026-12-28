import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { type TxClient, createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { CrmDemoList } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { type Env, loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';
import {
  DEMO_REQUEST_LIMITS,
  DEMO_TOPIC,
} from '../../src/public-demo-requests/public-demo-requests.service.js';

// FIR-70 H07: the website's Schedule Demo, signed out. Synthetic visitors only.
const fx = inject('fixtures');
const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const tag = randomUUID().slice(0, 8);
const emailOf = (n: string) => `demo-${n}@${tag}.example.test`;

const hex = (bytes: number) => randomBytes(bytes).toString('hex');
/** A visitor on a network of its own (a random ULA /48), so tests never share a limit. */
const newNet = () => `fd${hex(1)}:${hex(2)}:${hex(2)}`;
const newIp = (net = newNet()) => `${net}:${hex(2)}::1`;

let app: INestApplication;
let env: Env;
let origin: string;
let adminToken: string;

const asOwner = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(owner, { kind: 'platform' }, fn);

const form = (n: string, extra: Record<string, unknown> = {}) => ({
  timeOfDay: 'MORNING',
  timeZone: 'America/New_York',
  name: `Alex Example ${n}`,
  email: emailOf(n),
  phone: '(555) 010-0199',
  ...extra,
});

const send = (body: object, ip = newIp()) =>
  request(app.getHttpServer())
    .post('/api/v1/public/demo-requests')
    .set('origin', origin)
    .set('x-forwarded-for', `${ip}, 10.0.0.5`)
    .send(body);

const contactsOf = (email: string) =>
  asOwner((tx) =>
    tx.salesContact.findMany({
      where: { emailNormalized: email.toLowerCase() },
      include: { demoRequests: true },
    }),
  );

beforeAll(async () => {
  env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  origin = new URL(env.APP_BASE_URL).origin;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: () => Promise.resolve() })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.init();
  app = nest;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email: fx.users.admin.email })
    .expect(200);
  adminToken = (res.body as { token: string }).token;
});

afterAll(async () => {
  await app.close();
  await asOwner(async (tx) => {
    const where = { contact: { emailNormalized: { endsWith: `@${tag}.example.test` } } };
    await tx.salesDemoRequest.deleteMany({ where });
    await tx.salesContact.deleteMany({
      where: { emailNormalized: { endsWith: `@${tag}.example.test` } },
    });
  });
  await owner.$disconnect();
});

describe('POST /api/v1/public/demo-requests', () => {
  it('adds a sales contact and a PENDING demo request, shown in Leads & CRM > Demos', async () => {
    const res = await send(form('new')).expect(200);
    expect(res.body).toEqual({ ok: true });

    const [contact, ...others] = await contactsOf(emailOf('new'));
    expect(others).toEqual([]);
    expect(contact).toMatchObject({
      name: 'Alex Example new',
      email: emailOf('new'),
      phone: '+15550100199',
      createdByUserId: null,
    });
    expect(contact?.demoRequests).toHaveLength(1);
    expect(contact?.demoRequests[0]).toMatchObject({
      status: 'PENDING',
      topic: DEMO_TOPIC,
      preferredTime: 'Morning (America/New_York)',
      opportunityId: null,
      createdByUserId: null,
    });

    const list = await request(app.getHttpServer())
      .get('/api/v1/admin/crm/demos?status=PENDING')
      .set('authorization', `Bearer ${adminToken}`)
      .expect(200);
    const demo = CrmDemoList.parse(list.body).items.find((d) => d.contact.id === contact?.id);
    expect(demo).toMatchObject({ status: 'PENDING', preferredTime: 'Morning (America/New_York)' });
  });

  it('reuses the contact with that email and never changes it', async () => {
    await send(form('again', { phone: '' })).expect(200);
    await send(
      form('again', {
        name: 'Someone Else',
        email: emailOf('again').toUpperCase(),
        timeOfDay: 'EVENING',
        timeZone: 'UTC',
        phone: '+44 20 7946 0000',
      }),
    ).expect(200);

    const [contact, ...others] = await contactsOf(emailOf('again'));
    expect(others).toEqual([]);
    expect(contact).toMatchObject({ name: 'Alex Example again', phone: null });
    const times = contact?.demoRequests.map((d) => d.preferredTime).sort();
    expect(times).toEqual(['Evening (UTC)', 'Morning (America/New_York)']);
    const second = contact?.demoRequests.find((d) => d.preferredTime === 'Evening (UTC)');
    expect(second?.notes).toContain('Name given: Someone Else');
    expect(second?.notes).toContain('Phone given: +442079460000');
  });

  it('writes a platform audit row without the visitor details', async () => {
    await send(form('audit')).expect(200);
    const [contact] = await contactsOf(emailOf('audit'));
    const rows = await asOwner((tx) =>
      tx.auditLog.findMany({
        where: { action: 'crm_demo.requested_on_website', entityId: contact?.demoRequests[0]?.id },
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ businessId: null, entityType: 'sales_demo_request' });
    const meta = JSON.stringify(rows[0]?.metadata);
    expect(meta).not.toContain(emailOf('audit'));
    expect(meta).not.toContain('Alex');
  });

  it('refuses a missing time, a time zone not offered, a bad email or phone, and extra fields', async () => {
    const bad = [
      form('bad', { timeOfDay: undefined }),
      form('bad', { timeZone: 'Europe/Paris' }),
      form('bad', { email: 'not-an-email' }),
      form('bad', { phone: 'call me' }),
      form('bad', { name: '' }),
      form('bad', { name: 'x'.repeat(121) }),
      // Characters the sales contact's table refuses: 400 here, not a server error.
      form('bad', { name: 'Al\u00adex' }),
      form('bad', { name: '\u200e\u200e' }),
      form('bad', { status: 'SCHEDULED' }),
    ];
    for (const body of bad) {
      const res = await send(body);
      expect([res.status, res.body]).toMatchObject([400, { error: { code: 'VALIDATION_FAILED' } }]);
    }
    expect(await contactsOf(emailOf('bad'))).toEqual([]);
  });

  it('answers a filled honeypot the same way and keeps nothing', async () => {
    const res = await send(form('trap', { website: 'https://spam.example' })).expect(200);
    expect(res.body).toEqual({ ok: true });
    expect(await contactsOf(emailOf('trap'))).toEqual([]);
  });

  it('stops a burst from one IP and from one network, with one answer', async () => {
    const limits = { ...DEMO_REQUEST_LIMITS };
    DEMO_REQUEST_LIMITS.perIpPerHour = 2;
    DEMO_REQUEST_LIMITS.perNetworkPerHour = 3;
    try {
      const net = newNet();
      const ip = newIp(net);
      await send(form('burst1'), ip).expect(200);
      await send(form('burst2'), ip).expect(200);
      const third = await send(form('burst3'), ip);
      expect([third.status, third.body]).toMatchObject([429, { error: { code: 'RATE_LIMITED' } }]);
      await send(form('burst4'), newIp(net)).expect(200);
      await send(form('burst5'), newIp(net)).expect(429);
      expect(await contactsOf(emailOf('burst3'))).toEqual([]);
      expect(await contactsOf(emailOf('burst5'))).toEqual([]);
    } finally {
      Object.assign(DEMO_REQUEST_LIMITS, limits);
    }
  });

  it('takes JSON only from the site itself, like every public POST', async () => {
    for (const from of ['https://attacker.example', new URL(env.ADMIN_BASE_URL).origin]) {
      const res = await send(form('cross')).set('origin', from);
      expect([res.status, res.body]).toMatchObject([
        403,
        { error: { code: 'ORIGIN_NOT_ALLOWED' } },
      ]);
    }
    expect(await contactsOf(emailOf('cross'))).toEqual([]);
  });
});
