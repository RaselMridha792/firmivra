// End-to-end: a member verifies the mobile number on their login (R60's column requests 9 and 13),
// GET /api/v1/business/me/phone, POST .../code and POST .../verify, and sets or removes it on My
// Profile with PUT (Overview guide 20) (contract in
// packages/types/src/notifications/staff-phone.ts). Codes live in R1's staff_phone_codes as an
// HMAC; locally every code is 000000. A firm sees only its own codes. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { NotificationPreferences, StaffMyProfile, StaffPhoneState } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { STAFF_PHONE_LIMITS } from '../../src/staff-phone/staff-phone.service.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
// Fake 555 numbers (CLAUDE.md rule 9).
const person = (key: string, phone: string | null) => ({
  id: randomUUID(),
  email: `r60-phone-${key}-${run}@r60.test`,
  phone,
});
const people = {
  ownerA: person('owner-a', '+14045550101'),
  staffA: person('staff-a', null),
  both: person('both', '+14045550102'),
  ownerB: person('owner-b', '+14045550103'),
  clientA: person('client-a', '+14045550104'),
};
type Person = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', { id: string }>;

let app: INestApplication;
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
/** The app's role, under row-level security, as the API runs. */
const appDb = createPrismaClient(fx.appUrl, TEST_CLIENT_OPTIONS);
const gap = STAFF_PHONE_LIMITS.resendGapMs;

async function call(
  who: Person,
  firm: 'a' | 'b',
  path: '' | '/code' | '/verify',
  body?: object,
  pool: 'STAFF' | 'CLIENT' = 'STAFF',
) {
  const { token } = await app.get(TokenService).signLocal(who.id, pool);
  const req = request(app.getHttpServer());
  const url = `/api/v1/business/me/phone${path}`;
  const r = path ? req.post(url).send(body ?? {}) : req.get(url);
  return r.set('x-business-id', firms[firm].id).set('authorization', `Bearer ${token}`);
}
const state = async (who: Person, firm: 'a' | 'b') => {
  const res = await call(who, firm, '');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return StaffPhoneState.parse(res.body);
};
const setPhone = (who: Person, phone: string) =>
  runInScope(db, { kind: 'platform' }, (tx) =>
    tx.user.update({ where: { id: who.id }, data: { phone } }),
  );
/** The member's codes as the firm's scope sees them (the app's role, under row-level security). */
const codesOf = (who: Person, firm: 'a' | 'b') =>
  runInScope(appDb, { kind: 'business', businessId: firms[firm].id }, (tx) =>
    tx.staffPhoneCode.findMany({ where: { userId: who.id }, orderBy: { createdAt: 'asc' } }),
  );
async function preferences(who: Person, firm: 'a' | 'b') {
  const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
  const res = await request(app.getHttpServer())
    .get('/api/v1/business/me/notification-preferences')
    .set('x-business-id', firms[firm].id)
    .set('authorization', `Bearer ${token}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return NotificationPreferences.parse(res.body);
}

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    await tx.user.createMany({
      data: Object.entries(people).map(([key, p]) => ({
        id: p.id,
        email: p.email,
        phone: p.phone,
        cognitoSub: p.id,
        pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
        name: `Fake R60 ${key}`,
      })),
    });
    for (const key of ['a', 'b'] as const) {
      const slug = `r60-phone-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status: 'ACTIVE' },
        select: { id: true },
      });
    }
  });
  for (const [k, userId, role] of [
    ['a', people.ownerA.id, 'OWNER'],
    ['a', people.staffA.id, 'STAFF'],
    ['a', people.both.id, 'STAFF'],
    ['b', people.both.id, 'STAFF'],
    ['b', people.ownerB.id, 'OWNER'],
  ] as const) {
    await runInScope(db, { kind: 'business', businessId: firms[k].id }, (tx) =>
      tx.membership.create({ data: { businessId: firms[k].id, userId, role, status: 'ACTIVE' } }),
    );
  }
  await runInScope(db, { kind: 'business', businessId: firms.a.id }, async (tx) => {
    const client = await tx.client.create({
      data: { businessId: firms.a.id, displayName: 'Fake R60 phone client' },
    });
    await tx.clientAccount.create({
      data: {
        businessId: firms.a.id,
        userId: people.clientA.id,
        email: people.clientA.email,
        clientId: client.id,
        status: 'ACTIVE',
      },
    });
  });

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
});

afterEach(() => {
  STAFF_PHONE_LIMITS.resendGapMs = gap;
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
  await appDb.$disconnect();
});

describe('the member’s own mobile number', () => {
  it('shows the number on the login, not verified, and no SMS offered yet', async () => {
    expect(await state(people.ownerA, 'a')).toEqual({
      phone: '+14045550101',
      verifiedAt: null,
      codeSent: false,
      resendAt: null,
      // R2 NEW2: the Owner changes their own number; an employee does not.
      canChange: true,
    });
    expect((await state(people.staffA, 'a')).canChange).toBe(false);
    expect((await preferences(people.ownerA, 'a')).channels).toEqual(['EMAIL']);
  });

  it('refuses a code without a number on the staff record (409 NO_PHONE)', async () => {
    expect((await state(people.staffA, 'a')).phone).toBeNull();
    const res = await call(people.staffA, 'a', '/code');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'NO_PHONE' });
  });

  it('texts one code a minute, keeps only its hash, and a right code verifies the number', async () => {
    const sent = await call(people.ownerA, 'a', '/code');
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(StaffPhoneState.parse(sent.body)).toMatchObject({ codeSent: true, verifiedAt: null });
    expect(StaffPhoneState.parse(sent.body).resendAt).not.toBeNull();

    const again = await call(people.ownerA, 'a', '/code');
    expect(again.status).toBe(429);
    expect(again.body.error).toMatchObject({ code: 'CODE_WAIT' });
    expect(Number(again.headers['retry-after'])).toBeGreaterThan(0);

    const [row] = await codesOf(people.ownerA, 'a');
    expect(row).toMatchObject({ target: '+14045550101', attempts: 0, consumedAt: null });
    expect(row?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.codeHash).not.toContain('000000');

    const wrong = await call(people.ownerA, 'a', '/verify', { code: '111111' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatchObject({ code: 'CODE_INVALID' });
    const bad = await call(people.ownerA, 'a', '/verify', { code: '12ab' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: 'VALIDATION_FAILED' });

    const right = await call(people.ownerA, 'a', '/verify', { code: '000000' });
    expect(right.status, JSON.stringify(right.body)).toBe(200);
    const after = StaffPhoneState.parse(right.body);
    expect(after.verifiedAt).not.toBeNull();
    expect(after).toMatchObject({ codeSent: false, resendAt: null });
    const [used] = await codesOf(people.ownerA, 'a');
    expect(used).toMatchObject({ attempts: 2 });
    expect(used?.consumedAt).not.toBeNull();

    // Now the member is offered texts.
    expect((await preferences(people.ownerA, 'a')).channels).toEqual(['EMAIL', 'SMS']);
    // Ids only in the audit log: never the number or the code.
    const audit = await runInScope(db, { kind: 'business', businessId: firms.a.id }, (tx) =>
      tx.auditLog.findMany({
        where: { actorUserId: people.ownerA.id, action: { startsWith: 'staff_phone.' } },
        select: { action: true, metadata: true },
      }),
    );
    expect(audit.map((a) => a.action).sort()).toEqual([
      'staff_phone.code_sent',
      'staff_phone.verified',
    ]);
    expect(JSON.stringify(audit)).not.toMatch(/4045550101|000000/);
  });

  it('a new number clears the verification and the SMS offer', async () => {
    await setPhone(people.ownerA, '+14045550109');
    expect(await state(people.ownerA, 'a')).toMatchObject({
      phone: '+14045550109',
      verifiedAt: null,
      codeSent: false,
    });
    expect((await preferences(people.ownerA, 'a')).channels).toEqual(['EMAIL']);
  });

  it('five tries per code, then even the right code is refused', async () => {
    expect((await call(people.both, 'a', '/code')).status).toBe(200);
    for (let i = 0; i < 5; i++) {
      expect((await call(people.both, 'a', '/verify', { code: '222222' })).status).toBe(400);
    }
    const late = await call(people.both, 'a', '/verify', { code: '000000' });
    expect(late.status).toBe(400);
    expect(late.body.error).toMatchObject({ code: 'CODE_INVALID' });
    expect((await state(people.both, 'a')).codeSent).toBe(false);
  });

  it('a code sent in one firm is not seen or usable in another (row-level security)', async () => {
    expect(await codesOf(people.both, 'b')).toEqual([]);
    const res = await call(people.both, 'b', '/verify', { code: '000000' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'CODE_INVALID' });
    expect((await state(people.both, 'b')).codeSent).toBe(false);
  });

  it('refuses a right code after the number changed (409 PHONE_CHANGED)', async () => {
    expect((await call(people.ownerB, 'b', '/code')).status).toBe(200);
    await setPhone(people.ownerB, '+14045550108');
    const res = await call(people.ownerB, 'b', '/verify', { code: '000000' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'PHONE_CHANGED' });
    expect((await state(people.ownerB, 'b')).verifiedAt).toBeNull();
  });

  it('a new code replaces the last one, which can no longer verify', async () => {
    STAFF_PHONE_LIMITS.resendGapMs = 0;
    expect((await call(people.ownerB, 'b', '/code')).status).toBe(200);
    expect((await call(people.ownerB, 'b', '/code')).status).toBe(200);
    const codes = await codesOf(people.ownerB, 'b');
    expect(codes).toHaveLength(3);
    const res = await call(people.ownerB, 'b', '/verify', { code: '000000' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await codesOf(people.ownerB, 'b');
    expect(after.filter((c) => c.consumedAt !== null).map((c) => c.id)).toEqual([codes[2]?.id]);
  });

  it('is for the firm’s members only: a client login gets 403', async () => {
    const res = await call(people.clientA, 'a', '', undefined, 'CLIENT');
    expect(res.status).toBe(403);
  });
});

// Overview guide 20 (R60): the member sets or removes their own number on My Profile.
describe('PUT /business/me/phone', () => {
  const put = async (who: Person, firm: 'a' | 'b', body: object) => {
    const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
    return request(app.getHttpServer())
      .put('/api/v1/business/me/phone')
      .send(body)
      .set('x-business-id', firms[firm].id)
      .set('authorization', `Bearer ${token}`);
  };
  const audits = (firm: 'a' | 'b', userId: string) =>
    runInScope(db, { kind: 'business', businessId: firms[firm].id }, (tx) =>
      tx.auditLog.findMany({
        where: {
          businessId: firms[firm].id,
          entityId: userId,
          action: { startsWith: 'staff_phone.' },
        },
        orderBy: { createdAt: 'asc' },
      }),
    );

  it('refuses an employee (403): the firm’s Owner sets their number (Dashboard Review 2, R2 NEW2)', async () => {
    const res = await put(people.staffA, 'a', { phone: '(404) 555-0121' });
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
    expect((await state(people.staffA, 'a')).phone).toBeNull();
    expect(await audits('a', people.staffA.id)).toEqual([]);
  });

  it('sets the Owner’s own number as typed, unverified, and audits it without the number', async () => {
    STAFF_PHONE_LIMITS.resendGapMs = 0;
    await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.user.update({ where: { id: people.ownerB.id }, data: { phone: null } }),
    );
    const res = await put(people.ownerB, 'b', { phone: '(404) 555-0121' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(StaffPhoneState.parse(res.body)).toMatchObject({
      phone: '+14045550121',
      verifiedAt: null,
      codeSent: false,
      canChange: true,
    });
    const [row] = (await audits('b', people.ownerB.id)).filter(
      (a) => a.action === 'staff_phone.changed',
    );
    expect(row?.metadata).toEqual({ hadNumber: false, wasVerified: false });
    expect(JSON.stringify(row)).not.toContain('5550121');
    // Send Code now works for the new number.
    expect((await call(people.ownerB, 'b', '/code')).status).toBe(200);
  });

  it('a new number undoes a verification; the same number keeps it', async () => {
    await put(people.ownerB, 'b', { phone: '+14045550131' });
    await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.user.update({ where: { id: people.ownerB.id }, data: { phoneVerifiedAt: new Date() } }),
    );
    const same = StaffPhoneState.parse(
      (await put(people.ownerB, 'b', { phone: '+14045550131' })).body,
    );
    expect(same.verifiedAt).not.toBeNull();
    const changed = StaffPhoneState.parse(
      (await put(people.ownerB, 'b', { phone: '+14045550132' })).body,
    );
    expect(changed).toMatchObject({ phone: '+14045550132', verifiedAt: null });
  });

  it('removes the number with null, then Send Code says there is none', async () => {
    const res = await put(people.ownerB, 'b', { phone: null });
    expect(StaffPhoneState.parse(res.body).phone).toBeNull();
    expect((await audits('b', people.ownerB.id)).map((a) => a.action)).toContain(
      'staff_phone.removed',
    );
    const code = await call(people.ownerB, 'b', '/code');
    expect([code.status, code.body.error?.code]).toEqual([409, 'NO_PHONE']);
  });

  it('refuses a number without a country code, and anything but the number', async () => {
    expect((await put(people.ownerB, 'b', { phone: '12345' })).status).toBe(400);
    const extra = await put(people.ownerB, 'b', {
      phone: '+14045550133',
      userId: people.ownerA.id,
    });
    expect(extra.status).toBe(400);
    expect((await state(people.ownerA, 'a')).phone).not.toBe('+14045550133');
  });

  it('is for the firm’s members only: a client login gets 403', async () => {
    const { token } = await app.get(TokenService).signLocal(people.clientA.id, 'CLIENT');
    const res = await request(app.getHttpServer())
      .put('/api/v1/business/me/phone')
      .send({ phone: '+14045550134' })
      .set('x-business-id', firms.a.id)
      .set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

describe("Dashboard Review 2 (R2 NEW2): the firm's own number for a member", () => {
  it("texts the member at the firm's number in that firm only, and a code verifies it there", async () => {
    STAFF_PHONE_LIMITS.resendGapMs = 0;
    // The Owner of firm A set a number for the member (Edit Staff writes memberships.phone).
    await runInScope(db, { kind: 'business', businessId: firms.a.id }, (tx) =>
      tx.membership.updateMany({
        where: { businessId: firms.a.id, userId: people.both.id },
        data: { phone: '+14045550141' },
      }),
    );
    expect(await state(people.both, 'a')).toMatchObject({
      phone: '+14045550141',
      verifiedAt: null,
      canChange: false,
    });
    // Firm B still texts the person's own number: firm A never wrote it.
    expect((await state(people.both, 'b')).phone).toBe('+14045550102');
    expect((await call(people.both, 'a', '/code')).status).toBe(200);
    const verified = await call(people.both, 'a', '/verify', { code: '000000' });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(StaffPhoneState.parse(verified.body).verifiedAt).not.toBeNull();
    expect((await preferences(people.both, 'a')).channels).toContain('SMS');
    // The verification is firm A's number's, not the login's: firm B offers no texts.
    const [member, login] = await Promise.all([
      runInScope(db, { kind: 'business', businessId: firms.a.id }, (tx) =>
        tx.membership.findFirstOrThrow({
          where: { businessId: firms.a.id, userId: people.both.id },
          select: { phoneVerifiedAt: true },
        }),
      ),
      runInScope(db, { kind: 'platform' }, (tx) =>
        tx.user.findUniqueOrThrow({
          where: { id: people.both.id },
          select: { phone: true, phoneVerifiedAt: true },
        }),
      ),
    ]);
    expect(member.phoneVerifiedAt).not.toBeNull();
    expect(login).toEqual({ phone: '+14045550102', phoneVerifiedAt: null });
    expect((await preferences(people.both, 'b')).channels).toEqual(['EMAIL']);
  });
});

describe('Dashboard Review 2 (R2 NEW2): My Profile', () => {
  const profile = async (who: Person, method: 'get' | 'patch', body?: object) => {
    const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
    const req = request(app.getHttpServer())[method]('/api/v1/business/me/profile');
    return (body ? req.send(body) : req)
      .set('x-business-id', firms.a.id)
      .set('authorization', `Bearer ${token}`);
  };

  it('shows each member their own details; only the Owner may edit them', async () => {
    const mine = await profile(people.staffA, 'get');
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body).toMatchObject({
      firstName: 'Fake',
      lastName: 'R60 staffA',
      email: people.staffA.email,
      canEdit: false,
    });
    const refused = await profile(people.staffA, 'patch', {
      firstName: 'Fake',
      lastName: 'Renamed',
    });
    expect([refused.status, refused.body.error?.code]).toEqual([403, 'FORBIDDEN']);
    expect((await profile(people.ownerA, 'get')).body.canEdit).toBe(true);
  });

  it('Staff Review 3 R03: shows their own employment and workload, never pay, and only their own', async () => {
    const memberOf = (firm: 'a' | 'b', userId: string) =>
      runInScope(db, { kind: 'business', businessId: firms[firm].id }, (tx) =>
        tx.membership.findFirstOrThrow({
          where: { businessId: firms[firm].id, userId },
          select: { id: true },
        }),
      );
    const [staff, owner] = await Promise.all([
      memberOf('a', people.staffA.id),
      memberOf('a', people.ownerA.id),
    ]);
    const department = await runInScope(
      db,
      { kind: 'business', businessId: firms.a.id },
      async (tx) => {
        const d = await tx.department.create({
          data: { businessId: firms.a.id, name: `Fake R03 Tax ${randomUUID().slice(0, 6)}` },
          select: { id: true, name: true },
        });
        await tx.memberDepartment.create({
          data: { businessId: firms.a.id, membershipId: staff.id, departmentId: d.id },
        });
        await tx.staffProfile.upsert({
          where: {
            businessId_membershipId: { businessId: firms.a.id, membershipId: staff.id },
          },
          create: {
            businessId: firms.a.id,
            membershipId: staff.id,
            employmentType: 'W2',
            workStartDate: new Date('2026-03-02'),
            office: 'Fake Office',
            workSchedule: 'Mon-Thu',
            supervisorId: owner.id,
            maxWorkload: 40,
            acceptsNewClients: false,
          },
          update: {
            employmentType: 'W2',
            workStartDate: new Date('2026-03-02'),
            office: 'Fake Office',
            workSchedule: 'Mon-Thu',
            supervisorId: owner.id,
            maxWorkload: 40,
            acceptsNewClients: false,
          },
        });
        return d;
      },
    );
    const mine = await profile(people.staffA, 'get');
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    const parsed = StaffMyProfile.parse(mine.body);
    expect(parsed.id).toBe(staff.id);
    expect(parsed.employment).toMatchObject({
      departments: [department.name],
      employmentType: 'W2',
      workStartDate: '2026-03-02',
      office: 'Fake Office',
      workSchedule: 'Mon-Thu',
      primaryTeam: null,
      backupTeam: null,
      maxWorkload: 40,
      acceptsNewClients: false,
    });
    expect(parsed.employment.supervisor).toEqual(expect.any(String));
    // Nothing about pay or files, and no id but their own record's.
    expect(JSON.stringify(mine.body)).not.toMatch(
      /payType|rateCents|payroll|compensation|document|notes/i,
    );
    // The Owner reads their own, not the staff member's.
    const theirs = StaffMyProfile.parse((await profile(people.ownerA, 'get')).body);
    expect(theirs.id).toBe(owner.id);
    expect(theirs.employment.departments).toEqual([]);
    expect(theirs.employment.maxWorkload).toBeNull();
  });

  it("saves the Owner's name and job title, audited by field name, and refuses anything else", async () => {
    const saved = await profile(people.ownerA, 'patch', {
      firstName: 'Fake',
      lastName: 'Owner Renamed',
      jobTitle: 'Managing Partner (fake)',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({
      firstName: 'Fake',
      lastName: 'Owner Renamed',
      jobTitle: 'Managing Partner (fake)',
      canEdit: true,
    });
    const [login, member, audit] = await Promise.all([
      runInScope(db, { kind: 'platform' }, (tx) =>
        tx.user.findUniqueOrThrow({ where: { id: people.ownerA.id }, select: { name: true } }),
      ),
      runInScope(db, { kind: 'business', businessId: firms.a.id }, (tx) =>
        tx.membership.findFirstOrThrow({
          where: { businessId: firms.a.id, userId: people.ownerA.id },
          select: { jobTitle: true },
        }),
      ),
      runInScope(db, { kind: 'business', businessId: firms.a.id }, (tx) =>
        tx.auditLog.findMany({
          where: { businessId: firms.a.id, entityId: people.ownerA.id, action: 'profile.updated' },
          select: { metadata: true },
        }),
      ),
    ]);
    expect(login.name).toBe('Fake Owner Renamed');
    expect(member.jobTitle).toBe('Managing Partner (fake)');
    expect(audit.map((a) => a.metadata)).toEqual([{ fields: ['lastName', 'jobTitle'] }]);
    // A blank name, the email or the role are not changed here.
    for (const body of [
      { firstName: '', lastName: 'Owner' },
      { firstName: 'Fake', lastName: 'Owner', email: 'other@r60.test' },
      { firstName: 'Fake', lastName: 'Owner', role: 'STAFF' },
    ]) {
      expect((await profile(people.ownerA, 'patch', body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});
