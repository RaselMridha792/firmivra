// End-to-end: Client Portal Review 3 R15. A client turns off their own portal login (R15b: the
// login is DISABLED, the records stay, the assigned staff member or else the Owners/Admins get one
// bell, and it is audited) and changes their sign-in email with a code sent to the new address
// (R15c, the lead's option A: a verification_codes row, 409 when another login has the email, and
// a masked notice to the old address). Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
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
};
type Who = (typeof people)[keyof typeof people];
const ids = { firm: '', slug: `r15-${run}`, clientA: '', clientB: '' };
const outbox: NotifyMessage[] = [];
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
const post = async (who: Who, path: string, body: object = {}) =>
  request(app.getHttpServer())
    .post(`/api/v1/portal/${ids.slug}/me/profile${path}`)
    .set('authorization', `Bearer ${await tokenFor(who)}`)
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
    await client(people.mover);
    await client(people.holder);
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
  // Every token first: a turned-off login can't get one later.
  for (const who of [people.leaving, people.unassigned, people.mover]) await tokenFor(who);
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

describe('R15c: change the sign-in email with a code', () => {
  const NEW = `r15-moved-${run}@example.test`;

  it('refuses the same email and an email another login has (409), and sends no code', async () => {
    outbox.length = 0;
    const same = await post(people.mover, '/email-change', { email: people.mover.email });
    expect([same.status, codeOf(same)]).toEqual([400, 'SAME_EMAIL']);
    const taken = await post(people.mover, '/email-change', { email: people.holder.email });
    expect([taken.status, codeOf(taken)]).toEqual([409, 'EMAIL_TAKEN']);
    expect(outbox).toEqual([]);
  });

  it('sends a code to the new address; nothing changes until the right code', async () => {
    const res = await post(people.mover, '/email-change', { email: NEW });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const sent = outbox.filter((m) => m.template === 'client.email-change-code');
    expect(sent.map((m) => m.to)).toEqual([NEW]);
    const code = (sent[0]?.data as { code: string }).code;
    expect(code).toMatch(/^\d{6}$/);
    expect((await account(people.mover)).email).toBe(people.mover.email);

    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await post(people.mover, '/email-change/verify', { email: NEW, code: wrong });
    expect([bad.status, codeOf(bad)]).toEqual([400, 'CODE_INVALID']);
    expect((await account(people.mover)).email).toBe(people.mover.email);

    outbox.length = 0;
    const ok = await post(people.mover, '/email-change/verify', { email: NEW, code });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as { email: string }).email).toBe(NEW);
    expect((await account(people.mover)).email).toBe(NEW);
    const user = await scoped({ kind: 'platform' }, (tx) =>
      tx.user.findUniqueOrThrow({ where: { id: people.mover.id } }),
    );
    expect(user.email).toBe(NEW);
    // The old address is told, with the new one masked.
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['client.email-changed', people.mover.email],
    ]);
    expect(JSON.stringify(outbox)).not.toContain(NEW);
    // The code is used up.
    const reuse = await post(people.mover, '/email-change/verify', { email: NEW, code });
    expect([reuse.status, codeOf(reuse)]).toEqual([400, 'CODE_INVALID']);
  });
});
