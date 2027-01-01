// End-to-end: R10 step 3, the firm's clients (contract in packages/types/src/clients). Owner and
// Admin reach every client, Staff only their own; archive and restore are Owner and Admin. One
// email per firm, archived clients included. SSN, EIN and date of birth answer 501 until step 4.
// Every read and change is audited without values, and one firm never sees another's clients.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { z } from 'zod';
import { ClientListRow as ListShape, ClientRecord as RecordShape } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

// The contract drops unknown keys; these tests refuse them, so a leaked field (businessId) fails.
const Profile = z.strictObject(RecordShape.shape.profile.shape);
const Record_ = z.strictObject({ ...RecordShape.shape, profile: Profile });
const ListItem = z.strictObject(ListShape.shape);
const ListResponse = z.strictObject({
  items: z.array(ListItem),
  nextCursor: z.string().nullable(),
  total: z.number().int(),
});

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r10-${key}-${run}@r10.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  staffA2: person('staff-a2'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;

let app: INestApplication;
const savedKms = {
  KMS_MODE: process.env['KMS_MODE'],
  LOCAL_KMS_KEY: process.env['LOCAL_KMS_KEY'],
};
const tokens = new Map<string, string>();

async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email })
    .expect(200);
  const token = (res.body as { token: string }).token;
  tokens.set(email, token);
  return token;
}

async function call(
  method: 'get' | 'post' | 'patch' | 'put',
  path: string,
  who: { email: string },
  firm: 'a' | 'b' = 'a',
  body?: object,
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/clients${path}`)
    .set('x-business-id', firms[firm].id)
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const create = async (body: object, who = people.ownerA, firm: 'a' | 'b' = 'a') => {
  const res = await call('post', '', who, firm, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return Record_.parse(res.body);
};
const list = async (query: string, who = people.ownerA) => {
  const res = await call('get', query, who);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ListResponse.parse(res.body);
};
const email = (key: string) => `${key}-${run}@client.test`;
const inFirmA = async <T>(fn: (tx: TxClient) => Promise<T>): Promise<T> => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, { kind: 'business', businessId: firms.a.id }, fn);
  } finally {
    await owner.$disconnect();
  }
};

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      const pool = key === 'clientA' ? 'CLIENT' : 'STAFF';
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool, email: p.email, name: `Fake R10 ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r10-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
  });
  const members = [
    [firms.a.id, people.ownerA.id, 'OWNER'],
    [firms.a.id, people.adminA.id, 'ADMIN'],
    [firms.a.id, people.staffA.id, 'STAFF'],
    [firms.a.id, people.staffA2.id, 'STAFF'],
    [firms.b.id, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(owner, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  await runInScope(owner, { kind: 'business', businessId: firms.a.id }, (tx) =>
    tx.clientAccount.create({
      data: {
        businessId: firms.a.id,
        userId: people.clientA.id,
        email: people.clientA.email,
        status: 'ACTIVE',
      },
    }),
  );
  await owner.$disconnect();

  // The field-encryption helper in local mode with this file's own key (CI has no .env).
  process.env['KMS_MODE'] = 'local';
  process.env['LOCAL_KMS_KEY'] = randomBytes(32).toString('base64');
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
  }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
  for (const [k, v] of Object.entries(savedKms)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('who reaches which client', () => {
  it('clients are 403; another firm gets 404 on every route', async () => {
    const c = await create({ displayName: 'Jamie Sample (fake)', email: email('jamie') });
    expect((await call('get', '', people.clientA)).status).toBe(403);
    for (const [method, path] of [
      ['get', `/${c.id}`],
      ['patch', `/${c.id}`],
      ['post', `/${c.id}/archive`],
      ['post', `/${c.id}/restore`],
    ] as const) {
      const res = await call(
        method,
        path,
        people.ownerB,
        'b',
        method === 'patch' ? { displayName: 'X' } : {},
      );
      expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
    }
    expect((await list('?status=all', people.ownerA)).items.map((i) => i.id)).toContain(c.id);
    const otherFirm = await call('get', '?status=all', people.ownerB, 'b');
    expect(ListResponse.parse(otherFirm.body).items.map((i) => i.id)).not.toContain(c.id);
  });

  it('Staff reach only their own clients; a client they create is theirs', async () => {
    const theirs = await create({
      displayName: 'Staff One Client',
      assignedUserId: people.staffA.id,
    });
    const other = await create({
      displayName: 'Staff Two Client',
      assignedUserId: people.staffA2.id,
    });
    const unassigned = await create({ displayName: 'Nobody Client' });

    const seen = (await list('?status=all', people.staffA)).items.map((i) => i.id);
    expect(seen).toContain(theirs.id);
    expect(seen).not.toContain(other.id);
    expect(seen).not.toContain(unassigned.id);
    for (const id of [other.id, unassigned.id]) {
      expect((await call('get', `/${id}`, people.staffA)).status).toBe(404);
      expect(
        (await call('patch', `/${id}`, people.staffA, 'a', { phone: '+14045550100' })).status,
      ).toBe(404);
    }

    const created = await create({ displayName: 'Made By Staff' }, people.staffA);
    expect(created.assignedTo).toEqual({ userId: people.staffA.id, name: 'Fake R10 staffA' });
    expect(Record_.parse((await call('get', `/${created.id}`, people.staffA)).body).id).toBe(
      created.id,
    );
  });

  it('FC-04: Unassigned lists the clients nobody is assigned to, with New too; Staff 403', async () => {
    const mine = await create({ displayName: 'FC04 Assigned', assignedUserId: people.staffA.id });
    const nobody = await create({ displayName: 'FC04 Nobody' });
    const ids = (await list('?status=all&assignedUserId=UNASSIGNED', people.ownerA)).items.map(
      (i) => i.id,
    );
    expect(ids).toContain(nobody.id);
    expect(ids).not.toContain(mine.id);
    // Combined with a stage: the unassigned clients in that stage only.
    const stage = (await list(`?status=all&assignedUserId=UNASSIGNED&search=FC04`, people.ownerA))
      .items;
    expect(stage.map((i) => i.id)).toEqual([nobody.id]);
    const withNew = (
      await list(
        `?status=all&assignedUserId=UNASSIGNED&clientStatus=${stage[0]!.status}&search=FC04`,
        people.ownerA,
      )
    ).items.map((i) => i.id);
    expect(withNew).toEqual([nobody.id]);
    const res = await call('get', '?assignedUserId=UNASSIGNED', people.staffA);
    expect([res.status, codeOf(res)]).toEqual([403, 'FORBIDDEN']);
  });

  it('Staff cannot set the assignee, filter by it, archive or restore (403)', async () => {
    const c = await create({ displayName: 'Assign Test', assignedUserId: people.staffA.id });
    for (const res of [
      await call('post', '', people.staffA, 'a', {
        displayName: 'X',
        assignedUserId: people.staffA.id,
      }),
      await call('patch', `/${c.id}`, people.staffA, 'a', { assignedUserId: people.staffA2.id }),
      await call('get', `?assignedUserId=${people.staffA.id}`, people.staffA),
      await call('post', `/${c.id}/archive`, people.staffA, 'a', {}),
      await call('post', `/${c.id}/restore`, people.staffA, 'a', {}),
    ]) {
      expect([res.status, codeOf(res)]).toEqual([403, 'FORBIDDEN']);
    }
  });

  it('the assignee must be an active member of this firm (404 otherwise)', async () => {
    for (const assignedUserId of [people.ownerB.id, randomUUID()]) {
      const res = await call('post', '', people.ownerA, 'a', { displayName: 'X', assignedUserId });
      expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
    }
  });
});

describe('list: search, filters and paging', () => {
  it('searches name, email and phone, with % and _ as plain characters', async () => {
    const pct = await create({ displayName: `100% Fake Co ${run}` });
    const und = await create({ displayName: `Under_Score ${run}` });
    await create({ displayName: `Plain Name ${run}`, phone: '+14045559999' });
    const ids = async (q: string) =>
      (await list(`?status=all&search=${encodeURIComponent(q)}`)).items.map((i) => i.id);
    expect(await ids(`% Fake Co ${run}`)).toEqual([pct.id]);
    expect(await ids(`r_Score ${run}`)).toEqual([und.id]);
    expect(await ids(`under_score ${run}`)).toEqual([und.id]);
    expect((await ids('%')).every((id) => id === pct.id)).toBe(true);
    expect((await list('?status=all&search=4045559999')).items).toHaveLength(1);
  });

  it('finds a client by its Client ID and by a phone typed as shown (Clients Review 2)', async () => {
    const c = await create({ displayName: `Client ID Search ${run}`, phone: '+12025550173' });
    const number = (
      await inFirmA((tx) =>
        tx.client.findUniqueOrThrow({ where: { id: c.id }, select: { clientNumber: true } }),
      )
    ).clientNumber;
    const ids = async (q: string) =>
      (await list(`?status=all&search=${encodeURIComponent(q)}`)).items.map((i) => i.id);
    expect(await ids(`CL-${number}`)).toContain(c.id);
    expect(await ids(`cl${number}`)).toContain(c.id);
    expect(await ids(String(number))).toContain(c.id);
    expect(await ids(c.id)).toEqual([c.id]);
    // §3: the record and the list carry the Client ID people see, as the search takes it.
    expect(c.clientNumber).toBe(`CL-${number}`);
    const row = (await list(`?status=all&search=CL-${number}`)).items.find((i) => i.id === c.id);
    expect(row?.clientNumber).toBe(`CL-${number}`);
    for (const shown of ['(202) 555-0173', '202-555-0173', '+1 (202) 555-0173', '2025550173']) {
      expect(await ids(shown), shown).toEqual([c.id]);
    }
    // Another firm finds nothing by it.
    const b = await call('get', `?status=all&search=CL-${number}`, people.ownerB, 'b');
    expect(ListResponse.parse(b.body).items.map((i) => i.id)).not.toContain(c.id);
  });

  it('a search with a NUL or another control character is 400, never 500', async () => {
    for (const term of ['%00', `Fake%00${run}`, '%1B%5B31m', '%C2%85']) {
      const res = await call('get', `?search=${term}`, people.ownerA);
      expect([res.status, codeOf(res)], term).toEqual([400, 'VALIDATION_FAILED']);
    }
    // A query string can't carry a lone surrogate: the URL decoder turns the bytes of one into
    // U+FFFD, plain text. (A JSON body can; the shared rule refuses it, packages/types tests.)
    expect((await list('?search=%ED%A0%80')).items).toEqual([]);
  });

  it('pages newest first with an opaque cursor; a bad cursor is 400', async () => {
    const made = [];
    for (let i = 0; i < 5; i++) made.push(await create({ displayName: `Pager-${run} ${i}` }));
    const term = `search=${encodeURIComponent(`Pager-${run}`)}`;
    const first = await list(`?${term}&limit=2`);
    expect(first.items.map((i) => i.id)).toEqual([made[4]!.id, made[3]!.id]);
    const second = await list(`?${term}&limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((i) => i.id)).toEqual([made[2]!.id, made[1]!.id]);
    const third = await list(`?${term}&limit=2&cursor=${second.nextCursor}`);
    expect(third).toMatchObject({ nextCursor: null });
    expect(third.items.map((i) => i.id)).toEqual([made[0]!.id]);

    const bad = await call('get', '?cursor=not-a-cursor', people.ownerA);
    expect([bad.status, codeOf(bad)]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('sorts by name or oldest first on numbered pages (Clients Review 2, G12)', async () => {
    const made = [];
    for (const name of ['Bravo', 'Delta', 'Alpha', 'Charlie']) {
      made.push(await create({ displayName: `Sorter-${run} ${name}` }));
    }
    const term = `search=${encodeURIComponent(`Sorter-${run}`)}`;
    const names = async (sort: string, page: number) =>
      (await list(`?${term}&sort=${sort}&page=${page}&limit=2`)).items.map((i) =>
        i.displayName.split(' ').at(-1),
      );
    expect(await names('NAME_ASC', 1)).toEqual(['Alpha', 'Bravo']);
    expect(await names('NAME_ASC', 2)).toEqual(['Charlie', 'Delta']);
    expect(await names('NAME_DESC', 1)).toEqual(['Delta', 'Charlie']);
    expect(await names('OLDEST', 1)).toEqual(['Bravo', 'Delta']);
    expect(await names('NEWEST', 1)).toEqual(['Charlie', 'Alpha']);

    // Another order follows numbered pages only; an unknown one is refused.
    for (const q of [`?sort=NAME_ASC`, `?sort=NAME_ASC&cursor=${'x'.repeat(10)}`, '?sort=RANDOM']) {
      const res = await call('get', q, people.ownerA);
      expect([res.status, codeOf(res)]).toEqual([400, 'VALIDATION_FAILED']);
    }
  });

  it('archived clients leave the default list; the status filter shows them', async () => {
    const c = await create({ displayName: `Archive Me ${run}` });
    const archived = await call('post', `/${c.id}/archive`, people.adminA, 'a', {});
    expect(Record_.parse(archived.body).archivedAt).not.toBeNull();
    const search = `search=${encodeURIComponent(`Archive Me ${run}`)}`;
    expect((await list(`?${search}`)).items).toEqual([]);
    expect((await list(`?${search}&status=archived`)).items.map((i) => i.id)).toEqual([c.id]);
    // Repeating is harmless; restore brings it back.
    expect((await call('post', `/${c.id}/archive`, people.ownerA, 'a', {})).status).toBe(200);
    expect(
      Record_.parse((await call('post', `/${c.id}/restore`, people.ownerA, 'a', {})).body)
        .archivedAt,
    ).toBeNull();
  });
});

describe('create and update', () => {
  it('creates the client and its profile; SSN, EIN and date of birth come back as last 4 and in full', async () => {
    const c = await create({
      displayName: 'Profile Client (fake)',
      accountType: 'BUSINESS',
      email: email('profile'),
      profile: {
        businessName: 'Profile Client LLC',
        entityType: 'LLC',
        address: { line1: '1 Sample Way', city: 'Atlanta', state: 'GA', postalCode: '30301' },
        preferredContactMethod: 'EMAIL',
      },
    });
    expect(c.profile).toMatchObject({
      businessName: 'Profile Client LLC',
      address: { line1: '1 Sample Way', city: 'Atlanta', country: 'US' },
      ssnLast4: null,
      einLast4: null,
      dateOfBirth: null,
    });
    // Stored only through the field-encryption helper (R10 step 4; client-profile.e2e has more).
    const sensitive = await create({
      displayName: `Sensitive ${run}`,
      email: email('sensitive'),
      profile: { ssn: '900-00-0001', ein: '90-0000001', dateOfBirth: '1985-04-12' },
    });
    expect(sensitive.profile).toMatchObject({
      ssnLast4: '0001',
      einLast4: '0001',
      dateOfBirth: '1985-04-12',
    });
  });

  it('one email per firm, archived clients included; another firm may use it (409)', async () => {
    const e = email('dup');
    const first = await create({ displayName: 'Dup One', email: e });
    const again = await call('post', '', people.ownerA, 'a', {
      displayName: 'Dup Two',
      email: e.toUpperCase(),
    });
    expect([again.status, codeOf(again)]).toEqual([409, 'DUPLICATE_EMAIL']);
    await call('post', `/${first.id}/archive`, people.ownerA, 'a', {});
    const afterArchive = await call('post', '', people.ownerA, 'a', {
      displayName: 'Dup Three',
      email: e,
    });
    expect([afterArchive.status, codeOf(afterArchive)]).toEqual([409, 'DUPLICATE_EMAIL']);
    const other = await create({ displayName: 'Other Firm', email: e }, people.ownerB, 'b');
    expect(other.email).toBe(e);

    const second = await create({ displayName: 'Dup Four', email: email('dup-four') });
    const clash = await call('patch', `/${second.id}`, people.ownerA, 'a', { email: e });
    expect([clash.status, codeOf(clash)]).toEqual([409, 'DUPLICATE_EMAIL']);
  });

  it('updates only the fields sent; an archived client is 409; bad input 400', async () => {
    const c = await create({
      displayName: 'Update Me',
      email: email('update'),
      phone: '+14045550101',
    });
    // Clients Review 2 (P4-4): a required phone is no longer cleared with "" (see below).
    const res = await call('patch', `/${c.id}`, people.ownerA, 'a', { displayName: 'Updated' });
    expect(Record_.parse(res.body)).toMatchObject({
      displayName: 'Updated',
      phone: '+14045550101',
      email: email('update'),
    });

    for (const body of [{}, { businessId: firms.b.id }, { displayName: 'Tab\tName' }]) {
      const bad = await call('patch', `/${c.id}`, people.ownerA, 'a', body);
      expect([bad.status, codeOf(bad)]).toEqual([400, 'VALIDATION_FAILED']);
    }
    await call('post', `/${c.id}/archive`, people.ownerA, 'a', {});
    const locked = await call('patch', `/${c.id}`, people.ownerA, 'a', { displayName: 'Nope' });
    expect([locked.status, codeOf(locked)]).toEqual([409, 'CLIENT_ARCHIVED']);
    expect((await call('get', '/not-a-uuid', people.ownerA)).status).toBe(400);
  });
});

describe('a phone another client has (Clients Review 2, C2-038)', () => {
  it('§6: a business with a likely matching name pauses Add and Edit with 409 POSSIBLE_DUPLICATE until confirmed', async () => {
    const first = await create({
      accountType: 'BUSINESS',
      displayName: `Harbor Lights LLC ${run}`,
    });
    // Case, punctuation and the company ending aside, the same business name.
    const alike = await call('post', '', people.ownerA, 'a', {
      accountType: 'BUSINESS',
      displayName: `harbor lights, inc. ${run}`,
    });
    expect([alike.status, codeOf(alike)]).toEqual([409, 'POSSIBLE_DUPLICATE']);
    const details = (alike.body as { error: { details: unknown } }).error.details as {
      count: number;
      matches: { id: string; reason: string; accountType: string }[];
    };
    expect(details.count).toBe(1);
    expect(details.matches).toEqual([
      expect.objectContaining({ id: first.id, reason: 'NAME', accountType: 'BUSINESS' }),
    ]);
    // An individual of that name is not matched by name; the same Create Anyway saves the business.
    await create({ displayName: `Harbor Lights ${run}` });
    const confirmed = await create({
      accountType: 'BUSINESS',
      displayName: `harbor lights, inc. ${run}`,
      allowDuplicatePhone: true,
    });
    // Edit: another business renamed to a likely match pauses too.
    const other = await create({ accountType: 'BUSINESS', displayName: `Quayside Ltd ${run}` });
    const renamed = await call('patch', `/${other.id}`, people.ownerA, 'a', {
      displayName: `Harbor-Lights ${run}`,
    });
    expect([renamed.status, codeOf(renamed)]).toEqual([409, 'POSSIBLE_DUPLICATE']);
    expect(confirmed.displayName).toBe(`harbor lights, inc. ${run}`);
  });

  it('pauses Add and Edit with 409 DUPLICATE_PHONE until confirmed, naming only reachable matches', async () => {
    const first = await create({ displayName: `Phone First ${run}`, phone: '+12025550188' });
    const typed = await call('post', '', people.ownerA, 'a', {
      displayName: `Phone Second ${run}`,
      phone: '(202) 555-0188',
    });
    expect([typed.status, codeOf(typed)]).toEqual([409, 'DUPLICATE_PHONE']);
    const details = (typed.body as { error: { details: unknown } }).error.details as {
      count: number;
      matches: { id: string; clientNumber: string; archived: boolean }[];
    };
    expect(details.count).toBe(1);
    expect(details.matches).toEqual([expect.objectContaining({ id: first.id, archived: false })]);
    expect(details.matches[0]?.clientNumber).toMatch(/^CL-\d+$/);
    // §5: what tells two clients apart, and why it was matched.
    expect(details.matches[0]).toMatchObject({
      accountType: 'INDIVIDUAL',
      contact: '+12025550188',
      assignedTo: null,
      status: 'NEW',
      reason: 'PHONE',
    });
    const confirmed = await create({
      displayName: `Phone Second ${run}`,
      phone: '(202) 555-0188',
      allowDuplicatePhone: true,
    });
    expect(confirmed.phone).toBe('+12025550188');

    const other = await create({ displayName: `Phone Third ${run}`, phone: '+12025550199' });
    const edit = await call('patch', `/${other.id}`, people.ownerA, 'a', { phone: '202.555.0188' });
    expect([edit.status, codeOf(edit)]).toEqual([409, 'DUPLICATE_PHONE']);
    const edited = await call('patch', `/${other.id}`, people.ownerA, 'a', {
      phone: '202.555.0188',
      allowDuplicatePhone: true,
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    // A client's own unchanged phone is never a duplicate of itself.
    const same = await call('patch', `/${first.id}`, people.ownerA, 'a', {
      phone: '+12025550188',
      displayName: `Phone First Again ${run}`,
    });
    expect(same.status, JSON.stringify(same.body)).toBe(200);

    // Staff are paused too, but see only their own clients among the matches.
    const staff = await call('post', '', people.staffA, 'a', {
      displayName: `Staff Phone ${run}`,
      phone: '+12025550188',
    });
    expect([staff.status, codeOf(staff)]).toEqual([409, 'DUPLICATE_PHONE']);
    expect((staff.body as { error: { details: { matches: unknown[] } } }).error.details).toEqual({
      count: 3,
      matches: [],
    });
    // Another firm's clients never count.
    await create({ displayName: `Firm B Phone ${run}`, phone: '+12025550188' }, people.ownerB, 'b');
  });
});

describe('the list summary (Clients Review 2)', () => {
  it('New Clients counts what its New tab lists; the clients added this month are their own figure', async () => {
    const res = await call('get', '/summary', people.ownerA);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as {
      kpis: Record<string, { value: number; previous: number | null }>;
      counts: { new: number };
    };
    expect(body.kpis['newClients']).toEqual({ value: body.counts.new, previous: null });
    const newTab = await list('?clientStatus=NEW&limit=100');
    expect(newTab.total).toBe(body.counts.new);
    expect(body.kpis['addedThisMonth']?.value).toBeGreaterThan(0);
  });
});

describe("E5: a Business's responsible party", () => {
  it('is set together and stored as typed, changed but never cleared, and audited by name', async () => {
    const c = await create({
      accountType: 'BUSINESS',
      displayName: 'Party LLC (fake)',
      email: email('party'),
      profile: {
        businessName: 'Party LLC (fake)',
        responsibleParty: {
          name: ' Rita Fake ',
          email: 'Rita.Fake@Example.TEST',
          phone: '(404) 555-0170',
        },
      },
    });
    expect(c.profile.responsibleParty).toEqual({
      name: 'Rita Fake',
      email: 'rita.fake@example.test',
      phone: '+14045550170',
    });
    const put = (id: string, body: object) =>
      call('put', `/${id}/profile`, people.ownerA, 'a', body);
    const party = { name: 'Sam Fake', email: 'sam.fake@example.test', phone: '+14045550171' };
    const changed = await put(c.id, { responsibleParty: party });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(Profile.parse(changed.body).responsibleParty).toEqual(party);
    for (const body of [
      // A business keeps it.
      { responsibleParty: null },
      // All three, each well formed.
      { responsibleParty: { name: 'Only A Name' } },
      { responsibleParty: { ...party, email: 'not-an-email' } },
      { responsibleParty: { ...party, phone: '12' } },
      { responsibleParty: { ...party, name: '' } },
      // Clients Review 2: a US address's ZIP is 5 digits or ZIP+4, on the API too.
      { address: { postalCode: 'abc' } },
      { address: { postalCode: '3030' } },
    ]) {
      const bad = await put(c.id, body);
      expect([bad.status, codeOf(bad)], JSON.stringify(body)).toEqual([400, 'VALIDATION_FAILED']);
    }
    // ZIP+4 and a leading zero are kept as typed.
    const zip = await put(c.id, { address: { postalCode: '02134-0001' } });
    expect(Profile.parse(zip.body).address.postalCode).toBe('02134-0001');
    // Other profile changes leave it as it is.
    const other = await put(c.id, { entityType: 'LLC' });
    expect(Profile.parse(other.body).responsibleParty).toEqual(party);
    // It is a business's: an individual's stays empty or is cleared freely.
    const individual = await create({ displayName: 'Person (fake)', email: email('person') });
    expect(individual.profile.responsibleParty).toBeNull();
    expect((await put(individual.id, { responsibleParty: null })).status).toBe(200);
    // The audit names the field, never the person.
    const logs = await inFirmA((tx) =>
      tx.auditLog.findMany({
        where: { entityId: c.id, action: { in: ['client.created', 'client.profile_updated'] } },
        select: { metadata: true },
      }),
    );
    const text = JSON.stringify(logs);
    expect(text).toContain('responsibleParty');
    expect(text).not.toMatch(/rita|sam\.fake|555/i);
  });
});

describe('the answer after a change', () => {
  it('a new assignee takes the open tasks the previous Staff assignee held, audited as a count', async () => {
    const { id } = await create({
      displayName: `Tasks move ${run}`,
      assignedUserId: people.staffA.id,
    });
    const task = (status: 'OPEN' | 'DONE') => ({
      businessId: firms.a.id,
      clientId: id,
      title: 'Fake task',
      status,
      completedAt: status === 'DONE' ? new Date() : null,
      assignedUserId: people.staffA.id,
    });
    const made = await inFirmA(async (tx) => ({
      open: await tx.task.create({ data: task('OPEN') }),
      done: await tx.task.create({ data: task('DONE') }),
    }));
    const res = await call('patch', `/${id}`, people.ownerA, 'a', {
      assignedUserId: people.staffA2.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await inFirmA(async (tx) => ({
      open: await tx.task.findUniqueOrThrow({ where: { id: made.open.id } }),
      done: await tx.task.findUniqueOrThrow({ where: { id: made.done.id } }),
      audit: await tx.auditLog.findFirstOrThrow({
        where: { action: 'client.updated', entityId: id },
      }),
    }));
    expect([after.open.assignedUserId, after.done.assignedUserId]).toEqual([
      people.staffA2.id,
      people.staffA.id,
    ]);
    // Audit Log Review 2, R03: the field's old and new value.
    expect(after.audit.metadata).toEqual({
      fields: ['assignedUserId'],
      changes: { assignedUserId: { from: people.staffA.id, to: people.staffA2.id } },
      tasksMoved: 1,
    });
  });

  it('archiving an archived client changes nothing and is audited as the read it is', async () => {
    const { id } = await create({ displayName: `Archive twice ${run}` });
    for (let i = 0; i < 2; i++) {
      const res = await call('post', `/${id}/archive`, people.ownerA, 'a', {});
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const rows = await inFirmA((tx) => tx.auditLog.findMany({ where: { entityId: id } }));
    expect(rows.map((r) => r.action).sort()).toEqual([
      'client.archived',
      'client.created',
      'client.viewed',
    ]);
  });

  it('an unreadable stored date of birth: reads and saves answer 200, null and flagged', async () => {
    const a = await create({
      displayName: `Unreadable ${run}`,
      profile: { dateOfBirth: '1980-01-02' },
    });
    const b = await create({ displayName: `Donor ${run}`, profile: { dateOfBirth: '1981-03-04' } });
    // b's sealed date of birth copied onto a: it is bound to b's id, so it does not open for a.
    await inFirmA(async (tx) => {
      const { dobEnc } = await tx.clientProfile.findUniqueOrThrow({ where: { clientId: b.id } });
      await tx.clientProfile.update({ where: { clientId: a.id }, data: { dobEnc } });
    });
    const read = await call('get', `/${a.id}`, people.ownerA);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(Record_.parse(read.body).profile).toMatchObject({
      dateOfBirth: null,
      dateOfBirthUnavailable: true,
    });
    const res = await call('patch', `/${a.id}`, people.ownerA, 'a', {
      displayName: `Still saved ${run}`,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Record_.parse(res.body)).toMatchObject({
      displayName: `Still saved ${run}`,
      profile: { dateOfBirth: null, dateOfBirthUnavailable: true },
    });
  });
});

describe('audit', () => {
  it('logs every read and change with ids and field names; only an edit holds the old and new value', async () => {
    const c = await create({ displayName: `Audited Person ${run}`, email: email('audited') });
    await call('get', `/${c.id}`, people.ownerA);
    await call('patch', `/${c.id}`, people.ownerA, 'a', { displayName: `Audited Again ${run}` });
    await call('post', `/${c.id}/archive`, people.ownerA, 'a', {});
    await list('?status=all');

    const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    const rows = await runInScope(owner, { kind: 'business', businessId: firms.a.id }, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, OR: [{ entityId: c.id }, { action: 'clients.listed' }] },
      }),
    );
    await owner.$disconnect();
    const actions = rows.map((r) => r.action);
    for (const action of [
      'client.created',
      'client.viewed',
      'client.updated',
      'client.archived',
      'clients.listed',
    ]) {
      expect(actions).toContain(action);
    }
    // Reads, the list, creating and archiving never write the client's name or email; an edit
    // holds the changed field's old and new value (Audit Log Review 2, R03: lead decision 2).
    const text = JSON.stringify(
      rows.filter((r) => r.action !== 'client.updated').map((r) => r.metadata),
    );
    expect(text).not.toContain('Audited');
    expect(text).not.toContain('audited-');
    expect(rows.find((r) => r.action === 'client.updated')?.metadata).toEqual({
      fields: ['displayName'],
      changes: { displayName: { from: `Audited Person ${run}`, to: `Audited Again ${run}` } },
    });
    // Clients Review 2: archive and restore name the client (its Client ID) and what changed.
    const archivedRow = rows.find((r) => r.action === 'client.archived')?.metadata as {
      clientNumber: string;
      changes: { field: string; from: string | null; to: string | null }[];
    };
    expect(archivedRow.clientNumber).toMatch(/^CL-\d+$/);
    expect(archivedRow.changes).toEqual([
      { field: 'archivedAt', from: null, to: expect.stringMatching(/^\d{4}-/) },
    ]);
    await call('post', `/${c.id}/restore`, people.ownerA, 'a', {});
    const restored = await inFirmA((tx) =>
      tx.auditLog.findFirst({
        where: { businessId: firms.a.id, entityId: c.id, action: 'client.restored' },
      }),
    );
    expect(restored?.metadata).toEqual({
      clientNumber: archivedRow.clientNumber,
      changes: [{ field: 'archivedAt', from: archivedRow.changes[0]?.to, to: null }],
    });
  });
});

/**
 * Runs `change` in a firm transaction and keeps it open (with the client's row locked) until
 * the request is waiting on it, then commits. Before the fix the request read first and only
 * waited at its write, so the change it had not seen still let it through.
 */
async function whileChanging(
  change: (tx: TxClient) => Promise<unknown>,
  send: () => Promise<Response>,
): Promise<Response> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  let letGo!: () => void;
  const released = new Promise<void>((resolve) => (letGo = resolve));
  let held!: (pid: number) => void;
  const holding = new Promise<number>((resolve) => (held = resolve));
  const holder = runInScope(owner, { kind: 'business', businessId: firms.a.id }, async (tx) => {
    await change(tx);
    const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    held(row!.pid);
    await released;
  });
  try {
    const pid = await holding;
    const pending = send();
    for (let i = 0; ; i++) {
      const [row] = await owner.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE ${pid}::int = ANY (pg_blocking_pids(pid))`;
      if (row!.n > 0) break;
      if (i === 500) throw new Error('the request never waited on the change');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    letGo();
    await holder;
    return await pending;
  } finally {
    letGo();
    await owner.$disconnect();
  }
}

describe('changes at the same time', () => {
  it('an update that waited on an archive is 409 CLIENT_ARCHIVED and writes nothing', async () => {
    const { id } = await create({ displayName: `Race archive ${run}` });
    const res = await whileChanging(
      (tx) => tx.client.update({ where: { id }, data: { archivedAt: new Date() } }),
      () => call('patch', `/${id}`, people.ownerA, 'a', { displayName: 'Changed' }),
    );
    expect([res.status, codeOf(res)]).toEqual([409, 'CLIENT_ARCHIVED']);
    const after = Record_.parse((await call('get', `/${id}`, people.ownerA)).body);
    expect(after.displayName).toBe(`Race archive ${run}`);
  });

  it('a Staff update that waited on a reassignment away is 404 and writes nothing', async () => {
    const { id } = await create({
      displayName: `Race reassign ${run}`,
      assignedUserId: people.staffA.id,
    });
    const res = await whileChanging(
      (tx) => tx.client.update({ where: { id }, data: { assignedUserId: people.staffA2.id } }),
      () => call('patch', `/${id}`, people.staffA, 'a', { displayName: 'Changed' }),
    );
    expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
    const after = Record_.parse((await call('get', `/${id}`, people.ownerA)).body);
    expect(after.displayName).toBe(`Race reassign ${run}`);
  });

  it('an archive that waited on another archive is not archived twice (one audit row)', async () => {
    const { id } = await create({ displayName: `Race twice ${run}` });
    const res = await whileChanging(
      (tx) => tx.client.update({ where: { id }, data: { archivedAt: new Date() } }),
      () => call('post', `/${id}/archive`, people.ownerA, 'a', {}),
    );
    expect(res.status).toBe(200);
    const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    const rows = await runInScope(owner, { kind: 'business', businessId: firms.a.id }, (tx) =>
      tx.auditLog.findMany({ where: { entityId: id, action: { not: 'client.created' } } }),
    );
    await owner.$disconnect();
    // It found the client archived: nothing changed, audited as the read it was.
    expect(rows.map((r) => r.action)).toEqual(['client.viewed']);
  });

  it('an update does not wait for a row being added under the client (FOR KEY SHARE)', async () => {
    const { id } = await create({ displayName: `Race key share ${run}` });
    const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    let letGo!: () => void;
    const released = new Promise<void>((resolve) => (letGo = resolve));
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    // What adding a tax year, service or return for the client holds until it commits: the
    // foreign key check's FOR KEY SHARE on the client's row. FOR UPDATE would wait for it.
    const holder = runInScope(owner, { kind: 'business', businessId: firms.a.id }, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM clients WHERE id = ${id}::uuid FOR KEY SHARE`;
      held();
      await released;
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      await holding;
      const res = await Promise.race([
        call('patch', `/${id}`, people.ownerA, 'a', { displayName: 'Changed' }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('the update waited on FOR KEY SHARE')), 3_000);
        }),
      ]);
      expect([res.status, Record_.parse(res.body).displayName]).toEqual([200, 'Changed']);
    } finally {
      clearTimeout(timer);
      letGo();
      await holder;
      await owner.$disconnect();
    }
  });
});

describe('Edit validation on the server (Clients Review 2 §3, P4-4)', () => {
  const put = (id: string, body: object) => call('put', `/${id}/profile`, people.ownerA, 'a', body);
  const fieldsOf = (res: Response) =>
    (res.body as { error?: { details?: { path: string }[] } }).error?.details?.map((d) => d.path);
  const address = { line1: '12 Sample Road', city: 'Atlanta', state: 'GA', postalCode: '30301' };

  it('PATCH refuses clearing the email or the phone (400 naming the field); the record keeps them', async () => {
    const c = await create({
      displayName: 'Keeps Contact (fake)',
      email: email('keeps-contact'),
      phone: '+14045550141',
    });
    for (const [body, fields] of [
      [{ email: '' }, ['email']],
      [{ email: null }, ['email']],
      [{ phone: '' }, ['phone']],
      [{ phone: null, displayName: 'Renamed' }, ['phone']],
      [{ email: '  ', phone: null }, ['email', 'phone']],
    ] as const) {
      const res = await call('patch', `/${c.id}`, people.ownerA, 'a', body);
      expect([res.status, codeOf(res)], JSON.stringify(body)).toEqual([400, 'VALIDATION_FAILED']);
      expect(fieldsOf(res), JSON.stringify(body)).toEqual(fields);
    }
    const after = Record_.parse((await call('get', `/${c.id}`, people.ownerA)).body);
    expect(after).toMatchObject({
      displayName: 'Keeps Contact (fake)',
      email: email('keeps-contact'),
      phone: '+14045550141',
    });
    // A new value is a change, not a clearing.
    const changed = await call('patch', `/${c.id}`, people.ownerA, 'a', { phone: '+14045550142' });
    expect(Record_.parse(changed.body).phone).toBe('+14045550142');
  });

  it('PUT profile refuses clearing each address field; a part left out keeps what is stored', async () => {
    const c = await create({
      displayName: 'Keeps Address (fake)',
      email: email('keeps-address'),
      profile: { address },
    });
    for (const field of ['line1', 'city', 'state', 'postalCode'] as const) {
      for (const cleared of [null, '']) {
        const res = await put(c.id, { address: { ...address, [field]: cleared } });
        expect([res.status, codeOf(res)], `${field}=${cleared}`).toEqual([
          400,
          'VALIDATION_FAILED',
        ]);
        expect(fieldsOf(res)).toEqual([`address.${field}`]);
      }
    }
    const all = await put(c.id, {
      address: { line1: null, city: null, state: null, postalCode: null },
    });
    expect(fieldsOf(all)).toEqual([
      'address.line1',
      'address.city',
      'address.state',
      'address.postalCode',
    ]);
    // The second line is not required; the rest stays as stored.
    const line2 = await put(c.id, { address: { line2: 'Suite 4' } });
    expect(line2.status, JSON.stringify(line2.body)).toBe(200);
    expect(Profile.parse(line2.body).address).toMatchObject({ ...address, line2: 'Suite 4' });
    const cleared = await put(c.id, { address: { line2: null } });
    expect(Profile.parse(cleared.body).address).toMatchObject({ ...address, line2: null });
  });

  it("a Business's name and responsible party are changed, never cleared; an individual's business name may be", async () => {
    const party = { name: 'Rae Fake', email: 'rae.fake@example.test', phone: '+14045550143' };
    const biz = await create({
      displayName: `Clearing Biz ${run}`,
      accountType: 'BUSINESS',
      email: email('clearing-biz'),
      profile: { businessName: `Clearing Biz ${run} LLC`, address, responsibleParty: party },
    });
    const name = await put(biz.id, { businessName: null });
    expect([name.status, codeOf(name)]).toEqual([400, 'VALIDATION_FAILED']);
    expect(fieldsOf(name)).toEqual(['businessName']);
    const blank = await put(biz.id, { businessName: '' });
    expect(fieldsOf(blank)).toEqual(['businessName']);
    const partyGone = await put(biz.id, { responsibleParty: null });
    expect(fieldsOf(partyGone)).toEqual(['responsibleParty']);
    const renamed = await put(biz.id, { businessName: `Clearing Biz ${run} Inc` });
    expect(Profile.parse(renamed.body).businessName).toBe(`Clearing Biz ${run} Inc`);

    const person = await create({
      displayName: 'Person With Shop (fake)',
      email: email('person-shop'),
      profile: { businessName: 'Side Shop (fake)' },
    });
    const freed = await put(person.id, { businessName: null });
    expect(freed.status, JSON.stringify(freed.body)).toBe(200);
    expect(Profile.parse(freed.body).businessName).toBeNull();
  });

  it('an older record with no address or phone can still change its other fields', async () => {
    // Saved before these rules: no phone, no address.
    const old = await create({ displayName: 'Older Record (fake)', email: email('older') });
    expect(old.phone).toBeNull();
    expect(old.profile.address.line1).toBeNull();
    const renamed = await call('patch', `/${old.id}`, people.ownerA, 'a', {
      displayName: 'Older Record Renamed (fake)',
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const profile = await put(old.id, {
      referralSource: 'A friend (fake)',
      preferredName: 'Ollie',
    });
    expect(profile.status, JSON.stringify(profile.body)).toBe(200);
    expect(Profile.parse(profile.body)).toMatchObject({
      referralSource: 'A friend (fake)',
      address: { line1: null, city: null, state: null, postalCode: null },
    });
    // Filling the address in part keeps the missing parts missing (no clearing).
    const part = await put(old.id, { address: { line1: '3 Late Lane' } });
    expect(part.status, JSON.stringify(part.body)).toBe(200);
    expect(Profile.parse(part.body).address).toMatchObject({ line1: '3 Late Lane', city: null });
  });
});

describe('Create Anyway in the audit (Clients Review 2 §5 duplicate safeguards, P4-5)', () => {
  const auditOf = (id: string, action: string) =>
    inFirmA((tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, entityId: id, action },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { metadata: true },
      }),
    );

  it('a client created past the phone warning names the matched clients, by id only', async () => {
    const phone = '+13125550171';
    const first = await create({ displayName: `Audit Phone One ${run}`, phone });
    const second = await create({
      displayName: `Audit Phone Two ${run}`,
      phone: '(312) 555-0171',
      email: email('audit-phone-two'),
      allowDuplicatePhone: true,
    });
    const [row] = await auditOf(second.id, 'client.created');
    expect(row?.metadata).toMatchObject({
      createdAnyway: { matchedClientIds: [first.id], reasons: ['PHONE'] },
    });
    // Ids only: no name, email or phone of either client.
    const text = JSON.stringify(row);
    for (const value of [phone, '3125550171', 'Audit Phone', email('audit-phone-two')]) {
      expect(text).not.toContain(value);
    }
    // Confirming with nothing to match writes no override.
    const lone = await create({
      displayName: `Audit Lone ${run}`,
      phone: '+13125550172',
      allowDuplicatePhone: true,
    });
    const [plain] = await auditOf(lone.id, 'client.created');
    expect(plain?.metadata).not.toHaveProperty('createdAnyway');
  });

  it('a business saved past the name warning, on Add and on Edit, names the matches by id', async () => {
    const first = await create({
      accountType: 'BUSINESS',
      displayName: `Lantern Works LLC ${run}`,
    });
    const second = await create({
      accountType: 'BUSINESS',
      displayName: `lantern works, inc. ${run}`,
      allowDuplicatePhone: true,
    });
    const [created] = await auditOf(second.id, 'client.created');
    expect(created?.metadata).toMatchObject({
      createdAnyway: { matchedClientIds: [first.id], reasons: ['NAME'] },
    });

    const third = await create({ accountType: 'BUSINESS', displayName: `Dockside Co ${run}` });
    const renamed = await call('patch', `/${third.id}`, people.ownerA, 'a', {
      displayName: `Lantern-Works ${run}`,
      allowDuplicatePhone: true,
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const [updated] = await auditOf(third.id, 'client.updated');
    expect(updated?.metadata).toMatchObject({
      fields: ['displayName'],
      savedAnyway: { matchedClientIds: [first.id, second.id], reasons: ['NAME'] },
    });
    // Audit Log Review 2, R03: the client's own rename is its old and new name; the matches are
    // named by id only, never by their names.
    expect(updated?.metadata).toMatchObject({
      changes: { displayName: { from: `Dockside Co ${run}`, to: `Lantern-Works ${run}` } },
    });
    const text = JSON.stringify(updated);
    for (const name of [`Lantern Works LLC ${run}`, `lantern works, inc. ${run}`]) {
      expect(text).not.toContain(name);
    }
    expect(JSON.stringify(updated?.metadata)).not.toMatch(/"savedAnyway":\{[^}]*Lantern/);
  });

  it('an Edit to a phone another client has, saved anyway, names that client; another firm never counts', async () => {
    const phone = '+13125550173';
    await create({ displayName: `Firm B Same Phone ${run}`, phone }, people.ownerB, 'b');
    const first = await create({ displayName: `Edit Phone One ${run}`, phone });
    const other = await create({ displayName: `Edit Phone Two ${run}`, phone: '+13125550174' });
    const saved = await call('patch', `/${other.id}`, people.ownerA, 'a', {
      phone,
      allowDuplicatePhone: true,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const [row] = await auditOf(other.id, 'client.updated');
    expect(row?.metadata).toMatchObject({
      fields: ['phone'],
      savedAnyway: { matchedClientIds: [first.id], reasons: ['PHONE'] },
    });
    // A change that matches nothing has no override, even when confirmed.
    const plain = await call('patch', `/${other.id}`, people.ownerA, 'a', {
      displayName: `Edit Phone Two Renamed ${run}`,
      allowDuplicatePhone: true,
    });
    expect(plain.status).toBe(200);
    const rows = await auditOf(other.id, 'client.updated');
    expect(rows.at(-1)?.metadata).not.toHaveProperty('savedAnyway');
  });
});

describe('the ZIP and the state, refused on the server (Clients Review 3 R03; P4-6 warned only)', () => {
  const put = (id: string, body: object) => call('put', `/${id}/profile`, people.ownerA, 'a', body);
  const refusedOn = (res: Response, path: string, message: string) => {
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    const { error } = res.body as {
      error: { code: string; details: { path: string; message: string }[] };
    };
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.details).toEqual([{ path, message }]);
  };

  it('Add refuses a ZIP of another state and 00000, saving nothing; a matching ZIP keeps its leading zeros and ZIP+4', async () => {
    const atlanta = (postalCode: string, state = 'GA', city = 'Atlanta') => ({
      displayName: `Zip Check ${postalCode} (fake)`,
      email: email(`zip-${postalCode}`),
      profile: { address: { line1: '1 Fake St', city, state, postalCode } },
    });
    refusedOn(
      await call('post', '', people.ownerA, 'a', atlanta('10001')),
      'profile.address.postalCode',
      'ZIP code 10001 is usually in NY, not GA. Check the state and ZIP code.',
    );
    refusedOn(
      await call('post', '', people.ownerA, 'a', atlanta('00000')),
      'profile.address.postalCode',
      "We can't verify ZIP code 00000: no US ZIP code starts with 000. Check the ZIP code.",
    );
    // Nothing was saved for either.
    const none = await list(`?search=${encodeURIComponent('Zip Check 10001')}`);
    expect(none.items).toHaveLength(0);

    const plus4 = await create(atlanta('30301-1234'));
    expect(plus4.profile.address).toMatchObject({ state: 'GA', postalCode: '30301-1234' });
    expect(plus4.profile.warnings).toBeUndefined();
    const zeros = await create({
      ...atlanta('00501', 'NY', 'Holtsville'),
      email: email('zip-00501'),
    });
    expect(zeros.profile.address.postalCode).toBe('00501');
  });

  it('Edit checks the ZIP against the stored state, refuses without saving, and takes the fix', async () => {
    const client = await create({
      displayName: 'Zip Edit (fake)',
      email: email('zip-edit'),
      profile: {
        address: { line1: '1 Fake St', city: 'Atlanta', state: 'GA', postalCode: '30301' },
      },
    });
    // The ZIP alone, against the stored GA: refused, and the stored ZIP stays.
    refusedOn(
      await put(client.id, { address: { postalCode: '10001' } }),
      'address.postalCode',
      'ZIP code 10001 is usually in NY, not GA. Check the state and ZIP code.',
    );
    refusedOn(
      await put(client.id, { address: { postalCode: '00000' } }),
      'address.postalCode',
      "We can't verify ZIP code 00000: no US ZIP code starts with 000. Check the ZIP code.",
    );
    const kept = Record_.parse((await call('get', `/${client.id}`, people.ownerA)).body);
    expect(kept.profile.address).toMatchObject({ state: 'GA', postalCode: '30301' });
    // The city, state and ZIP changed together: saved.
    const moved = await put(client.id, {
      address: { city: 'Austin', state: 'TX', postalCode: '73301' },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(Profile.parse(moved.body).address).toMatchObject({ state: 'TX', postalCode: '73301' });
    // A change that leaves the address alone is not checked again.
    const other = await put(client.id, { referralSource: 'A friend (fake)' });
    expect(other.status).toBe(200);
    // Another firm's member never reaches it.
    expect(
      (
        await call('put', `/${client.id}/profile`, people.ownerB, 'b', {
          address: { postalCode: '10001' },
        })
      ).status,
    ).toBe(404);
  });

  // R03 (city, the lead's answer of Dec 26): the bundled ZIP code list (GeoNames, CC BY 4.0).
  it('refuses a ZIP that is not in the ZIP code list, though its prefix is a real one', async () => {
    refusedOn(
      await call('post', '', people.ownerA, 'a', {
        displayName: 'Zip Unlisted (fake)',
        email: email('zip-unlisted'),
        profile: {
          address: { line1: '1 Fake St', city: 'Atlanta', state: 'GA', postalCode: '30399' },
        },
      }),
      'profile.address.postalCode',
      "We can't find ZIP code 30399 in the US ZIP code list. Check the ZIP code.",
    );
  });

  it("Add asks to confirm a city other than the ZIP's listed place and saves it once confirmed", async () => {
    const decatur = (extra: object = {}) => ({
      displayName: 'Zip City Add (fake)',
      email: email('zip-city-add'),
      profile: {
        address: {
          line1: '1 Fake St',
          city: 'Decatur',
          state: 'GA',
          postalCode: '30301',
          ...extra,
        },
      },
    });
    refusedOn(
      await call('post', '', people.ownerA, 'a', decatur()),
      'profile.address.city',
      'ZIP code 30301 is listed for Atlanta, GA, not Decatur. Use Atlanta, or confirm Decatur is right for this address.',
    );
    expect((await list(`?search=${encodeURIComponent('Zip City Add')}`)).items).toHaveLength(0);
    // Confirmed: saved as typed; the confirmation itself is not stored.
    const kept = await create(decatur({ confirmCity: true }));
    expect(kept.profile.address).toMatchObject({
      city: 'Decatur',
      state: 'GA',
      postalCode: '30301',
    });
    expect(kept.profile.address).not.toHaveProperty('confirmCity');
    // Spelling aside, a listed city is no question.
    const spelled = await create({
      displayName: 'Zip City Spelling (fake)',
      email: email('zip-city-spelling'),
      profile: {
        address: { line1: '1 Fake St', city: 'st. louis', state: 'MO', postalCode: '63101' },
      },
    });
    expect(spelled.profile.address.city).toBe('st. louis');
  });

  it('Edit asks again when the city or ZIP changes, not on a change that leaves the address alone', async () => {
    const client = await create({
      displayName: 'Zip City Edit (fake)',
      email: email('zip-city-edit'),
      profile: {
        address: { line1: '1 Fake St', city: 'Atlanta', state: 'GA', postalCode: '30301' },
      },
    });
    // The city alone, against the stored ZIP: refused, nothing saved.
    refusedOn(
      await put(client.id, { address: { city: 'Decatur' } }),
      'address.city',
      'ZIP code 30301 is listed for Atlanta, GA, not Decatur. Use Atlanta, or confirm Decatur is right for this address.',
    );
    const before = Record_.parse((await call('get', `/${client.id}`, people.ownerA)).body);
    expect(before.profile.address.city).toBe('Atlanta');
    // Confirmed: saved.
    const kept = await put(client.id, { address: { city: 'Decatur', confirmCity: true } });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(Profile.parse(kept.body).address.city).toBe('Decatur');
    // A change that leaves the address alone is not held up by the kept city.
    expect((await put(client.id, { referralSource: 'A neighbor (fake)' })).status).toBe(200);
    // Another part of the address changes: the city is asked about again.
    refusedOn(
      await put(client.id, { address: { line2: 'Suite 2' } }),
      'address.city',
      'ZIP code 30301 is listed for Atlanta, GA, not Decatur. Use Atlanta, or confirm Decatur is right for this address.',
    );
    // The ZIP of Decatur: no question.
    const moved = await put(client.id, { address: { postalCode: '30030' } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    // A ZIP problem is named on the ZIP, whatever the city.
    refusedOn(
      await put(client.id, { address: { postalCode: '30399', confirmCity: true } }),
      'address.postalCode',
      "We can't find ZIP code 30399 in the US ZIP code list. Check the ZIP code.",
    );
  });

  it('takes confirmCity only as true, on the firm routes only', async () => {
    const client = await create({
      displayName: 'Zip City Flag (fake)',
      email: email('zip-city-flag'),
      profile: {
        address: { line1: '1 Fake St', city: 'Atlanta', state: 'GA', postalCode: '30301' },
      },
    });
    const res = await put(client.id, { address: { city: 'Decatur', confirmCity: false } });
    expect(res.status).toBe(400);
    expect((res.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
  });
});
