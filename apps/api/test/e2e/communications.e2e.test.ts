// End-to-end: R55, Communications (contract in packages/types/src/communications), the segments,
// lists and consent step: the criteria catalog, dynamic segments counted each time, saved lists,
// masked members, archiving, and consent. Staff reach only the clients assigned to them; a reader
// cannot change anything; firm B sees none of firm A's. No audit row holds an address or a name.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AUDIENCE_PEOPLE_LIMIT,
  AddEligibleContactsResult,
  EligibleContactsCount,
  RemoveAudienceEntriesResult,
  CommunicationAttachment,
  MessageTemplateDetail,
  UploadPutTicket,
  EmailImage,
  CommunicationActivityPage,
  CommunicationExport,
  CommunicationRecipientPage,
  CommunicationResults,
  RenderedTemplate,
  AudienceCandidatePage,
  AudienceSummary,
  CommunicationDetail,
  CommunicationPage,
  CommunicationReview,
  CommunicationSenderList,
  CommunicationsOverview,
  ConsentView,
  SegmentDetail,
  SegmentFieldList,
  SelectAllAudienceResult,
  SegmentMemberPage,
  SegmentPage,
  SegmentPreview,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import {
  CommunicationDelivery,
  type ProviderEvent,
} from '../../src/communications/communications-delivery.service.js';
import {
  COMMUNICATION_PROVIDERS,
  type CommunicationProvider,
  CommunicationProviders,
  DeliveryError,
  type DeliveryMessage,
} from '../../src/communications/communications-provider.js';
import { FIRMIVRA_MAIL } from '../../src/communications/firmivra-mail.js';
import { REPORT_FILES, type ReportFiles } from '../../src/reports/report-files.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../../src/storage/document-storage.js';

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
class MemoryStorage implements DocumentStorage {
  readonly objects = new Map<string, Buffer>();
  presignUpload(file: { key: string; contentType: string }) {
    return Promise.resolve({
      method: 'PUT' as const,
      url: `memory:${file.key}`,
      headers: { 'content-type': file.contentType },
    });
  }
  completeUpload() {
    return Promise.resolve('MISSING' as const);
  }
  abortUpload() {
    return Promise.resolve();
  }
  head(key: string) {
    const b = this.objects.get(key);
    return Promise.resolve(
      b ? { sizeBytes: b.length, sha256: sha256(b), contentEncoding: null } : null,
    );
  }
  read(key: string) {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  remove(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
  presignDownload(file: { key: string }) {
    return Promise.resolve(`memory:${file.key}?download`);
  }
  put(ticket: UploadPutTicket, bytes: Buffer) {
    this.objects.set(ticket.url.slice('memory:'.length), bytes);
  }
}
const storage = new MemoryStorage();

/** A Gmail stand-in that records what it was given and can refuse an address. */
class FakeGmail implements CommunicationProvider {
  readonly provider = 'gmail';
  readonly channel = 'EMAIL' as const;
  readonly supports = { opens: true, clicks: false };
  readonly sent: DeliveryMessage[] = [];
  readonly fail = new Map<string, DeliveryError>();
  send(m: DeliveryMessage) {
    const f = this.fail.get(m.to);
    if (f) return Promise.reject(f);
    this.sent.push(m);
    return Promise.resolve({ messageId: `g-${this.sent.length}-${randomUUID().slice(0, 6)}` });
  }
}
const gmail = new FakeGmail();

class MemoryFiles implements ReportFiles {
  readonly objects = new Map<string, Buffer>();
  put(key: string, bytes: Uint8Array) {
    this.objects.set(key, Buffer.from(bytes));
    return Promise.resolve();
  }
  presignDownload(input: { key: string; fileName: string }) {
    return Promise.resolve(`memory:${input.key}?name=${encodeURIComponent(input.fileName)}`);
  }
  remove(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
}
const files = new MemoryFiles();

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55c-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  readerA: person('reader-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const clients = {} as Record<'c1' | 'c2' | 'c3' | 'cB', string>;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.59.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
async function call(
  method: Method,
  path: string,
  who: Who | undefined,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/communications${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;
const { ownerA, staffA, readerA, ownerB } = people;

const seg = async (id: string, who: Who = ownerA) =>
  SegmentDetail.parse(ok(await call('get', `/segments/${id}`, who)));
const dynamic = (over: object = {}, who: Who = ownerA) =>
  call('post', '/segments', who, {
    name: mark('Active'),
    type: 'DYNAMIC',
    audience: 'CLIENTS',
    criteria: { conditions: [{ field: 'client.status', op: 'IS', value: 'ACTIVE' }] },
    ...over,
  });
const auditRows = (entityId: string) =>
  inFirm('a', (tx) =>
    tx.auditLog.findMany({
      where: { entityId },
      select: { action: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    }),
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
          name: `Fake R55c ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r55c-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', ownerA.id, 'OWNER'],
    ['a', staffA.id, 'STAFF'],
    ['a', readerA.id, 'TAX_PREPARER'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  // Every campaign email shows the firm's postal address.
  for (const firm of ['a', 'b'] as const) {
    await inFirm(firm, (tx) =>
      tx.businessSettings.create({
        data: {
          businessId: firms[firm],
          contactPhone: '(555) 010-9000',
          addressLine1: '1 Test Street',
          city: 'Testville',
          state: 'GA',
          postalCode: '30000',
        },
      }),
    );
  }
  await inFirm('a', async (tx) => {
    const businessId = firms.a;
    const client = async (key: 'c1' | 'c2' | 'c3', name: string, over: object = {}) => {
      clients[key] = (
        await tx.client.create({
          data: { businessId, displayName: name, email: `${key}-${run}@client.test`, ...over },
          select: { id: true },
        })
      ).id;
    };
    await client('c1', 'Jamie Sample (fake)', { status: 'ACTIVE', assignedUserId: staffA.id });
    await client('c2', 'Riley Example (fake)', { status: 'ACTIVE' });
    await client('c3', 'Casey Planner (fake)', { status: 'ON_HOLD', assignedUserId: staffA.id });
  });
  await inFirm('b', async (tx) => {
    clients.cB = (
      await tx.client.create({
        data: { businessId: firms.b, displayName: 'Firm B client (fake)', status: 'ACTIVE' },
        select: { id: true },
      })
    ).id;
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(COMMUNICATION_PROVIDERS)
    .useValue([gmail])
    .overrideProvider(REPORT_FILES)
    .useValue(files)
    .overrideProvider(DOCUMENT_STORAGE)
    .useValue(storage)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('segments', () => {
  it('serves the criteria catalog, narrowed by audience', async () => {
    const all = SegmentFieldList.parse(ok(await call('get', '/segments/fields', ownerA)));
    expect(all.items.map((f) => f.field)).toContain('client.status');
    expect(all.items.map((f) => f.field)).toContain('lead.status');
    ok(await call('get', '/segments/fields', readerA));
    expectError(await call('get', '/segments/fields', undefined), 401, 'UNAUTHENTICATED');
  });

  it('counts a dynamic segment each time, within the caller’s reach', async () => {
    const made = SegmentDetail.parse(ok(await dynamic(), 201));
    expect(made.type).toBe('DYNAMIC');
    expect(made.memberCount).toBe(3 - 1); // c1 and c2 are ACTIVE, c3 is ON_HOLD
    expect(made.criteriaSummary).toMatch(/Client status/);
    // Staff reach only c1 of the two.
    expect((await seg(made.id, staffA)).memberCount).toBe(1);
    // A new active client appears in the next read.
    await inFirm('a', (tx) =>
      tx.client.create({
        data: {
          businessId: firms.a,
          displayName: 'Later Client (fake)',
          email: `later-${run}@client.test`,
          status: 'ACTIVE',
        },
      }),
    );
    expect((await seg(made.id)).memberCount).toBe(3);
    const rows = await auditRows(made.id);
    expect(rows.map((r) => r.action)).toEqual(['communication_segment.created']);
    expect(JSON.stringify(rows)).not.toMatch(/client\.test|Jamie|Riley/);
  });

  it('refuses criteria the catalog does not offer, and a name already used', async () => {
    expectError(
      await dynamic({ criteria: { conditions: [{ field: 'client.ssn', op: 'IS', value: 'x' }] } }),
      400,
      'INVALID_CRITERIA',
    );
    expectError(
      await dynamic({
        criteria: { conditions: [{ field: 'client.status', op: 'CONTAINS', value: 'ACT' }] },
      }),
      400,
      'INVALID_CRITERIA',
    );
    expectError(
      await dynamic({
        criteria: { conditions: [{ field: 'client.status', op: 'IS', value: 'NOPE' }] },
      }),
      400,
      'INVALID_CRITERIA',
    );
    expectError(await dynamic({ audience: 'LEADS' }), 400, 'INVALID_CRITERIA');
    const name = mark('Same');
    ok(await dynamic({ name }), 201);
    expectError(await dynamic({ name: name.toUpperCase() }), 409, 'DUPLICATE_NAME');
    expect((await call('post', '/segments', ownerA, { name: 'x', type: 'DYNAMIC' })).status).toBe(
      400,
    );
    expect(
      (await call('post', '/segments', ownerA, { name: 'x', type: 'STATIC', criteria: {} })).status,
    ).toBe(400);
  });

  it('updates with an etag, and a stale save is refused', async () => {
    const made = SegmentDetail.parse(ok(await dynamic(), 201));
    const changed = SegmentDetail.parse(
      ok(
        await call('patch', `/segments/${made.id}`, ownerA, {
          etag: made.etag,
          criteria: { conditions: [{ field: 'client.status', op: 'IS', value: 'ON_HOLD' }] },
        }),
      ),
    );
    expect(changed.memberCount).toBe(1);
    expectError(
      await call('patch', `/segments/${made.id}`, ownerA, { etag: made.etag, description: 'x' }),
      409,
      'SAVE_CONFLICT',
    );
  });

  it('reads a rule saved in the older shape, and never turns one it cannot read into everyone (Communications Review 3 R03)', async () => {
    const now = SegmentDetail.parse(ok(await dynamic({ name: mark('Now') }), 201));
    const stored = (name: string, criteria: object, criteriaSummary: string) =>
      inFirm('a', (tx) =>
        tx.communicationSegment.create({
          data: {
            businessId: firms.a,
            name,
            type: 'DYNAMIC',
            audience: 'CLIENTS',
            criteria,
            criteriaSummary,
            ownerUserId: ownerA.id,
          },
          select: { id: true },
        }),
      );
    // Older: { all: [{ field, is }] } is read as its rule, with the summary of that rule.
    const older = await stored(
      mark('Older'),
      { all: [{ field: 'status', is: 'ACTIVE' }] },
      'Everyone',
    );
    const read = await seg(older.id);
    expect(read.criteria).toEqual({
      logic: 'AND',
      conditions: [{ field: 'client.status', op: 'IS', value: 'ACTIVE' }],
      groups: [],
    });
    expect(read.memberCount).toBe((await seg(now.id)).memberCount);
    expect(read.criteriaSummary).toMatch(/Client status/);
    expect(read.criteriaUnreadable).toBe(false);
    // A rename keeps the rule.
    const renamed = SegmentDetail.parse(
      ok(
        await call('patch', `/segments/${older.id}`, ownerA, {
          etag: read.etag,
          name: mark('Older renamed'),
        }),
      ),
    );
    expect(renamed.memberCount).toBe(read.memberCount);
    // A rule it cannot read matches nobody, says so, and is never saved as everyone.
    const broken = await stored(
      mark('Broken'),
      { all: [{ field: 'favourite_colour', is: 'BLUE' }] },
      'Favourite colour is Blue',
    );
    const b = await seg(broken.id);
    expect(b).toMatchObject({
      criteriaUnreadable: true,
      memberCount: 0,
      criteriaSummary: 'Favourite colour is Blue',
    });
    const listed = SegmentPage.parse(
      ok(await call('get', `/segments?search=${encodeURIComponent('Broken')}`, ownerA)),
    );
    expect(listed.items.find((x) => x.id === broken.id)?.criteriaUnreadable).toBe(true);
    expectError(
      await call('patch', `/segments/${broken.id}`, ownerA, { etag: b.etag, audience: 'BOTH' }),
      409,
      'CRITERIA_UNREADABLE',
    );
    // Nor is it replaced by an empty rule (Match switched to OR with no rules would be everyone).
    for (const criteria of [{ logic: 'OR' }, { logic: 'AND', conditions: [], groups: [] }])
      expectError(
        await call('patch', `/segments/${broken.id}`, ownerA, { etag: b.etag, criteria }),
        409,
        'CRITERIA_UNREADABLE',
      );
    expect(
      await inFirm('a', (tx) =>
        tx.communicationSegment.findUnique({
          where: { id: broken.id },
          select: { criteria: true, criteriaSummary: true },
        }),
      ),
    ).toEqual({
      criteria: { all: [{ field: 'favourite_colour', is: 'BLUE' }] },
      criteriaSummary: 'Favourite colour is Blue',
    });
    expect(await seg(broken.id)).toMatchObject({ criteriaUnreadable: true, memberCount: 0 });
    const described = SegmentDetail.parse(
      ok(
        await call('patch', `/segments/${broken.id}`, ownerA, {
          etag: b.etag,
          description: 'Still to be fixed',
        }),
      ),
    );
    expect(described.memberCount).toBe(0);
    const kept = await inFirm('a', (tx) =>
      tx.communicationSegment.findUnique({ where: { id: broken.id }, select: { criteria: true } }),
    );
    expect(kept?.criteria).toEqual({ all: [{ field: 'favourite_colour', is: 'BLUE' }] });
    // New rules fix it.
    const fixed = SegmentDetail.parse(
      ok(
        await call('patch', `/segments/${broken.id}`, ownerA, {
          etag: described.etag,
          criteria: { conditions: [{ field: 'client.status', op: 'IS', value: 'ACTIVE' }] },
        }),
      ),
    );
    expect(fixed).toMatchObject({ criteriaUnreadable: false, memberCount: read.memberCount });
  });

  it('lists with filters and pages', async () => {
    const name = mark('Findable');
    ok(await dynamic({ name }), 201);
    const found = SegmentPage.parse(
      ok(await call('get', `/segments?search=${encodeURIComponent(name)}`, ownerA)),
    );
    expect(found.items.map((s) => s.name)).toEqual([name]);
    expect(
      SegmentPage.parse(ok(await call('get', '/segments?type=STATIC&pageSize=2', ownerA))).pageSize,
    ).toBe(2);
    expect((await call('get', '/segments?bogus=1', ownerA)).status).toBe(400);
  });

  it('previews criteria without saving, with masked samples', async () => {
    const before = SegmentPage.parse(ok(await call('get', '/segments', ownerA))).total;
    const p = SegmentPreview.parse(
      ok(
        await call('post', '/segments/preview', ownerA, {
          audience: 'CLIENTS',
          criteria: {
            conditions: [{ field: 'client.status', op: 'IS_ANY_OF', value: ['ACTIVE', 'ON_HOLD'] }],
          },
          sample: 2,
        }),
      ),
    );
    expect(p.count).toBeGreaterThanOrEqual(3);
    expect(p.sample).toHaveLength(2);
    for (const s of p.sample) expect(s.secondary).toMatch(/^.\*\*\*@/);
    expect(SegmentPage.parse(ok(await call('get', '/segments', ownerA))).total).toBe(before);
  });

  it('keeps a saved list, replaces its members, and masks them', async () => {
    const made = SegmentDetail.parse(
      ok(
        await call('post', '/segments', ownerA, {
          name: mark('List'),
          type: 'STATIC',
          clientIds: [clients.c1, clients.c2, clients.c1],
        }),
        201,
      ),
    );
    expect(made.memberCount).toBe(2);
    expect(made.criteria).toBeNull();
    const members = SegmentMemberPage.parse(
      ok(await call('get', `/segments/${made.id}/members`, ownerA)),
    );
    expect(members.items.map((m) => m.label)).toEqual([
      'Jamie Sample (fake)',
      'Riley Example (fake)',
    ]);
    expect(members.items[0]?.secondary).toMatch(/^c\*\*\*@client\.test$/);
    // Staff see only the member assigned to them.
    expect(
      SegmentMemberPage.parse(ok(await call('get', `/segments/${made.id}/members`, staffA))).total,
    ).toBe(1);
    const replaced = SegmentDetail.parse(
      ok(
        await call('put', `/segments/${made.id}/members`, ownerA, {
          clientIds: [clients.c3],
          etag: made.etag,
        }),
      ),
    );
    expect(replaced.memberCount).toBe(1);
    // A client of another firm cannot be named.
    expect(
      (
        await call('put', `/segments/${made.id}/members`, ownerA, {
          clientIds: [clients.cB],
          etag: replaced.etag,
        })
      ).status,
    ).toBe(400);
    // A dynamic segment has no members to set by hand.
    const dyn = SegmentDetail.parse(ok(await dynamic(), 201));
    expect(
      (await call('put', `/segments/${dyn.id}/members`, ownerA, { clientIds: [], etag: dyn.etag }))
        .status,
    ).toBe(400);
  });

  it('duplicates, archives and restores', async () => {
    const made = SegmentDetail.parse(ok(await dynamic(), 201));
    const copy = SegmentDetail.parse(
      ok(await call('post', `/segments/${made.id}/duplicate`, ownerA), 201),
    );
    expect(copy.name).toBe(`${made.name} (copy)`);
    expect(copy.id).not.toBe(made.id);
    expect(
      SegmentDetail.parse(ok(await call('post', `/segments/${made.id}/archive`, ownerA))).archived,
    ).toBe(true);
    const archived = SegmentPage.parse(ok(await call('get', '/segments?archived=true', ownerA)));
    expect(archived.items.map((s) => s.id)).toContain(made.id);
    const live = SegmentPage.parse(
      ok(await call('get', `/segments?search=${encodeURIComponent(made.name)}`, ownerA)),
    );
    expect(live.items.map((s) => s.id)).not.toContain(made.id);
    expect(
      SegmentDetail.parse(ok(await call('post', `/segments/${made.id}/restore`, ownerA))).archived,
    ).toBe(false);
  });

  it('Last Refreshed moves when who belongs is evaluated again, never on a name edit (CM-F13)', async () => {
    const made = SegmentDetail.parse(ok(await dynamic(), 201));
    expect(made.lastRefreshedAt).not.toBeNull();
    const renamed = SegmentDetail.parse(
      ok(
        await call('patch', `/segments/${made.id}`, ownerA, {
          name: mark('Renamed'),
          description: 'Only the words changed',
          etag: made.etag,
        }),
      ),
    );
    expect(renamed.lastRefreshedAt).toBe(made.lastRefreshedAt);
    // CM-F15: any of the rules (OR), and the summary follows it.
    const widened = SegmentDetail.parse(
      ok(
        await call('patch', `/segments/${made.id}`, ownerA, {
          criteria: {
            logic: 'OR',
            conditions: [
              { field: 'client.status', op: 'IS', value: 'ACTIVE' },
              { field: 'client.status', op: 'IS', value: 'ON_HOLD' },
            ],
          },
          etag: renamed.etag,
        }),
      ),
    );
    expect(widened.lastRefreshedAt).not.toBe(made.lastRefreshedAt);
    expect(widened.criteria?.logic).toBe('OR');
    expect(widened.criteriaSummary).toMatch(/ or /i);
    expect(widened.memberCount).toBeGreaterThan(made.memberCount);
  });

  it('finds people to add to a list by name, within the caller’s reach (CM-F18)', async () => {
    const all = SegmentMemberPage.parse(
      ok(await call('get', '/segments/people?audience=CLIENTS', ownerA)),
    );
    expect(all.items.map((p) => p.label)).toEqual(
      expect.arrayContaining(['Jamie Sample (fake)', 'Riley Example (fake)']),
    );
    const found = SegmentMemberPage.parse(
      ok(await call('get', '/segments/people?audience=CLIENTS&search=jamie', ownerA)),
    );
    expect(found.items.map((p) => p.label)).toEqual(['Jamie Sample (fake)']);
    // Masked as members are.
    expect(found.items[0]?.secondary ?? '').not.toMatch(/^[^*]+@/);
    // Staff reach only their own clients.
    const staffs = SegmentMemberPage.parse(
      ok(await call('get', '/segments/people?audience=CLIENTS', staffA)),
    );
    expect(staffs.items.map((p) => p.label)).toContain('Jamie Sample (fake)');
    expect(staffs.items.map((p) => p.label)).not.toContain('Riley Example (fake)');
    // Firm B sees none of firm A's people.
    const theirs = SegmentMemberPage.parse(
      ok(await call('get', '/segments/people?audience=CLIENTS', ownerB, undefined, 'b')),
    );
    expect(theirs.items.map((p) => p.label)).not.toContain('Jamie Sample (fake)');
  });

  it('will not archive a segment a scheduled communication uses', async () => {
    const made = SegmentDetail.parse(ok(await dynamic(), 201));
    await inFirm('a', async (tx) => {
      const c = await tx.communication.create({
        data: {
          businessId: firms.a,
          channel: 'EMAIL',
          name: 'Scheduled (fake)',
          status: 'SCHEDULED',
          createdByUserId: ownerA.id,
          scheduledFor: new Date(Date.now() + 86_400_000),
          timezone: 'America/New_York',
        },
      });
      await tx.communicationAudienceEntry.create({
        data: { businessId: firms.a, communicationId: c.id, kind: 'SEGMENT', segmentId: made.id },
      });
    });
    expectError(await call('post', `/segments/${made.id}/archive`, ownerA), 409, 'SEGMENT_IN_USE');
  });

  it('lets a reader read and nothing more', async () => {
    const made = SegmentDetail.parse(ok(await dynamic(), 201));
    ok(await call('get', '/segments', readerA));
    ok(await call('get', `/segments/${made.id}`, readerA));
    expectError(await dynamic({}, readerA), 403, 'FORBIDDEN');
    expectError(
      await call('patch', `/segments/${made.id}`, readerA, { etag: made.etag, description: 'x' }),
      403,
      'FORBIDDEN',
    );
    expectError(await call('post', `/segments/${made.id}/archive`, readerA), 403, 'FORBIDDEN');
  });

  it('shows firm B nothing of firm A', async () => {
    const made = SegmentDetail.parse(ok(await dynamic(), 201));
    expectError(
      await call('get', `/segments/${made.id}`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(
        'patch',
        `/segments/${made.id}`,
        ownerB,
        { etag: made.etag, description: 'x' },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    expect(
      SegmentPage.parse(ok(await call('get', '/segments', ownerB, undefined, 'b'))).items,
    ).toHaveLength(0);
    expectError(await call('get', `/segments/${randomUUID()}`, ownerA), 404, 'NOT_FOUND');
  });
});

describe('consent', () => {
  it('records a standing on a channel and reads it back', async () => {
    expect(
      ConsentView.parse(ok(await call('get', `/consent?clientId=${clients.c1}`, ownerA))).items,
    ).toHaveLength(0);
    const set = ConsentView.parse(
      ok(
        await call('put', '/consent', ownerA, {
          clientId: clients.c1,
          channel: 'EMAIL',
          status: 'OPTED_OUT',
          reason: 'Asked on the phone',
        }),
      ),
    );
    expect(set.items).toHaveLength(1);
    expect(set.items[0]).toMatchObject({ channel: 'EMAIL', status: 'OPTED_OUT', source: 'staff' });
    const again = ConsentView.parse(
      ok(
        await call('put', '/consent', ownerA, {
          clientId: clients.c1,
          channel: 'EMAIL',
          status: 'OPTED_IN',
        }),
      ),
    );
    expect(again.items[0]?.status).toBe('OPTED_IN');
    const rows = await auditRows(clients.c1);
    expect(rows.map((r) => r.action)).toEqual([
      'communication_consent.set',
      'communication_consent.set',
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/phone|client\.test/);
  });

  it('reaches only the caller’s contacts, and only for those who may change', async () => {
    const c2 = { clientId: clients.c2, channel: 'SMS', status: 'OPTED_OUT' };
    expectError(await call('put', '/consent', staffA, c2), 404, 'NOT_FOUND');
    expectError(await call('get', `/consent?clientId=${clients.c2}`, staffA), 404, 'NOT_FOUND');
    expectError(await call('put', '/consent', readerA, c2), 403, 'FORBIDDEN');
    expectError(await call('put', '/consent', ownerB, c2, 'b'), 404, 'NOT_FOUND');
    expect(
      (await call('put', '/consent', ownerA, { channel: 'SMS', status: 'OPTED_OUT' })).status,
    ).toBe(400);
    expect((await call('put', '/consent', ownerA, { ...c2, channel: 'ANNOUNCEMENT' })).status).toBe(
      400,
    );
    expect((await call('get', '/consent', ownerA)).status).toBe(400);
  });
});

// ---------- Campaigns ----------

const detailOf = (res: Response, status = 200) => CommunicationDetail.parse(ok(res, status));
const draft = async (over: object = {}, who: Who = ownerA) =>
  detailOf(await call('post', '', who, { channel: 'EMAIL', name: mark('Campaign'), ...over }), 201);
const edit = async (id: string, body: object, who: Who = ownerA) =>
  call('patch', `/${id}`, who, { etag: (await getDetail(id, who)).etag, ...body });
const getDetail = async (id: string, who: Who = ownerA) =>
  detailOf(await call('get', `/${id}`, who));
const audienceOf = async (id: string, body: object = {}, who: Who = ownerA) =>
  call('put', `/${id}/audience`, who, { etag: (await getDetail(id, who)).etag, ...body });
const key = () => randomUUID();
const people2 = {} as Record<'p1' | 'p2' | 'p3' | 'p4' | 'p5', string>;
let leadSame = '';

describe('campaigns', () => {
  beforeAll(async () => {
    await inFirm('a', async (tx) => {
      const mk = async (
        k: keyof typeof people2,
        name: string,
        over: { email?: string | null; phone?: string | null; assignedUserId?: string } = {},
      ) => {
        people2[k] = (
          await tx.client.create({
            data: {
              businessId: firms.a,
              displayName: name,
              email: over.email === undefined ? `${k}-${run}@camp.test` : over.email,
              phone: over.phone === undefined ? '(555) 010-2030' : over.phone,
              assignedUserId: over.assignedUserId,
            },
            select: { id: true },
          })
        ).id;
      };
      await mk('p1', 'Pat One (fake)', { assignedUserId: staffA.id });
      await mk('p2', 'Pat Two (fake)');
      await mk('p3', 'Pat Three (fake)', { email: null });
      await mk('p4', 'Pat Four (fake)');
      await mk('p5', 'Pat Five (fake)', { email: 'not-an-address' });
      // A lead who writes from the same address as Pat One.
      const service = await tx.service.create({
        data: { businessId: firms.a, kind: 'BUSINESS_DEVELOPMENT', name: `Camp service ${run}` },
        select: { id: true },
      });
      leadSame = (
        await tx.lead.create({
          data: {
            businessId: firms.a,
            serviceId: service.id,
            firstName: 'Lee',
            lastName: 'Lead (fake)',
            email: `p1-${run}@camp.test`,
          },
          select: { id: true },
        })
      ).id;
    });
    // The portal (CM-F05): Pat One has an active login, Pat Two only an invitation.
    const users = { p1: randomUUID(), p2: randomUUID() };
    await asOwner({ kind: 'platform' }, async (tx) => {
      for (const [k, id] of Object.entries(users))
        await tx.user.create({
          data: { id, cognitoSub: id, pool: 'CLIENT', email: `${k}-${run}@portal.test`, name: k },
        });
    });
    await inFirm('a', async (tx) => {
      for (const [k, status] of [
        ['p1', 'ACTIVE'],
        ['p2', 'INVITED'],
      ] as const)
        await tx.clientAccount.create({
          data: {
            businessId: firms.a,
            userId: users[k],
            clientId: people2[k],
            email: `${k}-${run}@portal.test`,
            status,
          },
        });
    });
  });

  it('is not ready until a provider is connected, then lists its sender', async () => {
    const before = CommunicationsOverview.parse(ok(await call('get', '/overview', ownerA)));
    const email = before.channels.find((c) => c.channel === 'EMAIL');
    expect(email).toMatchObject({ ready: false, route: 'INTEGRATIONS', senderCount: 0 });
    expect(before.channels.find((c) => c.channel === 'ANNOUNCEMENT')?.ready).toBe(true);
    expectError(await call('post', '', ownerA, { channel: 'EMAIL' }), 409, 'CHANNEL_UNAVAILABLE');
    await inFirm('a', (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.a,
          provider: 'gmail',
          status: 'CONNECTED',
          accountLabel: 'Fake Firm Mail',
        },
      }),
    );
    const after = CommunicationsOverview.parse(ok(await call('get', '/overview', ownerA)));
    expect(after.channels.find((c) => c.channel === 'EMAIL')).toMatchObject({
      ready: true,
      senderCount: 1,
    });
    const senders = CommunicationSenderList.parse(ok(await call('get', '/senders', ownerA)));
    expect(senders.items).toMatchObject([
      { channel: 'EMAIL', label: 'Fake Firm Mail', verified: true, isDefault: true },
    ]);
    // No SMS provider: a text cannot be started.
    expectError(await call('post', '', ownerA, { channel: 'SMS' }), 409, 'CHANNEL_UNAVAILABLE');
    // A reader cannot start anything.
    expectError(await call('post', '', readerA, { channel: 'EMAIL' }), 403, 'FORBIDDEN');
  });

  it('takes a sender only from the firm’s own healthy connections', async () => {
    const other = await inFirm('b', (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.b,
          provider: 'gmail',
          status: 'CONNECTED',
          accountLabel: 'B mail',
        },
      }),
    );
    const d = await draft();
    expect((await edit(d.id, { senderId: other.id })).status).toBe(400);
    expect((await edit(d.id, { senderId: randomUUID() })).status).toBe(400);
    const mine = (await getDetail(d.id)).sender;
    expect(detailOf(await edit(d.id, { senderId: null })).sender).toBeNull();
    expect(detailOf(await edit(d.id, { senderId: mine?.id })).sender?.id).toBe(mine?.id);
  });

  it('starts a draft, autosaves with an etag, and refuses a stale save', async () => {
    const d = await draft();
    expect(d).toMatchObject({ status: 'DRAFT', editable: true, canSend: true, opens: 'COMPOSER' });
    expect(d.sender?.label).toBe('Fake Firm Mail');
    const saved = detailOf(
      await call('patch', `/${d.id}`, ownerA, {
        etag: d.etag,
        subject: 'Hello [Client First Name]',
        body: '<p>Dear [Client First Name], <script>alert(1)</script>welcome to [Business Name]. [Mystery Field]</p>',
        previewText: 'A short preview',
      }),
    );
    expect(saved.body).not.toContain('<script>');
    expect(saved.mergeFields.used).toEqual(['Client First Name', 'Business Name', 'Mystery Field']);
    expect(saved.mergeFields.unknown).toEqual(['Mystery Field']);
    expectError(
      await call('patch', `/${d.id}`, ownerA, { etag: d.etag, name: 'again' }),
      409,
      'SAVE_CONFLICT',
    );
    const rows = await auditRows(d.id);
    expect(rows.map((r) => r.action)).toEqual(['communication.created', 'communication.updated']);
    expect(JSON.stringify(rows)).not.toMatch(/Hello|welcome|Mystery/);
    expect((await call('patch', `/${d.id}`, ownerA, { etag: saved.etag })).status).toBe(400);
    expect((await call('patch', `/${d.id}`, ownerA, { etag: saved.etag, sms: 'x' })).status).toBe(
      400,
    );
  });

  it('refuses a template of the wrong kind and copies a good one as a snapshot', async () => {
    const t = await inFirm('a', (tx) =>
      tx.messageTemplate.create({
        data: {
          businessId: firms.a,
          kind: 'EMAIL',
          name: mark('Tpl'),
          subject: 'From the template',
          body: '<p>Template body</p>',
          status: 'ACTIVE',
          ownerUserId: ownerA.id,
          version: 3,
        },
      }),
    );
    const sms = await inFirm('a', (tx) =>
      tx.messageTemplate.create({
        data: {
          businessId: firms.a,
          kind: 'SMS',
          name: mark('Sms'),
          body: 'text',
          status: 'ACTIVE',
          ownerUserId: ownerA.id,
        },
      }),
    );
    expectError(
      await call('post', '', ownerA, { channel: 'EMAIL', templateId: sms.id }),
      409,
      'TEMPLATE_NOT_ALLOWED',
    );
    // Templates Review Two P03: a Campaign template is an email to many, so an email takes it.
    const campaign = await inFirm('a', (tx) =>
      tx.messageTemplate.create({
        data: {
          businessId: firms.a,
          kind: 'CAMPAIGN',
          name: mark('Campaign'),
          subject: 'Spring newsletter (fake)',
          body: '<p>Campaign body</p>',
          status: 'ACTIVE',
          ownerUserId: ownerA.id,
        },
      }),
    );
    const fromCampaign = await draft({ templateId: campaign.id });
    expect(fromCampaign).toMatchObject({
      subject: 'Spring newsletter (fake)',
      template: { id: campaign.id },
    });
    expect(fromCampaign.body).toBe('<p>Campaign body</p>');
    const d = await draft({ templateId: t.id });
    expect(d).toMatchObject({ subject: 'From the template', template: { id: t.id, version: 3 } });
    expect(d.body).toBe('<p>Template body</p>');
    // The master is untouched by editing the draft.
    await edit(d.id, { body: '<p>Changed</p>' });
    const master = await inFirm('a', (tx) =>
      tx.messageTemplate.findUniqueOrThrow({ where: { id: t.id } }),
    );
    expect(master.body).toBe('<p>Template body</p>');
  });

  it('keeps the channel’s rules: no subject on an announcement’s reply, content loss needs a yes', async () => {
    const d = await draft();
    const withSubject = detailOf(
      await call('patch', `/${d.id}`, ownerA, {
        etag: d.etag,
        subject: 'Subject',
        replyTo: 'reply@camp.test',
        body: '<p>Hi</p>',
      }),
    );
    expectError(
      await call('patch', `/${d.id}`, ownerA, { etag: withSubject.etag, channel: 'ANNOUNCEMENT' }),
      409,
      'CONTENT_WOULD_BE_LOST',
    );
    const ann = detailOf(
      await call('patch', `/${d.id}`, ownerA, {
        etag: withSubject.etag,
        channel: 'ANNOUNCEMENT',
        confirmStripContent: true,
      }),
    );
    expect(ann).toMatchObject({ channel: 'ANNOUNCEMENT', replyTo: null, sender: null });
    expect(ann.subject).toBe('Subject');
    expect(
      (
        await edit(d.id, {
          publishStartsAt: '2030-01-02T00:00:00Z',
          publishEndsAt: '2030-01-01T00:00:00Z',
        })
      ).status,
    ).toBe(400);
    const ok1 = detailOf(
      await edit(d.id, {
        publishStartsAt: '2030-01-01T00:00:00Z',
        publishEndsAt: '2030-01-02T00:00:00Z',
        visibility: 'dashboard',
      }),
    );
    expect(ok1.visibility).toBe('dashboard');
    expect((await edit(d.id, { previewText: 'x' })).status).toBe(400);
  });

  it('works out the audience: duplicates, missing and bad addresses, opt-outs, manual exclusions', async () => {
    const d = await draft({ name: mark('Audience') });
    const set = AudienceSummary.parse(
      ok(
        await audienceOf(d.id, {
          clientIds: [people2.p1, people2.p2, people2.p3, people2.p4, people2.p5],
          leadIds: [leadSame],
          excludeClientIds: [people2.p2],
        }),
      ),
    );
    // The lead shares Pat One's address (the lead is left out), p3 has no email, p5 has a bad one,
    // p2 is out by hand.
    expect(set).toMatchObject({
      selectedCount: 6,
      manualExcludedCount: 1,
      finalCount: 2,
      autoExcluded: { duplicate: 1, missingChannel: 1, invalid: 1, unsubscribed: 0 },
    });
    expect(set.chips.map((c) => c.kind).sort()).toEqual([
      'CLIENT',
      'CLIENT',
      'CLIENT',
      'CLIENT',
      'CLIENT',
      'EXCLUDE_CLIENT',
      'LEAD',
    ]);
    // Opting Pat One out lets the lead have that address.
    ok(
      await call('put', '/consent', ownerA, {
        clientId: people2.p1,
        channel: 'EMAIL',
        status: 'OPTED_OUT',
      }),
    );
    const again = AudienceSummary.parse(ok(await call('get', `/${d.id}/audience`, ownerA)));
    expect(again).toMatchObject({ finalCount: 2, autoExcluded: { unsubscribed: 1, duplicate: 0 } });
    // A segment adds its members; a person in two places counts once.
    const seg = SegmentDetail.parse(
      ok(
        await call('post', '/segments', ownerA, {
          name: mark('Camp list'),
          type: 'STATIC',
          clientIds: [people2.p2, people2.p4],
        }),
        201,
      ),
    );
    const withSeg = AudienceSummary.parse(
      ok(await audienceOf(d.id, { segmentIds: [seg.id], clientIds: [people2.p4] })),
    );
    expect(withSeg.selectedCount).toBe(2);
    expect(withSeg.chips.find((c) => c.kind === 'SEGMENT')).toMatchObject({ id: seg.id, count: 2 });
    // Other firms' people and unknown segments are refused.
    expect((await audienceOf(d.id, { clientIds: [clients.cB] })).status).toBe(400);
    expect((await audienceOf(d.id, { segmentIds: [randomUUID()] })).status).toBe(400);
  });

  it('lists candidates for the channel with their standing, masked', async () => {
    const d = await draft();
    const page = AudienceCandidatePage.parse(
      ok(await call('get', `/audience/candidates?communicationId=${d.id}&search=Pat`, ownerA)),
    );
    const by = (n: string) => page.items.find((i) => i.label.startsWith(n));
    expect(by('Pat Two')).toMatchObject({ eligible: true, ineligibleReason: null });
    expect(by('Pat Two')?.secondary).toMatch(/^p\*\*\*@camp\.test$/);
    expect(by('Pat One')).toMatchObject({ eligible: false, ineligibleReason: 'UNSUBSCRIBED' });
    expect(by('Pat Three')).toMatchObject({ eligible: false, ineligibleReason: 'MISSING_CHANNEL' });
    expect(by('Pat Five')).toMatchObject({ eligible: false, ineligibleReason: 'INVALID' });
    expect(JSON.stringify(page)).not.toContain(`p2-${run}@`);
    const all = SelectAllAudienceResult.parse(
      ok(
        await call('post', '/audience/select-all', ownerA, {
          communicationId: d.id,
          search: 'Pat',
        }),
      ),
    );
    expect(all.clientIds).toContain(people2.p2);
    expect(all.clientIds).not.toContain(people2.p1);
    expect(all.clientIds).not.toContain(people2.p3);
    expect(all.truncated).toBe(false);
    // Staff see only their own client.
    const mine = await draft({}, staffA);
    const staffPage = AudienceCandidatePage.parse(
      ok(await call('get', `/audience/candidates?communicationId=${mine.id}&search=Pat`, staffA)),
    );
    expect(staffPage.items.map((i) => i.id)).toEqual([people2.p1]);
    expectError(
      await call('get', `/audience/candidates?communicationId=${d.id}`, staffA),
      404,
      'NOT_FOUND',
    );
  });

  it('reviews, blocks what is missing, and sends once however many times it is asked', async () => {
    const d = await draft({ name: mark('Send') });
    const empty = CommunicationReview.parse(ok(await call('get', `/${d.id}/review`, ownerA)));
    expect(empty.canSend).toBe(false);
    expect(
      empty.checks
        .filter((c) => c.severity === 'BLOCK')
        .map((c) => c.code)
        .sort(),
    ).toEqual(['EMPTY_BODY', 'MISSING_SUBJECT', 'NO_RECIPIENTS']);
    const k = key();
    const blocked = await call('post', `/${d.id}/send`, ownerA, {
      idempotencyKey: k,
      etag: d.etag,
    });
    expectError(blocked, 409, 'NOT_READY');
    await edit(d.id, {
      subject: 'Hello [Client First Name]',
      body: '<p>Hi [Client First Name], see [Appointment Date]</p>',
    });
    ok(await audienceOf(d.id, { clientIds: [people2.p2, people2.p4] }));
    // A field nobody has a value for never goes out as [Appointment Date].
    const raw = CommunicationReview.parse(ok(await call('get', `/${d.id}/review`, ownerA)));
    expect(raw.canSend).toBe(false);
    expect(raw.checks.find((c) => c.code === 'UNRESOLVED_FIELDS')).toMatchObject({
      severity: 'BLOCK',
      message: expect.stringContaining('[Appointment Date]'),
    });
    expect(raw.preview.body).toContain('[Appointment Date]');
    await edit(d.id, { body: '<p>Hi [Client First Name]</p>' });
    const review = CommunicationReview.parse(ok(await call('get', `/${d.id}/review`, ownerA)));
    expect(review.canSend).toBe(true);
    expect(review.audience.finalCount).toBe(2);
    expect(review.preview.subject).toMatch(/^Hello Pat$/);
    expect(review.preview.body).toContain('Unsubscribe from these emails');
    const fresh = await getDetail(d.id);
    // The count moved since it was shown.
    expectError(
      await call('post', `/${d.id}/send`, ownerA, {
        idempotencyKey: key(),
        etag: fresh.etag,
        expectedFinalCount: 5,
      }),
      409,
      'AUDIENCE_CHANGED',
    );
    const sent = detailOf(
      await call('post', `/${d.id}/send`, ownerA, {
        idempotencyKey: k,
        etag: fresh.etag,
        expectedFinalCount: 2,
      }),
    );
    expect(sent).toMatchObject({
      status: 'SENDING',
      editable: false,
      finalCount: 2,
      opens: 'RESULTS',
    });
    expect(sent.audience).toMatchObject({ finalCount: 2, selectedCount: 2 });
    // A double click or a retry answers the same campaign and sends nothing more.
    const retry = detailOf(
      await call('post', `/${d.id}/send`, ownerA, { idempotencyKey: k, etag: fresh.etag }),
    );
    expect(retry.id).toBe(d.id);
    const recipients = await inFirm('a', (tx) =>
      tx.communicationRecipient.findMany({ where: { communicationId: d.id } }),
    );
    expect(recipients.map((r) => r.status)).toEqual(['QUEUED', 'QUEUED']);
    expect(recipients.every((r) => /\*\*\*/.test(r.addressMask))).toBe(true);
    // Another key on the same campaign is not a new send.
    expectError(
      await call('post', `/${d.id}/send`, ownerA, { idempotencyKey: key(), etag: fresh.etag }),
      409,
      'NOT_EDITABLE',
    );
    // A sent campaign no longer changes.
    expectError(
      await call('patch', `/${d.id}`, ownerA, { etag: sent.etag, name: 'later' }),
      409,
      'NOT_EDITABLE',
    );
    expectError(
      await call('put', `/${d.id}/audience`, ownerA, { etag: sent.etag, clientIds: [] }),
      409,
      'NOT_EDITABLE',
    );
    const rows = await auditRows(d.id);
    expect(rows.map((r) => r.action)).toContain('communication.sent');
    expect(JSON.stringify(rows)).not.toMatch(/camp\.test|Hello|Pat /);
    // It moves to the sent history and can be cancelled while sending: what is queued stops.
    const cancelled = detailOf(
      await call('post', `/${d.id}/cancel`, ownerA, { reason: 'Wrong list' }),
    );
    expect(cancelled).toMatchObject({ status: 'CANCELLED' });
    const stopped = await inFirm('a', (tx) =>
      tx.communicationRecipient.findMany({ where: { communicationId: d.id } }),
    );
    expect(stopped.map((r) => [r.status, r.failureCode])).toEqual([
      ['NOT_SENT', 'cancelled'],
      ['NOT_SENT', 'cancelled'],
    ]);
  });

  it('sends to a segment and keeps the segment as it was at send time (Communications Review 3 R02)', async () => {
    // Pat Two has an email address; Pat One is the one with a portal account.
    const cases = [
      ['EMAIL', people2.p2],
      ['ANNOUNCEMENT', people2.p1],
    ] as const;
    for (const [channel, clientId] of cases) {
      const seg = SegmentDetail.parse(
        ok(
          await call('post', '/segments', ownerA, {
            name: mark(`Send list ${channel}`),
            type: 'STATIC',
            clientIds: [clientId],
          }),
          201,
        ),
      );
      const d = await draft({ channel, name: mark(`Seg ${channel}`) });
      await edit(
        d.id,
        channel === 'EMAIL'
          ? { subject: 'Hello', body: '<p>Hi</p>' }
          : { subject: 'Holiday hours', body: '<p>We close early.</p>' },
      );
      ok(await audienceOf(d.id, { segmentIds: [seg.id] }));
      const sent = detailOf(
        await call('post', `/${d.id}/send`, ownerA, {
          idempotencyKey: key(),
          etag: (await getDetail(d.id)).etag,
          expectedFinalCount: 1,
        }),
      );
      expect(sent.status).toBe(channel === 'EMAIL' ? 'SENDING' : 'SENT');
      const [entry] = await inFirm('a', (tx) =>
        tx.communicationAudienceEntry.findMany({
          where: { communicationId: d.id, kind: 'SEGMENT' },
        }),
      );
      expect(entry).toMatchObject({ segmentId: seg.id, segmentName: seg.name });
      const recipients = await inFirm('a', (tx) =>
        tx.communicationRecipient.findMany({ where: { communicationId: d.id } }),
      );
      expect(recipients.map((r) => r.clientId)).toEqual([clientId]);
      // Stopped again, so the delivery tests below see only their own campaigns.
      if (channel === 'EMAIL')
        ok(await call('post', `/${d.id}/cancel`, ownerA, { reason: 'Test only' }));
    }
  });

  it('schedules for later, reschedules before the lock, and cancels', async () => {
    const d = await draft({ name: mark('Later') });
    await edit(d.id, { subject: 'Later', body: '<p>Later</p>' });
    ok(await audienceOf(d.id, { clientIds: [people2.p2] }));
    const soon = new Date(Date.now() + 60_000).toISOString();
    expectError(
      await call('post', `/${d.id}/schedule`, ownerA, {
        idempotencyKey: key(),
        scheduledFor: soon,
        etag: (await getDetail(d.id)).etag,
      }),
      409,
      'SCHEDULE_IN_PAST',
    );
    const at = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const k = key();
    const etag = (await getDetail(d.id)).etag;
    const sch = detailOf(
      await call('post', `/${d.id}/schedule`, ownerA, {
        idempotencyKey: k,
        scheduledFor: at,
        etag,
      }),
    );
    expect(sch).toMatchObject({ status: 'SCHEDULED', opens: 'SCHEDULED_DETAIL', editable: true });
    expect(sch.lockedAt).toBe(new Date(Date.parse(at) - 5 * 60_000).toISOString());
    expect(
      detailOf(
        await call('post', `/${d.id}/schedule`, ownerA, {
          idempotencyKey: k,
          scheduledFor: at,
          etag,
        }),
      ).id,
    ).toBe(d.id);
    const later = new Date(Date.now() + 5 * 3_600_000).toISOString();
    const moved = detailOf(
      await call('post', `/${d.id}/reschedule`, ownerA, { scheduledFor: later, etag: sch.etag }),
    );
    expect(moved.scheduledFor).toBe(later);
    const list = CommunicationPage.parse(ok(await call('get', '/?tab=scheduled', ownerA)));
    expect(list.items.map((r) => r.id)).toContain(d.id);
    // A scheduled campaign can still be edited before its lock.
    ok(await edit(d.id, { name: mark('Renamed') }));
    // Inside the lock it is fixed.
    await inFirm('a', (tx) =>
      tx.communication.update({
        where: { id: d.id },
        data: { scheduledFor: new Date(Date.now() + 2 * 60_000) },
      }),
    );
    expectError(
      await call('post', `/${d.id}/reschedule`, ownerA, {
        scheduledFor: later,
        etag: (await getDetail(d.id)).etag,
      }),
      409,
      'LOCKED',
    );
    expectError(await edit(d.id, { name: 'no' }), 409, 'LOCKED');
    const gone = detailOf(await call('post', `/${d.id}/cancel`, ownerA, {}));
    expect(gone.status).toBe('CANCELLED');
    expect(gone.cancelledAt).not.toBeNull();
    // Cancelling again is a no-op.
    expect(detailOf(await call('post', `/${d.id}/cancel`, ownerA, {})).status).toBe('CANCELLED');
  });

  it('publishes an announcement to the chosen clients who have the portal, at once (CM-F05)', async () => {
    // Pat One has an active portal login, Pat Two only an invitation, Pat Three none.
    const d = await draft({ channel: 'ANNOUNCEMENT', name: mark('News') });
    await edit(d.id, { subject: 'Office closed Friday', body: '<p>Closed.</p>' });
    const review = async () =>
      CommunicationReview.parse(ok(await call('get', `/${d.id}/review`, ownerA)));
    // Nobody chosen yet: Review says so and Send stays off.
    expect((await review()).checks.map((c) => c.code)).toContain('NO_RECIPIENTS');

    const summary = AudienceSummary.parse(
      ok(
        await audienceOf(d.id, {
          clientIds: [people2.p1, people2.p2, people2.p3],
          leadIds: [leadSame],
        }),
      ),
    );
    // The client with the portal sees it there (CM-F05). R3-R05: Pat Two has no portal login
    // but an email address, so gets it by email; Pat Three (no email) and the lead are left out.
    expect(summary).toMatchObject({
      selectedCount: 4,
      finalCount: 2,
      reach: { portal: 1, email: 1 },
    });
    expect(summary.autoExcluded.missingChannel).toBe(2);
    const candidates = AudienceCandidatePage.parse(
      ok(await call('get', `/audience/candidates?communicationId=${d.id}&search=Pat`, ownerA)),
    );
    const reason = (id: string) => candidates.items.find((c) => c.id === id)?.ineligibleReason;
    expect([reason(people2.p1), reason(people2.p2), reason(people2.p3)]).toEqual([
      null,
      null,
      'MISSING_CHANNEL',
    ]);
    expect((await review()).checks.map((c) => c.code)).not.toContain('NO_RECIPIENTS');

    // CM-F09: a window that ends before it starts is refused on Show Until; one already over
    // saves, and the checklist blocks it.
    const start = Date.now() + 86_400_000;
    const backwards = await edit(d.id, {
      publishStartsAt: new Date(start).toISOString(),
      publishEndsAt: new Date(start - 3_600_000).toISOString(),
    });
    expectError(backwards, 400, 'VALIDATION_FAILED');
    expect(backwards.body).toMatchObject({
      error: { code: 'VALIDATION_FAILED', details: [{ path: 'publishEndsAt' }] },
    });
    ok(
      await edit(d.id, {
        publishStartsAt: new Date(Date.now() - 7_200_000).toISOString(),
        publishEndsAt: new Date(Date.now() - 3_600_000).toISOString(),
      }),
    );
    expect((await review()).checks.map((c) => c.code)).toContain('ANNOUNCEMENT_WINDOW_INVALID');
    ok(await edit(d.id, { publishStartsAt: null, publishEndsAt: null }));

    const sent = detailOf(
      await call('post', `/${d.id}/send`, ownerA, {
        idempotencyKey: key(),
        etag: (await getDetail(d.id)).etag,
      }),
    );
    expect(sent).toMatchObject({ status: 'SENT', finalCount: 2, sender: null });
    expect(sent.sentAt).not.toBeNull();
    const list = CommunicationPage.parse(ok(await call('get', '/?tab=announcements', ownerA)));
    expect(list.items.map((r) => r.id)).toContain(d.id);
    // The portal client is reached at once; the email-only client waits for the job.
    const rows = await inFirm('a', (tx) =>
      tx.communicationRecipient.findMany({
        where: { communicationId: d.id, status: { not: 'NOT_SENT' } },
        select: { clientId: true, status: true, addressMask: true },
      }),
    );
    const rowOf = (id: string) => rows.find((x) => x.clientId === id);
    expect(rowOf(people2.p1)).toMatchObject({ status: 'DELIVERED', addressMask: '***-portal' });
    expect(rowOf(people2.p2)?.status).toBe('QUEUED');
    expect(rowOf(people2.p2)?.addressMask).toMatch(/@camp\.test$/);
  });

  it('R3-R05: emails an announcement to a client without the portal, with a no-login unsubscribe link', async () => {
    const mail = new FakeGmail();
    Object.assign(mail, { provider: FIRMIVRA_MAIL });
    const providers = app.get(CommunicationProviders, { strict: false });
    const original = providers.get.bind(providers);
    providers.get = (code: string) => (code === FIRMIVRA_MAIL ? mail : original(code));
    try {
      const d = await draft({ channel: 'ANNOUNCEMENT', name: mark('Mailed news') });
      ok(await edit(d.id, { subject: 'Hello [Client First Name]', body: '<p>Office news.</p>' }));
      ok(await audienceOf(d.id, { clientIds: [people2.p1, people2.p2] }));
      ok(
        await call('post', `/${d.id}/send`, ownerA, {
          idempotencyKey: key(),
          etag: (await getDetail(d.id)).etag,
        }),
      );
      const r = await runJob();
      expect(r).toMatchObject({ skipped: false });
      const sentTo = mail.sent.filter((m) => m.reference && m.subject === 'Hello Pat');
      // Only the client without the portal is emailed; the portal client is not.
      expect(sentTo.map((m) => m.to)).toEqual([mailAddress('p2')]);
      const body = sentTo[0]!.body;
      expect(body).toContain('<p>Office news.</p>');
      expect(body).toContain('Unsubscribe from announcement emails');
      expect(body).toContain('1 Test Street, Testville, GA 30000');
      const token = decodeURIComponent(/unsubscribe#token=([^"&]+)/.exec(body)?.[1] ?? '');
      expect(token.startsWith(`${firms.a}.`)).toBe(true);
      const row = await inFirm('a', (tx) =>
        tx.communicationRecipient.findFirstOrThrow({
          where: { communicationId: d.id, clientId: people2.p2 },
        }),
      );
      expect(row.status).toBe('SENT');
      // Only the token's hash is stored.
      const stored = await inFirm('a', (tx) =>
        tx.announcementUnsubscribeToken.findMany({ where: { recipientId: people2.p2 } }),
      );
      expect(stored.some((t) => t.tokenHash === token)).toBe(false);
      expect(stored.length).toBeGreaterThan(0);
      // A second run sends nothing again.
      mail.sent.length = 0;
      await runJob();
      expect(mail.sent.filter((m) => m.subject === 'Hello Pat')).toHaveLength(0);

      // The link, with no sign-in: confirming opts the client out of announcement emails only.
      const confirm = await request(app.getHttpServer())
        .post(`/api/v1/announcement-unsubscribe/${encodeURIComponent(token)}/confirm`)
        .set('x-forwarded-for', viewer());
      expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
      const next = await draft({ channel: 'ANNOUNCEMENT', name: mark('After opt-out') });
      const after = AudienceSummary.parse(
        ok(await audienceOf(next.id, { clientIds: [people2.p1, people2.p2] })),
      );
      expect(after).toMatchObject({ finalCount: 1, reach: { portal: 1, email: 0 } });
      expect(after.autoExcluded.unsubscribed).toBe(1);
      // An email campaign still reaches them: the opt-out is for announcements only.
      const email = await draft({ name: mark('Still email') });
      const emailSummary = AudienceSummary.parse(
        ok(await audienceOf(email.id, { clientIds: [people2.p2] })),
      );
      expect(emailSummary.autoExcluded.unsubscribed).toBe(0);
    } finally {
      providers.get = original;
      await inFirm('a', (tx) =>
        tx.communicationOptOut.deleteMany({ where: { clientId: people2.p2 } }),
      );
    }
  });

  it('R3-R05: a client who opts out while an announcement email waits is not emailed', async () => {
    const mail = new FakeGmail();
    Object.assign(mail, { provider: FIRMIVRA_MAIL });
    const providers = app.get(CommunicationProviders, { strict: false });
    const original = providers.get.bind(providers);
    providers.get = (code: string) => (code === FIRMIVRA_MAIL ? mail : original(code));
    try {
      const d = await draft({ channel: 'ANNOUNCEMENT', name: mark('Waiting news') });
      ok(await edit(d.id, { subject: 'Waiting [Client First Name]', body: '<p>News.</p>' }));
      ok(await audienceOf(d.id, { clientIds: [people2.p2] }));
      ok(
        await call('post', `/${d.id}/send`, ownerA, {
          idempotencyKey: key(),
          etag: (await getDetail(d.id)).etag,
        }),
      );
      const row = () =>
        inFirm('a', (tx) =>
          tx.communicationRecipient.findFirstOrThrow({
            where: { communicationId: d.id, clientId: people2.p2 },
          }),
        );
      expect((await row()).status).toBe('QUEUED');
      await inFirm('a', (tx) =>
        tx.communicationOptOut.create({
          data: {
            businessId: firms.a,
            clientId: people2.p2,
            channel: 'EMAIL',
            category: 'ANNOUNCEMENT',
            source: 'SETTINGS',
          },
        }),
      );
      await runJob();
      expect(mail.sent.filter((m) => m.subject?.startsWith('Waiting'))).toHaveLength(0);
      expect(await row()).toMatchObject({ status: 'NOT_SENT', failureCode: 'unsubscribed' });
    } finally {
      providers.get = original;
      await inFirm('a', (tx) =>
        tx.communicationOptOut.deleteMany({ where: { clientId: people2.p2 } }),
      );
    }
  });

  it('lists the tabs, filters and archives', async () => {
    const d = await draft({ name: mark('Findme') });
    const find = async (q: string, who: Who = ownerA) =>
      CommunicationPage.parse(ok(await call('get', `/?${q}`, who)));
    expect(
      (await find(`tab=drafts&search=${encodeURIComponent(d.name)}`)).items.map((r) => r.id),
    ).toEqual([d.id]);
    expect((await find(`tab=sent&search=${encodeURIComponent(d.name)}`)).items).toHaveLength(0);
    expect((await find('channel=SMS&pageSize=5')).pageSize).toBe(5);
    expect((await call('get', '/?tab=nope', ownerA)).status).toBe(400);
    const arch = detailOf(await call('post', `/${d.id}/archive`, ownerA));
    expect(arch.archived).toBe(true);
    expect(
      (await find(`archived=true&search=${encodeURIComponent(d.name)}`)).items.map((r) => r.id),
    ).toEqual([d.id]);
    expect(detailOf(await call('post', `/${d.id}/restore`, ownerA)).archived).toBe(false);
    const copy = detailOf(await call('post', `/${d.id}/duplicate`, ownerA), 201);
    expect(copy).toMatchObject({ status: 'DRAFT', sourceId: d.id, sourceKind: 'DUPLICATE' });
    expect(copy.name).toBe(`${d.name} (copy)`);
  });

  it('C32, C23: Sent History filters by the day sent and status, sorts, and totals its recipients', async () => {
    const tag = mark('C32');
    const sentOn = async (
      name: string,
      day: string,
      recipients: number,
      channel: 'EMAIL' | 'SMS',
      body = 'A fake message.',
      to?: string,
    ) =>
      inFirm('a', async (tx) => {
        const c = await tx.communication.create({
          data: {
            businessId: firms.a,
            channel,
            name: `${tag} ${name}`,
            subject: channel === 'EMAIL' ? 'Fake subject' : null,
            body,
            status: 'SENDING',
            createdByUserId: ownerA.id,
            startedAt: new Date(`${day}T10:00:00Z`),
            selectedCount: recipients,
            autoExcludedCount: 0,
            manualExcludedCount: 0,
            finalCount: recipients,
          },
        });
        // Recipients are added while it is sending (the database's rule).
        if (to)
          await tx.communicationRecipient.create({
            data: {
              businessId: firms.a,
              communicationId: c.id,
              clientId: to,
              status: 'DELIVERED',
              addressMask: '***-***-0000',
            },
          });
        await tx.communication.update({
          where: { id: c.id },
          data: { status: 'SENT', sentAt: new Date(`${day}T10:05:00Z`) },
        });
        return c.id;
      });
    const early = await sentOn('Early', '2026-01-05', 3, 'EMAIL');
    const word = `bodyword${run}`;
    const late = await sentOn('Late', '2026-02-10', 7, 'EMAIL', `Your ${word} is ready.`);
    const text = await sentOn('Text', '2026-02-11', 2, 'SMS', 'A fake text.', clients.c2);
    const find = async (q: string) =>
      CommunicationPage.parse(
        ok(await call('get', `/?tab=sent&search=${encodeURIComponent(tag)}&${q}`, ownerA)),
      );
    // The day it was sent (not the day it was made); the recipients of everything found.
    const feb = await find('from=2026-02-01&to=2026-02-28');
    expect(feb.items.map((r) => r.id).sort()).toEqual([late, text].sort());
    expect([feb.total, feb.recipients]).toEqual([2, 9]);
    const emails = await find('from=2026-01-01&channel=EMAIL&status=SENT');
    expect([emails.total, emails.recipients]).toEqual([2, 10]);
    // Most recipients first.
    const top = await find('sort=performance');
    expect(top.items.map((r) => r.id)).toEqual([late, early, text]);
    expect((await find('status=FAILED')).total).toBe(0);
    // C28: the search also looks in the message and at who it went to.
    const search = async (term: string) =>
      CommunicationPage.parse(
        ok(await call('get', `/?tab=sent&search=${encodeURIComponent(term)}`, ownerA)),
      ).items.map((r) => r.id);
    expect(await search(word)).toEqual([late]);
    expect(await search(`c2-${run}@client`)).toContain(text);
  });

  it('shows Staff only their own, and firm B nothing', async () => {
    const mine = await draft({}, staffA);
    const theirs = await draft({}, ownerA);
    ok(await call('get', `/${mine.id}`, staffA));
    expectError(await call('get', `/${theirs.id}`, staffA), 404, 'NOT_FOUND');
    expectError(
      await call('patch', `/${theirs.id}`, staffA, { etag: theirs.etag, name: 'x' }),
      404,
      'NOT_FOUND',
    );
    expectError(await call('post', `/${theirs.id}/cancel`, staffA, {}), 404, 'NOT_FOUND');
    ok(await call('get', `/${mine.id}`, ownerA));
    expectError(await call('get', `/${theirs.id}`, ownerB, undefined, 'b'), 404, 'NOT_FOUND');
    expect(
      CommunicationPage.parse(ok(await call('get', '/', ownerB, undefined, 'b'))).items,
    ).toHaveLength(0);
    expectError(await call('get', `/${randomUUID()}`, ownerA), 404, 'NOT_FOUND');
    expectError(await call('get', '/not-a-uuid', ownerA), 400, 'VALIDATION_FAILED');
  });
});

// ---------- Delivery, results and what follows ----------

/** A sent campaign to Pat Two and Pat Four, ready for the job. */
async function sentCampaign(over: { body?: string; who?: string[]; name?: string } = {}) {
  const d = await draft({ name: over.name ?? mark('Out') });
  await edit(d.id, {
    subject: 'Hello [Client First Name]',
    body: over.body ?? '<p>Hi [Client First Name]</p>',
  });
  ok(await audienceOf(d.id, { clientIds: over.who ?? [people2.p2, people2.p4] }));
  const out = detailOf(
    await call('post', `/${d.id}/send`, ownerA, {
      idempotencyKey: key(),
      etag: (await getDetail(d.id)).etag,
    }),
  );
  return out;
}
const runJob = async () => {
  // Another test file may hold the job's lock for a moment.
  for (let attempt = 0; attempt < 40; attempt++) {
    const r = await delivery().run({ businessIds: [firms.a] });
    if (!r.skipped) return r;
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error('the delivery lock stayed taken');
};
const delivery = () => app.get(CommunicationDelivery, { strict: false });
const recipientsOf = (id: string) =>
  inFirm('a', (tx) =>
    tx.communicationRecipient.findMany({
      where: { communicationId: id },
      orderBy: { createdAt: 'asc' },
    }),
  );
const mailAddress = (k: string) => `${k}-${run}@camp.test`;

describe('delivery and results', () => {
  it('hands each message to the provider, personalised, and finishes the campaign', async () => {
    const c = await sentCampaign();
    gmail.sent.length = 0;
    const r = await runJob();
    expect(r).toMatchObject({ skipped: false, sent: 2, failed: 0 });
    expect(gmail.sent.map((m) => [m.to, m.subject, m.body.split('<hr>')[0]]).sort()).toEqual(
      [
        [mailAddress('p2'), 'Hello Pat', '<p>Hi Pat</p>'],
        [mailAddress('p4'), 'Hello Pat', '<p>Hi Pat</p>'],
      ].sort(),
    );
    const rows = await recipientsOf(c.id);
    expect(rows.map((x) => x.status)).toEqual(['SENT', 'SENT']);
    expect(rows.every((x) => x.providerMessageId?.startsWith('g-'))).toBe(true);
    expect((await getDetail(c.id)).status).toBe('SENT');
    // No delivery was reported back: the rate is not known, never 0%.
    expect(
      CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA))).metrics
        .delivered,
    ).toEqual({ count: 0, ratePercent: null });
    // A second run has nothing to do.
    gmail.sent.length = 0;
    expect(await runJob()).toMatchObject({ sent: 0 });
    expect(gmail.sent).toHaveLength(0);
    const audit = await auditRows(c.id);
    expect(audit.map((a) => a.action)).toContain('communication.finished');
    expect(JSON.stringify(audit)).not.toMatch(/camp\.test|Hello/);
  });

  it('folds provider events into the results, once each, and honours an unsubscribe', async () => {
    const c = await sentCampaign({ who: [people2.p2, people2.p4] });
    await runJob();
    const [a, b] = await recipientsOf(c.id);
    const at = new Date();
    const ev = (r: { id: string }, type: ProviderEvent['type'], id: string, over = {}) =>
      delivery().applyEvent(firms.a, {
        communicationId: c.id,
        recipientId: r.id,
        type,
        providerEventId: id,
        occurredAt: at,
        ...over,
      });
    expect(await ev(a!, 'DELIVERED', `d1-${c.id}`)).toBe('applied');
    expect(await ev(a!, 'DELIVERED', `d1-${c.id}`)).toBe('duplicate');
    expect(await ev(b!, 'DELIVERED', `d2-${c.id}`)).toBe('applied');
    expect(await ev(a!, 'OPENED', `o1-${c.id}`)).toBe('applied');
    expect(await ev(a!, 'OPENED', `o2-${c.id}`)).toBe('applied');
    expect(await ev(a!, 'CLICKED', `c1-${c.id}`)).toBe('applied');
    const res = CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA)));
    expect(res.metrics).toMatchObject({
      totalRecipients: 2,
      delivered: { count: 2, ratePercent: 100 },
      opened: { count: 1, ratePercent: 50 },
      pending: { count: 0 },
      failed: { count: 0 },
    });
    // The provider reports opens but not clicks: the card says so instead of a zero.
    expect(res.supports).toEqual({ opens: true, clicks: false });
    expect(res.metrics.clicked.ratePercent).toBeNull();
    expect(res.funnel.map((f) => [f.stage, f.count])).toEqual([
      ['SENT', 2],
      ['DELIVERED', 2],
      ['OPENED', 1],
      ['CLICKED', 1],
    ]);
    expect(res.trend).toHaveLength(1);
    expect(res.trend[0]).toMatchObject({ delivered: 2, opened: 2, clicked: 1 });
    const page = CommunicationRecipientPage.parse(
      ok(await call('get', `/${c.id}/recipients?engagement=opened`, ownerA)),
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ openCount: 2, clickCount: 1, status: 'CLICKED' });
    expect(page.items[0]?.addressMask).toMatch(/^p\*\*\*@camp\.test$/);
    expect(
      CommunicationRecipientPage.parse(
        ok(await call('get', `/${c.id}/recipients?engagement=not_opened`, ownerA)),
      ).items,
    ).toHaveLength(1);
    const act = CommunicationActivityPage.parse(
      ok(await call('get', `/${c.id}/activity?type=OPENED`, ownerA)),
    );
    expect(act.total).toBe(2);
    expect(act.items.every((i) => i.source === 'PROVIDER')).toBe(true);
    // An unsubscribe updates consent, so the next campaign leaves the person out.
    expect(await ev(b!, 'UNSUBSCRIBED', `u1-${c.id}`)).toBe('applied');
    const consent = ConsentView.parse(
      ok(await call('get', `/consent?clientId=${b!.clientId}`, ownerA)),
    );
    expect(consent.items[0]).toMatchObject({
      channel: 'EMAIL',
      status: 'OPTED_OUT',
      source: 'unsubscribe_link',
    });
    expect(
      CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA))).metrics
        .unsubscribed.count,
    ).toBe(1);
    // An event for another firm's campaign, or for no one, changes nothing.
    expect(
      await delivery().applyEvent(firms.b, {
        communicationId: c.id,
        recipientId: a!.id,
        type: 'OPENED',
        providerEventId: `x-${c.id}`,
        occurredAt: at,
      }),
    ).toBe('ignored');
    await inFirm('a', (tx) =>
      tx.communicationConsent.deleteMany({ where: { clientId: b!.clientId } }),
    );
  });

  it('a resend that failed and its campaign never both send to the same person', async () => {
    const results = async (id: string) =>
      CommunicationResults.parse(ok(await call('get', `/${id}/results`, ownerA)));
    const send = async (id: string) =>
      ok(
        await call('post', `/${id}/send`, ownerA, {
          idempotencyKey: key(),
          etag: (await getDetail(id)).etag,
        }),
      );
    const resend = async (id: string) =>
      detailOf(await call('post', `/${id}/resend-failed`, ownerA), 201).id;
    gmail.fail.set(mailAddress('p2'), new DeliveryError('mailbox_full', false));
    const c = await sentCampaign({ who: [people2.p2], name: mark('Chain') });
    await runJob();
    const second = await resend(c.id);
    await send(second);
    await runJob();
    gmail.fail.clear();
    // Both show the person as failed, and both open the one draft.
    expect((await results(c.id)).resendableCount).toBe(1);
    expect((await results(second)).resendableCount).toBe(1);
    const third = await resend(c.id);
    expect([c.id, second]).not.toContain(third);
    expect(await resend(second)).toBe(third);
    await send(third);
    expect(await runJob()).toMatchObject({ sent: 1, failed: 0 });
    for (const id of [c.id, second]) {
      expect((await results(id)).canResendFailed).toBe(false);
      expectError(
        await call('post', `/${id}/resend-failed`, ownerA),
        409,
        'NO_ELIGIBLE_RECIPIENTS',
      );
    }
  });

  it('records a refusal, and a resend makes a new draft for those who can still get it', async () => {
    const c = await sentCampaign({ who: [people2.p2, people2.p4], name: mark('Fails') });
    gmail.fail.set(mailAddress('p2'), new DeliveryError('mailbox_full', false));
    const r = await runJob();
    gmail.fail.clear();
    expect(r).toMatchObject({ sent: 1, failed: 1 });
    const rows = await recipientsOf(c.id);
    expect(rows.map((x) => [x.status, x.failureCode]).sort()).toEqual([
      ['FAILED', 'mailbox_full'],
      ['SENT', null],
    ]);
    const res = CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA)));
    expect(res.metrics.failed.count).toBe(1);
    expect(res.failureReasons).toEqual([{ code: 'mailbox_full', label: 'mailbox full', count: 1 }]);
    expect(res.canResendFailed).toBe(true);
    const again = detailOf(await call('post', `/${c.id}/resend-failed`, ownerA), 201);
    expect(again).toMatchObject({ status: 'DRAFT', sourceId: c.id, sourceKind: 'RESEND_FAILED' });
    expect(again.audience).toMatchObject({ finalCount: 1, selectedCount: 1 });
    // The original is untouched.
    expect((await getDetail(c.id)).status).toBe('SENT');
    // A second press opens the same draft, never a second one.
    const twice = detailOf(await call('post', `/${c.id}/resend-failed`, ownerA), 201);
    expect(twice.id).toBe(again.id);
    // Someone who opted out since is not offered the resend.
    ok(
      await call('put', '/consent', ownerA, {
        clientId: people2.p2,
        channel: 'EMAIL',
        status: 'OPTED_OUT',
      }),
    );
    expectError(
      await call('post', `/${c.id}/resend-failed`, ownerA),
      409,
      'NO_ELIGIBLE_RECIPIENTS',
    );
    await inFirm('a', (tx) =>
      tx.communicationConsent.deleteMany({ where: { clientId: people2.p2 } }),
    );
    // Once the resend reached them, the original offers no other resend.
    ok(
      await call('post', `/${again.id}/send`, ownerA, {
        idempotencyKey: key(),
        etag: (await getDetail(again.id)).etag,
      }),
    );
    expect(await runJob()).toMatchObject({ sent: 1, failed: 0 });
    expect(
      CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA))),
    ).toMatchObject({ canResendFailed: false, resendableCount: 0 });
    expectError(
      await call('post', `/${c.id}/resend-failed`, ownerA),
      409,
      'NO_ELIGIBLE_RECIPIENTS',
    );
    // A follow-up aimed at those who did not open.
    const follow = detailOf(
      await call('post', `/${c.id}/follow-up`, ownerA, { group: 'FAILED' }),
      201,
    );
    expect(follow).toMatchObject({ sourceKind: 'FOLLOW_UP', sourceId: c.id });
    expectError(
      await call('post', `/${c.id}/follow-up`, ownerA, { group: 'CLICKED' }),
      409,
      'NO_ELIGIBLE_RECIPIENTS',
    );
  });

  it('retries a temporary bounce, and leaves a permanent one out until the address changes (Communications Review 3 R09)', async () => {
    const c = await sentCampaign({ who: [people2.p2, people2.p4], name: mark('Bounces') });
    await runJob();
    const sent = await recipientsOf(c.id);
    const of = (clientId: string) => sent.find((x) => x.clientId === clientId)!;
    const at = new Date();
    const bounce = (clientId: string, detailCode: string) =>
      delivery().applyEvent(firms.a, {
        communicationId: c.id,
        recipientId: of(clientId).id,
        type: 'BOUNCED',
        providerEventId: `b-${detailCode}-${c.id}`,
        occurredAt: at,
        detailCode,
      });
    expect(await bounce(people2.p2, 'transient')).toBe('applied');
    expect(await bounce(people2.p4, 'permanent')).toBe('applied');
    const rows = await recipientsOf(c.id);
    expect(rows.map((x) => [x.clientId, x.status, x.failureCode]).sort()).toEqual(
      [
        [people2.p2, 'BOUNCED', 'bounced_soft'],
        [people2.p4, 'BOUNCED', 'bounced_hard'],
      ].sort(),
    );
    // Only the permanent bounce marks the address as bounced.
    const standing = async (clientId: string) =>
      ConsentView.parse(ok(await call('get', `/consent?clientId=${clientId}`, ownerA))).items.find(
        (i) => i.channel === 'EMAIL',
      )?.status ?? null;
    expect(await standing(people2.p2)).toBe(null);
    expect(await standing(people2.p4)).toBe('BOUNCED');
    const res = CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA)));
    expect(res).toMatchObject({
      canWrite: true,
      canResendFailed: true,
      resendableCount: 1,
      hardBouncedCount: 1,
    });
    // Lead follow-up B01: a view-only role (a Tax Preparer, who reads announcements) is offered no
    // write action on the same results page.
    const news = await draft({ channel: 'ANNOUNCEMENT', name: mark('Results view only') });
    expect(
      CommunicationResults.parse(ok(await call('get', `/${news.id}/results`, readerA))),
    ).toMatchObject({ canWrite: false, canResendFailed: false });
    expect(
      CommunicationResults.parse(ok(await call('get', `/${news.id}/results`, ownerA))).canWrite,
    ).toBe(true);
    expect(res.failureReasons.map((f) => [f.code, f.label]).sort()).toEqual([
      ['bounced_hard', 'Bounced: the address does not work'],
      ['bounced_soft', 'Bounced for now (mailbox full or busy)'],
    ]);
    // Resend takes the temporary bounce only.
    const again = detailOf(await call('post', `/${c.id}/resend-failed`, ownerA), 201);
    expect(again.audience).toMatchObject({ finalCount: 1, selectedCount: 1 });
    const picked = await inFirm('a', (tx) =>
      tx.communicationAudienceEntry.findMany({
        where: { communicationId: again.id },
        select: { clientId: true },
      }),
    );
    expect(picked.map((p) => p.clientId)).toEqual([people2.p2]);
    // A new address on the client's profile is tried again; an opt-out would have stayed.
    const fixed = await request(app.getHttpServer())
      .patch(`/api/v1/business/clients/${people2.p4}`)
      .set('x-business-id', firms.a)
      .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
      .send({ email: `p4-fixed-${run}@camp.test` });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    const after = ConsentView.parse(
      ok(await call('get', `/consent?clientId=${people2.p4}`, ownerA)),
    ).items.find((i) => i.channel === 'EMAIL');
    expect(after).toMatchObject({ status: 'BOUNCED', source: 'address_changed' });
    // Lead follow-up: the cleared bounce is audited, by channel only (never the address).
    const clearedAudit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { action: 'communication_consent.bounce_cleared', entityId: people2.p4 },
        select: { metadata: true },
      }),
    );
    expect(clearedAudit.map((a) => a.metadata)).toEqual([
      { channel: 'EMAIL', reason: 'address_changed' },
    ]);
    // Without a temporary failure there is nothing to resend.
    const hardOnly = await sentCampaign({ who: [people2.p4], name: mark('Hard only') });
    await runJob();
    const [h] = await recipientsOf(hardOnly.id);
    await delivery().applyEvent(firms.a, {
      communicationId: hardOnly.id,
      recipientId: h!.id,
      type: 'BOUNCED',
      providerEventId: `h-${hardOnly.id}`,
      occurredAt: at,
      detailCode: 'no_such_user',
    });
    const r2 = CommunicationResults.parse(ok(await call('get', `/${hardOnly.id}/results`, ownerA)));
    expect(r2).toMatchObject({ canResendFailed: false, resendableCount: 0, hardBouncedCount: 1 });
    // The new address bounced for good too, so it counts again.
    expect(
      ConsentView.parse(
        ok(await call('get', `/consent?clientId=${people2.p4}`, ownerA)),
      ).items.find((i) => i.channel === 'EMAIL'),
    ).toMatchObject({ status: 'BOUNCED', source: 'provider' });
    expectError(
      await call('post', `/${hardOnly.id}/resend-failed`, ownerA),
      409,
      'NO_ELIGIBLE_RECIPIENTS',
    );
    await inFirm('a', async (tx) => {
      await tx.client.update({
        where: { businessId_id: { businessId: firms.a, id: people2.p4 } },
        data: { email: mailAddress('p4') },
      });
      await tx.communicationConsent.deleteMany({
        where: { clientId: { in: [people2.p2, people2.p4] } },
      });
    });
  });

  it('keeps going while a connection needs attention, and does not send while paused', async () => {
    const c = await sentCampaign({ who: [people2.p2] });
    ok(await call('post', `/${c.id}/pause`, ownerA));
    gmail.sent.length = 0;
    expect(await runJob()).toMatchObject({ sent: 0 });
    expectError(await call('post', `/${c.id}/pause`, ownerA), 409, 'NOT_EDITABLE');
    ok(await call('post', `/${c.id}/resume`, ownerA));
    await inFirm('a', (tx) =>
      tx.integrationConnection.updateMany({
        where: { businessId: firms.a, provider: 'gmail' },
        data: { status: 'NEEDS_ATTENTION', statusReason: 'authorization_expired' },
      }),
    );
    expect(await runJob()).toMatchObject({ sent: 0, failed: 0 });
    expect((await recipientsOf(c.id)).map((x) => x.status)).toEqual(['QUEUED']);
    expect((await getDetail(c.id)).status).toBe('SENDING');
    await inFirm('a', (tx) =>
      tx.integrationConnection.updateMany({
        where: { businessId: firms.a, provider: 'gmail' },
        data: { status: 'CONNECTED', statusReason: null },
      }),
    );
    expect(await runJob()).toMatchObject({ sent: 1 });
    expect((await getDetail(c.id)).status).toBe('SENT');
    // While it is still going out the results are partial and cannot be exported or followed up.
    const going = await sentCampaign({ who: [people2.p2] });
    expectError(await call('post', `/${going.id}/resend-failed`, ownerA), 409, 'STILL_SENDING');
    await runJob();
  });

  it('starts a scheduled campaign when its time comes, and cancels one that cannot go', async () => {
    const d = await draft({ name: mark('Timed') });
    await edit(d.id, { subject: 'Timed', body: '<p>Timed [Client First Name]</p>' });
    ok(await audienceOf(d.id, { clientIds: [people2.p2] }));
    ok(
      await call('post', `/${d.id}/schedule`, ownerA, {
        idempotencyKey: key(),
        scheduledFor: new Date(Date.now() + 3 * 3_600_000).toISOString(),
        etag: (await getDetail(d.id)).etag,
      }),
    );
    // Not yet.
    expect(await runJob()).toMatchObject({ started: 0 });
    expect((await getDetail(d.id)).status).toBe('SCHEDULED');
    await inFirm('a', (tx) =>
      tx.communication.update({
        where: { id: d.id },
        data: { scheduledFor: new Date(Date.now() - 1_000) },
      }),
    );
    gmail.sent.length = 0;
    expect(await runJob()).toMatchObject({ started: 1, sent: 1 });
    expect(gmail.sent.map((m) => m.to)).toEqual([mailAddress('p2')]);
    const done = await getDetail(d.id);
    expect(done).toMatchObject({ status: 'SENT', finalCount: 1 });
    expect(done.audience?.finalCount).toBe(1);
    // The audience is worked out again at the time: everyone opted out since, so it is cancelled.
    const e = await draft({ name: mark('Timed empty') });
    await edit(e.id, { subject: 'Timed', body: '<p>Timed</p>' });
    ok(await audienceOf(e.id, { clientIds: [people2.p2] }));
    ok(
      await call('post', `/${e.id}/schedule`, ownerA, {
        idempotencyKey: key(),
        scheduledFor: new Date(Date.now() + 3 * 3_600_000).toISOString(),
        etag: (await getDetail(e.id)).etag,
      }),
    );
    ok(
      await call('put', '/consent', ownerA, {
        clientId: people2.p2,
        channel: 'EMAIL',
        status: 'OPTED_OUT',
      }),
    );
    await inFirm('a', (tx) =>
      tx.communication.update({
        where: { id: e.id },
        data: { scheduledFor: new Date(Date.now() - 1_000) },
      }),
    );
    expect(await runJob()).toMatchObject({ started: 0 });
    const gone = await getDetail(e.id);
    expect(gone.status).toBe('CANCELLED');
    const rows = await auditRows(e.id);
    expect(rows.find((r) => r.action === 'communication.schedule_failed')?.metadata).toMatchObject({
      codes: ['NO_RECIPIENTS'],
    });
    await inFirm('a', (tx) =>
      tx.communicationConsent.deleteMany({ where: { clientId: people2.p2 } }),
    );
  });

  /** The unsubscribe token in an email's own link. */
  const tokenIn = (body: string) =>
    decodeURIComponent(/unsubscribe#token=([^"&]+)/.exec(body)?.[1] ?? '');
  /** The public unsubscribe route: no sign-in and no firm header. */
  const publicLink = (method: 'get' | 'post', token: string) =>
    request(app.getHttpServer())
      [method](
        `/api/v1/announcement-unsubscribe/${encodeURIComponent(token)}${method === 'post' ? '/confirm' : ''}`,
      )
      .set('x-forwarded-for', viewer());
  const consentsOf = (who: { clientId: string } | { leadId: string }) =>
    inFirm('a', (tx) =>
      tx.communicationConsent.findMany({
        where: who,
        select: { channel: true, status: true, source: true },
      }),
    );

  it('every email names the firm and its address, and its own link unsubscribes that person on the button only', async () => {
    const c = await sentCampaign({ name: mark('Opt out') });
    gmail.sent.length = 0;
    await runJob();
    const [mine, other] = ['p2', 'p4'].map((k) => gmail.sent.find((m) => m.to === mailAddress(k))!);
    expect(mine!.body).toContain(`Firm r55c-a-${run}, 1 Test Street, Testville, GA 30000`);
    const token = tokenIn(mine!.body);
    expect(token.startsWith(`${firms.a}.`)).toBe(true);
    expect(tokenIn(other!.body)).not.toBe(token);
    expect(decodeURIComponent(mine!.unsubscribeUrl ?? '')).toContain(token);
    // Opening it, with no sign-in, changes nothing.
    const open = await publicLink('get', token);
    expect(ok(open)).toEqual({ kind: 'CAMPAIGN', expiresAt: null, firmSlug: `r55c-a-${run}` });
    expect(await consentsOf({ clientId: people2.p2 })).toEqual([]);
    const row = async () =>
      (await recipientsOf(c.id)).find((r) => r.clientId === people2.p2)?.status;
    expect(await row()).toBe('SENT');
    // A changed link, or one moved to another firm, opens and does nothing.
    const last = token.endsWith('0') ? '1' : '0';
    for (const bad of [token.slice(0, -1) + last, token.replace(firms.a, firms.b)]) {
      expectError(await publicLink('get', bad), 404, 'NOT_FOUND');
      expectError(await publicLink('post', bad), 404, 'NOT_FOUND');
    }
    expect(await consentsOf({ clientId: people2.p2 })).toEqual([]);
    // The button opts out this person only; pressing it again is fine.
    ok(await publicLink('post', token));
    ok(await publicLink('post', token));
    expect(await consentsOf({ clientId: people2.p2 })).toEqual([
      { channel: 'EMAIL', status: 'OPTED_OUT', source: 'unsubscribe_link' },
    ]);
    expect(await consentsOf({ clientId: people2.p4 })).toEqual([]);
    expect(await row()).toBe('UNSUBSCRIBED');
    const res = CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA)));
    expect(res.metrics.unsubscribed.count).toBe(1);
    const audit = (await auditRows(c.id)).filter((r) => r.action === 'communication.unsubscribed');
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(token);
    // The next campaign leaves them out.
    const next = await draft({ name: mark('After the button') });
    const reach = AudienceSummary.parse(
      ok(await audienceOf(next.id, { clientIds: [people2.p2, people2.p4] })),
    );
    expect(reach).toMatchObject({ finalCount: 1, autoExcluded: { unsubscribed: 1 } });
    await inFirm('a', (tx) =>
      tx.communicationConsent.deleteMany({ where: { clientId: people2.p2 } }),
    );
  });

  it('a lead unsubscribes from the same link', async () => {
    const d = await draft({ name: mark('To a lead') });
    await edit(d.id, { subject: 'Hello', body: '<p>Hi [Client First Name]</p>' });
    ok(await audienceOf(d.id, { leadIds: [leadSame] }));
    ok(
      await call('post', `/${d.id}/send`, ownerA, {
        idempotencyKey: key(),
        etag: (await getDetail(d.id)).etag,
      }),
    );
    gmail.sent.length = 0;
    await runJob();
    expect(gmail.sent).toHaveLength(1);
    ok(await publicLink('post', tokenIn(gmail.sent[0]!.body)));
    expect(await consentsOf({ leadId: leadSame })).toEqual([
      { channel: 'EMAIL', status: 'OPTED_OUT', source: 'unsubscribe_link' },
    ]);
    await inFirm('a', (tx) => tx.communicationConsent.deleteMany({ where: { leadId: leadSame } }));
  });

  it('a lead who became a client since is opted out as both', async () => {
    const lead = await inFirm('a', async (tx) => {
      const { serviceId } = await tx.lead.findUniqueOrThrow({
        where: { id: leadSame },
        select: { serviceId: true },
      });
      return tx.lead.create({
        data: {
          businessId: firms.a,
          serviceId,
          firstName: 'Max',
          lastName: 'Soon (fake)',
          email: `soon-${run}@camp.test`,
          status: 'SUBMITTED',
          submittedAt: new Date(),
        },
        select: { id: true },
      });
    });
    const d = await draft({ name: mark('Before the conversion') });
    await edit(d.id, { subject: 'Hello', body: '<p>Hi [Client First Name]</p>' });
    ok(await audienceOf(d.id, { leadIds: [lead.id] }));
    ok(
      await call('post', `/${d.id}/send`, ownerA, {
        idempotencyKey: key(),
        etag: (await getDetail(d.id)).etag,
      }),
    );
    gmail.sent.length = 0;
    await runJob();
    const token = tokenIn(gmail.sent[0]!.body);
    const converted = await request(app.getHttpServer())
      .post(`/api/v1/business/leads/${lead.id}/convert`)
      .set('x-business-id', firms.a)
      .set('x-forwarded-for', viewer())
      .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
      .send({ sendPortalInvite: false });
    const { clientId } = ok(converted) as { clientId: string };
    ok(await publicLink('post', token));
    const out = [{ channel: 'EMAIL', status: 'OPTED_OUT', source: 'unsubscribe_link' }];
    expect(await consentsOf({ leadId: lead.id })).toEqual(out);
    expect(await consentsOf({ clientId })).toEqual(out);
  });

  it('an email without the firm’s postal address cannot be sent', async () => {
    const d = await draft({ name: mark('No address') });
    await edit(d.id, { subject: 'Hello', body: '<p>Hello</p>' });
    ok(await audienceOf(d.id, { clientIds: [people2.p2] }));
    const city = (value: string | null) =>
      inFirm('a', (tx) =>
        tx.businessSettings.update({ where: { businessId: firms.a }, data: { city: value } }),
      );
    // One already on its way waits until the address is back.
    const going = await sentCampaign({ name: mark('Address removed'), who: [people2.p4] });
    await city(null);
    try {
      gmail.sent.length = 0;
      expect(await runJob()).toMatchObject({ sent: 0, failed: 0 });
      expect(gmail.sent).toHaveLength(0);
      const review = CommunicationReview.parse(ok(await call('get', `/${d.id}/review`, ownerA)));
      expect(review.canSend).toBe(false);
      expect(review.checks.find((k) => k.code === 'MISSING_ADDRESS')).toMatchObject({
        severity: 'BLOCK',
        message: expect.stringContaining('Settings > Company Profile'),
      });
      expectError(
        await call('post', `/${d.id}/send`, ownerA, {
          idempotencyKey: key(),
          etag: (await getDetail(d.id)).etag,
        }),
        409,
        'NOT_READY',
      );
    } finally {
      await city('Testville');
    }
    expect(await runJob()).toMatchObject({ sent: 1, failed: 0 });
    expect((await recipientsOf(going.id)).map((r) => r.status)).toEqual(['SENT']);
  });

  it('a send that stopped half way is never sent twice', async () => {
    const c = await sentCampaign({ name: mark('Restart') });
    const half = (await recipientsOf(c.id)).find((r) => r.clientId === people2.p2)!;
    const takenAt = (minutesAgo: number) =>
      inFirm('a', (tx) =>
        tx.communicationRecipient.update({
          where: { id: half.id },
          data: { sentAt: new Date(Date.now() - minutesAgo * 60_000) },
        }),
      );
    const row = async () => (await recipientsOf(c.id)).find((r) => r.id === half.id)!;
    // The API stopped between taking this person and saving the result: only the other one goes.
    await takenAt(1);
    gmail.sent.length = 0;
    expect(await runJob()).toMatchObject({ sent: 1, failed: 0 });
    expect(gmail.sent.map((m) => m.to)).toEqual([mailAddress('p4')]);
    expect((await row()).status).toBe('QUEUED');
    expect((await getDetail(c.id)).status).toBe('SENDING');
    // Later it is closed as interrupted, still without a second email, and is not offered a resend.
    await takenAt(11);
    gmail.sent.length = 0;
    expect(await runJob()).toMatchObject({ sent: 0 });
    expect(gmail.sent).toHaveLength(0);
    expect(await row()).toMatchObject({ status: 'FAILED', failureCode: 'interrupted' });
    expect((await getDetail(c.id)).status).toBe('SENT');
    expect(
      CommunicationResults.parse(ok(await call('get', `/${c.id}/results`, ownerA))),
    ).toMatchObject({ canResendFailed: false });
    // The mail provider says it did arrive: the row takes that result, once.
    const delivered = (messageId: string) =>
      delivery().applyEmailEvent({
        kind: 'DELIVERY',
        messageId,
        businessId: firms.a,
        deliveryId: half.id,
        campaign: true,
        at: new Date(),
        code: null,
      });
    expect(await delivered(`m-${c.id}`)).toBe('DELIVERED');
    expect(await delivered(`m-${c.id}`)).toBe('IGNORED');
    expect(await delivered('another-message')).toBe('IGNORED');
    expect(await row()).toMatchObject({
      status: 'DELIVERED',
      failureCode: null,
      providerMessageId: `m-${c.id}`,
    });
  });

  it('the mail provider’s bounce and spam events reach the results and the next audience', async () => {
    const c = await sentCampaign({ name: mark('Provider events') });
    await runJob();
    const rows = await recipientsOf(c.id);
    const event = (clientId: string, kind: 'BOUNCE' | 'COMPLAINT', firm: 'a' | 'b' = 'a') => {
      const r = rows.find((x) => x.clientId === clientId)!;
      return delivery().applyEmailEvent({
        kind,
        messageId: r.providerMessageId!,
        businessId: firms[firm],
        deliveryId: r.id,
        campaign: true,
        at: new Date(),
        code: kind === 'BOUNCE' ? 'BOUNCE_PERMANENT' : null,
      });
    };
    expect(await event(people2.p2, 'BOUNCE', 'b')).toBe('IGNORED');
    expect(await event(people2.p2, 'BOUNCE')).toBe('BOUNCED');
    expect(await event(people2.p4, 'COMPLAINT')).toBe('COMPLAINED');
    expect((await recipientsOf(c.id)).map((r) => [r.clientId, r.status]).sort()).toEqual(
      [
        [people2.p2, 'BOUNCED'],
        [people2.p4, 'UNSUBSCRIBED'],
      ].sort(),
    );
    expect((await consentsOf({ clientId: people2.p2 }))[0]?.status).toBe('BOUNCED');
    expect((await consentsOf({ clientId: people2.p4 }))[0]?.status).toBe('COMPLAINED');
    // A later bounce does not replace the complaint.
    await event(people2.p4, 'BOUNCE');
    expect((await consentsOf({ clientId: people2.p4 }))[0]?.status).toBe('COMPLAINED');
    await inFirm('a', (tx) =>
      tx.communicationConsent.deleteMany({
        where: { clientId: { in: [people2.p2, people2.p4] } },
      }),
    );
  });

  it('someone who opts out while the campaign waits is not emailed', async () => {
    const c = await sentCampaign({ name: mark('Waits') });
    ok(await call('post', `/${c.id}/pause`, ownerA));
    ok(
      await call('put', '/consent', ownerA, {
        clientId: people2.p2,
        channel: 'EMAIL',
        status: 'OPTED_OUT',
      }),
    );
    ok(await call('post', `/${c.id}/resume`, ownerA));
    gmail.sent.length = 0;
    expect(await runJob()).toMatchObject({ sent: 1, failed: 0 });
    expect(gmail.sent.map((m) => m.to)).toEqual([mailAddress('p4')]);
    expect((await recipientsOf(c.id)).find((r) => r.clientId === people2.p2)).toMatchObject({
      status: 'NOT_SENT',
      failureCode: 'unsubscribed',
    });
    await inFirm('a', (tx) =>
      tx.communicationConsent.deleteMany({ where: { clientId: people2.p2 } }),
    );
  });

  it('fills the firm’s own fields and a custom field by its name', async () => {
    const field = await inFirm('a', (tx) =>
      tx.customMergeField.create({
        data: {
          businessId: firms.a,
          key: `Hours ${run}`,
          label: `Office hours ${run}`,
          fallback: '9 to 5',
        },
      }),
    );
    try {
      await sentCampaign({
        who: [people2.p2],
        body: `<p>[Company Phone] | [Company Address] | [Client Portal Link] | [Staff Name] | [Hours ${run}]</p>`,
      });
      gmail.sent.length = 0;
      await runJob();
      const body = gmail.sent[0]!.body;
      expect(body).toContain(
        '(555) 010-9000 | 1 Test Street, Testville, GA 30000 | http://portal.localhost:3000/',
      );
      expect(body).toContain(`/r55c-a-${run} | Fake R55c ownerA | 9 to 5`);
    } finally {
      await inFirm('a', (tx) => tx.customMergeField.delete({ where: { id: field.id } }));
    }
  });

  it('one person without a value blocks the send, and is left out if it goes missing later', async () => {
    const rename = (displayName: string) =>
      inFirm('a', (tx) => tx.client.update({ where: { id: people2.p4 }, data: { displayName } }));
    const d = await draft({ name: mark('Last names') });
    await edit(d.id, { subject: 'Hello', body: '<p>Dear [Client Last Name]</p>' });
    ok(await audienceOf(d.id, { clientIds: [people2.p2, people2.p4] }));
    try {
      await rename('Pat');
      const review = CommunicationReview.parse(ok(await call('get', `/${d.id}/review`, ownerA)));
      expect(review.checks.find((k) => k.code === 'UNRESOLVED_FIELDS')).toMatchObject({
        severity: 'BLOCK',
        message: expect.stringContaining('[Client Last Name] (1 of 2 recipients)'),
      });
      await rename('Pat Four (fake)');
      ok(
        await call('post', `/${d.id}/send`, ownerA, {
          idempotencyKey: key(),
          etag: (await getDetail(d.id)).etag,
        }),
      );
      await rename('Pat');
      gmail.sent.length = 0;
      expect(await runJob()).toMatchObject({ sent: 1, failed: 1 });
      expect(gmail.sent.map((m) => m.to)).toEqual([mailAddress('p2')]);
      expect((await recipientsOf(d.id)).find((r) => r.clientId === people2.p4)).toMatchObject({
        status: 'FAILED',
        failureCode: 'missing_value',
      });
    } finally {
      await rename('Pat Four (fake)');
    }
  });

  it('the Settings header, footer, disclaimer and reply address are on every email', async () => {
    await inFirm('a', (tx) =>
      tx.businessBrandProfile.create({
        data: {
          businessId: firms.a,
          replyToEmail: `replies-${run}@firm.test`,
          emailHeader: `Header ${run} & Co`,
          emailFooter: `Footer ${run}`,
          emailDisclaimer: `Disclaimer ${run}`,
        },
      }),
    );
    try {
      await sentCampaign({ who: [people2.p2] });
      gmail.sent.length = 0;
      await runJob();
      const m = gmail.sent[0]!;
      expect(m.replyTo).toBe(`replies-${run}@firm.test`);
      const order = [`Header ${run} &amp; Co`, 'Hi Pat', `Footer ${run}`, `Disclaimer ${run}`].map(
        (part) => m.body.indexOf(part),
      );
      expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!))).toBe(true);
    } finally {
      await inFirm('a', (tx) => tx.businessBrandProfile.delete({ where: { businessId: firms.a } }));
    }
  });

  it('exports masked results for those who may, and nobody else', async () => {
    const c = await sentCampaign({ who: [people2.p2, people2.p4] });
    expectError(await call('post', `/${c.id}/export`, ownerA, {}), 409, 'STILL_SENDING');
    await runJob();
    const out = CommunicationExport.parse(ok(await call('post', `/${c.id}/export`, ownerA, {})));
    expect(out.rowCount).toBe(2);
    expect(out.fileName).toMatch(/-results-\d{4}-\d{2}-\d{2}\.csv$/);
    const key = [...files.objects.keys()].find((k) => out.url.includes(k))!;
    expect(key).toMatch(new RegExp(`^tenant/${firms.a}/reports/communication-`));
    const csv = files.objects.get(key)!.toString('utf8');
    expect(csv).toContain('"Recipient","Address","Status"');
    expect(csv).toContain('p***@camp.test');
    expect(csv).not.toContain(mailAddress('p2'));
    // Staff have no Export capability in the grid; a reader may not create anything.
    expectError(await call('post', `/${c.id}/export`, staffA, {}), 403, 'EXPORT_NOT_ALLOWED');
    expect((await call('post', `/${c.id}/export`, readerA, {})).status).toBe(403);
    const exportRows = await auditRows(c.id);
    expect(exportRows.map((r) => r.action)).toContain('communication.exported');
  });

  it('previews as made-up data or as one client, and loads a template as a snapshot', async () => {
    const d = await draft();
    await edit(d.id, {
      subject: 'Hi [Client First Name] about [Appointment Date]',
      body: '<p>[Client Full Name] at [Business Name]</p>',
    });
    const sample = RenderedTemplate.parse(ok(await call('post', `/${d.id}/preview`, ownerA, {})));
    expect(sample).toMatchObject({ sample: true, unresolved: [] });
    expect(sample.subject).toBe('Hi Jamie about Tuesday, March 3, 2026');
    const real = RenderedTemplate.parse(
      ok(await call('post', `/${d.id}/preview`, ownerA, { clientId: people2.p2 })),
    );
    expect(real).toMatchObject({ sample: false, unresolved: ['Appointment Date'] });
    expect(real.body).toBe('<p>Pat Two (fake) at Firm r55c-a-' + run + '</p>');
    expect((await call('post', `/${d.id}/preview`, ownerA, { clientId: clients.cB })).status).toBe(
      404,
    );
    // Nothing was recorded by previewing.
    expect(await recipientsOf(d.id)).toHaveLength(0);
    const t = await inFirm('a', (tx) =>
      tx.messageTemplate.create({
        data: {
          businessId: firms.a,
          kind: 'EMAIL',
          name: mark('Snap'),
          subject: 'Snap subject',
          body: '<p>Snap body</p>',
          status: 'ACTIVE',
          ownerUserId: ownerA.id,
          version: 2,
        },
      }),
    );
    const used = detailOf(
      await call('post', `/${d.id}/use-template`, ownerA, {
        templateId: t.id,
        etag: (await getDetail(d.id)).etag,
      }),
    );
    expect(used).toMatchObject({ subject: 'Snap subject', template: { id: t.id, version: 2 } });
    await inFirm('a', (tx) =>
      tx.messageTemplate.update({ where: { id: t.id }, data: { body: '<p>Master changed</p>' } }),
    );
    expect((await getDetail(d.id)).body).toBe('<p>Snap body</p>');
    expectError(
      await call('post', `/${d.id}/use-template`, ownerA, {
        templateId: randomUUID(),
        etag: used.etag,
      }),
      404,
      'NOT_FOUND',
    );
  });

  it('expires a published announcement', async () => {
    const d = await draft({ channel: 'ANNOUNCEMENT', name: mark('Old news') });
    await edit(d.id, { subject: 'Old news', body: '<p>Done</p>' });
    ok(await audienceOf(d.id, { clientIds: [people2.p1] }));
    ok(
      await call('post', `/${d.id}/send`, ownerA, {
        idempotencyKey: key(),
        etag: (await getDetail(d.id)).etag,
      }),
    );
    expect(detailOf(await call('post', `/${d.id}/expire`, ownerA)).archived).toBe(true);
    const email = await draft();
    expectError(await call('post', `/${email.id}/expire`, ownerA), 409, 'NOT_EDITABLE');
    expectError(await call('get', `/${d.id}/results`, ownerB, undefined, 'b'), 404, 'NOT_FOUND');
  });
});

describe('a provider with no adapter', () => {
  it('is not ready, and says so', async () => {
    await inFirm('a', (tx) =>
      tx.integrationConnection.create({
        data: { businessId: firms.a, provider: 'textmagic', status: 'CONNECTED' },
      }),
    );
    const ov = CommunicationsOverview.parse(ok(await call('get', '/overview', ownerA)));
    expect(ov.channels.find((c) => c.channel === 'SMS')).toMatchObject({
      ready: false,
      route: 'INTEGRATIONS',
      reason: 'Sending through Textmagic is not available yet',
    });
    expectError(await call('post', '', ownerA, { channel: 'SMS' }), 409, 'CHANNEL_UNAVAILABLE');
    const senders = CommunicationSenderList.parse(ok(await call('get', '/senders', ownerA)));
    expect(senders.items.find((s) => s.channel === 'SMS')).toMatchObject({
      verified: false,
      providerHealthy: true,
    });
  });
});

// ---------- Test send, save as template, files ----------

describe('test send, templates and files', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF');
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  const start = (id: string, bytes: Buffer, over: object = {}, who: Who = ownerA) =>
    call('post', `/${id}/attachments/uploads`, who, {
      fileName: 'guide.pdf',
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha(bytes),
      ...over,
    });

  it('sends a test only to the caller, marked as a test, and records nothing', async () => {
    const d = await draft({ name: mark('Test') });
    await edit(d.id, {
      subject: 'About [Client First Name]',
      body: '<p>Dear [Client Full Name]</p>',
    });
    gmail.sent.length = 0;
    ok(await call('post', `/${d.id}/test-send`, ownerA, {}));
    expect(gmail.sent).toHaveLength(1);
    expect(gmail.sent[0]).toMatchObject({ to: ownerA.email, subject: '[Test] About Fake' });
    expect(gmail.sent[0]?.body).toContain('Dear Fake R55c ownerA');
    expect(gmail.sent[0]?.reference).toMatch(/^test-/);
    // Not a recipient, not in the results, not in the activity.
    expect(await recipientsOf(d.id)).toHaveLength(0);
    expectError(
      await call('post', `/${d.id}/test-send`, ownerA, { toEmail: 'someone@else.test' }),
      400,
      'TEST_SEND_REFUSED',
    );
    ok(await call('post', `/${d.id}/test-send`, ownerA, { toEmail: ownerA.email.toUpperCase() }));
    expect(gmail.sent).toHaveLength(2);
    const rows = await auditRows(d.id);
    expect(rows.map((r) => r.action)).toContain('communication.test_sent');
    expect(JSON.stringify(rows)).not.toContain(ownerA.email);
    // Communications Review 3 R01: the provider's acceptance is kept by its message id.
    const sent = rows.find((r) => r.action === 'communication.test_sent');
    expect(sent?.metadata).toMatchObject({ providerMessageId: expect.stringMatching(/^g-/) });
    // A provider refusal is a gateway error, not a crash: it says what to do next, and is
    // audited by its reason only.
    gmail.fail.set(ownerA.email, new DeliveryError('mailbox_full', false));
    const refused = await call('post', `/${d.id}/test-send`, ownerA, {});
    expectError(refused, 502, 'PROVIDER_ERROR');
    expect((refused.body as { error: { message: string } }).error.message).toMatch(
      /did not accept the test.*Integrations/,
    );
    gmail.fail.clear();
    const failed = (await auditRows(d.id)).filter((r) => r.action === 'communication.test_failed');
    expect(failed.map((r) => r.metadata)).toEqual([
      { communicationId: d.id, channel: 'EMAIL', reason: 'mailbox_full' },
    ]);
    expect(JSON.stringify(failed)).not.toContain(ownerA.email);
    const ann = await draft({ channel: 'ANNOUNCEMENT' });
    expect((await call('post', `/${ann.id}/test-send`, ownerA, {})).status).toBe(400);
    expectError(await call('post', `/${d.id}/test-send`, staffA, {}), 404, 'NOT_FOUND');
  });

  it('a text test asks for the missing profile number before it checks whose number it is', async () => {
    // No SMS sender is connected in tests, so the draft is made as an email and turned into a text.
    const d = await draft({ name: mark('Text test') });
    await inFirm('a', (tx) =>
      tx.communication.update({ where: { id: d.id }, data: { channel: 'SMS' } }),
    );
    const setPhone = (phone: string | null) =>
      asOwner({ kind: 'platform' }, (tx) =>
        tx.user.update({ where: { id: ownerA.id }, data: { phone } }),
      );
    const refusal = async (body: object) => {
      const res = await call('post', `/${d.id}/test-send`, ownerA, body);
      expectError(res, 400, 'TEST_SEND_REFUSED');
      return (res.body as { error: { message: string } }).error.message;
    };
    await setPhone(null);
    const add = 'Add your phone number to your profile first';
    expect(await refusal({ toPhone: '+17705550123' })).toBe(add);
    expect(await refusal({})).toBe(add);
    // With a number on the profile, someone else's is still refused.
    await setPhone('+17705550124');
    try {
      expect(await refusal({ toPhone: '+17705550123' })).toBe(
        'A test goes only to your own number',
      );
    } finally {
      await setPhone(null);
    }
  });

  it('turns a draft into a NEW template and leaves the rest alone', async () => {
    const d = await draft();
    await edit(d.id, { subject: 'Reusable', body: '<p>Reusable body</p>', previewText: 'pre' });
    const t = MessageTemplateDetail.parse(
      ok(
        await call('post', `/${d.id}/save-as-template`, ownerA, { name: mark('From draft') }),
        201,
      ),
    );
    expect(t).toMatchObject({ kind: 'EMAIL', status: 'DRAFT', subject: 'Reusable', version: 1 });
    expect(t.body).toBe('<p>Reusable body</p>');
    expect((await getDetail(d.id)).template).toBeNull();
    expect((await call('post', `/${d.id}/save-as-template`, ownerA, { name: '' })).status).toBe(
      400,
    );
    expect(
      (
        await call('post', `/${d.id}/save-as-template`, ownerA, {
          name: 'x',
          categoryId: randomUUID(),
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    const rows = await auditRows(d.id);
    expect(rows.map((r) => r.action)).toContain('communication.saved_as_template');
  });

  it('saves it Active for an Owner, so another draft can use it at once; Staff save drafts (CM-F12)', async () => {
    const d = await draft();
    await edit(d.id, { subject: 'Reusable', body: '<p>Reusable body</p>' });
    const use = async (templateId: string) => {
      const other = await draft();
      return call('post', `/${other.id}/use-template`, ownerA, {
        templateId,
        etag: other.etag,
      });
    };
    // A draft template can't be used: what Octavia met ("No Active Templates").
    const asDraft = MessageTemplateDetail.parse(
      ok(await call('post', `/${d.id}/save-as-template`, ownerA, { name: mark('Draft') }), 201),
    );
    expect(asDraft.status).toBe('DRAFT');
    expectError(await use(asDraft.id), 409, 'TEMPLATE_NOT_ALLOWED');
    // Saved Active, it is used straight away.
    const active = MessageTemplateDetail.parse(
      ok(
        await call('post', `/${d.id}/save-as-template`, ownerA, {
          name: mark('Active'),
          activate: true,
        }),
        201,
      ),
    );
    expect(active.status).toBe('ACTIVE');
    expect(CommunicationDetail.parse(ok(await use(active.id))).template?.id).toBe(active.id);
    // Staff keep a draft and ask an Owner or Admin.
    const mine = await draft({}, staffA);
    await edit(mine.id, { subject: 'Mine', body: '<p>Mine</p>' }, staffA);
    expectError(
      await call('post', `/${mine.id}/save-as-template`, staffA, {
        name: mark('Staff'),
        activate: true,
      }),
      403,
      'ACTIVATE_NOT_ALLOWED',
    );
  });

  it('an image for the content uploads under the firm; firm B neither confirms the ticket nor reads the key (CM-F08)', async () => {
    // A 1 x 1 PNG (synthetic).
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const facts = { contentType: 'image/png', sizeBytes: png.length, sha256: sha256(png) };
    const ticket = UploadPutTicket.parse(ok(await call('post', '/images', staffA, facts), 201));
    expect(ticket.url).toContain(firms.a);
    storage.put(ticket, png);
    expectError(
      await call('post', '/images/confirm', ownerB, { uploadToken: ticket.uploadToken }, 'b'),
      410,
      'UPLOAD_EXPIRED',
    );
    expectError(
      await call('post', '/images/confirm', ownerA, { uploadToken: ticket.uploadToken }),
      410,
      'UPLOAD_EXPIRED',
    );
    const image = EmailImage.parse(
      ok(await call('post', '/images/confirm', staffA, { uploadToken: ticket.uploadToken })),
    );
    const path = new URL(image.url).pathname;
    expect(path).toBe(`/api/v1/portal/r55c-a-${run}/email-images/${image.id}.png`);
    expect((await request(app.getHttpServer()).get(path)).status).toBe(200);
    const other = await request(app.getHttpServer()).get(
      path.replace(`r55c-a-${run}`, `r55c-b-${run}`),
    );
    expect(other.status).toBe(404);
    // A draft keeps the image and a content font (CM-F10); another font goes.
    const d = await draft();
    await edit(d.id, {
      subject: 'Images',
      body: `<p><span style="font-family: Georgia, serif">Hi</span> <span style="font-family: Papyrus">x</span></p><p><img src="${image.url}" style="width: 240px"></p>`,
    });
    const saved = CommunicationDetail.parse(ok(await call('get', `/${d.id}`, ownerA)));
    expect(saved.body).toContain('font-family:Georgia, serif');
    expect(saved.body).not.toContain('Papyrus');
    expect(saved.body).toContain(`src="${image.url}"`);
  });

  it('a send records the template’s use: the version, by whom, when; an archive keeps it and what went out (Y04, Y09)', async () => {
    const src = await draft();
    await edit(src.id, { subject: 'Used', body: '<p>Used body</p>' });
    const t = MessageTemplateDetail.parse(
      ok(
        await call('post', `/${src.id}/save-as-template`, ownerA, {
          name: mark('Used'),
          activate: true,
        }),
        201,
      ),
    );
    const templateOf = async () =>
      MessageTemplateDetail.parse(
        ok(
          await request(app.getHttpServer())
            .get(`/api/v1/business/templates/${t.id}`)
            .set('x-business-id', firms.a)
            .set('x-forwarded-for', viewer())
            .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`),
        ),
      );
    expect((await templateOf()).recentUses).toEqual([]);
    const d = await draft({ templateId: t.id, name: mark('From template') });
    ok(await audienceOf(d.id, { clientIds: [people2.p2] }));
    const fresh = await getDetail(d.id);
    // A draft from it is not a use; the send is, once however many times it is asked.
    expect((await templateOf()).useCount).toBe(0);
    const k = key();
    for (let i = 0; i < 2; i++)
      ok(await call('post', `/${d.id}/send`, ownerA, { idempotencyKey: k, etag: fresh.etag }));
    const used = await templateOf();
    expect(used.useCount).toBe(1);
    expect(used.recentUses).toEqual([
      {
        version: t.version,
        purpose: 'COMMUNICATION',
        usedBy: { userId: ownerA.id, name: expect.any(String) as string },
        usedAt: expect.any(String) as string,
        usedIn: { module: 'communication', id: expect.any(String) as string },
      },
    ]);
    expect(used.lastUsedAt).toBe(used.recentUses[0]?.usedAt);
    // Archiving the template changes neither the use nor what went out.
    ok(
      await request(app.getHttpServer())
        .post(`/api/v1/business/templates/${t.id}/archive`)
        .set('x-business-id', firms.a)
        .set('x-forwarded-for', viewer())
        .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
        .send({}),
    );
    expect((await templateOf()).recentUses).toEqual(used.recentUses);
    expect((await getDetail(d.id)).body).toBe(fresh.body);
  });

  it('an email from a template goes out with the firm’s footer and disclaimer, once (Y10)', async () => {
    const footer = `Fake footer ${run}`;
    const disclaimer = `Fake disclaimer ${run}`;
    const firm = async (method: 'put', path: string, body: object) =>
      request(app.getHttpServer())
        [method](`/api/v1/business${path}`)
        .set('x-business-id', firms.a)
        .set('x-forwarded-for', viewer())
        .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
        .send(body);
    const times = (s: string, part: string) => s.split(part).length - 1;
    ok(await firm('put', '/template-branding', { footerText: footer, disclaimer }));
    try {
      // The template's own content already has the footer: only the disclaimer is added.
      const src = await draft();
      await edit(src.id, { subject: 'Branded', body: `<p>Hello</p><p>${footer}</p>` });
      const t = MessageTemplateDetail.parse(
        ok(
          await call('post', `/${src.id}/save-as-template`, ownerA, {
            name: mark('Branded'),
            activate: true,
          }),
          201,
        ),
      );
      const sendIt = async (d: { id: string }) => {
        ok(await audienceOf(d.id, { clientIds: [people2.p2] }));
        const fresh = await getDetail(d.id);
        ok(
          await call('post', `/${d.id}/send`, ownerA, { idempotencyKey: key(), etag: fresh.etag }),
        );
        return (await getDetail(d.id)).body;
      };
      const branded = await sendIt(await draft({ templateId: t.id, name: mark('Branded send') }));
      expect([times(branded, footer), times(branded, disclaimer)]).toEqual([1, 1]);
      // An email written from scratch, and a text, are sent as written.
      const plain = await draft({ name: mark('Plain send') });
      await edit(plain.id, { subject: 'Plain', body: '<p>Plain body</p>' });
      expect(await sendIt(plain)).not.toContain(disclaimer);
    } finally {
      ok(await firm('put', '/template-branding', { footerText: null, disclaimer: null }));
    }
  });

  it('an archived template can no longer be used (TP-F13)', async () => {
    const d = await draft();
    await edit(d.id, { subject: 'Kept', body: '<p>Kept body</p>' });
    const t = MessageTemplateDetail.parse(
      ok(
        await call('post', `/${d.id}/save-as-template`, ownerA, {
          name: mark('ToArchive'),
          activate: true,
        }),
        201,
      ),
    );
    const archived = await request(app.getHttpServer())
      .post(`/api/v1/business/templates/${t.id}/archive`)
      .set('x-business-id', firms.a)
      .set('x-forwarded-for', viewer())
      .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
      .send({});
    expect(MessageTemplateDetail.parse(ok(archived)).status).toBe('ARCHIVED');
    const other = await draft();
    expectError(
      await call('post', `/${other.id}/use-template`, ownerA, {
        templateId: t.id,
        etag: other.etag,
      }),
      409,
      'TEMPLATE_NOT_ALLOWED',
    );
  });

  it('uploads a file in three steps, keeps the etag valid, and removes it', async () => {
    const d = await draft();
    const ticket = UploadPutTicket.parse(ok(await start(d.id, pdf)));
    storage.put(ticket, pdf);
    const before = (await getDetail(d.id)).etag;
    const att = CommunicationAttachment.parse(
      ok(
        await call('post', '/attachments/uploads/confirm', ownerA, {
          uploadToken: ticket.uploadToken,
        }),
      ),
    );
    expect(att).toMatchObject({ fileName: 'guide.pdf', sizeBytes: pdf.length });
    const after = await getDetail(d.id);
    expect(after.attachments.map((a) => a.id)).toEqual([att.id]);
    // The autosave that follows an upload still works.
    expect(after.etag).toBe(before);
    ok(await call('patch', `/${d.id}`, ownerA, { etag: before, name: mark('With file') }));
    // The same ticket cannot be confirmed twice.
    expectError(
      await call('post', '/attachments/uploads/confirm', ownerA, {
        uploadToken: ticket.uploadToken,
      }),
      410,
      'UPLOAD_EXPIRED',
    );
    ok(await call('delete', `/${d.id}/attachments/${att.id}`, ownerA));
    expect((await getDetail(d.id)).attachments).toHaveLength(0);
    expectError(await call('delete', `/${d.id}/attachments/${att.id}`, ownerA), 404, 'NOT_FOUND');
    const rows = await auditRows(d.id);
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'communication_attachment.added',
        'communication_attachment.removed',
      ]),
    );
    expect(JSON.stringify(rows)).not.toContain('guide.pdf');
  });

  it('sends the attached file with every email, and a resend draft shares it safely', async () => {
    const d = await draft({ name: mark('With a guide') });
    await edit(d.id, { subject: 'Guide', body: '<p>See the guide.</p>' });
    const ticket = UploadPutTicket.parse(ok(await start(d.id, pdf)));
    storage.put(ticket, pdf);
    const att = CommunicationAttachment.parse(
      ok(
        await call('post', '/attachments/uploads/confirm', ownerA, {
          uploadToken: ticket.uploadToken,
        }),
      ),
    );
    ok(await audienceOf(d.id, { clientIds: [people2.p2, people2.p4] }));
    ok(
      await call('post', `/${d.id}/send`, ownerA, {
        idempotencyKey: key(),
        etag: (await getDetail(d.id)).etag,
      }),
    );
    gmail.sent.length = 0;
    gmail.fail.set(mailAddress('p4'), new DeliveryError('mailbox_full', false));
    await runJob();
    gmail.fail.clear();
    expect(gmail.sent.filter((m) => m.subject === 'Guide').map((m) => m.attachments)).toEqual([
      [{ fileName: 'guide.pdf', contentType: 'application/pdf', content: pdf }],
    ]);
    // The resend has the file too; removing it there leaves the sent campaign's file alone.
    const again = detailOf(await call('post', `/${d.id}/resend-failed`, ownerA), 201);
    expect(again.attachments.map((a) => a.id)).toEqual([att.id]);
    ok(await call('delete', `/${again.id}/attachments/${att.id}`, ownerA));
    expect([...storage.objects.keys()].some((k) => ticket.url.endsWith(k))).toBe(true);
  });

  it('checks the stored bytes and the channel', async () => {
    const d = await draft();
    const wrong = UploadPutTicket.parse(ok(await start(d.id, pdf)));
    storage.put(wrong, Buffer.from('not the same bytes at all!!!!!!!!!'));
    expectError(
      await call('post', '/attachments/uploads/confirm', ownerA, {
        uploadToken: wrong.uploadToken,
      }),
      409,
      'UPLOAD_MISMATCH',
    );
    const notPdf = Buffer.from('hello, I am plain text');
    const fake = UploadPutTicket.parse(ok(await start(d.id, notPdf)));
    storage.put(fake, notPdf);
    expect(
      (
        await call('post', '/attachments/uploads/confirm', ownerA, {
          uploadToken: fake.uploadToken,
        })
      ).status,
    ).toBe(409);
    expect((await start(d.id, pdf, { fileName: 'guide.png' })).status).toBe(400);
    // Another person's token is not valid for you; a staff member cannot touch the owner's draft.
    const mine = UploadPutTicket.parse(ok(await start(d.id, pdf)));
    storage.put(mine, pdf);
    expectError(
      await call('post', '/attachments/uploads/confirm', staffA, { uploadToken: mine.uploadToken }),
      410,
      'UPLOAD_EXPIRED',
    );
    expectError(await start(d.id, pdf, {}, staffA), 404, 'NOT_FOUND');
  });
});

// ---------- C20: All Contacts' "Add all eligible" ----------
// Last in the file: it adds many clients to firm A, and nothing after it counts them.

describe('C20: Add all eligible in All Contacts', () => {
  const tagName = `Reach${run}`;
  const r = {} as Record<
    'alpha' | 'bravo' | 'charlie' | 'delta' | 'echo' | 'foxtrot' | 'golf' | 'india' | 'gone',
    string
  >;
  let list = '';
  const countOf = async (id: string, search = tagName, who: Who = ownerA) =>
    EligibleContactsCount.parse(
      ok(await call('get', `/${id}/audience/eligible?search=${encodeURIComponent(search)}`, who)),
    );
  const addAll = async (id: string, search: string | undefined = tagName, who: Who = ownerA) =>
    call('post', `/${id}/audience/add-eligible`, who, {
      etag: (await getDetail(id, who)).etag,
      ...(search === undefined ? {} : { search }),
    });
  const undo = async (id: string, entryIds: string[], who: Who = ownerA) =>
    call('post', `/${id}/audience/remove-entries`, who, {
      etag: (await getDetail(id, who)).etag,
      entryIds,
    });
  const entriesOf = (id: string) =>
    inFirm('a', (tx) =>
      tx.communicationAudienceEntry.findMany({
        where: { communicationId: id },
        select: { id: true, kind: true, clientId: true, segmentId: true },
      }),
    );

  beforeAll(async () => {
    // The email channel (connected by 'campaigns' above; again here when this block runs alone).
    await inFirm('a', async (tx) => {
      const has = await tx.integrationConnection.count({
        where: { businessId: firms.a, provider: 'gmail' },
      });
      if (!has)
        await tx.integrationConnection.create({
          data: {
            businessId: firms.a,
            provider: 'gmail',
            status: 'CONNECTED',
            accountLabel: 'Fake Firm Mail',
          },
        });
    });
    await inFirm('a', async (tx) => {
      const mk = async (
        k: keyof typeof r,
        name: string,
        over: { email?: string | null; archivedAt?: Date; assignedUserId?: string } = {},
      ) => {
        r[k] = (
          await tx.client.create({
            data: {
              businessId: firms.a,
              displayName: `${tagName} ${name} (fake)`,
              email: over.email === undefined ? `${k}-${run}@reach.test` : over.email,
              ...(over.archivedAt ? { archivedAt: over.archivedAt } : {}),
              ...(over.assignedUserId ? { assignedUserId: over.assignedUserId } : {}),
            },
            select: { id: true },
          })
        ).id;
      };
      await mk('alpha', 'Alpha', { assignedUserId: staffA.id });
      await mk('bravo', 'Bravo');
      await mk('charlie', 'Charlie');
      await mk('delta', 'Delta', { email: null });
      await mk('echo', 'Echo', { email: `not-an-address-${run}` });
      await mk('foxtrot', 'Foxtrot');
      await mk('golf', 'Golf');
      await mk('india', 'India');
      await mk('gone', 'Archived', { archivedAt: new Date() });
    });
    // Charlie opted out of email: the list marks them, and they are never added.
    ok(
      await call('put', '/consent', ownerA, {
        clientId: r.charlie,
        channel: 'EMAIL',
        status: 'OPTED_OUT',
      }),
    );
    list = SegmentDetail.parse(
      ok(
        await call('post', '/segments', ownerA, {
          name: mark('Reach list'),
          type: 'STATIC',
          clientIds: [r.golf],
        }),
        201,
      ),
    ).id;
  });

  it('adds every contact the list marks eligible for the channel, and skips who is in already', async () => {
    const d = await draft({ name: mark('Reach') });
    // Bravo chosen by hand, Foxtrot left out by hand, Golf in a chosen list.
    ok(
      await audienceOf(d.id, {
        clientIds: [r.bravo],
        excludeClientIds: [r.foxtrot],
        segmentIds: [list],
      }),
    );
    const before = AudienceSummary.parse(ok(await call('get', `/${d.id}/audience`, ownerA)));
    // The same rules as the paged list: its eligible ones, less those in the audience.
    const page = AudienceCandidatePage.parse(
      ok(
        await call(
          'get',
          `/audience/candidates?communicationId=${d.id}&search=${tagName}&pageSize=100`,
          ownerA,
        ),
      ),
    );
    const listed = page.items.filter((i) => i.eligible).map((i) => i.id);
    expect(listed.sort()).toEqual([r.alpha, r.bravo, r.foxtrot, r.golf, r.india].sort());
    expect(page.items.map((i) => i.id)).not.toContain(r.gone);
    expect(await countOf(d.id)).toEqual({
      count: 2,
      limit: AUDIENCE_PEOPLE_LIMIT,
      overLimit: false,
    });
    const res = AddEligibleContactsResult.parse(ok(await addAll(d.id)));
    expect(res.added.map((a) => a.id)).toEqual([r.alpha, r.india]);
    expect(res.added.map((a) => a.name)).toEqual([
      `${tagName} Alpha (fake)`,
      `${tagName} India (fake)`,
    ]);
    expect(res.summary.finalCount).toBe(before.finalCount + 2);
    const entries = await entriesOf(d.id);
    expect(
      entries
        .filter((e) => e.kind === 'CLIENT')
        .map((e) => e.clientId)
        .sort(),
    ).toEqual([r.alpha, r.bravo, r.india].sort());
    expect(res.added.map((a) => a.entryId).sort()).toEqual(
      entries
        .filter((e) => e.clientId === r.alpha || e.clientId === r.india)
        .map((e) => e.id)
        .sort(),
    );
    // Nobody is left to add; asking again adds nothing.
    expect((await countOf(d.id)).count).toBe(0);
    expect(AddEligibleContactsResult.parse(ok(await addAll(d.id))).added).toEqual([]);
    // Ids and counts only in the audit.
    const rows = (await auditRows(d.id)).filter(
      (x) => x.action === 'communication.audience_contacts_added',
    );
    expect(rows.map((x) => x.metadata)).toEqual([
      { communicationId: d.id, added: 2 },
      { communicationId: d.id, added: 0 },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/reach\.test|Alpha|India/);
  });

  it('keeps each channel’s rules: an announcement adds portal clients, and email-only ones (R3-R05)', async () => {
    const user = randomUUID();
    await asOwner({ kind: 'platform' }, (tx) =>
      tx.user.create({
        data: {
          id: user,
          cognitoSub: user,
          pool: 'CLIENT',
          email: `india-${run}@portal.test`,
          name: 'India',
        },
      }),
    );
    await inFirm('a', (tx) =>
      tx.clientAccount.create({
        data: {
          businessId: firms.a,
          userId: user,
          clientId: r.india,
          email: `india-${run}@portal.test`,
          status: 'ACTIVE',
        },
      }),
    );
    const ann = await draft({ channel: 'ANNOUNCEMENT', name: mark('Reach news') });
    // India sees it in the portal; the others with a good address and no opt-out get an email.
    // Charlie opted out of email, Delta has no address and Echo a bad one: never added.
    expect((await countOf(ann.id)).count).toBe(5);
    const res = AddEligibleContactsResult.parse(ok(await addAll(ann.id)));
    expect(res.added.map((a) => a.id).sort()).toEqual(
      [r.alpha, r.bravo, r.foxtrot, r.golf, r.india].sort(),
    );
    // Staff reach only their own clients: Alpha.
    const mine = await draft({ name: mark('Reach staff') }, staffA);
    expect((await countOf(mine.id, tagName, staffA)).count).toBe(1);
    const staffRes = AddEligibleContactsResult.parse(ok(await addAll(mine.id, tagName, staffA)));
    expect(staffRes.added.map((a) => a.id)).toEqual([r.alpha]);
  });

  it('Undo removes exactly what it added, also after a later save, never what was chosen before', async () => {
    const d = await draft({ name: mark('Reach undo') });
    ok(await audienceOf(d.id, { clientIds: [r.bravo] }));
    const res = AddEligibleContactsResult.parse(ok(await addAll(d.id)));
    const added = res.added.map((a) => a.id);
    expect([...added].sort()).toEqual([r.alpha, r.foxtrot, r.golf, r.india].sort());
    // The picker saves again (a list chosen too): the added entries keep their ids.
    ok(await audienceOf(d.id, { clientIds: [r.bravo, ...added], segmentIds: [list] }));
    const kept = await entriesOf(d.id);
    for (const a of res.added) expect(kept.map((e) => e.id)).toContain(a.entryId);
    // The member took Foxtrot back out before Undo: Undo sends the rest.
    ok(
      await audienceOf(d.id, {
        clientIds: [r.bravo, ...added.filter((x) => x !== r.foxtrot)],
        segmentIds: [list],
      }),
    );
    const rest = res.added.filter((a) => a.id !== r.foxtrot).map((a) => a.entryId);
    const undone = RemoveAudienceEntriesResult.parse(ok(await undo(d.id, rest)));
    expect(undone.removed).toBe(3);
    const after = await entriesOf(d.id);
    expect(after.map((e) => `${e.kind}:${e.clientId ?? e.segmentId}`).sort()).toEqual(
      [`CLIENT:${r.bravo}`, `SEGMENT:${list}`].sort(),
    );
    expect(undone.summary.chips.map((c) => c.id).sort()).toEqual([r.bravo, list].sort());
    // An entry that is not this draft's (gone already, or another draft's) removes nothing.
    expectError(await undo(d.id, rest), 400, 'VALIDATION_FAILED');
    const other = await draft({ name: mark('Reach other') });
    ok(await audienceOf(other.id, { clientIds: [r.bravo] }));
    const otherEntry = (await entriesOf(other.id))[0]!.id;
    expectError(await undo(d.id, [otherEntry]), 400, 'VALIDATION_FAILED');
    expect(await entriesOf(other.id)).toHaveLength(1);
    const rows = (await auditRows(d.id)).filter(
      (x) => x.action === 'communication.audience_entries_removed',
    );
    expect(rows.map((x) => x.metadata)).toEqual([{ communicationId: d.id, removed: 3 }]);
  });

  it('changes a draft only, of this firm, for those who may edit (409, 404, 403)', async () => {
    const d = await draft({ name: mark('Reach state') });
    const res = AddEligibleContactsResult.parse(ok(await addAll(d.id)));
    const entryIds = res.added.map((a) => a.entryId);
    expect(entryIds.length).toBeGreaterThan(0);
    // Another firm's owner cannot see it, nor a staff member who did not make it.
    expectError(
      await call('get', `/${d.id}/audience/eligible`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', `/${d.id}/audience/add-eligible`, ownerB, { etag: d.etag }, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(
        'post',
        `/${d.id}/audience/remove-entries`,
        ownerB,
        { etag: d.etag, entryIds },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', `/${d.id}/audience/add-eligible`, staffA, { etag: d.etag }),
      404,
      'NOT_FOUND',
    );
    // A reader may not change it; an old version is a conflict.
    expect(
      (await call('post', `/${d.id}/audience/add-eligible`, readerA, { etag: d.etag })).status,
    ).toBe(403);
    expectError(
      await call('post', `/${d.id}/audience/add-eligible`, ownerA, { etag: 'old' }),
      409,
      'SAVE_CONFLICT',
    );
    // Scheduled, then gone out: the audience stays as it is.
    await inFirm('a', (tx) =>
      tx.communication.update({
        where: { id: d.id },
        data: {
          status: 'SCHEDULED',
          scheduledFor: new Date(Date.now() + 2 * 86_400_000),
          timezone: 'America/New_York',
        },
      }),
    );
    expectError(await addAll(d.id), 409, 'NOT_EDITABLE');
    expectError(await undo(d.id, entryIds), 409, 'NOT_EDITABLE');
    await inFirm('a', (tx) =>
      tx.communication.update({
        where: { id: d.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      }),
    );
    expectError(await addAll(d.id), 409, 'NOT_EDITABLE');
    expectError(await undo(d.id, entryIds), 409, 'NOT_EDITABLE');
    expect((await entriesOf(d.id)).map((e) => e.id).sort()).toEqual([...entryIds].sort());
  });

  it(`refuses past ${AUDIENCE_PEOPLE_LIMIT} people named one by one, and adds nothing`, async () => {
    // One more eligible client than the limit (fake names, one insert).
    await inFirm('a', (tx) =>
      tx.client.createMany({
        data: Array.from({ length: AUDIENCE_PEOPLE_LIMIT + 1 }, (_, i) => ({
          businessId: firms.a,
          displayName: `Cap${run} ${i} (fake)`,
          email: `cap-${i}-${run}@reach.test`,
        })),
      }),
    );
    const d = await draft({ name: mark('Reach cap') });
    const all = `Cap${run}`;
    expect(await countOf(d.id, all)).toMatchObject({
      overLimit: true,
      limit: AUDIENCE_PEOPLE_LIMIT,
    });
    const refused = await addAll(d.id, all);
    expectError(refused, 409, 'AUDIENCE_TOO_LARGE');
    expect((refused.body as { error: { message: string } }).error.message).toMatch(
      /more than 5,000 people one by one\. Narrow the search, or choose a saved segment/,
    );
    expect(await entriesOf(d.id)).toEqual([]);
    // A narrower search fits: "Cap… 10" is 10, 100-109 and 1000-1099.
    const some = AddEligibleContactsResult.parse(ok(await addAll(d.id, `${all} 10`)));
    expect(some.added).toHaveLength(111);
    // The rest would pass the limit with those 111 already named.
    expect(await countOf(d.id, all)).toEqual({
      count: AUDIENCE_PEOPLE_LIMIT + 1 - 111,
      limit: AUDIENCE_PEOPLE_LIMIT,
      overLimit: true,
    });
    expectError(await addAll(d.id, all), 409, 'AUDIENCE_TOO_LARGE');
    expect(await entriesOf(d.id)).toHaveLength(111);
  }, 60_000);
});
