// End-to-end: the portal's My Profile phone change (R10's route) moves the PRIMARY login's own
// number too (users.phone, which texts and the SMS switch read): the new number is unverified and
// every SMS choice is cleared in the same transaction (R6, the #160 pre-review follow-up).
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AppModule } from '../../src/app.module.js';
import { MyProfileService } from '../../src/clients/my-profile.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({
  id: randomUUID(),
  email: `r6p-${key}-${run}@example.test`,
  name: `Fake R6p ${key}`,
});
const people = {
  primary: person('primary'),
  spouse: person('spouse'),
  other: person('other'),
  proved: person('proved'),
};
type Who = (typeof people)[keyof typeof people];
const ids = { firmA: '', slugA: `r6p-a-${run}`, clientA: '', clientProved: '' };
const OLD = '+17705550170';
const NEW = '+17705550171';
/** A valid E.164 number texts may not go to (SmsPhone: Canadian area code). */
const NON_US = '+14165550172';
type LoginPhoneMove = { businessId: string; clientId: string; userId: string };
const moves = () =>
  app.get(MyProfileService) as unknown as {
    moveLoginPhone: (m: LoginPhoneMove) => Promise<void>;
  };

let app: INestApplication;
const owner = () => createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
async function scoped<T>(
  scope: Parameters<typeof runInScope>[1],
  work: (tx: TxClient) => Promise<T>,
) {
  const db = owner();
  try {
    return await runInScope(db, scope, work);
  } finally {
    await db.$disconnect();
  }
}
const inFirm = <T>(businessId: string, work: (tx: TxClient) => Promise<T>) =>
  scoped({ kind: 'business', businessId }, work);

/** One dev token per person (the dev token route is rate limited). */
const tokens = new Map<string, string>();
async function tokenFor(who: Who) {
  const cached = tokens.get(who.email);
  if (cached) return cached;
  const { token } = (
    await request(app.getHttpServer())
      .post('/api/v1/dev/token')
      .send({ email: who.email })
      .expect(200)
  ).body as { token: string };
  tokens.set(who.email, token);
  return token;
}

async function patchProfile(who: Who, body: object) {
  const token = await tokenFor(who);
  return request(app.getHttpServer())
    .patch(`/api/v1/portal/${ids.slugA}/me/profile`)
    .set('authorization', `Bearer ${token}`)
    .send(body);
}

const smsChoices = (businessId: string, who: Who) =>
  inFirm(businessId, (tx) =>
    tx.notificationPreference.findMany({
      where: { businessId, userId: who.id },
      select: { category: true, sms: true },
    }),
  );
const optIn = (businessId: string, who: Who) =>
  inFirm(businessId, (tx) =>
    tx.notificationPreference.upsert({
      where: {
        businessId_userId_category: { businessId, userId: who.id, category: 'DOCUMENTS' },
      },
      create: { businessId, userId: who.id, category: 'DOCUMENTS', sms: true },
      update: { sms: true },
    }),
  );
const user = (who: Who) =>
  scoped({ kind: 'platform' }, (tx) => tx.user.findUniqueOrThrow({ where: { id: who.id } }));
const profileAudits = () =>
  inFirm(ids.firmA, (tx) =>
    tx.auditLog.findMany({
      where: { businessId: ids.firmA, entityId: ids.clientA, action: 'portal.profile_updated' },
      orderBy: { createdAt: 'asc' },
    }),
  );
/**
 * Client Portal Review 3 R15: the phone code sign-up sent to `target` and the login used (a new
 * code is unused; the database lets only consumed_at change after that).
 */
async function proveNumber(
  tx: TxClient,
  businessId: string,
  clientAccountId: string,
  target: string,
) {
  const code = await tx.verificationCode.create({
    data: {
      businessId,
      clientAccountId,
      channel: 'PHONE',
      target,
      codeHash: '0'.repeat(64),
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  await tx.verificationCode.update({ where: { id: code.id }, data: { consumedAt: new Date() } });
}
async function getProfile(who: Who) {
  const token = await tokenFor(who);
  return request(app.getHttpServer())
    .get(`/api/v1/portal/${ids.slugA}/me/profile`)
    .set('authorization', `Bearer ${token}`);
}
const account = (who: Who) =>
  inFirm(ids.firmA, (tx) =>
    tx.clientAccount.findFirstOrThrow({ where: { businessId: ids.firmA, userId: who.id } }),
  );

beforeAll(async () => {
  await scoped({ kind: 'platform' }, async (tx) => {
    for (const p of Object.values(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'CLIENT',
          email: p.email,
          name: p.name,
          phone: OLD,
        },
      });
    }
    ids.firmA = (
      await tx.business.create({ data: { slug: ids.slugA, name: 'Fake R6p A', status: 'ACTIVE' } })
    ).id;
  });
  const login = (
    tx: TxClient,
    businessId: string,
    who: Who,
    clientId: string,
    role: 'PRIMARY' | 'SPOUSE',
  ) =>
    tx.clientAccount.create({
      data: {
        businessId,
        userId: who.id,
        clientId,
        email: who.email,
        portalRole: role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        phoneVerifiedAt: new Date(),
      },
    });
  await inFirm(ids.firmA, async (tx) => {
    const c = await tx.client.create({
      data: { businessId: ids.firmA, displayName: 'Jamie Sample (fake)', phone: OLD },
    });
    ids.clientA = c.id;
    const primary = await login(tx, ids.firmA, people.primary, c.id, 'PRIMARY');
    await proveNumber(tx, ids.firmA, primary.id, OLD);
    await login(tx, ids.firmA, people.spouse, c.id, 'SPOUSE');
    const c2 = await tx.client.create({
      data: { businessId: ids.firmA, displayName: 'Other (fake)' },
    });
    await login(tx, ids.firmA, people.other, c2.id, 'PRIMARY');
    const c3 = await tx.client.create({
      data: { businessId: ids.firmA, displayName: 'Proved (fake)', phone: OLD },
    });
    ids.clientProved = c3.id;
    const proved = await login(tx, ids.firmA, people.proved, c3.id, 'PRIMARY');
    await proveNumber(tx, ids.firmA, proved.id, OLD);
  });
  for (const who of Object.values(people)) await optIn(ids.firmA, who);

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
  await nest.init();
  app = nest;
});

afterAll(async () => {
  await app?.close();
});

describe("My Profile phone: the PRIMARY login's own number follows", () => {
  it('the same number again changes nothing', async () => {
    const res = await patchProfile(people.primary, { phone: OLD });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Client Portal Review 3 R15: the portal shows both channels as verified.
    expect(res.body).toMatchObject({ emailVerified: true, phoneVerified: true });
    // A spouse's texts go to their own number, so the client's phone is not "verified" for them.
    const spouseToken = await tokenFor(people.spouse);
    const spouse = await request(app.getHttpServer())
      .get(`/api/v1/portal/${ids.slugA}/me/profile`)
      .set('authorization', `Bearer ${spouseToken}`);
    expect(spouse.body).toMatchObject({ phone: OLD, emailVerified: true, phoneVerified: false });
    expect(await smsChoices(ids.firmA, people.primary)).toEqual([
      { category: 'DOCUMENTS', sms: true },
    ]);
    expect((await account(people.primary)).phoneVerifiedAt).not.toBeNull();
  });

  it('a new number: saved on the login unverified, SMS choices cleared', async () => {
    const res = await patchProfile(people.primary, { phone: '(770) 555-0171' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ phone: NEW, phoneVerified: false, emailVerified: true });
    expect((await user(people.primary)).phone).toBe(NEW);
    expect((await account(people.primary)).phoneVerifiedAt).toBeNull();
    expect(await smsChoices(ids.firmA, people.primary)).toEqual([
      { category: 'DOCUMENTS', sms: false },
    ]);
    // Audited with the field names only, never the number.
    const audits = await profileAudits();
    expect(audits.at(-1)?.metadata).toEqual({ fields: ['phone'] });
    expect(JSON.stringify(audits)).not.toContain('5550171');
    // Nobody else's: the spouse of the same client and another client keep theirs.
    for (const who of [people.spouse, people.other]) {
      expect(await smsChoices(ids.firmA, who)).toEqual([{ category: 'DOCUMENTS', sms: true }]);
      expect((await user(who)).phone).toBe(OLD);
    }
  });

  it('a removed number clears them again', async () => {
    await optIn(ids.firmA, people.primary);
    const res = await patchProfile(people.primary, { phone: null });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await user(people.primary)).phone).toBeNull();
    expect(await smsChoices(ids.firmA, people.primary)).toEqual([
      { category: 'DOCUMENTS', sms: false },
    ]);
  });

  it('a number texts may not go to stays on the client record; the login gets none', async () => {
    expect((await patchProfile(people.primary, { phone: NEW })).status).toBe(200);
    expect((await user(people.primary)).phone).toBe(NEW);
    await optIn(ids.firmA, people.primary);
    const res = await patchProfile(people.primary, { phone: NON_US });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ phone: NON_US, phoneVerified: false });
    expect((await user(people.primary)).phone).toBeNull();
    expect(await smsChoices(ids.firmA, people.primary)).toEqual([
      { category: 'DOCUMENTS', sms: false },
    ]);
  });

  it("a failed login step still answers 200 and keeps the firm's change and its audit row", async () => {
    expect((await patchProfile(people.primary, { phone: NEW })).status).toBe(200);
    await optIn(ids.firmA, people.primary);
    const before = (await profileAudits()).length;
    const spy = vi
      .spyOn(moves(), 'moveLoginPhone')
      .mockRejectedValueOnce(new Error('database unavailable'));
    try {
      const res = await patchProfile(people.primary, { phone: OLD });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }
    const audits = await profileAudits();
    expect(audits).toHaveLength(before + 1);
    expect(audits.at(-1)?.metadata).toEqual({ fields: ['phone'] });
    // The login keeps its old number, but no SMS choice is left on.
    expect((await user(people.primary)).phone).toBe(NEW);
    expect(await smsChoices(ids.firmA, people.primary)).toEqual([
      { category: 'DOCUMENTS', sms: false },
    ]);
  });

  it('a late move sets the login to the number the record ends at, not the one it saved', async () => {
    await inFirm(ids.firmA, (tx) =>
      tx.client.update({ where: { id: ids.clientA }, data: { phone: NEW } }),
    );
    await scoped({ kind: 'user', userId: people.primary.id }, (tx) =>
      tx.user.update({ where: { id: people.primary.id }, data: { phone: '+17705550199' } }),
    );
    const move = { businessId: ids.firmA, clientId: ids.clientA, userId: people.primary.id };
    await moves().moveLoginPhone(move);
    expect((await user(people.primary)).phone).toBe(NEW);
    await inFirm(ids.firmA, (tx) =>
      tx.client.update({ where: { id: ids.clientA }, data: { phone: NON_US } }),
    );
    await moves().moveLoginPhone(move);
    expect((await user(people.primary)).phone).toBeNull();
  });

  it('concurrent saves of different numbers leave the login on the final number', async () => {
    const recordPhone = async () =>
      (
        await inFirm(ids.firmA, (tx) =>
          tx.client.findUniqueOrThrow({ where: { id: ids.clientA }, select: { phone: true } }),
        )
      ).phone;
    for (let round = 0; round < 5; round++) {
      // Ten different US numbers, one of them not one texts may go to.
      const numbers = Array.from({ length: 10 }, (_, i) =>
        i === 9 ? NON_US : `+1770555${String(300 + round * 10 + i).padStart(4, '0')}`,
      );
      const results = await Promise.all(
        numbers.map((phone) => patchProfile(people.primary, { phone })),
      );
      expect(results.map((r) => r.status)).toEqual(numbers.map(() => 200));
      const final = await recordPhone();
      expect(numbers).toContain(final);
      expect((await user(people.primary)).phone, `round ${round}`).toBe(
        final === NON_US ? null : final,
      );
    }
  });

  it('a SPOUSE cannot change the phone, so nothing of theirs moves', async () => {
    const res = await patchProfile(people.spouse, { phone: NEW });
    expect(res.status).toBe(403);
    expect((await user(people.spouse)).phone).toBe(OLD);
    expect(await smsChoices(ids.firmA, people.spouse)).toEqual([
      { category: 'DOCUMENTS', sms: true },
    ]);
  });
});

describe('Client Portal Review 3 R15: Verified only for the number the code proved', () => {
  it('the number the sign-up code went to shows as verified', async () => {
    const res = await getProfile(people.proved);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ phone: OLD, phoneVerified: true });
  });

  it('a number the firm changed is not verified, though the login once proved one', async () => {
    await inFirm(ids.firmA, (tx) =>
      tx.client.update({
        where: { businessId_id: { businessId: ids.firmA, id: ids.clientProved } },
        data: { phone: NEW },
      }),
    );
    const res = await getProfile(people.proved);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ phone: NEW, phoneVerified: false });
    // The proof itself stays: back on the proved number, it shows as verified again.
    expect((await account(people.proved)).phoneVerifiedAt).not.toBeNull();
    await inFirm(ids.firmA, (tx) =>
      tx.client.update({
        where: { businessId_id: { businessId: ids.firmA, id: ids.clientProved } },
        data: { phone: OLD },
      }),
    );
    expect((await getProfile(people.proved)).body).toMatchObject({ phoneVerified: true });
  });

  it('a login marked verified with no phone code is not shown as verified', async () => {
    const other = await account(people.other);
    expect(other.phoneVerifiedAt).not.toBeNull();
    await inFirm(ids.firmA, (tx) =>
      tx.client.update({
        where: { businessId_id: { businessId: ids.firmA, id: other.clientId! } },
        data: { phone: OLD },
      }),
    );
    expect((await getProfile(people.other)).body).toMatchObject({
      phone: OLD,
      phoneVerified: false,
    });
  });
});
