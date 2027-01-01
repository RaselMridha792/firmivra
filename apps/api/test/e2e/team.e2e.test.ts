// End-to-end: T03 team (docs/api/team.yaml). Owner and Admin list; Owners change roles of
// active members; Admins manage Staff only; nobody changes themselves; resend goes through R2's
// InvitesService. One firm never sees or changes another's team.
import { randomUUID } from 'node:crypto';
import { ForbiddenException, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { TeamMember as MemberShape } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { InvitesService } from '../../src/auth/invites.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

// The contract drops unknown keys; the tests refuse them, so a leaked field fails.
const TeamMember = z.strictObject({
  ...MemberShape.shape,
  user: z.strictObject(MemberShape.shape.user.shape),
});
type TeamMember = z.infer<typeof TeamMember>;
const ListTeam = z.strictObject({ items: z.array(TeamMember) });

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t03-${key}-${run}@t03.test` });
const people = {
  ownerA: person('owner-a'),
  ownerA2: person('owner-a2'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  staffA2: person('staff-a2'),
  formerA: person('former-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
  staffB: person('staff-b'),
  ownerPending: person('owner-pending'),
  ownerR1: person('owner-r1'),
  ownerR2: person('owner-r2'),
  ownerC: person('owner-c'),
  invitedOwnerC: person('invited-owner-c'),
  staffC: person('staff-c'),
  ownerP2: person('owner-p2'),
  staffP2: person('staff-p2'),
};
const invitedStaff = { email: `t03-invited-staff-${run}@t03.test`, name: 'Ivy Invited' };
const invitedAdmin = { email: `t03-invited-admin-${run}@t03.test`, name: 'Ada Invited' };
const firms = {} as Record<
  'a' | 'b' | 'pending' | 'race' | 'c' | 'pending2',
  { id: string; slug: string }
>;
const ids: Record<string, string> = {};

let app: INestApplication;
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

type Method = 'get' | 'patch' | 'post';
async function call(
  method: Method,
  path: string,
  who: { email: string } | undefined,
  businessId: string,
  body?: object,
): Promise<Response> {
  const token = who ? await tokenFor(who.email) : undefined;
  let req = request(app.getHttpServer())[method](`/api/v1${path}`).set('x-business-id', businessId);
  if (token) req = req.set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const team = (
  method: Method,
  path: string,
  who: { email: string },
  firm = firms.a,
  body?: object,
) => call(method, `/business/team${path}`, who, firm.id, body);

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;

async function list(who = people.ownerA, firm = firms.a): Promise<TeamMember[]> {
  const res = await team('get', '', who, firm);
  expect(res.status).toBe(200);
  return ListTeam.parse(res.body).items;
}

async function asOwner<T>(businessId: string, fn: Parameters<typeof runInScope<T>>[2]) {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, { kind: 'business', businessId }, fn);
  } finally {
    await owner.$disconnect();
  }
}

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      const pool = key === 'clientA' ? 'CLIENT' : 'STAFF';
      const name = `Fake ${key}`;
      await tx.user.create({ data: { id: p.id, cognitoSub: p.id, pool, email: p.email, name } });
    }
    for (const [key, status] of [
      ['a', 'ACTIVE'],
      ['b', 'ACTIVE'],
      ['pending', 'PENDING_SETUP'],
      ['race', 'ACTIVE'],
      ['c', 'ACTIVE'],
      ['pending2', 'PENDING_SETUP'],
    ] as const) {
      const slug = `t03-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status },
        select: { id: true, slug: true },
      });
    }
  });
  const members = [
    [firms.a.id, people.ownerA.id, 'OWNER', 'ACTIVE'],
    [firms.a.id, people.ownerA2.id, 'OWNER', 'ACTIVE'],
    [firms.a.id, people.adminA.id, 'ADMIN', 'ACTIVE'],
    [firms.a.id, people.staffA.id, 'STAFF', 'ACTIVE'],
    [firms.a.id, people.staffA2.id, 'STAFF', 'ACTIVE'],
    [firms.a.id, people.formerA.id, 'STAFF', 'DEACTIVATED'],
    [firms.b.id, people.ownerB.id, 'OWNER', 'ACTIVE'],
    [firms.b.id, people.staffB.id, 'STAFF', 'ACTIVE'],
    [firms.pending.id, people.ownerPending.id, 'OWNER', 'ACTIVE'],
    [firms.race.id, people.ownerR1.id, 'OWNER', 'ACTIVE'],
    [firms.race.id, people.ownerR2.id, 'OWNER', 'ACTIVE'],
    [firms.c.id, people.ownerC.id, 'OWNER', 'ACTIVE'],
    // An owner the platform invited (only the platform resends an owner's link).
    [firms.c.id, people.invitedOwnerC.id, 'OWNER', 'INVITED'],
    [firms.c.id, people.staffC.id, 'STAFF', 'ACTIVE'],
    [firms.pending2.id, people.ownerP2.id, 'OWNER', 'ACTIVE'],
    [firms.pending2.id, people.staffP2.id, 'STAFF', 'ACTIVE'],
  ] as const;
  for (const [businessId, userId, role, status] of members) {
    const row = await runInScope(owner, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status }, select: { id: true } }),
    );
    ids[userId] = row.id;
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
  // Listening, so supertest shares one server; requests sent together never close it.
  await nest.listen(0, '127.0.0.1');
  app = nest;

  // Two invited members, through R2's invite route.
  for (const [who, role] of [
    [invitedStaff, 'STAFF'],
    [invitedAdmin, 'ADMIN'],
  ] as const) {
    const res = await call('post', '/auth/invites', people.ownerA, firms.a.id, { ...who, role });
    expect(res.status).toBe(201);
    ids[who.email] = (res.body as { membershipId: string }).membershipId;
  }
});

afterAll(async () => {
  await app.close();
});

describe('GET /business/team', () => {
  it('Owner and Admin list everyone in order; staff and clients 403; other firms 404', async () => {
    const items = await list();
    expect(items.map((m) => m.role)).toEqual([
      'OWNER',
      'OWNER',
      'ADMIN',
      'ADMIN',
      'STAFF',
      'STAFF',
      'STAFF',
      'STAFF',
    ]);
    expect(items.filter((m) => m.isYou).map((m) => m.user.email)).toEqual([people.ownerA.email]);
    const ivy = items.find((m) => m.id === ids[invitedStaff.email]);
    expect(ivy).toMatchObject({ status: 'INVITED', user: { email: invitedStaff.email } });
    expect(ivy?.invite?.expiresAt).toBeTruthy();
    expect(items.find((m) => m.user.email === people.staffA.email)?.invite).toBeNull();
    expect((await list(people.adminA)).length).toBe(8);

    for (const who of [people.staffA, people.clientA]) {
      const res = await team('get', '', who);
      expect([res.status, codeOf(res)]).toEqual([403, 'FORBIDDEN']);
    }
    const outsider = await team('get', '', people.ownerB);
    expect([outsider.status, codeOf(outsider)]).toEqual([404, 'NOT_FOUND']);
    expect((await list(people.ownerB, firms.b)).map((m) => m.user.email).sort()).toEqual(
      [people.ownerB.email, people.staffB.email].sort(),
    );
  });

  it('SM08: says what each person carries: active clients, their maximum, and new clients or not', async () => {
    const businessId = firms.a.id;
    await asOwner(businessId, async (tx) => {
      await tx.staffProfile.create({
        data: {
          businessId,
          membershipId: ids[people.staffA.id] as string,
          maxWorkload: 2,
          // Staff Review 3 R06: the maximum counts while the Workload Limit switch is on.
          workloadLimitEnabled: true,
          acceptsNewClients: false,
        },
      });
      // Active: any status but Inactive, not archived.
      for (const [n, extra] of [
        [1, {}],
        [2, { status: 'ON_HOLD' }],
        [3, { status: 'INACTIVE' }],
        [4, { archivedAt: new Date() }],
      ] as const)
        await tx.client.create({
          data: {
            businessId,
            displayName: `Fake SM08 client ${n}`,
            assignedUserId: people.staffA.id,
            ...extra,
          },
        });
    });
    const items = await list();
    const of = (email: string) => items.find((m) => m.user.email === email)?.workload;
    expect(of(people.staffA.email)).toEqual({
      activeClients: 2,
      maxActiveClients: 2,
      acceptsNewClients: false,
    });
    expect(of(people.staffA2.email)).toEqual({
      activeClients: 0,
      maxActiveClients: null,
      acceptsNewClients: true,
    });
  });

  it('works while the firm is Pending Setup (the wizard’s Team step)', async () => {
    const items = await list(people.ownerPending, firms.pending);
    expect(items.map((m) => m.user.email)).toEqual([people.ownerPending.email]);
  });
});

describe('PATCH /business/team/{id}', () => {
  it('Owners change the role of active members, never their own or an invited one', async () => {
    const staff = ids[people.staffA.id] as string;
    const promoted = await team('patch', `/${staff}`, people.ownerA, firms.a, { role: 'ADMIN' });
    expect([promoted.status, TeamMember.parse(promoted.body).role]).toEqual([200, 'ADMIN']);
    await team('patch', `/${staff}`, people.ownerA, firms.a, { role: 'STAFF' });

    const self = await team('patch', `/${ids[people.ownerA.id]}`, people.ownerA, firms.a, {
      role: 'ADMIN',
    });
    expect([self.status, codeOf(self)]).toEqual([409, 'CANNOT_CHANGE_SELF']);
    const invited = await team('patch', `/${ids[invitedStaff.email]}`, people.ownerA, firms.a, {
      role: 'ADMIN',
    });
    expect([invited.status, codeOf(invited)]).toEqual([409, 'NOT_ACTIVE']);

    // Two owners: one may demote the other, and back.
    const other = ids[people.ownerA2.id] as string;
    expect(
      (await team('patch', `/${other}`, people.ownerA, firms.a, { role: 'STAFF' })).status,
    ).toBe(200);
    expect(
      (await team('patch', `/${other}`, people.ownerA, firms.a, { role: 'OWNER' })).status,
    ).toBe(200);

    const audits = await asOwner(firms.a.id, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'membership.role_changed' },
      }),
    );
    expect(audits.map((a) => a.metadata)).toContainEqual({ from: 'STAFF', to: 'ADMIN' });
    expect(JSON.stringify(audits)).not.toContain(people.staffA.email);
  });

  it('refuses Admins (403, even with a bad body), bad input (400), unknown or other firm ids (404)', async () => {
    const staff = ids[people.staffA.id] as string;
    for (const body of [{ role: 'ADMIN' }, { role: 'VIEWER' }]) {
      const res = await team('patch', `/${staff}`, people.adminA, firms.a, body);
      expect([res.status, codeOf(res)]).toEqual([403, 'FORBIDDEN']);
    }
    for (const body of [{ role: 'VIEWER' }, {}, { role: 'STAFF', businessId: firms.b.id }]) {
      const res = await team('patch', `/${staff}`, people.ownerA, firms.a, body);
      expect([res.status, codeOf(res)]).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(
      (await team('patch', '/not-a-uuid', people.ownerA, firms.a, { role: 'STAFF' })).status,
    ).toBe(400);
    for (const id of [randomUUID(), ids[people.staffB.id]]) {
      const res = await team('patch', `/${id}`, people.ownerA, firms.a, { role: 'ADMIN' });
      expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
    }
  });
});

describe('POST /business/team/{id}/deactivate', () => {
  it('Admins deactivate Staff only; nobody deactivates themselves; repeating is harmless', async () => {
    const owner2 = ids[people.ownerA2.id] as string;
    const byAdmin = await team('post', `/${owner2}/deactivate`, people.adminA);
    expect([byAdmin.status, codeOf(byAdmin)]).toEqual([403, 'FORBIDDEN']);
    const self = await team('post', `/${ids[people.ownerA.id]}/deactivate`, people.ownerA);
    expect([self.status, codeOf(self)]).toEqual([409, 'CANNOT_CHANGE_SELF']);

    const staff2 = ids[people.staffA2.id] as string;
    const done = await team('post', `/${staff2}/deactivate`, people.adminA);
    expect([done.status, TeamMember.parse(done.body).status]).toEqual([200, 'DEACTIVATED']);
    expect((await team('post', `/${staff2}/deactivate`, people.adminA)).status).toBe(200);
    // Their access to this firm ends at once.
    const after = await call('get', '/business', people.staffA2, firms.a.id);
    expect(after.status).toBe(404);

    const audits = await asOwner(firms.a.id, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'membership.deactivated', entityId: staff2 },
      }),
    );
    expect(audits).toHaveLength(1);
  });

  it('deactivating an invited member cancels the invite; other firms get 404', async () => {
    const admin = ids[invitedAdmin.email] as string;
    const res = await team('post', `/${admin}/deactivate`, people.ownerA);
    expect(TeamMember.parse(res.body)).toMatchObject({ status: 'DEACTIVATED', invite: null });
    const open = await asOwner(firms.a.id, (tx) =>
      tx.invite.count({ where: { membershipId: admin, acceptedAt: null, revokedAt: null } }),
    );
    expect(open).toBe(0);
    const outsider = await team(
      'post',
      `/${ids[people.staffA.id]}/deactivate`,
      people.ownerB,
      firms.b,
    );
    expect([outsider.status, codeOf(outsider)]).toEqual([404, 'NOT_FOUND']);
  });
});

describe('POST /business/team/{id}/resend-invite', () => {
  it('sends a new link to an invited member; 409 for anyone else; Admins only for Staff', async () => {
    const ivy = ids[invitedStaff.email] as string;
    const before = (await list()).find((m) => m.id === ivy)?.invite?.sentAt;
    const res = await team('post', `/${ivy}/resend-invite`, people.adminA);
    expect(res.status).toBe(200);
    const after = TeamMember.parse(res.body).invite?.sentAt;
    expect(after && before && after > before).toBe(true);

    for (const id of [ids[people.staffA.id], ids[people.formerA.id]]) {
      const again = await team('post', `/${id}/resend-invite`, people.ownerA);
      expect([again.status, codeOf(again)]).toEqual([409, 'NOT_INVITED']);
    }
    const owner2 = ids[people.ownerA2.id] as string;
    const byAdmin = await team('post', `/${owner2}/resend-invite`, people.adminA);
    expect([byAdmin.status, codeOf(byAdmin)]).toEqual([403, 'FORBIDDEN']);
    expect((await team('post', `/${randomUUID()}/resend-invite`, people.ownerA)).status).toBe(404);
  });
});

describe('two owners at the same moment', () => {
  it('demoting each other: one wins, the firm always keeps an active owner', async () => {
    const [r1, r2] = await Promise.all([
      team('patch', `/${ids[people.ownerR2.id]}`, people.ownerR1, firms.race, { role: 'ADMIN' }),
      team('patch', `/${ids[people.ownerR1.id]}`, people.ownerR2, firms.race, { role: 'ADMIN' }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const owners = await asOwner(firms.race.id, (tx) =>
      tx.membership.count({
        where: { businessId: firms.race.id, role: 'OWNER', status: 'ACTIVE' },
      }),
    );
    expect(owners).toBe(1);
  });
});

describe('more rules and races', () => {
  it('two deactivates at once: both answer, one change, one audit row', async () => {
    const staff = ids[people.staffC.id] as string;
    const both = await Promise.all([
      team('post', `/${staff}/deactivate`, people.ownerC, firms.c),
      team('post', `/${staff}/deactivate`, people.ownerC, firms.c),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const audits = await asOwner(firms.c.id, (tx) =>
      tx.auditLog.count({
        where: { businessId: firms.c.id, action: 'membership.deactivated', entityId: staff },
      }),
    );
    expect(audits).toBe(1);
  });

  it("an owner's invite is the platform's to resend; other firms' ids are 404", async () => {
    const owner = ids[people.invitedOwnerC.id] as string;
    const res = await team('post', `/${owner}/resend-invite`, people.ownerC, firms.c);
    expect([res.status, codeOf(res)]).toEqual([403, 'FORBIDDEN']);
    const outsider = await team('post', `/${owner}/resend-invite`, people.ownerA, firms.a);
    expect([outsider.status, codeOf(outsider)]).toEqual([404, 'NOT_FOUND']);
  });

  it('changes work while Pending Setup; a suspended firm answers BUSINESS_INACTIVE', async () => {
    const staff = ids[people.staffP2.id] as string;
    const promoted = await team('patch', `/${staff}`, people.ownerP2, firms.pending2, {
      role: 'ADMIN',
    });
    expect([promoted.status, (promoted.body as TeamMember).role]).toEqual([200, 'ADMIN']);
    const done = await team('post', `/${staff}/deactivate`, people.ownerP2, firms.pending2);
    expect((done.body as TeamMember).status).toBe('DEACTIVATED');
    const suspended = await call('get', '/business/team', fx.users.ownerSuspended, fx.suspended.id);
    expect([suspended.status, codeOf(suspended)]).toEqual([403, 'BUSINESS_INACTIVE']);
  });
});

describe('who the firm sees, and resend against deactivate', () => {
  it('shows the typed name and email until the person joins, never their own user row', async () => {
    // staffB already has a login (and a profile name) through firm B; firm A invites the same
    // address under a name of its own.
    const typed = { email: people.staffB.email, name: 'Sam Typed' };
    const invited = await call('post', '/auth/invites', people.ownerA, firms.a.id, {
      ...typed,
      role: 'STAFF',
    });
    expect(invited.status).toBe(201);
    const memberId = (invited.body as { membershipId: string }).membershipId;
    const shown = (await list()).find((m) => m.id === memberId);
    expect(shown?.user).toEqual({ id: people.staffB.id, name: 'Sam Typed', email: typed.email });
    expect(JSON.stringify(await list())).not.toContain('Fake staffB');

    // Deactivated before joining: still the typed name, never the user row.
    const early = { email: `t03-early-${run}@t03.test`, name: 'Eli Early' };
    const earlyInvite = await call('post', '/auth/invites', people.ownerA, firms.a.id, {
      ...early,
      role: 'STAFF',
    });
    expect(earlyInvite.status).toBe(201);
    const earlyId = (earlyInvite.body as { membershipId: string }).membershipId;
    expect((await team('post', `/${earlyId}/deactivate`, people.ownerA)).status).toBe(200);
    const gone = (await list()).find((m) => m.id === earlyId);
    expect([gone?.status, gone?.user.name, gone?.user.email]).toEqual([
      'DEACTIVATED',
      'Eli Early',
      early.email,
    ]);

    // Once the person has joined (the database stamps joined_at), the firm sees their user row.
    await asOwner(firms.a.id, (tx) =>
      tx.membership.update({ where: { id: memberId }, data: { status: 'ACTIVE' } }),
    );
    const joined = (await list()).find((m) => m.id === memberId);
    expect([joined?.status, joined?.user.name]).toEqual(['ACTIVE', 'Fake staffB']);
  });

  it('a resend racing a deactivate never leaves an open invite on a deactivated member', async () => {
    for (let round = 0; round < 6; round++) {
      const who = { email: `t03-race-${round}-${run}@t03.test`, name: `Rae Race ${round}` };
      const invited = await call('post', '/auth/invites', people.ownerA, firms.a.id, {
        ...who,
        role: 'STAFF',
      });
      expect(invited.status).toBe(201);
      const memberId = (invited.body as { membershipId: string }).membershipId;
      const [resend, deactivate] = await Promise.all([
        team('post', `/${memberId}/resend-invite`, people.ownerA),
        team('post', `/${memberId}/deactivate`, people.ownerA),
      ]);
      expect(deactivate.status).toBe(200);
      // Before the deactivation, a new link; after it, nothing to resend.
      expect(
        resend.status === 200 || (resend.status === 409 && codeOf(resend) === 'NOT_INVITED'),
      ).toBe(true);
      const state = await asOwner(firms.a.id, async (tx) => ({
        status: (await tx.membership.findUniqueOrThrow({ where: { id: memberId } })).status,
        open: await tx.invite.count({
          where: { membershipId: memberId, acceptedAt: null, revokedAt: null },
        }),
      }));
      expect(state).toEqual({ status: 'DEACTIVATED', open: 0 });
    }
  });

  it('a deactivate waits for a link being made to that person, then revokes it', async () => {
    const who = { email: `t03-lock-${run}@t03.test`, name: 'Lou Lock' };
    const invited = await call('post', '/auth/invites', people.ownerA, firms.a.id, {
      ...who,
      role: 'STAFF',
    });
    expect(invited.status).toBe(201);
    const memberId = (invited.body as { membershipId: string }).membershipId;
    const { userId } = await asOwner(firms.a.id, (tx) =>
      tx.membership.findUniqueOrThrow({ where: { id: memberId }, select: { userId: true } }),
    );
    // A resend in progress: it holds InvitesService's lock for this person and makes a new link.
    const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    let letGo!: () => void;
    const released = new Promise<void>((resolve) => (letGo = resolve));
    let held!: (pid: number) => void;
    const holding = new Promise<number>((resolve) => (held = resolve));
    const resend = runInScope(owner, { kind: 'business', businessId: firms.a.id }, async (tx) => {
      const key = `staff-invite:${firms.a.id}:${userId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      held(row!.pid);
      await released;
      await tx.invite.updateMany({
        where: { membershipId: memberId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.invite.create({
        data: {
          businessId: firms.a.id,
          membershipId: memberId,
          tokenHash: `${randomUUID()}${randomUUID()}`.replaceAll('-', ''),
          name: who.name,
          email: who.email,
          expiresAt: new Date(Date.now() + 7 * 24 * 3_600_000),
        },
      });
    });
    try {
      const pid = await holding;
      const deactivate = team('post', `/${memberId}/deactivate`, people.ownerA);
      for (let i = 0; ; i++) {
        const [row] = await owner.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE ${pid}::int = ANY (pg_blocking_pids(pid))`;
        if (row!.n > 0) break;
        if (i === 300) throw new Error('the deactivate never waited for the invite lock');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      letGo();
      await resend;
      expect((await deactivate).status).toBe(200);
    } finally {
      letGo();
      await owner.$disconnect();
    }
    const open = await asOwner(firms.a.id, (tx) =>
      tx.invite.count({ where: { membershipId: memberId, acceptedAt: null, revokedAt: null } }),
    );
    expect(open).toBe(0);
  });

  it("the inviter's role is read again where the link is made: a stale Admin role sends nothing", async () => {
    const who = { email: `t03-stale-${run}@t03.test`, name: 'Sid Stale' };
    const invited = await call('post', '/auth/invites', people.ownerA, firms.a.id, {
      ...who,
      role: 'STAFF',
    });
    expect(invited.status).toBe(201);
    const memberId = (invited.body as { membershipId: string }).membershipId;
    // staffA acting with the Admin role a request read before a demotion.
    await expect(
      app.get(InvitesService).resendInvite({
        businessId: firms.a.id,
        membershipId: memberId,
        invitedBy: { userId: people.staffA.id, role: 'ADMIN' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('writes the role change and the deactivation audit rows with the change, once', async () => {
    const fresh = person('audit-staff');
    const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    try {
      await runInScope(owner, { kind: 'platform' }, (tx) =>
        tx.user.create({
          data: {
            id: fresh.id,
            cognitoSub: fresh.id,
            pool: 'STAFF',
            email: fresh.email,
            name: 'Fake audit staff',
          },
        }),
      );
    } finally {
      await owner.$disconnect();
    }
    const staff = (
      await asOwner(firms.a.id, (tx) =>
        tx.membership.create({
          data: { businessId: firms.a.id, userId: fresh.id, role: 'STAFF', status: 'ACTIVE' },
          select: { id: true },
        }),
      )
    ).id;
    expect(
      (await team('patch', `/${staff}`, people.ownerA, firms.a, { role: 'ADMIN' })).status,
    ).toBe(200);
    expect(
      (await team('patch', `/${staff}`, people.ownerA, firms.a, { role: 'ADMIN' })).status,
    ).toBe(200);
    const rows = await asOwner(firms.a.id, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'membership.role_changed', entityId: staff },
        select: { actorUserId: true, metadata: true },
      }),
    );
    // The repeat changed nothing and wrote nothing.
    expect(rows).toEqual([
      { actorUserId: people.ownerA.id, metadata: { from: 'STAFF', to: 'ADMIN' } },
    ]);
  });
});
