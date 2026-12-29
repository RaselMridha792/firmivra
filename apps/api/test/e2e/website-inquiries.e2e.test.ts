import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { type TxClient, createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { WebsiteInquiry, WebsiteInquiryList } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { type Env, loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';
import { INQUIRY_LIMITS } from '../../src/website-inquiries/website-inquiries.service.js';

// FIR-70 H08, H11, H12, H13: the website's forms, signed out, and Super Admin's list of them.
// Synthetic visitors only.
const fx = inject('fixtures');
const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const tag = randomUUID().slice(0, 8);
const domain = `${tag}.example.test`;
const emailOf = (n: string) => `inq-${n}@${domain}`;

const hex = (bytes: number) => randomBytes(bytes).toString('hex');
/** A visitor on a network of its own (a random ULA /48), so tests never share a limit. */
const newNet = () => `fd${hex(1)}:${hex(2)}:${hex(2)}`;
const newIp = (net = newNet()) => `${net}:${hex(2)}::1`;

let app: INestApplication;
let env: Env;
let origin: string;
let adminToken: string;
let ownerToken: string;

const asOwner = <T>(fn: (tx: TxClient) => Promise<T>) =>
  runInScope(owner, { kind: 'platform' }, fn);

const faq = (n: string, extra: Record<string, unknown> = {}) => ({
  kind: 'FAQ_QUESTION',
  name: `Alex Example ${n}`,
  email: emailOf(n),
  phone: '(555) 010-0199',
  message: 'Can my team share one client list?',
  ...extra,
});

const integration = (n: string, extra: Record<string, unknown> = {}) => ({
  kind: 'INTEGRATION_REQUEST',
  firstName: 'Alex',
  lastName: `Example ${n}`,
  email: emailOf(n),
  businessName: 'Example Books LLC',
  noAccount: false,
  accountEmail: `owner-${n}@${domain}`,
  productName: 'Example Ledger',
  details: 'Sync invoices both ways.',
  websiteUrl: 'https://ledger.example.test/product',
  ...extra,
});

const send = (body: object, ip = newIp()) =>
  request(app.getHttpServer())
    .post('/api/v1/public/inquiries')
    .set('origin', origin)
    .set('x-forwarded-for', `${ip}, 10.0.0.5`)
    .send(body);

const rowsOf = (email: string) =>
  asOwner((tx) => tx.websiteInquiry.findMany({ where: { email }, orderBy: { createdAt: 'asc' } }));

const asAdmin = (req: request.Test) => req.set('authorization', `Bearer ${adminToken}`);
const list = async (query = '') =>
  WebsiteInquiryList.parse(
    (
      await asAdmin(
        request(app.getHttpServer()).get(`/api/v1/admin/website-inquiries${query}`),
      ).expect(200)
    ).body,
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
  const token = async (email: string) =>
    (
      (await request(app.getHttpServer()).post('/api/v1/dev/token').send({ email }).expect(200))
        .body as { token: string }
    ).token;
  adminToken = await token(fx.users.admin.email);
  ownerToken = await token(fx.users.ownerA.email);
});

afterAll(async () => {
  await app.close();
  await asOwner((tx) =>
    tx.websiteInquiry.deleteMany({
      where: {
        OR: [
          { email: { endsWith: `@${domain}` } },
          { phone: { in: ['+15550100142', '+15550100143'] } },
        ],
      },
    }),
  );
  await owner.$disconnect();
});

describe('POST /api/v1/public/inquiries', () => {
  it('keeps each form as a NEW website inquiry, shown to Super Admin', async () => {
    await send(faq('faq')).expect(200);
    await send({
      kind: 'CONTACT',
      name: 'Alex Contact',
      firmName: '',
      email: emailOf('contact'),
      topic: 'pricing',
      message: 'Which plan fits three preparers?\nThanks.',
    }).expect(200);
    await send({
      kind: 'SUPPORT',
      category: 'account-access',
      name: 'Alex Support',
      email: emailOf('support'),
      message: 'My sign-in code does not arrive.',
    }).expect(200);
    const callback = await send({
      kind: 'CALLBACK',
      name: 'Alex Callback',
      phone: '555-010-0142',
      email: emailOf('callback'),
      preferredTime: 'afternoon',
    }).expect(200);
    expect(callback.body).toEqual({ ok: true });
    await send(integration('int')).expect(200);

    expect(await rowsOf(emailOf('faq'))).toMatchObject([
      { kind: 'FAQ_QUESTION', name: 'Alex Example faq', phone: '+15550100199', status: 'NEW' },
    ]);
    expect(await rowsOf(emailOf('contact'))).toMatchObject([
      { kind: 'CONTACT', firmName: null, topic: 'Packages & pricing' },
    ]);
    expect(await rowsOf(emailOf('support'))).toMatchObject([
      {
        kind: 'CONTACT',
        topic: 'Support: Account access',
        message: 'My sign-in code does not arrive.',
      },
    ]);
    expect(await rowsOf(emailOf('callback'))).toMatchObject([
      { kind: 'CALLBACK', phone: '+15550100142', topic: 'Afternoon', message: null },
    ]);
    expect(await rowsOf(emailOf('int'))).toMatchObject([
      {
        kind: 'INTEGRATION_REQUEST',
        name: 'Alex Example int',
        firmName: 'Example Books LLC',
        accountEmail: `owner-int@${domain}`,
        productName: 'Example Ledger',
        message: 'Sync invoices both ways.',
        websiteUrl: 'https://ledger.example.test/product',
      },
    ]);

    const integrations = await list('?kind=INTEGRATION_REQUEST&status=NEW');
    expect(integrations.items.every((i) => i.kind === 'INTEGRATION_REQUEST')).toBe(true);
    expect(integrations.items.map((i) => i.email)).toContain(emailOf('int'));
    const all = await list();
    const mine = all.items.filter((i) => i.email?.endsWith(`@${domain}`));
    expect(mine.map((i) => i.kind).sort()).toEqual([
      'CALLBACK',
      'CONTACT',
      'CONTACT',
      'FAQ_QUESTION',
      'INTEGRATION_REQUEST',
    ]);
  });

  it('takes a callback with no email or time, and an integration request with no account yet', async () => {
    await send({ kind: 'CALLBACK', name: 'Alex Phone', phone: '+1 555 010 0143' }).expect(200);
    await send(integration('noacc', { noAccount: true, accountEmail: '', websiteUrl: '' })).expect(
      200,
    );
    const [callback] = await asOwner((tx) =>
      tx.websiteInquiry.findMany({ where: { phone: '+15550100143' } }),
    );
    expect(callback).toMatchObject({ kind: 'CALLBACK', email: null, topic: null });
    expect(await rowsOf(emailOf('noacc'))).toMatchObject([
      { accountEmail: null, websiteUrl: null },
    ]);
  });

  it('writes a platform audit row without the visitor details', async () => {
    await send(faq('audit')).expect(200);
    const [row] = await rowsOf(emailOf('audit'));
    const audits = await asOwner((tx) =>
      tx.auditLog.findMany({ where: { action: 'website_inquiry.received', entityId: row?.id } }),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      businessId: null,
      entityType: 'website_inquiry',
      metadata: { kind: 'FAQ_QUESTION', form: 'FAQ_QUESTION' },
    });
    const meta = JSON.stringify(audits[0]?.metadata);
    expect(meta).not.toContain(emailOf('audit'));
    expect(meta).not.toContain('Alex');
  });

  it('refuses missing or bad fields, unknown kinds and fields, and text the table refuses', async () => {
    const bad = [
      faq('bad', { kind: 'NEWSLETTER' }),
      faq('bad', { name: '' }),
      faq('bad', { name: 'x'.repeat(121) }),
      faq('bad', { email: 'not-an-email' }),
      faq('bad', { phone: 'call me' }),
      faq('bad', { message: 'y'.repeat(2001) }),
      faq('bad', { message: 'soft\u00ADhyphen' }),
      faq('bad', { name: '\u200E\uFE0F' }),
      faq('bad', { status: 'HANDLED' }),
      { kind: 'CONTACT', name: 'A', email: emailOf('bad'), topic: 'jobs', message: 'Hi' },
      { kind: 'SUPPORT', category: 'other', name: 'A', email: emailOf('bad'), message: 'Hi' },
      { kind: 'CALLBACK', name: 'A', email: emailOf('bad'), preferredTime: 'evening', phone: '5' },
      integration('bad', { accountEmail: '' }),
      integration('bad', { noAccount: true }),
      integration('bad', { websiteUrl: 'ftp://ledger.example.test' }),
      integration('bad', { details: 'z'.repeat(1001) }),
      integration('bad', { firstName: 'a'.repeat(60), lastName: 'b'.repeat(60) }),
    ];
    for (const body of bad) {
      const res = await send(body);
      expect([res.status, res.body]).toMatchObject([400, { error: { code: 'VALIDATION_FAILED' } }]);
    }
    expect(await rowsOf(emailOf('bad'))).toEqual([]);
  });

  it('answers a filled honeypot the same way and keeps nothing', async () => {
    const res = await send(faq('trap', { website: 'https://spam.example' })).expect(200);
    expect(res.body).toEqual({ ok: true });
    expect(await rowsOf(emailOf('trap'))).toEqual([]);
  });

  it('stops a burst from one IP and from one network, with one answer', async () => {
    const limits = { ...INQUIRY_LIMITS };
    INQUIRY_LIMITS.perIpPerHour = 2;
    INQUIRY_LIMITS.perNetworkPerHour = 3;
    try {
      const net = newNet();
      const ip = newIp(net);
      await send(faq('burst1'), ip).expect(200);
      await send(faq('burst2'), ip).expect(200);
      const third = await send(faq('burst3'), ip);
      expect([third.status, third.body]).toMatchObject([429, { error: { code: 'RATE_LIMITED' } }]);
      await send(faq('burst4'), newIp(net)).expect(200);
      await send(faq('burst5'), newIp(net)).expect(429);
      expect(await rowsOf(emailOf('burst3'))).toEqual([]);
      expect(await rowsOf(emailOf('burst5'))).toEqual([]);
    } finally {
      Object.assign(INQUIRY_LIMITS, limits);
    }
  });

  it('takes JSON only from the site itself, like every public POST', async () => {
    for (const from of ['https://attacker.example', new URL(env.ADMIN_BASE_URL).origin]) {
      const res = await send(faq('cross')).set('origin', from);
      expect([res.status, res.body]).toMatchObject([
        403,
        { error: { code: 'ORIGIN_NOT_ALLOWED' } },
      ]);
    }
    expect(await rowsOf(emailOf('cross'))).toEqual([]);
  });
});

describe('Super Admin /api/v1/admin/website-inquiries', () => {
  it('marks an inquiry handled and back, with an audit row each time', async () => {
    await send(faq('handle')).expect(200);
    const [row] = await rowsOf(emailOf('handle'));
    const patch = (status: string) =>
      asAdmin(
        request(app.getHttpServer()).patch(`/api/v1/admin/website-inquiries/${row?.id}`),
      ).send({ status });

    const handled = WebsiteInquiry.parse((await patch('HANDLED').expect(200)).body);
    expect(handled).toMatchObject({ status: 'HANDLED', email: emailOf('handle') });
    expect(handled.handledAt).not.toBeNull();
    const [stored] = await rowsOf(emailOf('handle'));
    expect(stored?.handledByUserId).toBe(fx.users.admin.id);
    expect((await list('?status=HANDLED')).items.map((i) => i.id)).toContain(row?.id);
    expect((await list('?status=NEW')).items.map((i) => i.id)).not.toContain(row?.id);

    const reopened = WebsiteInquiry.parse((await patch('NEW').expect(200)).body);
    expect(reopened).toMatchObject({ status: 'NEW', handledAt: null });

    const audits = await asOwner((tx) =>
      tx.auditLog.findMany({
        where: { action: 'website_inquiry.status_changed', entityId: row?.id },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audits.map((a) => a.metadata)).toEqual([
      { from: 'NEW', to: 'HANDLED' },
      { from: 'HANDLED', to: 'NEW' },
    ]);
    expect(audits[0]).toMatchObject({ businessId: null, actorUserId: fx.users.admin.id });
  });

  it('refuses a bad status, a bad id and an unknown id', async () => {
    const [row] = await rowsOf(emailOf('handle'));
    const patch = (id: string, body: object) =>
      asAdmin(request(app.getHttpServer()).patch(`/api/v1/admin/website-inquiries/${id}`)).send(
        body,
      );
    await patch(row?.id ?? '', { status: 'DONE' }).expect(400);
    await patch(row?.id ?? '', { status: 'HANDLED', name: 'Changed' }).expect(400);
    await patch('not-a-uuid', { status: 'HANDLED' }).expect(400);
    const missing = await patch(randomUUID(), { status: 'HANDLED' });
    expect([missing.status, missing.body]).toMatchObject([404, { error: { code: 'NOT_FOUND' } }]);
    await asAdmin(
      request(app.getHttpServer()).get('/api/v1/admin/website-inquiries?kind=SUPPORT'),
    ).expect(400);
  });

  it("is for Super Admins only: a firm user's session is not valid here (401, like every admin path)", async () => {
    const server = app.getHttpServer();
    await request(server).get('/api/v1/admin/website-inquiries').expect(401);
    await request(server)
      .get('/api/v1/admin/website-inquiries')
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(401);
    const [row] = await rowsOf(emailOf('faq'));
    await request(server)
      .patch(`/api/v1/admin/website-inquiries/${row?.id}`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ status: 'HANDLED' })
      .expect(401);
    const [after] = await rowsOf(emailOf('faq'));
    expect(after?.status).toBe('NEW');
  });
});
