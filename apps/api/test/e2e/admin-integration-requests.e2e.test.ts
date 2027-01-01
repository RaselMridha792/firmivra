// End-to-end: Integrations Review 3 (R07, B02, O13). The Super Admin reviews firms' integration
// requests: the list across firms (status, firm, provider or reference), one request with every
// field, its internal note and history, and a change of status and/or note, each audited. Only a
// change to Available or Declined tells the requester: one bell item, sent by the platform's job
// in the firm's own scope, answered once in the audit trail (recipient and event, or why not).
// The firm's own My requests never carries the internal note.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AdminIntegrationRequestDetail,
  IntegrationRequestList,
  IntegrationRequestRow,
  ListAdminIntegrationRequestsResponse,
  NotificationList,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { IntegrationRequestNoticeJob } from '../../src/integrations/integration-request-notice.job.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r07-${key}-${run}@r07.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  leaverA: person('leaver-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const firmNames = {} as Record<'a' | 'b', string>;
/** Every provider name here starts with it, so the list can be narrowed to this run's requests. */
const TAG = `R07 ${run}`;
const NOTE = `Fake internal note ${run}: never for the firm`;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.57.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, work);
  } finally {
    await owner.$disconnect();
  }
}
const inFirm = <T>(firm: 'a' | 'b', work: Parameters<typeof runInScope<T>>[2]) =>
  asOwner({ kind: 'business', businessId: firms[firm] }, work);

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

type Method = 'get' | 'post' | 'patch';
/** A Super Admin call under /api/v1/admin/integrations/requests. */
async function admin(method: Method, path = '', body?: object, email = fx.users.admin.email) {
  const req = request(app.getHttpServer())
    [method](`/api/v1/admin/integrations/requests${path}`)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(email)}`);
  return body === undefined ? req : req.send(body);
}
/** A firm call under /api/v1/business. */
async function firm(method: Method, path: string, who: Who, body?: object, at: 'a' | 'b' = 'a') {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[at])
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const detailOf = async (id: string) =>
  AdminIntegrationRequestDetail.parse(ok(await admin('get', `/${id}`)));
const change = async (id: string, body: object) =>
  AdminIntegrationRequestDetail.parse(ok(await admin('patch', `/${id}`, body)));
const listOf = async (query: string) =>
  ListAdminIntegrationRequestsResponse.parse(ok(await admin('get', `?${query}`)));
/**
 * One run of the notice job for this request. It skips while another test file's run holds its
 * lock (one database, e.g. the retention proof), so try again.
 */
async function notices(id: string) {
  const job = app.get(IntegrationRequestNoticeJob);
  let result = await job.run({ requestIds: [id] });
  for (let i = 0; result.skipped && i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    result = await job.run({ requestIds: [id] });
  }
  return result;
}

/** The bell items about a request, for one person (the requester or anyone else). */
const bellItems = (at: 'a' | 'b', requestId: string, userId?: string) =>
  inFirm(at, (tx) =>
    tx.notification.findMany({
      where: {
        businessId: firms[at],
        entityType: 'integration_request',
        entityId: requestId,
        ...(userId ? { recipientUserId: userId } : {}),
      },
      select: { recipientUserId: true, type: true, category: true, payload: true },
    }),
  );
/** The platform audit rows about a request, oldest first. */
const trailOf = (requestId: string) =>
  asOwner({ kind: 'platform' }, (tx) =>
    tx.auditLog.findMany({
      where: { businessId: null, entityType: 'integration_request', entityId: requestId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        action: true,
        actorUserId: true,
        actorType: true,
        metadata: true,
        subjectBusinessId: true,
        subjectUserId: true,
        parentEventId: true,
        category: true,
      },
    }),
  );
/** Octavia (Dec 24): the Super Admin's bell items about a request, oldest first. */
const adminBell = (requestId: string) =>
  asOwner({ kind: 'platform' }, (tx) =>
    tx.platformNotification.findMany({
      where: {
        sourceType: 'integration_request',
        sourceId: requestId,
        recipientUserId: fx.users.admin.id,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { category: true, type: true, title: true, body: true, businessId: true },
    }),
  );

const ids = {} as Record<'owner' | 'admin' | 'leaver' | 'b', string>;
const send = async (who: Who, providerName: string, at: 'a' | 'b' = 'a') =>
  IntegrationRequestRow.parse(
    ok(
      await firm(
        'post',
        '/integration-requests',
        who,
        {
          providerName,
          websiteUrl: 'https://tool.example.test',
          connectTo: 'Fake: sync contacts and invoices',
          businessReason: 'Fake: we use it every day',
        },
        at,
      ),
      201,
    ),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake R07 ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r07-${key}-${run}`;
      firmNames[key] = `Firm ${slug}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: firmNames[key], status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [at, userId, role, status] of [
    ['a', people.ownerA.id, 'OWNER', 'ACTIVE'],
    ['a', people.adminA.id, 'ADMIN', 'ACTIVE'],
    ['a', people.leaverA.id, 'ADMIN', 'DEACTIVATED'],
    ['b', people.ownerB.id, 'OWNER', 'ACTIVE'],
  ] as const) {
    await inFirm(at, (tx) =>
      tx.membership.create({ data: { businessId: firms[at], userId, role, status } }),
    );
  }

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  ids.owner = (await send(people.ownerA, `${TAG} Gusto`)).id;
  ids.admin = (await send(people.adminA, `${TAG} Karbon`)).id;
  ids.b = (await send(people.ownerB, `${TAG} Canopy`, 'b')).id;
  // A request whose sender has since left the firm (sent while they were an Admin).
  ids.leaver = await inFirm('a', async (tx) => {
    const row = await tx.integrationRequest.create({
      data: {
        businessId: firms.a,
        requestedByUserId: people.leaverA.id,
        providerName: `${TAG} Ignition`,
        connectTo: 'Fake: proposals',
      },
      select: { id: true },
    });
    return row.id;
  });
});

afterAll(async () => {
  await app?.close();
});

describe('access', () => {
  it('needs the Super Admin site’s session; a firm Owner is refused', async () => {
    const anonymous = await request(app.getHttpServer())
      .get('/api/v1/admin/integrations/requests')
      .set('x-forwarded-for', viewer());
    expect(anonymous.status).toBe(401);
    for (const res of [
      await admin('get', '', undefined, people.ownerA.email),
      await admin('get', `/${ids.owner}`, undefined, people.ownerA.email),
      await admin('patch', `/${ids.owner}`, { status: 'AVAILABLE' }, people.ownerA.email),
    ]) {
      expect([401, 403, 404], JSON.stringify(res.body)).toContain(res.status);
    }
    // Nothing changed and nobody was told.
    expect((await detailOf(ids.owner)).status).toBe('NEW');
    expect(await bellItems('a', ids.owner)).toEqual([]);
  });
});

describe('the list and one request (B02)', () => {
  it('lists every firm’s requests newest first, with the firm, the requester and the reference', async () => {
    const page = await listOf(`search=${encodeURIComponent(TAG)}&pageSize=100`);
    expect(page.items.map((r) => r.id)).toEqual([ids.leaver, ids.b, ids.admin, ids.owner]);
    expect(page.total).toBe(4);
    const owner = page.items.find((r) => r.id === ids.owner)!;
    expect(owner).toMatchObject({
      reference: `IR-${ids.owner.replace(/-/g, '').slice(0, 8).toUpperCase()}`,
      firm: { id: firms.a, name: firmNames.a },
      providerName: `${TAG} Gusto`,
      requestedBy: {
        userId: people.ownerA.id,
        name: 'Fake R07 ownerA',
        email: people.ownerA.email,
      },
      status: 'NEW',
      statusChangedAt: null,
    });
    // A Staff or Admin sender is named too (not only firm owners).
    expect(page.items.find((r) => r.id === ids.admin)?.requestedBy.name).toBe('Fake R07 adminA');
    expect(JSON.stringify(page)).not.toContain('internalNote');
  });

  it('filters by firm, by status and by provider or reference', async () => {
    const byFirm = await listOf(`search=${encodeURIComponent(TAG)}&firm=${firms.b}`);
    expect(byFirm.items.map((r) => r.id)).toEqual([ids.b]);
    const byStatus = await listOf(`search=${encodeURIComponent(TAG)}&status=DECLINED`);
    expect(byStatus.items).toEqual([]);
    const byName = await listOf(`search=${encodeURIComponent(`${TAG} karb`)}`);
    expect(byName.items.map((r) => r.id)).toEqual([ids.admin]);
    const reference = byName.items[0]!.reference;
    // A reference is the start of the id, so requests sent in the same minute share it: the list
    // shows each of them, this one among them.
    for (const search of [reference, reference.toLowerCase(), reference.slice(3), ids.admin]) {
      const found = await listOf(`search=${encodeURIComponent(search)}&pageSize=100`);
      expect(
        found.items.map((r) => r.id),
        search,
      ).toContain(ids.admin);
    }
    expect((await admin('get', '?status=SHIPPED')).status).toBe(400);
    expect((await admin('get', '?firm=not-a-firm')).status).toBe(400);
  });

  it('reads one request with every field the firm sent, its internal note and its history', async () => {
    const detail = await detailOf(ids.owner);
    expect(detail).toMatchObject({
      id: ids.owner,
      firm: { id: firms.a, name: firmNames.a },
      providerName: `${TAG} Gusto`,
      websiteUrl: 'https://tool.example.test',
      connectTo: 'Fake: sync contacts and invoices',
      businessReason: 'Fake: we use it every day',
      internalNote: null,
      noticePending: false,
    });
    expect(detail.history).toHaveLength(1);
    expect(detail.history[0]).toMatchObject({
      kind: 'SUBMITTED',
      actor: 'Fake R07 ownerA',
      to: 'NEW',
    });
    const missing = await admin('get', `/${randomUUID()}`);
    expect([missing.status, codeOf(missing)]).toEqual([404, 'NOT_FOUND']);
    expect((await admin('get', '/not-an-id')).status).toBe(400);
  });
});

describe('a change and its notice (R07, O13)', () => {
  it('refuses an empty change, an unknown status and a note that is too long', async () => {
    expect((await admin('patch', `/${ids.owner}`, {})).status).toBe(400);
    expect((await admin('patch', `/${ids.owner}`, { status: 'SHIPPED' })).status).toBe(400);
    expect(
      (await admin('patch', `/${ids.owner}`, { internalNote: 'x'.repeat(2_001) })).status,
    ).toBe(400);
    expect((await admin('patch', `/${ids.owner}`, { businessId: firms.b })).status).toBe(400);
    const missing = await admin('patch', `/${randomUUID()}`, { status: 'PLANNED' });
    expect(missing.status).toBe(404);
  });

  it('Under Review tells the requester and the firm’s Owners and Admins; the other interim statuses tell nobody', async () => {
    const reviewing = await change(ids.owner, { status: 'REVIEWING' });
    expect([reviewing.noticePending, reviewing.statusChangedAt === null]).toEqual([true, false]);
    expect(await notices(ids.owner)).toEqual({ skipped: false, sent: 1, notSent: 0 });
    // The Owner asked, so they are told once, as the requester; the Admin as the firm's staff.
    const items = await bellItems('a', ids.owner);
    expect(items.map((i) => i.recipientUserId).sort()).toEqual(
      [people.ownerA.id, people.adminA.id].sort(),
    );
    const bell = NotificationList.parse(ok(await firm('get', '/me/notifications', people.adminA)));
    expect(bell.items.find((i) => i.target.id === ids.owner)).toMatchObject({
      title: 'Integration request under review',
      body: `Your firm's integration request for ${TAG} Gusto is now Under Review.`,
    });
    for (const status of ['PLANNED', 'IN_DEVELOPMENT'] as const) {
      const detail = await change(ids.owner, { status });
      expect([detail.status, detail.noticePending]).toEqual([status, false]);
    }
    expect(await notices(ids.owner)).toEqual({ skipped: false, sent: 0, notSent: 0 });
    expect(await bellItems('a', ids.owner)).toHaveLength(2);
    // Octavia (Dec 24): the Super Admins hear of every change, the interim ones included.
    const label = `IR-${ids.owner.replace(/-/g, '').slice(0, 8).toUpperCase()} · ${TAG} Gusto`;
    expect(await adminBell(ids.owner)).toEqual(
      [
        ['New', 'Under Review'],
        ['Under Review', 'Planned'],
        ['Planned', 'In development'],
      ].map(([from, to]) => ({
        category: 'INTEGRATIONS',
        type: 'integration_request.status_changed',
        title: `${label}: ${to}`,
        body: `Integration request status changed from ${from} to ${to}.`,
        businessId: firms.a,
      })),
    );

    const trail = await trailOf(ids.owner);
    expect(trail.map((t) => [t.action, (t.metadata as { to?: string }).to])).toEqual([
      ['integrations.request.status_changed', 'REVIEWING'],
      ['integrations.request.notice_sent', undefined],
      ['integrations.request.notice_sent', undefined],
      ['integrations.request.status_changed', 'PLANNED'],
      ['integrations.request.status_changed', 'IN_DEVELOPMENT'],
    ]);
    expect(trail[0]).toMatchObject({
      actorUserId: fx.users.admin.id,
      actorType: 'PLATFORM',
      category: 'INTEGRATION',
      subjectBusinessId: firms.a,
      subjectUserId: people.ownerA.id,
      metadata: { from: 'NEW', to: 'REVIEWING', noticeDue: true },
    });

    const mine = IntegrationRequestList.parse(
      ok(await firm('get', '/integration-requests', people.ownerA)),
    );
    expect(mine.items.find((r) => r.id === ids.owner)?.status).toBe('IN_DEVELOPMENT');
  });

  it('the internal note is audited without its text and never reaches the firm', async () => {
    const detail = await change(ids.owner, { internalNote: NOTE });
    expect(detail.internalNote).toBe(NOTE);
    expect(detail.history.at(-1)).toMatchObject({
      kind: 'NOTE_CHANGED',
      actor: expect.any(String),
    });
    const trail = await trailOf(ids.owner);
    expect(trail.at(-1)).toMatchObject({
      action: 'integrations.request.note_changed',
      metadata: { noteSet: true },
    });
    expect(JSON.stringify(trail)).not.toContain(NOTE);

    const res = await firm('get', '/integration-requests', people.ownerA);
    ok(res);
    expect(JSON.stringify(res.body)).not.toContain(NOTE);
    expect(JSON.stringify(res.body)).not.toContain('internalNote');
    // Saving the same note again is no change.
    await change(ids.owner, { internalNote: NOTE });
    expect(await trailOf(ids.owner)).toHaveLength(trail.length);
    // A note alone is no status change: no new item for the Super Admins (three from the test before).
    expect(await adminBell(ids.owner)).toHaveLength(3);
  });

  it('Available tells the requester once, and the trail names the recipient and the event', async () => {
    const saved = await change(ids.owner, { status: 'AVAILABLE' });
    expect(saved.noticePending).toBe(true);
    expect(await notices(ids.owner)).toEqual({ skipped: false, sent: 1, notSent: 0 });
    const available = (await bellItems('a', ids.owner)).filter(
      (i) => (i.payload as { status: string }).status === 'AVAILABLE',
    );
    expect(available).toHaveLength(2);
    expect(available).toContainEqual({
      recipientUserId: people.ownerA.id,
      type: 'integration_request.decided',
      category: 'SERVICES',
      payload: { title: `${TAG} Gusto`, status: 'AVAILABLE', client: null },
    });

    const trail = await trailOf(ids.owner);
    const decision = trail.findLast((t) => t.action === 'integrations.request.status_changed')!;
    expect(decision.metadata).toMatchObject({
      from: 'IN_DEVELOPMENT',
      to: 'AVAILABLE',
      noticeDue: true,
    });
    // One row for each person told, all answering the decision.
    const told = trail.filter((t) => t.parentEventId === decision.id);
    expect(told.map((t) => t.subjectUserId).sort()).toEqual(
      [people.ownerA.id, people.adminA.id].sort(),
    );
    expect(told.find((t) => t.subjectUserId === people.ownerA.id)).toMatchObject({
      action: 'integrations.request.notice_sent',
      actorUserId: null,
      actorType: 'SYSTEM',
      subjectBusinessId: firms.a,
      subjectUserId: people.ownerA.id,
      parentEventId: decision.id,
      metadata: { status: 'AVAILABLE', event: 'integration-request.decided', channel: 'IN_APP' },
    });

    const detail = await detailOf(ids.owner);
    expect(detail.noticePending).toBe(false);
    expect(detail.history).toContainEqual({
      id: expect.any(String),
      at: expect.any(String),
      from: null,
      reason: null,
      kind: 'NOTICE_SENT',
      actor: 'Firmivra platform',
      to: 'AVAILABLE',
      recipient: { userId: people.ownerA.id, name: 'Fake R07 ownerA' },
      channel: 'IN_APP',
    });

    // The requester's bell, in plain words; it opens My requests.
    const bell = NotificationList.parse(ok(await firm('get', '/me/notifications', people.ownerA)));
    const item = bell.items.find(
      (i) => i.target.id === ids.owner && i.title === 'Integration available',
    );
    expect(item).toMatchObject({
      title: 'Integration available',
      body: `Your firm's integration request for ${TAG} Gusto is now Available.`,
      target: { kind: 'integration_request', id: ids.owner, clientId: null },
    });

    // The job again, and the same status saved again: still one.
    expect(await notices(ids.owner)).toEqual({ skipped: false, sent: 0, notSent: 0 });
    const before = (await trailOf(ids.owner)).length;
    expect((await change(ids.owner, { status: 'AVAILABLE' })).noticePending).toBe(false);
    expect(await trailOf(ids.owner)).toHaveLength(before);
    expect(await notices(ids.owner)).toEqual({ skipped: false, sent: 0, notSent: 0 });
    expect(await bellItems('a', ids.owner)).toHaveLength(4);
  });

  it('moving away and back to the status already told tells nobody again', async () => {
    await change(ids.owner, { status: 'REVIEWING' });
    await change(ids.owner, { status: 'AVAILABLE' });
    // The review was over before its notice went out; Available was already told.
    expect(await notices(ids.owner)).toEqual({ skipped: false, sent: 0, notSent: 2 });
    expect(await bellItems('a', ids.owner)).toHaveLength(4);
    expect((await trailOf(ids.owner)).at(-1)).toMatchObject({
      action: 'integrations.request.notice_skipped',
      metadata: { status: 'AVAILABLE', reason: 'ALREADY_TOLD' },
    });
  });

  it('Declined tells the requester and the Owner once each', async () => {
    await change(ids.admin, { status: 'DECLINED' });
    expect(await notices(ids.admin)).toEqual({ skipped: false, sent: 1, notSent: 0 });
    const items = await bellItems('a', ids.admin);
    expect(items.map((i) => i.recipientUserId).sort()).toEqual(
      [people.adminA.id, people.ownerA.id].sort(),
    );
    const bell = NotificationList.parse(ok(await firm('get', '/me/notifications', people.adminA)));
    expect(bell.items.find((i) => i.target.id === ids.admin)).toMatchObject({
      title: 'Integration unavailable',
      body: `Your firm's integration request for ${TAG} Karbon is Unavailable.`,
    });
  });

  it('when the status moves on before the notice goes out, only the latest decision is told', async () => {
    await change(ids.b, { status: 'AVAILABLE' });
    await change(ids.b, { status: 'DECLINED' });
    expect(await notices(ids.b)).toEqual({ skipped: false, sent: 1, notSent: 1 });
    const items = await bellItems('b', ids.b);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientUserId: people.ownerB.id,
      payload: { status: 'DECLINED' },
    });
    const answers = (await trailOf(ids.b)).filter((t) => t.action.includes('notice'));
    expect(answers.map((t) => [t.action, (t.metadata as { reason?: string }).reason])).toEqual([
      ['integrations.request.notice_skipped', 'STATUS_CHANGED'],
      ['integrations.request.notice_sent', undefined],
    ]);
  });

  it('a requester who left the firm is not told, and the trail says why; the Owner and Admin still are', async () => {
    await change(ids.leaver, { status: 'AVAILABLE' });
    expect(await notices(ids.leaver)).toEqual({ skipped: false, sent: 1, notSent: 0 });
    expect((await bellItems('a', ids.leaver)).map((i) => i.recipientUserId).sort()).toEqual(
      [people.adminA.id, people.ownerA.id].sort(),
    );
    const detail = await detailOf(ids.leaver);
    expect(detail.noticePending).toBe(false);
    expect(detail.history.find((h) => h.kind === 'NOTICE_SKIPPED')).toMatchObject({
      to: 'AVAILABLE',
      recipient: { userId: people.leaverA.id },
      reason: 'REQUESTER_INACTIVE',
    });
  });
});
