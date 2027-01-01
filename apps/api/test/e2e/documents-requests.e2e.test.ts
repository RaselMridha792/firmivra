// End-to-end: R55, the Documents module part 2 (contract packages/types/src/documents/library.ts):
// Frame 5's sharing, the request templates and saved lists, and Frames 3 and 4's request packets
// (dashboard, Create Request, send, checklist items, reminders, complete, cancel, bulk). The
// client's portal never sees a draft's items; Staff reach their own clients; firm B sees nothing.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  BulkRequestPacketsResult,
  DocumentAccess,
  DocumentActivityList,
  DocumentShare,
  notificationLink,
  ShareEmailResult,
  RequestPacketDetail,
  RequestPacketPage,
  RequestPacketSummary,
  RequestTemplate,
  RequestTemplateList,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';
import { EmailEventRecorder } from '../../src/notifications/email-events/email-events.service.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55q-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
  client: person('client'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;
let app: INestApplication;
const tokens = new Map<string, string>();
const ids = {} as Record<string, string>;
/** What NotifyService was asked to send (its own preference rules are tested on their own). */
const outbox: NotifyMessage[] = [];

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
  asOwner({ kind: 'business', businessId: firms[firm].id }, work);

async function tokenFor(who: Who) {
  let token = tokens.get(who.email);
  if (!token) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/dev/token')
      .send({ email: who.email })
      .expect(200);
    token = (res.body as { token: string }).token;
    tokens.set(who.email, token);
  }
  return token;
}
async function call(
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  who: Who | undefined,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm].id);
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who)}`);
  return body === undefined ? req : req.send(body);
}
const portalRequests = async () => {
  const res = await request(app.getHttpServer())
    .get(`/api/v1/portal/${firms.a.slug}/me/document-requests`)
    .set('authorization', `Bearer ${await tokenFor(people.client)}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as { items: { id: string; title: string }[] }).items;
};
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = <T>(res: Response, parse: { parse: (v: unknown) => T }, status = 200): T => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return parse.parse(res.body);
};
const future = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const { ownerA, adminA, staffA, ownerB } = people;

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key === 'client' ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r55q-${key}-${run}`;
      const b = await tx.business.create({
        data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
        select: { id: true },
      });
      firms[key] = { id: b.id, slug };
    }
  });
  for (const [firm, userId, role] of [
    ['a', ownerA.id, 'OWNER'],
    ['a', adminA.id, 'ADMIN'],
    ['a', staffA.id, 'STAFF'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm].id, userId, role, status: 'ACTIVE' },
      }),
    );
  }
  await inFirm('a', async (tx) => {
    const businessId = firms.a.id;
    const service = await tx.service.create({
      data: { businessId, kind: 'ANNUAL_TAX', name: `Tax ${run}`, status: 'ACTIVE' },
    });
    const client = async (key: string, name: string, engagements: number, assigned?: string) => {
      const c = await tx.client.create({
        data: {
          businessId,
          displayName: name,
          email: `${key}-${run}@c.test`,
          assignedUserId: assigned,
        },
      });
      ids[key] = c.id;
      for (let n = 0; n < engagements; n++) {
        const e = await tx.engagement.create({
          data: { businessId, clientId: c.id, serviceId: service.id, title: `${name} ${n}` },
        });
        ids[`${key}e${n}`] = e.id;
      }
    };
    await client('c1', 'Cora One (fake)', 1, staffA.id);
    await client('c2', 'Cal Two (fake)', 2);
    ids.login = (
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: people.client.id,
          clientId: ids.c1!,
          email: people.client.email,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
        },
      })
    ).id;
    const doc = async (key: string, direction: 'FIRM_TO_CLIENT' | 'INTERNAL') => {
      const tag = randomUUID();
      const row = await tx.document.create({
        data: {
          businessId,
          clientId: ids.c1!,
          engagementId: ids.c1e0!,
          direction,
          fileName: `${key}.pdf`,
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: createHash('sha256').update(tag).digest('hex'),
          s3Key: `tenant/${businessId}/e2e/${tag}.pdf`,
        },
      });
      ids[key] = row.id;
    };
    await doc('shared', 'FIRM_TO_CLIENT');
    await doc('internal', 'INTERNAL');
  });
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({
      send: (message: NotifyMessage) => {
        outbox.push(message);
        // The mail service's own id for what it accepted (SES MessageId), for R01's events.
        return Promise.resolve({ providerMessageId: `0100019a-share-${outbox.length}-fake` });
      },
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

/** A clean firm file for the client c1 (every file starts unscanned; this one came back clean). */
const cleanFirmFile = (fileName: string, of: 'c1' | 'c2' = 'c1') =>
  inFirm('a', async (tx) => {
    const tag = randomUUID();
    const row = await tx.document.create({
      data: {
        businessId: firms.a.id,
        clientId: ids[of]!,
        engagementId: ids[`${of}e0`]!,
        direction: 'FIRM_TO_CLIENT',
        fileName,
        contentType: 'application/pdf',
        sizeBytes: 100,
        sha256: createHash('sha256').update(tag).digest('hex'),
        s3Key: `tenant/${firms.a.id}/e2e/${tag}.pdf`,
      },
      select: { id: true },
    });
    await tx.document.update({
      where: { id: row.id },
      data: { scanStatus: 'CLEAN', scannedAt: new Date() },
    });
    return row.id;
  });

describe('sharing (Frame 5)', () => {
  it('Client Portal Review 3 R08: names the access that needs no grant, apart from grants', async () => {
    const shared = ok(await call('get', `/documents/${ids.shared}/access`, ownerA), DocumentAccess);
    expect(shared.inherited).toEqual([
      { name: 'Owners and Admins', reason: 'Their role sees every client file' },
      { name: 'Fake staffA', reason: 'Assigned to this client' },
      { name: 'Fake client', reason: 'Household login: sees files shared with the client' },
    ]);
    // An internal file: never the client's logins.
    const internal = ok(
      await call('get', `/documents/${ids.internal}/access`, ownerA),
      DocumentAccess,
    );
    expect(internal.inherited.map((i) => i.name)).toEqual(['Owners and Admins', 'Fake staffA']);
  });

  it("Clients Review 3 R20: a login with a grant on the firm's file is listed by its grant, not as household", async () => {
    const id = await cleanFirmFile('R20 access.pdf');
    const household = (a: DocumentAccess) => a.inherited.filter((i) => i.name === 'Fake client');
    expect(
      household(ok(await call('get', `/documents/${id}/access`, ownerA), DocumentAccess)),
    ).toHaveLength(1);
    const s = ok(
      await call('post', `/documents/${id}/shares`, ownerA, {
        recipient: { kind: 'CLIENT', clientAccountId: ids.login },
        canDownload: false,
      }),
      DocumentShare,
      201,
    );
    const granted = ok(await call('get', `/documents/${id}/access`, ownerA), DocumentAccess);
    expect(household(granted)).toEqual([]);
    expect(granted.shares.map((g) => g.id)).toEqual([s.id]);
    // Revoked: that login no longer sees the file, so it is in neither list.
    ok(await call('post', `/documents/${id}/shares/${s.id}/revoke`, ownerA), {
      parse: (v) => v,
    });
    const revoked = ok(await call('get', `/documents/${id}/access`, ownerA), DocumentAccess);
    expect(household(revoked)).toEqual([]);
    expect(revoked.shares).toEqual([]);
  });

  it('grants, changes and revokes access, within the rules', async () => {
    const before = ok(await call('get', `/documents/${ids.shared}/access`, staffA), DocumentAccess);
    expect(before.shares).toEqual([]);
    expect(before.clientLogins).toEqual([
      { id: ids.login, name: 'Fake client', email: people.client.email, primary: true },
    ]);
    const s = ok(
      await call('post', `/documents/${ids.shared}/shares`, staffA, {
        recipient: { kind: 'CLIENT', clientAccountId: ids.login },
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
      DocumentShare,
      201,
    );
    expect(s).toMatchObject({
      recipient: { kind: 'CLIENT', id: ids.login },
      canDownload: true,
      canUpload: false,
      grantedBy: { userId: staffA.id },
    });
    expectError(
      await call('post', `/documents/${ids.shared}/shares`, ownerA, {
        recipient: { kind: 'CLIENT', clientAccountId: ids.login },
      }),
      409,
      'SHARE_EXISTS',
    );
    expectError(
      await call('post', `/documents/${ids.internal}/shares`, ownerA, {
        recipient: { kind: 'CLIENT', clientAccountId: ids.login },
      }),
      409,
      'INTERNAL_DOCUMENT',
    );
    ok(
      await call('post', `/documents/${ids.internal}/shares`, ownerA, {
        recipient: { kind: 'MEMBER', userId: adminA.id },
      }),
      DocumentShare,
      201,
    );
    expectError(
      await call('post', `/documents/${ids.internal}/shares`, ownerA, {
        recipient: { kind: 'MEMBER', userId: ownerB.id },
      }),
      409,
      'NOT_A_MEMBER',
    );
    expect(
      (
        await call('post', `/documents/${ids.shared}/shares`, ownerA, {
          recipient: { kind: 'MEMBER', userId: adminA.id },
          expiresAt: '2020-01-01T00:00:00.000Z',
        })
      ).status,
    ).toBe(400);
    const changed = ok(
      await call('patch', `/documents/${ids.shared}/shares/${s.id}`, ownerA, { canUpload: true }),
      DocumentShare,
    );
    expect(changed.canUpload).toBe(true);
    ok(await call('post', `/documents/${ids.shared}/shares/${s.id}/revoke`, ownerA), {
      parse: (v) => v,
    });
    ok(await call('post', `/documents/${ids.shared}/shares/${s.id}/revoke`, ownerA), {
      parse: (v) => v,
    });
    expectError(
      await call('patch', `/documents/${ids.shared}/shares/${s.id}`, ownerA, { canSign: true }),
      409,
      'INVALID_STATUS',
    );
    expect(
      ok(await call('get', `/documents/${ids.shared}/access`, ownerA), DocumentAccess).shares,
    ).toEqual([]);
    const history = ok(
      await call('get', `/documents/${ids.shared}/access-history`, ownerA),
      DocumentActivityList,
    );
    expect(history.items.map((h) => h.kind)).toEqual(['SHARE_REVOKED', 'SHARE_CHANGED', 'SHARED']);
  });

  it('Clients Review 3 R12: the share notice, in the bell and by email, opens that exact file under Firm Uploaded Documents', async () => {
    const slug = firms.a.slug;
    const portal = async (path: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/portal/${slug}/me${path}`)
        .set('authorization', `Bearer ${await tokenFor(people.client)}`);
    // A clean firm file of its own, beside the client's other files.
    const id = await cleanFirmFile('R12 notice (fake).pdf');
    outbox.length = 0;
    ok(
      await call('post', `/documents/${id}/shares`, ownerA, {
        recipient: { kind: 'CLIENT', clientAccountId: ids.login },
        notify: true,
      }),
      DocumentShare,
      201,
    );
    const page = `/${slug}/documents?source=firm&doc=${id}`;

    // The bell item names this file, and the portal opens it under Firm Uploaded Documents.
    const bell = await portal('/notifications');
    expect(bell.status, JSON.stringify(bell.body)).toBe(200);
    const items = (bell.body as { items: { type: string; target: { kind: string; id: string } }[] })
      .items;
    const notice = items.filter((n) => n.target.id === id);
    expect(notice).toHaveLength(1);
    expect(notice[0]!.target.kind).toBe('document');
    expect(
      notificationLink(
        { ...notice[0]!.target, kind: 'document', clientId: null },
        {
          site: 'portal',
          firmSlug: slug,
        },
      ),
    ).toBe(page);

    // The email goes to the login's own address with the same page, under the portal's address.
    const mail = outbox.filter((m) => m.template === 'document.shared');
    expect(mail.map((m) => m.to)).toEqual([people.client.email]);
    const link = String((mail[0]!.data as { link: string }).link);
    expect(link.endsWith(page), link).toBe(true);
    expect(new URL(link).pathname).toBe(`/${slug}/documents`);

    // The page's file is that file, as a firm file, for this login.
    const opened = await portal(`/documents/${id}`);
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body).toMatchObject({ id, fileName: 'R12 notice (fake).pdf', source: 'FIRM' });
    const firmList = await portal('/documents?source=FIRM');
    expect(firmList.status, JSON.stringify(firmList.body)).toBe(200);
    expect((firmList.body as { items: { id: string }[] }).items.map((d) => d.id)).toContain(id);

    // A file the login can't see (an internal one, or none) is not found, never another file:
    // the page says so and stays on the list.
    expect((await portal(`/documents/${ids.internal}`)).status).toBe(404);
    expect((await portal(`/documents/${randomUUID()}`)).status).toBe(404);
  });

  it('Clients Review 3 R13: Resend email sends the share email again, the grant and the file untouched', async () => {
    const id = await cleanFirmFile('R13 resend (fake).pdf');
    const grant = ok(
      await call('post', `/documents/${id}/shares`, staffA, {
        recipient: { kind: 'CLIENT', clientAccountId: ids.login },
        canUpload: true,
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      }),
      DocumentShare,
      201,
    );
    const before = ok(await call('get', `/documents/${id}/access`, ownerA), DocumentAccess);
    outbox.length = 0;

    // Sent: to the client's main login, the same page as the first share email.
    const sent = ok(
      await call('post', `/documents/${id}/shares/${grant.id}/resend`, staffA),
      ShareEmailResult,
    );
    expect(sent).toMatchObject({
      shareId: grant.id,
      status: 'SENT',
      to: people.client.email,
      reason: null,
    });
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['document.shared', people.client.email],
    ]);
    const link = String((outbox[0]!.data as { link: string }).link);
    expect(link.endsWith(`/${firms.a.slug}/documents?source=firm&doc=${id}`), link).toBe(true);

    // The grant is as it was: same person, permissions, expiry and grantor; the file stays shared.
    const after = ok(await call('get', `/documents/${id}/access`, ownerA), DocumentAccess);
    expect(after.shares).toEqual(before.shares);
    // Logged: the access history says it, with its result.
    const history = ok(
      await call('get', `/documents/${id}/access-history`, ownerA),
      DocumentActivityList,
    );
    expect(history.items[0]).toMatchObject({
      kind: 'SHARE_RESENT',
      label: 'Share email sent again',
      by: 'Fake staffA',
    });
    // R01: the provider's events for that email: delivered, then bounced (suppressed address).
    const row = await inFirm('a', (tx) =>
      tx.notificationDelivery.findFirstOrThrow({
        where: {
          businessId: firms.a.id,
          channel: 'EMAIL',
          notification: { entityId: id, eventKey: { startsWith: `share-resend:${grant.id}:` } },
        },
        select: { id: true, providerMessageId: true },
      }),
    );
    expect(outbox[0]!.deliveryId).toBe(row.id);
    const recorder = app.get(EmailEventRecorder);
    const event = {
      kind: 'DELIVERY' as const,
      messageId: row.providerMessageId!,
      businessId: firms.a.id,
      deliveryId: row.id,
      at: new Date('2026-12-29T11:00:00.000Z'),
      code: null,
    };
    await expect(recorder.apply(event)).resolves.toBe('DELIVERED');
    const delivered = ok(
      await call('get', `/documents/${id}/access-history`, ownerA),
      DocumentActivityList,
    );
    expect(delivered.items[0]!.label).toBe('Share email sent again: delivered');
    await expect(
      recorder.apply({ ...event, kind: 'BOUNCE', code: 'SUPPRESSED', at: new Date() }),
    ).resolves.toBe('BOUNCED');
    const bounced = ok(
      await call('get', `/documents/${id}/access-history`, ownerA),
      DocumentActivityList,
    );
    expect(bounced.items[0]!.label).toBe(
      'Share email bounced: the mail service no longer sends to this address after earlier bounces',
    );

    // No active main login: nothing is sent, and the answer says why.
    await inFirm('a', (tx) =>
      tx.clientAccount.update({ where: { id: ids.login! }, data: { status: 'DISABLED' } }),
    );
    try {
      outbox.length = 0;
      const none = ok(
        await call('post', `/documents/${id}/shares/${grant.id}/resend`, ownerA),
        ShareEmailResult,
      );
      expect(none).toMatchObject({ status: 'FAILED', to: null });
      expect(none.reason).toMatch(/no active main portal login/);
      expect(outbox).toEqual([]);
    } finally {
      await inFirm('a', (tx) =>
        tx.clientAccount.update({ where: { id: ids.login! }, data: { status: 'ACTIVE' } }),
      );
    }
    const later = ok(
      await call('get', `/documents/${id}/access-history`, ownerA),
      DocumentActivityList,
    );
    expect(later.items[0]!.label).toBe('Share email not sent again (failed)');

    // Only a live client grant has a share email.
    const member = ok(
      await call('post', `/documents/${id}/shares`, ownerA, {
        recipient: { kind: 'MEMBER', userId: adminA.id },
      }),
      DocumentShare,
      201,
    );
    expectError(
      await call('post', `/documents/${id}/shares/${member.id}/resend`, ownerA),
      409,
      'INVALID_STATUS',
    );
    ok(await call('post', `/documents/${id}/shares/${grant.id}/revoke`, ownerA), {
      parse: (v) => v,
    });
    expectError(
      await call('post', `/documents/${id}/shares/${grant.id}/resend`, ownerA),
      409,
      'INVALID_STATUS',
    );
    expectError(
      await call('post', `/documents/${id}/shares/${randomUUID()}/resend`, ownerA),
      404,
      'NOT_FOUND',
    );
    // Another firm never reaches it.
    expect(
      (await call('post', `/documents/${id}/shares/${member.id}/resend`, ownerB, undefined, 'b'))
        .status,
    ).toBe(404);

    // Clients Review 3 R20, roles on the server: no sign-in is 401 and the client's own login 403.
    // A Staff member reaches only their own clients' files: Cal Two's share is 404 to staffA,
    // before anything is sent.
    const resend = (doc: string, share: string, who?: Who) =>
      call('post', `/documents/${doc}/shares/${share}/resend`, who);
    expect((await resend(id, grant.id)).status).toBe(401);
    expect((await resend(id, grant.id, people.client)).status).toBe(403);
    const theirs = await cleanFirmFile('R20 not staffA (fake).pdf', 'c2');
    const cal = ok(
      await call('post', `/documents/${theirs}/shares`, ownerA, {
        recipient: { kind: 'MEMBER', userId: adminA.id },
      }),
      DocumentShare,
      201,
    );
    expect(codeOf(await resend(theirs, cal.id, staffA))).toBe('NOT_FOUND');
  });
});

describe('request templates and saved lists', () => {
  it('keeps firm types (MANAGE) and each member own lists', async () => {
    const mine = ok(
      await call('post', '/document-request-templates', staffA, {
        name: 'My W-2 list',
        items: [{ title: 'W-2' }, { title: '1099', required: false }],
      }),
      RequestTemplate,
      201,
    );
    expect(mine).toMatchObject({ owner: 'MINE' });
    expectError(
      await call('post', '/document-request-templates', staffA, {
        name: 'Firm type',
        owner: 'FIRM',
        items: [{ title: 'x' }],
      }),
      403,
      'FORBIDDEN',
    );
    const firm = ok(
      await call('post', '/document-request-templates', ownerA, {
        name: 'Personal Tax',
        owner: 'FIRM',
        items: [{ title: 'W-2' }, { title: 'Photo ID' }],
      }),
      RequestTemplate,
      201,
    );
    ids.template = firm.id;
    expectError(
      await call('post', '/document-request-templates', adminA, {
        name: 'Personal Tax',
        owner: 'FIRM',
        items: [{ title: 'x' }],
      }),
      409,
      'DUPLICATE_NAME',
    );
    const staffView = ok(
      await call('get', '/document-request-templates', staffA),
      RequestTemplateList,
    );
    expect(staffView.items.map((t) => t.name).sort()).toEqual(['My W-2 list', 'Personal Tax']);
    expect(
      ok(await call('get', '/document-request-templates?owner=MINE', ownerA), RequestTemplateList)
        .items,
    ).toEqual([]);
    expectError(
      await call('patch', `/document-request-templates/${mine.id}`, ownerA, { name: 'x' }),
      404,
      'NOT_FOUND',
    );
    const edited = ok(
      await call('patch', `/document-request-templates/${mine.id}`, staffA, {
        items: [{ title: 'Only one' }],
      }),
      RequestTemplate,
    );
    expect(edited.items.map((i) => i.title)).toEqual(['Only one']);
    expectError(
      await call('patch', `/document-request-templates/${firm.id}`, staffA, { name: 'x' }),
      403,
      'FORBIDDEN',
    );
    ok(await call('post', `/document-request-templates/${mine.id}/archive`, staffA), {
      parse: (v) => v,
    });
    expect(
      ok(await call('get', '/document-request-templates?owner=MINE', staffA), RequestTemplateList)
        .items,
    ).toEqual([]);
  });
});

describe('request packets', () => {
  it('creates a draft from a template, retry-safe, hidden from the portal', async () => {
    const key = randomUUID();
    const body = {
      idempotencyKey: key,
      clientId: ids.c1,
      title: '2025 tax documents',
      templateId: ids.template,
      items: [{ title: 'Bank statement', required: false }],
    };
    const draft = ok(
      await call('post', '/document-request-packets', staffA, body),
      RequestPacketDetail,
      201,
    );
    ids.packet = draft.id;
    expect(draft).toMatchObject({
      status: 'DRAFT',
      view: 'DRAFT',
      client: { id: ids.c1 },
      recipient: { kind: 'CLIENT' },
      items: { total: 3, required: 2, received: 0 },
      requestedBy: { userId: staffA.id },
    });
    expect(draft.reference).toMatch(/^DR-\d{4}$/);
    expect(draft.checklist.map((i) => i.title)).toEqual(['W-2', 'Photo ID', 'Bank statement']);
    expect(
      ok(await call('post', '/document-request-packets', staffA, body), RequestPacketDetail, 201)
        .id,
    ).toBe(draft.id);
    expect(await portalRequests()).toEqual([]);
    expectError(
      await call('post', '/document-request-packets', ownerA, {
        idempotencyKey: randomUUID(),
        clientId: ids.c1,
        title: 'For a member',
        recipient: { kind: 'MEMBER', userId: ownerB.id },
      }),
      409,
      'NOT_A_MEMBER',
    );
    expectError(
      await call('post', '/document-request-packets', ownerA, {
        idempotencyKey: randomUUID(),
        clientId: ids.c2,
        title: 'x',
      }),
      409,
      'NO_ENGAGEMENT',
    );
    expectError(
      await call('post', '/document-request-packets', staffA, {
        idempotencyKey: randomUUID(),
        clientId: ids.c2,
        serviceId: ids.c2e0,
        title: 'x',
      }),
      404,
      'NOT_FOUND',
    );
  });

  it('edits the draft checklist, then sends it once complete', async () => {
    const id = ids.packet!;
    expectError(
      await call('post', `/document-request-packets/${id}/send`, ownerA),
      400,
      'REQUEST_INCOMPLETE',
    );
    let d = ok(
      await call('post', `/document-request-packets/${id}/items`, ownerA, {
        title: 'Prior return',
      }),
      RequestPacketDetail,
    );
    const [w2, photo, bank, prior] = d.checklist.map((i) => i.id);
    ok(
      await call('patch', `/document-request-packets/${id}/items/${bank}`, ownerA, {
        required: true,
      }),
      RequestPacketDetail,
    );
    d = ok(
      await call('delete', `/document-request-packets/${id}/items/${photo}`, ownerA),
      RequestPacketDetail,
    );
    expect(d.checklist.map((i) => i.title)).toEqual(['W-2', 'Bank statement', 'Prior return']);
    d = ok(
      await call('post', `/document-request-packets/${id}/items/reorder`, ownerA, {
        ids: [prior, bank, w2],
      }),
      RequestPacketDetail,
    );
    expect(d.checklist.map((i) => i.title)).toEqual(['Prior return', 'Bank statement', 'W-2']);
    expectError(
      await call('patch', `/document-request-packets/${id}`, ownerA, {
        dueOn: future(10),
        expiresAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      }),
      400,
      'VALIDATION_FAILED',
    );
    ok(
      await call('patch', `/document-request-packets/${id}`, ownerA, {
        dueOn: future(10),
        messageSubject: 'Documents for your 2025 return',
        messageBody: 'Please upload these.',
        assignedUserId: staffA.id,
      }),
      RequestPacketDetail,
    );
    const sent = ok(
      await call('post', `/document-request-packets/${id}/send`, staffA),
      RequestPacketDetail,
    );
    expect(sent).toMatchObject({
      status: 'OPEN',
      view: 'OUTSTANDING',
      assignedTo: { userId: staffA.id },
    });
    expect(sent.sentAt).toBeTruthy();
    expect((await portalRequests()).map((r) => r.title).sort()).toEqual(
      ['Bank statement', 'Prior return', 'W-2'].sort(),
    );
    expectError(
      await call('patch', `/document-request-packets/${id}`, ownerA, { title: 'New title' }),
      409,
      'REQUEST_SENT',
    );
    expectError(
      await call('post', `/document-request-packets/${id}/items`, ownerA, { title: 'Late' }),
      409,
      'REQUEST_SENT',
    );
    ok(
      await call('patch', `/document-request-packets/${id}`, ownerA, { dueOn: future(12) }),
      RequestPacketDetail,
    );
    expectError(
      await call('post', `/document-request-packets/${id}/send`, ownerA),
      409,
      'INVALID_STATUS',
    );
  });

  it('shows received items, reminds, lists by tab, summarises and completes', async () => {
    const id = ids.packet!;
    const item = ok(
      await call('get', `/document-request-packets/${id}`, ownerA),
      RequestPacketDetail,
    ).checklist[0]!.id;
    await inFirm('a', (tx) =>
      tx.documentRequest.update({ where: { id: item }, data: { status: 'SUBMITTED' } }),
    );
    const d = ok(
      await call('post', `/document-request-packets/${id}/remind`, staffA),
      RequestPacketDetail,
    );
    expect(d).toMatchObject({ view: 'PARTIALLY_RECEIVED', items: { received: 1 } });
    expect(d.activity.map((a) => a.kind)).toEqual([
      'REQUEST_REMINDED',
      'REQUEST_SENT',
      'REQUEST_CREATED',
    ]);
    const tab = async (t: string, who: Who = ownerA) =>
      ok(await call('get', `/document-request-packets?tab=${t}`, who), RequestPacketPage).items.map(
        (p) => p.id,
      );
    expect(await tab('partially_received')).toEqual([id]);
    expect(await tab('outstanding')).toEqual([]);
    expect(await tab('all', staffA)).toEqual([id]);
    expect(
      ok(await call('get', '/document-request-packets?search=dr-', ownerA), RequestPacketPage)
        .total,
    ).toBeGreaterThanOrEqual(0);
    const s = ok(
      await call('get', '/document-request-packets/summary', ownerA),
      RequestPacketSummary,
    );
    expect(s).toMatchObject({ total: 1, partiallyReceived: 1, outstanding: 0, completed: 0 });
    const done = ok(
      await call('post', `/document-request-packets/${id}/complete`, ownerA),
      RequestPacketDetail,
    );
    expect(done).toMatchObject({ status: 'COMPLETED', view: 'COMPLETED' });
    expectError(
      await call('post', `/document-request-packets/${id}/cancel`, ownerA),
      409,
      'INVALID_STATUS',
    );
    expectError(
      await call('post', `/document-request-packets/${id}/remind`, ownerA),
      409,
      'INVALID_STATUS',
    );
  });

  it('cancels a draft with its items, and acts on many at once', async () => {
    const draft = ok(
      await call('post', '/document-request-packets', ownerA, {
        idempotencyKey: randomUUID(),
        clientId: ids.c2,
        serviceId: ids.c2e1,
        title: 'Business docs',
        items: [{ title: 'K-1' }],
      }),
      RequestPacketDetail,
      201,
    );
    const cancelled = ok(
      await call('post', `/document-request-packets/${draft.id}/cancel`, ownerA),
      RequestPacketDetail,
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.checklist.map((i) => i.status)).toEqual(['CANCELLED']);
    const bulk = ok(
      await call('post', '/document-request-packets/bulk', ownerA, {
        action: 'REMIND',
        ids: [ids.packet, draft.id],
      }),
      BulkRequestPacketsResult,
    );
    expect(bulk).toMatchObject({ updated: 0 });
    expect(bulk.skipped.map((x) => x.code)).toEqual(['INVALID_STATUS', 'INVALID_STATUS']);
    expectError(
      await call('post', '/document-request-packets/bulk', ownerA, {
        action: 'ASSIGN',
        ids: [randomUUID()],
        assignedUserId: null,
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/document-request-packets/${draft.id}`, staffA),
      404,
      'NOT_FOUND',
    );
  });
});

describe('a file that answers a request item', () => {
  it('names the item and its request in its details (Frame 2 opens the request)', async () => {
    const packet = ok(
      await call('get', `/document-request-packets/${ids.packet}`, ownerA),
      RequestPacketDetail,
    );
    const item = packet.checklist[0]!;
    const tag = randomUUID();
    const file = await inFirm('a', (tx) =>
      tx.document.create({
        data: {
          businessId: firms.a.id,
          clientId: ids.c1!,
          engagementId: ids.c1e0!,
          requestId: item.id,
          direction: 'CLIENT_TO_FIRM',
          fileName: 'answer.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: createHash('sha256').update(tag).digest('hex'),
          s3Key: `tenant/${firms.a.id}/e2e/${tag}.pdf`,
        },
        select: { id: true },
      }),
    );
    const res = await call('get', `/documents/${file.id}/details`, ownerA);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { request: unknown }).request).toEqual({
      id: item.id,
      title: item.title,
      packetId: ids.packet,
    });
    const shared = await call('get', `/documents/${ids.shared}/details`, ownerA);
    expect((shared.body as { request: unknown }).request).toBeNull();
    // Payroll Review 3 (F02): the client's request list names each item's packet, so a file's
    // "For request" link opens the request page (/documents/requests/{packetId}), not the item.
    const listed = await call('get', `/clients/${ids.c1}/document-requests`, ownerA);
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    const row = (listed.body as { items: { id: string; packetId?: string | null }[] }).items.find(
      (r) => r.id === item.id,
    );
    expect(row?.packetId).toBe(ids.packet);
  });
});

describe("sending tells the client on the request's own switches", () => {
  const PHONE = '+15555550142';
  const sendOne = async (switches: {
    notifyEmail: boolean;
    notifyPortal: boolean;
    notifySms: boolean;
  }) => {
    outbox.length = 0;
    const sent = ok(
      await call('post', '/document-request-packets', ownerA, {
        idempotencyKey: randomUUID(),
        clientId: ids.c1,
        title: 'Fake switches request',
        dueOn: future(10),
        messageSubject: 'Action Needed',
        messageBody: 'Fake message for {Client Name}.',
        items: [{ title: 'Fake W-2' }],
        send: true,
        ...switches,
      }),
      RequestPacketDetail,
      201,
    );
    const bell = await inFirm('a', (tx) =>
      tx.notification.count({
        where: { entityId: sent.checklist[0]!.id, recipientUserId: people.client.id },
      }),
    );
    return { bell, sent: outbox.map((m) => [m.template, m.to]) };
  };

  it('email only, portal only, and a text only when the firm sends texts and the login has a phone', async () => {
    await asOwner({ kind: 'platform' }, (tx) =>
      tx.user.update({ where: { id: people.client.id }, data: { phone: PHONE } }),
    );
    // The firm sends no texts yet: asking for one sends none.
    expect(await sendOne({ notifyEmail: true, notifyPortal: false, notifySms: true })).toEqual({
      bell: 0,
      sent: [['document.requested', people.client.email]],
    });
    await inFirm('a', (tx) =>
      tx.messageSettings.upsert({
        where: { businessId: firms.a.id },
        create: { businessId: firms.a.id, smsEnabled: true },
        update: { smsEnabled: true },
      }),
    );
    expect(await sendOne({ notifyEmail: false, notifyPortal: true, notifySms: true })).toEqual({
      bell: 1,
      sent: [['document.requested-sms', PHONE]],
    });
    const text = outbox[0]!;
    // Through NotifyService with the login named, so the client's own consent to texts applies.
    expect(text.recipient).toEqual({ userId: people.client.id });
    expect(await sendOne({ notifyEmail: false, notifyPortal: false, notifySms: false })).toEqual({
      bell: 0,
      sent: [],
    });
  });
});

describe('a request type with its documents as edited', () => {
  it('keeps the type without copying its documents, and still checks the template', async () => {
    const draft = ok(
      await call('post', '/document-request-packets', staffA, {
        idempotencyKey: randomUUID(),
        clientId: ids.c1,
        title: 'Typed, edited checklist',
        templateId: ids.template,
        copyTemplateItems: false,
        items: [{ title: 'W-2', required: false }, { title: 'Fake lease' }],
      }),
      RequestPacketDetail,
      201,
    );
    expect(draft.templateId).toBe(ids.template);
    expect(draft.checklist.map((i) => [i.title, i.required])).toEqual([
      ['W-2', false],
      ['Fake lease', true],
    ]);
    const typed = ok(
      await call('get', `/document-request-packets?tab=draft&templateId=${ids.template}`, staffA),
      RequestPacketPage,
    );
    expect(typed.items.map((r) => r.id)).toContain(draft.id);
    expectError(
      await call('post', '/document-request-packets', staffA, {
        idempotencyKey: randomUUID(),
        clientId: ids.c1,
        title: 'x',
        templateId: randomUUID(),
        copyTemplateItems: false,
        items: [{ title: 'W-2' }],
      }),
      404,
      'NOT_FOUND',
    );
  });
});

describe('another firm', () => {
  it('reaches none of it', async () => {
    for (const [method, path, body] of [
      ['get', `/documents/${ids.shared}/access`, undefined],
      [
        'post',
        `/documents/${ids.shared}/shares`,
        { recipient: { kind: 'MEMBER', userId: ownerB.id } },
      ],
      ['get', `/document-request-packets/${ids.packet}`, undefined],
      ['post', `/document-request-packets/${ids.packet}/remind`, undefined],
      ['patch', `/document-request-templates/${ids.template}`, { name: 'x' }],
    ] as const) {
      expectError(await call(method, path, ownerB, body, 'b'), 404, 'NOT_FOUND');
    }
    expect(
      ok(await call('get', '/document-request-packets', ownerB, undefined, 'b'), RequestPacketPage)
        .total,
    ).toBe(0);
    expect(
      ok(
        await call('get', '/document-request-templates', ownerB, undefined, 'b'),
        RequestTemplateList,
      ).items,
    ).toEqual([]);
  });
});
