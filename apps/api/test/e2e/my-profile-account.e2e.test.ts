// End-to-end: Client Portal Review 3 R15. A client turns off their own portal login (R15b: the
// login is DISABLED, the records stay, the assigned staff member or else the Owners/Admins get one
// bell, and it is audited) and changes their sign-in email with a code sent to the new address
// (R15c, the lead's option A: a verification_codes row; the current password first, the same answer
// when another login has the email (that address gets a notice, no code), every session ended, and
// a masked notice to the old address). Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import {
  IDENTITY_PROVIDER,
  type IdentityProvider,
} from '../../src/auth/identity/identity-provider.js';
import { LOCAL_PASSWORD } from '../../src/auth/identity/local-identity.provider.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string, pool: 'CLIENT' | 'STAFF' = 'CLIENT') => ({
  id: randomUUID(),
  email: `r15-${key}-${run}@example.test`,
  name: `Fake R15 ${key}`,
  pool,
});
const people = {
  owner: person('owner', 'STAFF'),
  staff: person('staff', 'STAFF'),
  /** Client A (assigned to staff): turns their login off. */
  leaving: person('leaving'),
  /** Client B (assigned to nobody): turns their login off; the Owner is told. */
  unassigned: person('unassigned'),
  /** Client C: changes their sign-in email. */
  mover: person('mover'),
  /** Client D: has the email the mover tries first. */
  holder: person('holder'),
  /** Client E: a wrong password, then a taken email (the lead's Dec 13 review). */
  prober: person('prober'),
  /** Client F: guesses codes (another address, the attempt limit). */
  guesser: person('guesser'),
  /** Client G: the login provider fails during the change. */
  unlucky: person('unlucky'),
  /** Client H, two logins: the spouse cancels, then the firm deactivates and reactivates. */
  famPrimary: person('fam-primary'),
  famSpouse: person('fam-spouse'),
};
type Who = (typeof people)[keyof typeof people];
const ids = { firm: '', slug: `r15-${run}`, clientA: '', clientB: '', clientH: '' };
const outbox: NotifyMessage[] = [];
let app: INestApplication;
let identity: IdentityProvider;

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
const inFirm = <T>(work: (tx: TxClient) => Promise<T>) =>
  scoped({ kind: 'business', businessId: ids.firm }, work);

const tokens = new Map<string, string>();
async function tokenFor(who: Who) {
  const cached = tokens.get(who.id);
  if (cached) return cached;
  const { token } = (
    await request(app.getHttpServer())
      .post('/api/v1/dev/token')
      .send({ email: who.email })
      .expect(200)
  ).body as { token: string };
  tokens.set(who.id, token);
  return token;
}
/** The ALB's view: CloudFront's address is the last X-Forwarded-For entry, the viewer before it. */
const CLOUDFRONT = '10.0.0.5';
const viewers = new Map<string, string>();
/** One viewer IP per person: email-change allows 5 tries in 15 minutes from one address. */
const viewerOf = (who: Who) => {
  if (!viewers.has(who.id)) viewers.set(who.id, `203.0.113.${viewers.size + 1}`);
  return viewers.get(who.id)!;
};
const post = async (who: Who, path: string, body: object = {}, viewer = viewerOf(who)) =>
  request(app.getHttpServer())
    .post(`/api/v1/portal/${ids.slug}/me/profile${path}`)
    .set('authorization', `Bearer ${await tokenFor(who)}`)
    .set('x-forwarded-for', `${viewer}, ${CLOUDFRONT}`)
    .send(body);
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const account = (who: Who) =>
  inFirm((tx) =>
    tx.clientAccount.findFirstOrThrow({ where: { businessId: ids.firm, userId: who.id } }),
  );
const bellsFor = (clientId: string) =>
  inFirm((tx) =>
    tx.notification.findMany({
      where: { businessId: ids.firm, type: 'client.portal_cancelled', entityId: clientId },
      select: { recipientUserId: true },
    }),
  );

beforeAll(async () => {
  await scoped({ kind: 'platform' }, async (tx) => {
    for (const p of Object.values(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: p.pool, email: p.email, name: p.name },
      });
    }
    ids.firm = (
      await tx.business.create({
        data: { slug: ids.slug, name: 'Fake R15 firm', status: 'ACTIVE' },
      })
    ).id;
  });
  await inFirm(async (tx) => {
    const businessId = ids.firm;
    await tx.membership.create({
      data: { businessId, userId: people.owner.id, role: 'OWNER', status: 'ACTIVE' },
    });
    await tx.membership.create({
      data: { businessId, userId: people.staff.id, role: 'STAFF', status: 'ACTIVE' },
    });
    const client = async (who: Who, assignedUserId?: string) => {
      const c = await tx.client.create({
        data: { businessId, displayName: `${who.name} (fake)`, email: who.email, assignedUserId },
      });
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: who.id,
          clientId: c.id,
          email: who.email,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
      return c.id;
    };
    ids.clientA = await client(people.leaving, people.staff.id);
    ids.clientB = await client(people.unassigned);
    for (const who of [
      people.mover,
      people.holder,
      people.prober,
      people.guesser,
      people.unlucky,
    ]) {
      await client(who);
    }
    ids.clientH = await client(people.famPrimary);
    await tx.clientAccount.create({
      data: {
        businessId,
        userId: people.famSpouse.id,
        clientId: ids.clientH,
        email: people.famSpouse.email,
        portalRole: 'SPOUSE',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({
      send: (message: NotifyMessage) => {
        outbox.push(message);
        return Promise.resolve();
      },
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.init();
  app = nest;
  // Every token first: a turned-off login can't get one later, and a token fetched inside a
  // request would close the test server under it.
  for (const who of Object.values(people)) await tokenFor(who);
  identity = app.get<IdentityProvider>(IDENTITY_PROVIDER);
});

afterAll(async () => {
  await app?.close();
});

describe('R15b: Cancel My Client Portal Account', () => {
  it('turns the login off, keeps the client, tells the assigned staff member once, audits it', async () => {
    const res = await post(people.leaving, '/cancel');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await account(people.leaving)).status).toBe('DISABLED');
    // The records stay.
    const client = await inFirm((tx) =>
      tx.client.findFirst({ where: { businessId: ids.firm, id: ids.clientA } }),
    );
    expect(client?.id).toBe(ids.clientA);
    expect((await bellsFor(ids.clientA)).map((b) => b.recipientUserId)).toEqual([people.staff.id]);
    const audits = await inFirm((tx) =>
      tx.auditLog.findMany({
        where: { businessId: ids.firm, action: 'client_portal.deactivated', entityId: ids.clientA },
      }),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toMatchObject({ byClient: true });
    // The session ends with it: the same token no longer reaches the profile.
    const again = await post(people.leaving, '/cancel');
    expect(again.status).not.toBe(200);
    expect((await bellsFor(ids.clientA)).length).toBe(1);
  });

  it('with nobody assigned, the Owners and Admins are told', async () => {
    expect((await post(people.unassigned, '/cancel')).status).toBe(200);
    expect((await bellsFor(ids.clientB)).map((b) => b.recipientUserId)).toEqual([people.owner.id]);
  });
});

describe('R15b: the firm turns back on a login the client cancelled', () => {
  const firm = async (path: string) =>
    request(app.getHttpServer())
      .post(`/api/v1/business/client-portal/clients/${ids.clientH}${path}`)
      .set('authorization', `Bearer ${await tokenFor(people.owner)}`)
      .send({});

  it('the spouse cancels, the firm deactivates and reactivates: both logins come back', async () => {
    expect((await post(people.famSpouse, '/cancel')).status).toBe(200);
    expect((await account(people.famSpouse)).status).toBe('DISABLED');
    // The primary login is still on, so the firm's Deactivate turns off that one.
    const off = await firm('/deactivate');
    expect([off.status, off.body]).toEqual([200, { changed: 1 }]);
    expect((await account(people.famPrimary)).status).toBe('DISABLED');

    const on = await firm('/reactivate');
    expect([on.status, on.body]).toEqual([200, { changed: 2 }]);
    expect((await account(people.famPrimary)).status).toBe('ACTIVE');
    expect((await account(people.famSpouse)).status).toBe('ACTIVE');
    // Nothing is left to turn on, and an older deactivation is never replayed.
    const again = await firm('/reactivate');
    expect([again.status, codeOf(again)]).toEqual([409, 'NOT_DEACTIVATED']);
  });
});

describe('R15c: change the sign-in email with a code', () => {
  const NEW = `r15-moved-${run}@example.test`;
  const pw = { currentPassword: LOCAL_PASSWORD };
  const codeTo = (to: string) =>
    (
      outbox.find((m) => m.template === 'client.email-change-code' && m.to === to)?.data as
        { code: string } | undefined
    )?.code;
  const usersEmail = (who: Who) =>
    scoped({ kind: 'platform' }, (tx) =>
      tx.user.findUniqueOrThrow({ where: { id: who.id }, select: { email: true } }),
    );

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('needs the current password: none is 400, a wrong one is 400 and sends nothing', async () => {
    outbox.length = 0;
    const none = await post(people.prober, '/email-change', { email: NEW });
    expect([none.status, codeOf(none)]).toEqual([400, 'VALIDATION_FAILED']);
    const wrong = await post(people.prober, '/email-change', {
      email: NEW,
      currentPassword: 'Not-the-password-1',
    });
    expect([wrong.status, codeOf(wrong)]).toEqual([400, 'VALIDATION_FAILED']);
    expect(JSON.stringify(wrong.body)).toContain('currentPassword');
    expect(outbox).toEqual([]);
  });

  it('allows 5 password checks in 15 minutes from one address; the 6th is 429 and sends nothing', async () => {
    const viewer = '198.51.100.61';
    const wrong = { email: 'limit.check@example.test', currentPassword: 'not-the-password-1!' };
    for (let i = 0; i < 5; i += 1) {
      expect((await post(people.prober, '/email-change', wrong, viewer)).status).toBe(400);
    }
    const blocked = await post(people.prober, '/email-change', wrong, viewer);
    expect(blocked.status).toBe(429);
    expect(codeOf(blocked)).toBe('RATE_LIMITED');
    expect(outbox.filter((m) => m.to === wrong.email)).toEqual([]);
  });

  it('refuses the same email (400); a taken email answers like any other and gets a notice, no code', async () => {
    outbox.length = 0;
    const same = await post(people.prober, '/email-change', { email: people.prober.email, ...pw });
    expect([same.status, codeOf(same)]).toEqual([400, 'SAME_EMAIL']);
    const taken = await post(people.prober, '/email-change', { email: people.holder.email, ...pw });
    expect(taken.status, JSON.stringify(taken.body)).toBe(200);
    expect(taken.body).toEqual({ ok: true });
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['client.email-in-use', people.holder.email],
    ]);
    expect(JSON.stringify(outbox)).not.toContain(people.prober.email);
    // No code reached anyone, so none can be verified.
    const guess = await post(people.prober, '/email-change/verify', {
      email: people.holder.email,
      code: '123456',
    });
    expect([guess.status, codeOf(guess)]).toEqual([400, 'CODE_INVALID']);
    expect((await account(people.prober)).email).toBe(people.prober.email);
  });

  it('sends a code to the new address; nothing changes until the right code; then every session ends', async () => {
    const signOut = vi.spyOn(identity, 'signOutUser');
    outbox.length = 0;
    const res = await post(people.mover, '/email-change', { email: NEW, ...pw });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const sent = outbox.filter((m) => m.template === 'client.email-change-code');
    expect(sent.map((m) => m.to)).toEqual([NEW]);
    const code = codeTo(NEW) ?? '';
    expect(code).toMatch(/^\d{6}$/);
    expect((await account(people.mover)).email).toBe(people.mover.email);

    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await post(people.mover, '/email-change/verify', { email: NEW, code: wrong });
    expect([bad.status, codeOf(bad)]).toEqual([400, 'CODE_INVALID']);
    expect((await account(people.mover)).email).toBe(people.mover.email);
    expect(signOut).not.toHaveBeenCalled();

    outbox.length = 0;
    const ok = await post(people.mover, '/email-change/verify', { email: NEW, code });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as { email: string }).email).toBe(NEW);
    expect((await account(people.mover)).email).toBe(NEW);
    expect((await usersEmail(people.mover)).email).toBe(NEW);
    expect(signOut).toHaveBeenCalledWith('CLIENT', people.mover.id);
    // The old address is told, with the new one masked.
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['client.email-changed', people.mover.email],
    ]);
    expect(JSON.stringify(outbox)).not.toContain(NEW);
    // The code is used up.
    const reuse = await post(people.mover, '/email-change/verify', { email: NEW, code });
    expect([reuse.status, codeOf(reuse)]).toEqual([400, 'CODE_INVALID']);
  });

  it('a code works only for its own address, and only within the attempt limit', async () => {
    const to = `r15-guess-${run}@example.test`;
    outbox.length = 0;
    expect((await post(people.guesser, '/email-change', { email: to, ...pw })).status).toBe(200);
    const code = codeTo(to) ?? '';
    const other = await post(people.guesser, '/email-change/verify', {
      email: `r15-other-${run}@example.test`,
      code,
    });
    expect([other.status, codeOf(other)]).toEqual([400, 'CODE_INVALID']);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      const bad = await post(people.guesser, '/email-change/verify', { email: to, code: wrong });
      expect(codeOf(bad)).toBe('CODE_INVALID');
    }
    // Five guesses used the code up: even the right one is refused now.
    const late = await post(people.guesser, '/email-change/verify', { email: to, code });
    expect([late.status, codeOf(late)]).toEqual([400, 'CODE_INVALID']);
    expect((await account(people.guesser)).email).toBe(people.guesser.email);
  });

  it('when the login provider fails, nothing changes and the provider is set back to the old email', async () => {
    const to = `r15-unlucky-new-${run}@example.test`;
    outbox.length = 0;
    const asked = await post(people.unlucky, '/email-change', { email: to, ...pw });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const code = codeTo(to) ?? '';
    // The provider applied the change but the answer was lost.
    const update = vi
      .spyOn(identity, 'updateContact')
      .mockRejectedValueOnce(Object.assign(new Error('lost answer'), { name: 'TimeoutError' }));
    const res = await post(people.unlucky, '/email-change/verify', { email: to, code });
    expect([res.status, codeOf(res)]).toEqual([503, 'EMAIL_CHANGE_FAILED']);
    expect((await account(people.unlucky)).email).toBe(people.unlucky.email);
    expect((await usersEmail(people.unlucky)).email).toBe(people.unlucky.email);
    expect(update.mock.calls.map((c) => c[2].email)).toEqual([to, people.unlucky.email]);
    expect(outbox.filter((m) => m.template === 'client.email-changed')).toEqual([]);
  });
});
