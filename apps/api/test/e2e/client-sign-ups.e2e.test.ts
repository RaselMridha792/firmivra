// End-to-end: the firm's queue of portal sign-ups (R3 step 4) in AUTH_MODE=local: list, approve
// (new client record, or linking an existing one only by the #37 rule), decline. Contract:
// docs/api/client-auth.yaml ("Firm side"). The ClientCodeSender is replaced by an outbox.
// Octavia's Client Sign-ups (Oct 25, D1): tabs with the firm's counts, newest first, search, the
// firm's days, the potential-match flag, one request with its history, and the approval mode.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, type Database, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type {
  ApproveSignUpResponse,
  ClientSignUpDetail,
  ClientSignUpList,
  ClientSignUpSettings,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { LOCAL_PASSWORD } from '../../src/auth/identity/local-identity.provider.js';
import { CLIENT_CODE_SENDER } from '../../src/client-auth/client-code-sender.js';
import { approveAutomatically } from '../../src/client-auth/sign-up-decisions.js';
import { DATABASE } from '../../src/database/database.module.js';
import { configureApp } from '../../src/configure-app.js';
import { type Env, loadEnv } from '../../src/config/env.js';
import { PermissionGrantsService } from '../../src/roles/permission-grants.service.js';

const fx = inject('fixtures');
let app: INestApplication;
let env: Env;
type Words = { subject: string; text: string };
type Notice = { kind: 'approved' | 'declined'; to: string; signInUrl?: string; words?: Words };
const outbox: Notice[] = [];

const tag = randomUUID().slice(0, 8);
const firmX = { id: '', slug: `r3-queue-x-${tag}` };
const firmY = { id: '', slug: `r3-queue-y-${tag}` };
type Person = { id: string; email: string };
const person = (key: string): Person => ({
  id: randomUUID(),
  email: `r3-q-${key.toLowerCase()}-${tag}@example.com`,
});
const staff = { ownerX: person('ownerX'), adminX: person('adminX'), staffX: person('staffX') };
const ownerY = person('ownerY');

type SignUp = Person & { accountId: string };
const signUps = {} as Record<
  | 'plain'
  | 'jane'
  | 'john'
  | 'sam'
  | 'race'
  | 'decline'
  | 'quiet'
  | 'unverified'
  | 'declined'
  | 'ofY'
  | 'clientsRace1'
  | 'clientsRace2'
  | 'clientsRace3'
  | 'archived'
  | 'notice'
  | 'phoned'
  | 'late'
  | 'retry'
  | 'auto'
  | 'autoMatch'
  | 'manual'
  | 'linkB'
  | 'restoreB'
  | 'notMatchB'
  | 'separateB'
  | 'emailB'
  | 'keepB'
  | 'contactEmail'
  | 'contactPhone'
  | 'contactAuto'
  | 'unsureAuto'
  | 'wordsYes'
  | 'wordsNo'
  | 'wordsOff'
  | 'quietNew'
  | 'quietLinked'
  | 'quietMatched'
  | 'quietOfY',
  SignUp
>;
const records = {} as Record<
  | 'jane'
  | 'johnLinked'
  | 'other'
  | 'ofY'
  | 'archived'
  | 'phoned'
  | 'autoMatch'
  | 'linkB'
  | 'restoreB'
  | 'notMatchB'
  | 'separateB'
  | 'emailB'
  | 'business'
  | 'businessAuto'
  | 'quietLinked'
  | 'quietMatched',
  string
>;
/** When true, the client notices fail (a mail outage). */
let noticesFail = false;

let lastViewer = 0;
const newViewer = () => `198.20.0.${++lastViewer}`;
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: Parameters<typeof runInScope<T>>[2],
) {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, work);
  } finally {
    await owner.$disconnect();
  }
}

const devTokens = new Map<string, string>();
async function tokenFor(email: string): Promise<string> {
  const cached = devTokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email })
    .expect(200);
  const { token } = res.body as { token: string };
  devTokens.set(email, token);
  return token;
}

/** A signed-in firm call (Bearer: no cookie, so no Origin needed) in `businessId`. */
async function as(
  who: Person,
  method: 'get' | 'post' | 'patch',
  path: string,
  body?: object,
  businessId = firmX.id,
) {
  const token = await tokenFor(who.email);
  const req = request(app.getHttpServer())
    [method](`/api/v1/client-sign-ups${path}`)
    .set('authorization', `Bearer ${token}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`);
  return body ? req.send(body) : req;
}
/** Every write sends the version it read and its own key (Octavia's D4); `body` may override. */
const write = async (s: SignUp) => ({
  version: (await account(s)).version,
  idempotencyKey: randomUUID(),
});
const approve = async (s: SignUp, body?: object, by: Person = staff.ownerX) =>
  as(by, 'post', `/${s.accountId}/approve`, { ...(await write(s)), ...body });
const decline = async (s: SignUp, body?: object, by: Person = staff.ownerX) =>
  as(by, 'post', `/${s.accountId}/decline`, { ...(await write(s)), ...body });

const account = (s: SignUp, businessId = firmX.id) =>
  asOwner({ kind: 'business', businessId }, (tx) =>
    tx.clientAccount.findUniqueOrThrow({
      where: { id: s.accountId },
      select: {
        status: true,
        clientId: true,
        approvedByUserId: true,
        declinedByUserId: true,
        declineReason: true,
        version: true,
        matchStatus: true,
        decidedAutomatically: true,
        decisionPolicyVersion: true,
      },
    }),
  );

/** A portal sign-up of `firm`, as steps 2-3 leave it; minutes after a fixed start, for order. */
async function signUp(
  key: keyof typeof signUps,
  firm: { id: string },
  minute: number,
  fields: {
    status?: 'PENDING_APPROVAL' | 'DECLINED';
    verified?: boolean;
    email?: string;
    at?: Date;
    announcementOptOut?: boolean;
  } = {},
) {
  const p = person(key);
  const email = fields.email ?? p.email;
  // Each its own number (minute 1 is +17705550101), so no sign-up matches another's record.
  const phone = `+177055501${String(minute).padStart(2, '0')}`;
  await asOwner({ kind: 'platform' }, (tx) =>
    tx.user.create({
      data: {
        id: p.id,
        cognitoSub: p.id,
        pool: 'CLIENT',
        email,
        name: `Fake ${key}`,
        phone,
      },
    }),
  );
  const verified = fields.verified ?? true;
  const created = await asOwner({ kind: 'business', businessId: firm.id }, (tx) =>
    tx.clientAccount.create({
      data: {
        businessId: firm.id,
        userId: p.id,
        email,
        accountType: key === 'jane' ? 'BUSINESS' : 'INDIVIDUAL',
        status: fields.status ?? 'PENDING_APPROVAL',
        emailVerifiedAt: verified ? new Date() : null,
        phoneVerifiedAt: verified ? new Date() : null,
        announcementOptOut: fields.announcementOptOut ?? false,
        createdAt: fields.at ?? new Date(Date.UTC(2026, 9, 7, 9, minute)),
      },
    }),
  );
  signUps[key] = { id: p.id, email, accountId: created.id };
}

/** A client record the firm already has (added by staff, or from Begin Online). */
async function record(
  key: keyof typeof records,
  firm: { id: string },
  email: string | null,
  phone: string | null = null,
) {
  const created = await asOwner({ kind: 'business', businessId: firm.id }, (tx) =>
    tx.client.create({
      data: { businessId: firm.id, displayName: `Record ${key}`, email, phone },
      select: { id: true },
    }),
  );
  records[key] = created.id;
}

beforeAll(async () => {
  for (const firm of [firmX, firmY]) {
    firm.id = (
      await asOwner({ kind: 'platform' }, (tx) =>
        tx.business.create({ data: { slug: firm.slug, name: firm.slug, status: 'ACTIVE' } }),
      )
    ).id;
  }
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const p of [...Object.values(staff), ownerY]) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: 'Fake staff' },
      });
    }
  });
  for (const [businessId, p, role] of [
    [firmX.id, staff.ownerX, 'OWNER'],
    [firmX.id, staff.adminX, 'ADMIN'],
    [firmX.id, staff.staffX, 'STAFF'],
    [firmY.id, ownerY, 'OWNER'],
  ] as const) {
    await asOwner({ kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId: p.id, role, status: 'ACTIVE' } }),
    );
  }

  await signUp('plain', firmX, 1);
  await signUp('jane', firmX, 2);
  await signUp('john', firmX, 3);
  await signUp('sam', firmX, 4);
  await signUp('race', firmX, 5);
  await signUp('decline', firmX, 6);
  await signUp('unverified', firmX, 0, { verified: false });
  await signUp('declined', firmX, 7, { status: 'DECLINED' });
  await signUp('ofY', firmY, 1);
  await signUp('clientsRace1', firmX, 8);
  await signUp('clientsRace2', firmX, 9);
  await signUp('clientsRace3', firmX, 10);
  await signUp('archived', firmX, 11);
  await signUp('notice', firmX, 12);
  await signUp('phoned', firmX, 13);
  // 23:30 on Oct 7 in the firm's zone (New York) is already Oct 8 in UTC.
  await signUp('late', firmX, 14, { at: new Date(Date.UTC(2026, 9, 8, 3, 30)) });

  // Jane's record: her email, no portal login yet.
  await record('jane', firmX, signUps.jane.email);
  // John's email, but the record already has a primary login (an older account).
  await record('johnLinked', firmX, signUps.john.email);
  const older = person('johnOlder');
  await asOwner({ kind: 'platform' }, (tx) =>
    tx.user.create({
      data: { id: older.id, cognitoSub: older.id, pool: 'CLIENT', email: older.email, name: 'J' },
    }),
  );
  await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
    tx.clientAccount.create({
      data: {
        businessId: firmX.id,
        userId: older.id,
        email: older.email,
        status: 'ACTIVE',
        clientId: records.johnLinked,
        portalRole: 'PRIMARY',
      },
    }),
  );
  // Sam has no record. (A firm never holds two records with one email: #52's unique index.)
  await record('other', firmX, `r3-q-someone-else-${tag}@example.com`);
  // Firm Y's record with Jane's email: never linkable from firm X.
  await record('ofY', firmY, signUps.jane.email);
  // An archived record with the sign-up's email: restored first, never linked.
  await record('archived', firmX, signUps.archived.email);
  await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
    tx.client.update({ where: { id: records.archived }, data: { archivedAt: new Date() } }),
  );
  // Another email, but Phoned's number written another way: a potential match by phone.
  await record('phoned', firmX, `r3-q-phoned-record-${tag}@example.com`, '(770) 555-0113');
  // Sam's name on a record with another email and no phone: a name alone is never a match.
  await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
    tx.client.create({
      data: {
        businessId: firmX.id,
        displayName: 'Fake sam',
        email: `r3-q-not-sam-${tag}@example.com`,
      },
    }),
  );

  env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const notice =
    (kind: Notice['kind']) => (m: { to: string; signInUrl?: string; words?: Words }) => {
      if (noticesFail) return Promise.reject(new Error('mail is down'));
      outbox.push({
        kind,
        to: m.to,
        ...(m.signInUrl ? { signInUrl: m.signInUrl } : {}),
        ...(m.words ? { words: m.words } : {}),
      });
      return Promise.resolve();
    };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(CLIENT_CODE_SENDER)
    .useValue({
      emailCode: () => Promise.resolve(),
      smsCode: () => Promise.resolve(),
      alreadyRegistered: () => Promise.resolve(),
      signUpApproved: notice('approved'),
      signUpDeclined: notice('declined'),
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.init();
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('the queue', () => {
  it("lists verified sign-ups newest first, page by page, with each tab's count", async () => {
    const ids = (res: Response) =>
      (res.body as ClientSignUpList).items.map((i) => i.clientAccountId);
    const of = (...keys: (keyof typeof signUps)[]) => keys.map((k) => signUps[k].accountId);
    const first = await as(staff.adminX, 'get', '?limit=4');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      total: 13,
      page: 1,
      limit: 4,
      counts: { PENDING_APPROVAL: 13, APPROVED: 0, DECLINED: 1 },
    });
    expect(ids(first)).toEqual(of('late', 'phoned', 'notice', 'archived'));
    // The unverified sign-up never shows; firm Y's never either.
    expect(ids(await as(staff.adminX, 'get', '?limit=4&page=2'))).toEqual(
      of('clientsRace3', 'clientsRace2', 'clientsRace1', 'decline'),
    );
    expect(ids(await as(staff.adminX, 'get', '?limit=4&page=4'))).toEqual(of('plain'));
    expect(ids(await as(staff.adminX, 'get', '?limit=2&sort=oldest'))).toEqual(of('plain', 'jane'));

    const jane = (await as(staff.adminX, 'get', '?search=FAKE%20JANE')).body as ClientSignUpList;
    expect(jane.items[0]).toMatchObject({
      name: 'Fake jane',
      email: signUps.jane.email,
      phone: '+17705550102',
      accountType: 'BUSINESS',
      status: 'PENDING_APPROVAL',
      approvedAt: null,
      declinedAt: null,
      match: 'POTENTIAL_MATCH',
      client: null,
    });
    // A search narrows the result, never the tabs' counts.
    expect(jane).toMatchObject({ total: 1, counts: { PENDING_APPROVAL: 13 } });
    expect(
      ids(await as(staff.adminX, 'get', `?search=${signUps.sam.email.toUpperCase()}`)),
    ).toEqual(of('sam'));

    // Jane, John and Archived share an email with a record, Phoned a phone number.
    expect(ids(await as(staff.adminX, 'get', '?match=POTENTIAL_MATCH&limit=100'))).toEqual(
      of('phoned', 'archived', 'john', 'jane'),
    );
    expect((await as(staff.adminX, 'get', '?match=NO_MATCH')).body).toMatchObject({ total: 9 });

    // Submitted days are the firm's (New York): Late counts on Oct 7, not Oct 8.
    const day = async (q: string) =>
      ((await as(staff.adminX, 'get', `?${q}&limit=100`)).body as ClientSignUpList).total;
    expect(await day('from=2026-10-07&to=2026-10-07')).toBe(13);
    expect(await day('from=2026-10-08')).toBe(0);
    expect(await day('to=2026-10-06')).toBe(0);

    expect(ids(await as(staff.adminX, 'get', '?status=DECLINED'))).toEqual(of('declined'));
    for (const q of ['?cursor=x', '?status=ACTIVE', '?from=2026-10-08&to=2026-10-07']) {
      const bad = await as(staff.adminX, 'get', q);
      expect([q, bad.status, codeOf(bad)]).toEqual([q, 400, 'VALIDATION_FAILED']);
    }
  });

  it("is for the firm's owner and admins only; other firms learn nothing", async () => {
    const res = await as(staff.staffX, 'get', '');
    expect([res.status, codeOf(res)]).toEqual([403, 'FORBIDDEN']);
    expect((await as(ownerY, 'get', '')).status).toBe(404);
    expect((await request(app.getHttpServer()).get('/api/v1/client-sign-ups')).status).toBe(401);

    // Firm Y's own queue holds only its own sign-up.
    const own = await as(ownerY, 'get', '', undefined, firmY.id);
    expect((own.body as ClientSignUpList).items.map((i) => i.clientAccountId)).toEqual([
      signUps.ofY.accountId,
    ]);
    // Firm Y acting on firm X's sign-up: 404, nothing changes.
    const cross = await as(
      ownerY,
      'post',
      `/${signUps.plain.accountId}/approve`,
      { version: 1, idempotencyKey: randomUUID() },
      firmY.id,
    );
    expect([cross.status, codeOf(cross)]).toEqual([404, 'NOT_FOUND']);
    expect((await account(signUps.plain)).status).toBe('PENDING_APPROVAL');
    // Nor can it read one, or firm X's settings through its own firm.
    const peek = await as(ownerY, 'get', `/${signUps.plain.accountId}`, undefined, firmY.id);
    expect([peek.status, codeOf(peek)]).toEqual([404, 'NOT_FOUND']);
    for (const path of [`/${signUps.plain.accountId}`, '/settings']) {
      const denied = await as(staff.staffX, 'get', path);
      expect([path, denied.status]).toEqual([path, 403]);
    }
  });

  it('opens one request with its history and the records it may belong to, audited', async () => {
    const res = await as(staff.adminX, 'get', `/${signUps.jane.accountId}`);
    expect(res.status).toBe(200);
    const jane = res.body as ClientSignUpDetail;
    expect(jane).toMatchObject({ status: 'PENDING_APPROVAL', match: 'POTENTIAL_MATCH' });
    // Firm Y's record with Jane's email is never shown here.
    expect(jane.candidates).toEqual([
      {
        clientId: records.jane,
        clientNumber: expect.stringMatching(/^CL-\d+$/) as string,
        displayName: 'Record jane',
        matchedOn: ['email'],
        resolution: 'OPEN',
        hasPortalLogin: false,
        checks: null,
        actions: [],
        // R23: an Admin sees the record's own values in full.
        existing: {
          email: signUps.jane.email,
          phone: null,
          contactEmail: null,
          contactPhone: null,
          masked: false,
        },
      },
    ]);
    expect(jane.history.map((h) => [h.kind, h.actorName])).toEqual([
      ['SUBMITTED', null],
      ['EMAIL_VERIFIED', null],
      ['PHONE_VERIFIED', null],
    ]);
    const phoned = (await as(staff.adminX, 'get', `/${signUps.phoned.accountId}`))
      .body as ClientSignUpDetail;
    expect(phoned.candidates.map((c) => [c.clientId, c.matchedOn])).toEqual([
      [records.phoned, ['phone']],
    ]);
    const sam = (await as(staff.adminX, 'get', `/${signUps.sam.accountId}`))
      .body as ClientSignUpDetail;
    // A record with Sam's name only is not a match (S03).
    expect([sam.match, sam.candidates]).toEqual(['NO_MATCH', []]);

    const audit = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'client_sign_up.viewed', entityId: signUps.jane.accountId },
        select: { metadata: true, actorUserId: true },
      }),
    );
    expect(audit).toEqual({
      metadata: { candidates: 1, valuesShown: 1 },
      actorUserId: staff.adminX.id,
    });

    for (const id of [signUps.unverified.accountId, signUps.ofY.accountId, randomUUID(), 'x']) {
      const missing = await as(staff.adminX, 'get', `/${id}`);
      expect([missing.status, codeOf(missing)]).toEqual([404, 'NOT_FOUND']);
    }
  });

  it("Clients Review 3 R23: each role sees only the matching record's values it may see", async () => {
    const path = `/${signUps.phoned.accountId}`;
    const full = {
      email: `r3-q-phoned-record-${tag}@example.com`,
      phone: '(770) 555-0113',
      contactEmail: null,
      contactPhone: null,
      masked: false,
    };
    // Owner and Admin open every client of the firm: the values in full, beside the request's.
    for (const who of [staff.ownerX, staff.adminX]) {
      const res = await as(who, 'get', path);
      expect(res.status).toBe(200);
      const body = res.body as ClientSignUpDetail;
      expect(body.candidates.map((c) => [c.matchedOn, c.existing])).toEqual([[['phone'], full]]);
      // Only email and phone: never an SSN, EIN or date of birth.
      expect(Object.keys(body.candidates[0]!.existing ?? {}).sort()).toEqual([
        'contactEmail',
        'contactPhone',
        'email',
        'masked',
        'phone',
      ]);
    }
    // Staff may not open Sign-ups: nothing of the record reaches them.
    const denied = await as(staff.staffX, 'get', path);
    expect([denied.status, codeOf(denied)]).toEqual([403, 'FORBIDDEN']);
    expect(JSON.stringify(denied.body)).not.toContain('phoned-record');
    // Another firm learns nothing: 404, no values.
    const cross = await as(ownerY, 'get', path, undefined, firmY.id);
    expect([cross.status, codeOf(cross)]).toEqual([404, 'NOT_FOUND']);
    expect(JSON.stringify(cross.body)).not.toContain('phoned-record');

    // An Admin whose own Clients view was taken away (Staff Management) may not open the record:
    // the name, Client ID and which fields matched, no values.
    const grants = app.get(PermissionGrantsService);
    const membership = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.membership.findFirstOrThrow({
        where: { businessId: firmX.id, userId: staff.adminX.id },
        select: { id: true },
      }),
    );
    const cell = {
      businessId: firmX.id,
      membershipId: membership.id,
      module: 'CLIENTS' as const,
      capability: 'VIEW' as const,
    };
    await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.memberPermission.create({ data: { ...cell, granted: false } }),
    );
    grants.invalidateMember(firmX.id);
    try {
      const blind = (await as(staff.adminX, 'get', path)).body as ClientSignUpDetail;
      expect(blind.candidates).toEqual([
        expect.objectContaining({
          clientId: records.phoned,
          displayName: 'Record phoned',
          matchedOn: ['phone'],
          existing: null,
        }),
      ]);
      expect(JSON.stringify(blind)).not.toContain('phoned-record');
      const audits = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
        tx.auditLog.findMany({
          where: { action: 'client_sign_up.viewed', entityId: signUps.phoned.accountId },
          orderBy: { createdAt: 'desc' },
          select: { metadata: true, actorUserId: true },
          take: 1,
        }),
      );
      expect(audits).toEqual([
        { metadata: { candidates: 1, valuesShown: 0 }, actorUserId: staff.adminX.id },
      ]);
    } finally {
      await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
        tx.memberPermission.delete({
          where: { businessId_membershipId_module_capability: cell },
        }),
      );
      grants.invalidateMember(firmX.id);
    }
  });

  it('reads the approval mode: Manual Review until the firm changes it', async () => {
    const res = await as(staff.ownerX, 'get', '/settings');
    expect(res.status).toBe(200);
    expect(res.body as ClientSignUpSettings).toEqual({
      mode: 'MANUAL',
      version: 1,
      changedAt: null,
    });
  });

  it('keeps a phone match waiting: approving it as a new client is refused', async () => {
    const res = await approve(signUps.phoned);
    expect([res.status, codeOf(res)]).toEqual([409, 'POTENTIAL_MATCH']);
    expect(await account(signUps.phoned)).toMatchObject({
      status: 'PENDING_APPROVAL',
      clientId: null,
    });
  });
});

describe('approve', () => {
  it('creates the client record from the sign-up, opens the portal and tells the client', async () => {
    const res = await approve(signUps.plain);
    expect(res.status).toBe(200);
    const body = res.body as ApproveSignUpResponse;
    expect(body).toMatchObject({ clientAccountId: signUps.plain.accountId, status: 'ACTIVE' });

    const created = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.findUniqueOrThrow({
        where: { id: body.clientId },
        select: { displayName: true, email: true, phone: true, accountType: true },
      }),
    );
    expect(created).toEqual({
      displayName: 'Fake plain',
      email: signUps.plain.email,
      phone: '+17705550101',
      accountType: 'INDIVIDUAL',
    });
    expect(await account(signUps.plain)).toMatchObject({
      status: 'ACTIVE',
      clientId: body.clientId,
      approvedByUserId: staff.ownerX.id,
    });
    expect(outbox.at(-1)).toEqual({
      kind: 'approved',
      to: signUps.plain.email,
      signInUrl: `${env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${firmX.slug}/sign-in`,
    });
    const audit = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: { in: [signUps.plain.accountId, body.clientId] } },
        select: { action: true, actorUserId: true, metadata: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audit).toEqual([
      {
        action: 'client.created',
        actorUserId: staff.ownerX.id,
        metadata: { from: 'portal_sign_up', clientAccountId: signUps.plain.accountId },
      },
      {
        action: 'client_account.approved',
        actorUserId: staff.ownerX.id,
        metadata: {
          clientId: body.clientId,
          linked: false,
          policyVersion: 1,
          correlationId: body.correlationId,
        },
      },
    ]);

    // The client can now use the portal.
    const signIn = await request(app.getHttpServer())
      .post(`/api/v1/portal/${firmX.slug}/auth/sign-in`)
      .set('origin', new URL(env.PORTAL_BASE_URL).origin)
      .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`)
      .send({ email: signUps.plain.email, password: LOCAL_PASSWORD });
    expect(signIn.body).toMatchObject({
      status: 'SIGNED_IN',
      me: { clientAccounts: [{ status: 'ACTIVE' }] },
    });

    const again = await approve(signUps.plain);
    expect([again.status, codeOf(again)]).toEqual([409, 'NOT_PENDING']);
  });

  it('links an existing record only if its email is the verified one and it has no login', async () => {
    const before = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.count({ where: { businessId: firmX.id } }),
    );
    const refused: [string, object, number, string][] = [
      ['record with a login', { clientId: records.johnLinked }, 409, 'CLIENT_NOT_LINKABLE'],
      ['another email', { clientId: records.other }, 409, 'CLIENT_NOT_LINKABLE'],
      ["another firm's record", { clientId: records.ofY }, 404, 'NOT_FOUND'],
      ['unknown record', { clientId: randomUUID() }, 404, 'NOT_FOUND'],
      ['an extra field', { clientId: records.jane, force: true }, 400, 'VALIDATION_FAILED'],
    ];
    for (const [label, body, status, code] of refused) {
      const res = await approve(signUps.john, body);
      expect([label, res.status, codeOf(res)]).toEqual([label, status, code]);
    }
    // John's email is on a record already (with a login): no second client with that email.
    const duplicate = await approve(signUps.john);
    expect([duplicate.status, codeOf(duplicate)]).toEqual([409, 'DUPLICATE_EMAIL']);
    // Nothing changed for John.
    expect(await account(signUps.john)).toMatchObject({
      status: 'PENDING_APPROVAL',
      clientId: null,
    });
    // Jane's record is hers, not John's.
    const wrong = await approve(signUps.john, { clientId: records.jane });
    expect([wrong.status, codeOf(wrong)]).toEqual([409, 'CLIENT_NOT_LINKABLE']);

    // Jane has a record: approving her as a new client is refused, linking works.
    const asNew = await approve(signUps.jane);
    expect([asNew.status, codeOf(asNew)]).toEqual([409, 'DUPLICATE_EMAIL']);
    const linked = await approve(signUps.jane, { clientId: records.jane });
    expect(linked.status).toBe(200);
    expect((linked.body as ApproveSignUpResponse).clientId).toBe(records.jane);
    expect(await account(signUps.jane)).toMatchObject({ status: 'ACTIVE', clientId: records.jane });

    const after = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.count({ where: { businessId: firmX.id } }),
    );
    expect(after).toBe(before); // linking creates no record
    const audit = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { entityId: signUps.jane.accountId, action: 'client_account.approved' },
        select: { metadata: true },
      }),
    );
    expect(audit.metadata).toMatchObject({ clientId: records.jane, linked: true });
  });

  it('two approvals at once: one wins, one client record', async () => {
    const [a, b] = await Promise.all([
      approve(signUps.race),
      approve(signUps.race, undefined, staff.adminX),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const records = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.count({ where: { email: signUps.race.email } }),
    );
    expect(records).toBe(1);
  });

  it('a sign-up that never verified both contacts is not in the queue', async () => {
    for (const res of [await approve(signUps.unverified), await decline(signUps.unverified)]) {
      expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
    }
  });
});

describe('decline', () => {
  it('closes the login, keeps the reason for the firm and tells the client', async () => {
    const res = await decline(signUps.decline, { reason: 'Not a client of ours' }, staff.adminX);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      clientAccountId: signUps.decline.accountId,
      status: 'DECLINED',
    });
    expect(await account(signUps.decline)).toMatchObject({
      status: 'DECLINED',
      declineReason: 'Not a client of ours',
      declinedByUserId: staff.adminX.id,
    });
    expect(outbox.at(-1)).toEqual({ kind: 'declined', to: signUps.decline.email });

    const signIn = await request(app.getHttpServer())
      .post(`/api/v1/portal/${firmX.slug}/auth/sign-in`)
      .set('origin', new URL(env.PORTAL_BASE_URL).origin)
      .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`)
      .send({ email: signUps.decline.email, password: LOCAL_PASSWORD });
    expect([signIn.status, codeOf(signIn)]).toEqual([401, 'INVALID_CREDENTIALS']);

    const audit = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { entityId: signUps.decline.accountId, action: 'client_account.declined' },
        select: { metadata: true, actorUserId: true },
      }),
    );
    expect(audit).toEqual({
      metadata: {
        withReason: true,
        notified: true,
        correlationId: (res.body as { correlationId: string }).correlationId,
      },
      actorUserId: staff.adminX.id,
    });

    for (const again of [await decline(signUps.decline), await approve(signUps.decline)]) {
      expect([again.status, codeOf(again)]).toEqual([409, 'NOT_PENDING']);
    }
  });

  it('SU-D3b: with notify unticked, a decline closes the login and emails nobody', async () => {
    await signUp('quiet', firmX, 59);
    const sent = outbox.length;
    const res = await decline(signUps.quiet, { notify: false }, staff.adminX);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await account(signUps.quiet)).toMatchObject({ status: 'DECLINED' });
    expect(outbox.slice(sent)).toEqual([]);
    const audit = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { entityId: signUps.quiet.accountId, action: 'client_account.declined' },
        select: { metadata: true },
      }),
    );
    expect(audit.metadata).toMatchObject({ notified: false });
  });
});

describe('#72 review', () => {
  /** A client record created by staff through R10's API, as the owner of firm X. */
  const createClient = async (email: string) => {
    const token = await tokenFor(staff.ownerX.email);
    return request(app.getHttpServer())
      .post('/api/v1/business/clients')
      .set('authorization', `Bearer ${token}`)
      .set('x-business-id', firmX.id)
      .send({ displayName: 'Made by staff', email });
  };

  it('approve and a new client with the same email at once: never two records', async () => {
    for (const key of ['clientsRace1', 'clientsRace2', 'clientsRace3'] as const) {
      const { email } = signUps[key];
      const [approved, created] = await Promise.all([approve(signUps[key]), createClient(email)]);
      const ok = [approved.status === 200, created.status === 201].filter(Boolean);
      expect([key, ok.length]).toEqual([key, 1]);
      const loser = approved.status === 200 ? created : approved;
      expect([key, loser.status, codeOf(loser)]).toEqual([key, 409, 'DUPLICATE_EMAIL']);
      const count = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
        tx.client.count({ where: { businessId: firmX.id, email } }),
      );
      expect([key, count]).toEqual([key, 1]);
    }
  });

  it('counts an archived record as a potential match, but never links it', async () => {
    const listed = await as(staff.ownerX, 'get', '?limit=100');
    const item = (listed.body as ClientSignUpList).items.find(
      (i) => i.clientAccountId === signUps.archived.accountId,
    );
    expect(item?.match).toBe('POTENTIAL_MATCH');
    const res = await approve(signUps.archived, { clientId: records.archived });
    expect([res.status, codeOf(res)]).toEqual([409, 'CLIENT_NOT_LINKABLE']);
  });

  it('refuses extra fields and control characters, and audits the list', async () => {
    const extra = await decline(signUps.archived, { reason: 'Not a client', force: true });
    expect([extra.status, codeOf(extra)]).toEqual([400, 'VALIDATION_FAILED']);
    for (const reason of ['bad\u0000byte', 'bell\u0007', 'escape\u001b[31m']) {
      const res = await decline(signUps.archived, { reason });
      expect([JSON.stringify(reason), res.status]).toEqual([JSON.stringify(reason), 400]);
    }
    const query = await as(staff.ownerX, 'get', '?debug=1');
    expect([query.status, codeOf(query)]).toEqual([400, 'VALIDATION_FAILED']);

    await as(staff.adminX, 'get', '?limit=2');
    const audit = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'client_sign_ups.listed', actorUserId: staff.adminX.id },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      }),
    );
    expect(audit.metadata).toEqual({ status: 'PENDING_APPROVAL', count: 2 });
  });

  it('approves even when the notice fails, and makes the profile row as R10 does', async () => {
    noticesFail = true;
    try {
      const res = await approve(signUps.notice);
      expect(res.status).toBe(200);
      const { clientId } = res.body as ApproveSignUpResponse;
      const profile = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
        tx.clientProfile.findUnique({ where: { clientId }, select: { clientId: true } }),
      );
      expect(profile).toEqual({ clientId });
    } finally {
      noticesFail = false;
    }
    expect(await account(signUps.notice)).toMatchObject({ status: 'ACTIVE' });
  });

  it('Q44 D2.13: staff see the failed approval email and retry it until it goes out', async () => {
    const path = `/${signUps.notice.accountId}`;
    const detail = async () => (await as(staff.ownerX, 'get', path)).body as ClientSignUpDetail;
    const failed = await detail();
    expect(failed.emailDelivery).toMatchObject({
      email: 'APPROVAL',
      status: 'FAILED',
      attempts: 1,
    });
    expect(failed.allowedActions).toEqual(['RETRY_EMAIL']);

    // Still down: the attempt is recorded and Retry Email stays offered.
    noticesFail = true;
    try {
      const again = await as(staff.ownerX, 'post', `${path}/retry-email`, {
        idempotencyKey: randomUUID(),
      });
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect((again.body as ClientSignUpDetail).emailDelivery).toMatchObject({
        status: 'FAILED',
        attempts: 2,
      });
    } finally {
      noticesFail = false;
    }

    // Mail is back: it goes out once, even when the same key is sent again.
    const sentBefore = outbox.filter((n) => n.to === signUps.notice.email).length;
    const key = randomUUID();
    const ok = await as(staff.ownerX, 'post', `${path}/retry-email`, { idempotencyKey: key });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const sent = ok.body as ClientSignUpDetail;
    expect(sent.emailDelivery).toMatchObject({ email: 'APPROVAL', status: 'SENT', attempts: 3 });
    expect(sent.allowedActions).toEqual([]);
    const replay = await as(staff.ownerX, 'post', `${path}/retry-email`, { idempotencyKey: key });
    expect(replay.status).toBe(200);
    const mine = outbox.filter((n) => n.to === signUps.notice.email);
    expect(mine.length - sentBefore).toBe(1);
    expect(mine.at(-1)).toMatchObject({ kind: 'approved' });

    // Nothing left to retry; another firm never reaches it.
    const done = await as(staff.ownerX, 'post', `${path}/retry-email`, {
      idempotencyKey: randomUUID(),
    });
    expect([done.status, (done.body as { error?: { code?: string } }).error?.code]).toEqual([
      409,
      'NOTHING_TO_RETRY',
    ]);
    const stranger = await as(
      ownerY,
      'post',
      `${path}/retry-email`,
      {
        idempotencyKey: randomUUID(),
      },
      firmY.id,
    );
    expect(stranger.status).toBe(404);
  });
});

describe('after the decisions', () => {
  it('the Approved tab shows the Client ID, and each request says who decided', async () => {
    const approved = (await as(staff.ownerX, 'get', '?status=APPROVED&limit=100'))
      .body as ClientSignUpList;
    const plain = approved.items.find((i) => i.clientAccountId === signUps.plain.accountId);
    const created = await account(signUps.plain);
    expect(plain).toMatchObject({
      status: 'APPROVED',
      match: null,
      client: { clientId: created.clientId, displayName: 'Fake plain' },
    });
    expect(plain?.approvedAt).not.toBeNull();
    expect(approved.counts.APPROVED).toBe(approved.total);

    const detail = (await as(staff.ownerX, 'get', `/${signUps.plain.accountId}`))
      .body as ClientSignUpDetail;
    expect(detail.history.at(-1)).toMatchObject({ kind: 'APPROVED', actorName: 'Fake staff' });
    expect(detail.candidates).toEqual([]);
    const declined = (await as(staff.ownerX, 'get', `/${signUps.decline.accountId}`))
      .body as ClientSignUpDetail;
    expect(declined).toMatchObject({ status: 'DECLINED', declineReason: 'Not a client of ours' });
    expect(declined.history.at(-1)).toMatchObject({ kind: 'DECLINED', actorName: 'Fake staff' });
  });
});

describe('versions, retries and the approval mode (D3, D4)', () => {
  const operations = (key: string) =>
    asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.clientSignupOperation.findMany({
        where: { idempotencyKey: key },
        select: { kind: true, actorUserId: true, status: true },
      }),
    );

  it('S04 to S06: one outcome per key, nothing sent twice; other data or an old version is refused', async () => {
    await signUp('retry', firmX, 20);
    const key = randomUUID();
    const stale = await approve(signUps.retry, { version: 2, idempotencyKey: key });
    expect([stale.status, codeOf(stale)]).toEqual([409, 'STALE_VERSION']);

    const sent = outbox.length;
    const first = await approve(signUps.retry, { version: 1, idempotencyKey: key });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'ACTIVE', version: 2 });
    // The retry (a timeout, a double click) gets the committed outcome and nothing happens again.
    const again = await approve(signUps.retry, { version: 1, idempotencyKey: key });
    expect([again.status, again.body]).toEqual([200, first.body]);
    expect(outbox.length).toBe(sent + 1);
    const clients = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.count({ where: { email: signUps.retry.email } }),
    );
    expect(clients).toBe(1);
    expect(await operations(key)).toEqual([
      { kind: 'APPROVE', actorUserId: staff.ownerX.id, status: 'COMMITTED' },
    ]);

    // The same key with other data never changes the earlier operation.
    const reused = await decline(signUps.retry, { version: 1, idempotencyKey: key });
    expect([reused.status, codeOf(reused)]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
    expect(await account(signUps.retry)).toMatchObject({ status: 'ACTIVE', version: 2 });
  });

  it('S11, S12, F05, F06: the mode changes once, audited; Automatic approves only without a match', async () => {
    const settings = async () =>
      (await as(staff.ownerX, 'get', '/settings')).body as ClientSignUpSettings;
    const patch = (body: object, by: Person = staff.ownerX) => as(by, 'patch', '/settings', body);
    const queued = async () =>
      ((await as(staff.ownerX, 'get', '')).body as ClientSignUpList).counts.PENDING_APPROVAL;
    const before = await queued();
    expect(await settings()).toMatchObject({ mode: 'MANUAL', version: 1 });

    const key = randomUUID();
    const denied = await patch(
      { mode: 'AUTOMATIC', version: 1, idempotencyKey: key },
      staff.staffX,
    );
    expect(denied.status).toBe(403);
    const stale = await patch({ mode: 'AUTOMATIC', version: 2, idempotencyKey: key });
    expect([stale.status, codeOf(stale)]).toEqual([409, 'STALE_VERSION']);
    const changed = await patch({ mode: 'AUTOMATIC', version: 1, idempotencyKey: key });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ mode: 'AUTOMATIC', version: 2 });
    const again = await patch({ mode: 'AUTOMATIC', version: 1, idempotencyKey: key });
    expect([again.status, again.body]).toEqual([200, changed.body]);
    const reused = await patch({ mode: 'MANUAL', version: 1, idempotencyKey: key });
    expect([reused.status, codeOf(reused)]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
    expect(await settings()).toMatchObject({ mode: 'AUTOMATIC', version: 2 });
    const audit = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findMany({
        where: { action: 'client_sign_up_policy.changed' },
        select: { metadata: true, actorUserId: true },
      }),
    );
    expect(audit).toEqual([
      {
        metadata: {
          from: 'MANUAL',
          to: 'AUTOMATIC',
          version: 2,
          correlationId: expect.any(String) as string,
        },
        actorUserId: staff.ownerX.id,
      },
    ]);
    // A mode change approves nothing already waiting.
    expect(await queued()).toBe(before);

    // The rule itself, in the app's own database, as a completed sign-up runs it.
    const db = app.get<Database>(DATABASE);
    const decide = (s: SignUp) =>
      db.withScope({ kind: 'business', businessId: firmX.id }, (tx) =>
        approveAutomatically(tx, firmX.id, s.accountId),
      );
    await signUp('auto', firmX, 21);
    const matchEmail = `r3-q-auto-record-${tag}@example.com`;
    await record('autoMatch', firmX, matchEmail);
    await signUp('autoMatch', firmX, 22, { email: matchEmail });
    expect(await decide(signUps.auto)).toMatchObject({ approved: true, policyVersion: 2 });
    expect(await account(signUps.auto)).toMatchObject({
      status: 'ACTIVE',
      approvedByUserId: null,
      decidedAutomatically: true,
      decisionPolicyVersion: 2,
      matchStatus: 'NO_MATCH',
      version: 2,
    });
    expect((await account(signUps.auto)).clientId).not.toBeNull();
    expect(await operations(`automatic:${signUps.auto.accountId}`)).toEqual([
      { kind: 'APPROVE', actorUserId: null, status: 'COMMITTED' },
    ]);
    // Decided once: a second run changes nothing. A match stays waiting, flagged.
    expect(await decide(signUps.auto)).toEqual({ approved: false });
    expect(await decide(signUps.autoMatch)).toEqual({ approved: false });
    expect(await account(signUps.autoMatch)).toMatchObject({
      status: 'PENDING_APPROVAL',
      clientId: null,
      matchStatus: 'POTENTIAL_MATCH',
    });
    const detail = (await as(staff.ownerX, 'get', `/${signUps.auto.accountId}`))
      .body as ClientSignUpDetail;
    expect(detail).toMatchObject({ status: 'APPROVED', automatic: true, allowedActions: [] });

    // Back to Manual Review: the rule approves nothing.
    const manual = await patch({ mode: 'MANUAL', version: 2, idempotencyKey: randomUUID() });
    expect(manual.body).toMatchObject({ mode: 'MANUAL', version: 3 });
    await signUp('manual', firmX, 23);
    expect(await decide(signUps.manual)).toEqual({ approved: false });
    expect(await account(signUps.manual)).toMatchObject({ status: 'PENDING_APPROVAL' });
  });
});

describe('Resolve Existing Account (D2, Rasel of Oct 26)', () => {
  const detail = async (s: SignUp) =>
    (await as(staff.ownerX, 'get', `/${s.accountId}`)).body as ClientSignUpDetail;
  const checks = (s: SignUp, candidateClientId: string, permissionScope: string | null) =>
    as(staff.ownerX, 'post', `/${s.accountId}/checks`, {
      candidateClientId,
      contactRef: 'CLIENT_PHONE',
      callOutcome: 'REACHED',
      identityResult: 'VERIFIED',
      permissionScope,
    });
  const onRecord = async (s: SignUp, path: string, candidateClientId: string, key = randomUUID()) =>
    as(staff.ownerX, 'post', `/${s.accountId}/${path}`, {
      candidateClientId,
      version: (await account(s)).version,
      idempotencyKey: key,
    });
  /** Moves a request's checks back, as if they were recorded 25 hours ago. */
  const age = (s: SignUp) =>
    asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.clientSignupVerification.updateMany({
        where: { clientAccountId: s.accountId },
        data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
      }),
    );
  const ops = (s: SignUp) =>
    asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.clientSignupOperation.findMany({
        where: { clientAccountId: s.accountId },
        select: { kind: true },
      }),
    );

  beforeAll(async () => {
    await signUp('linkB', firmX, 30);
    await signUp('restoreB', firmX, 31);
    await signUp('notMatchB', firmX, 32);
    await signUp('emailB', firmX, 33);
    await signUp('keepB', firmX, 34);
    await signUp('separateB', firmX, 35);
    // Each record has the sign-up's phone written another way and another email.
    await record('linkB', firmX, `r3-q-link-record-${tag}@example.com`, '(770) 555-0130');
    await record('restoreB', firmX, `r3-q-restore-record-${tag}@example.com`, '770.555.0131');
    await record('notMatchB', firmX, `r3-q-other-person-${tag}@example.com`, '7705550132');
    await record('emailB', firmX, signUps.emailB.email);
    await record('separateB', firmX, `r3-q-separate-record-${tag}@example.com`, '770-555-0135');
    // The person behind restoreB already has a login on that record.
    const owner = person('restoreOwner');
    await asOwner({ kind: 'platform' }, (tx) =>
      tx.user.create({
        data: { id: owner.id, cognitoSub: owner.id, pool: 'CLIENT', email: owner.email, name: 'R' },
      }),
    );
    await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.clientAccount.create({
        data: {
          businessId: firmX.id,
          userId: owner.id,
          email: owner.email,
          status: 'ACTIVE',
          clientId: records.restoreB,
          portalRole: 'PRIMARY',
        },
      }),
    );
  });

  it('F08 to F10: Link Existing Record waits for the three checks with permission to link, then keeps the Client ID', async () => {
    const before = await detail(signUps.linkB);
    expect(before.allowedActions).toEqual([
      'DECLINE',
      'KEEP_PENDING',
      'NOT_A_MATCH',
      'OVERRIDE_MATCH',
      'APPROVE_SEPARATE',
    ]);
    expect(before.candidates).toMatchObject([
      {
        clientId: records.linkB,
        matchedOn: ['phone'],
        resolution: 'OPEN',
        hasPortalLogin: false,
        checks: null,
        actions: [],
      },
    ]);
    const none = await onRecord(signUps.linkB, 'link', records.linkB);
    expect([none.status, codeOf(none)]).toEqual([409, 'CHECKS_REQUIRED']);
    // Only a record the request may belong to, and only a contact the record has.
    const other = await checks(signUps.linkB, records.other, 'LINK_RECORD');
    expect([other.status, codeOf(other)]).toEqual([409, 'NOT_A_CANDIDATE']);
    // Permission for another action does not count.
    expect((await checks(signUps.linkB, records.linkB, 'RESTORE_ACCESS')).status).toBe(200);
    const wrong = await onRecord(signUps.linkB, 'link', records.linkB);
    expect([wrong.status, codeOf(wrong)]).toEqual([409, 'CHECKS_REQUIRED']);

    const recorded = await checks(signUps.linkB, records.linkB, 'LINK_RECORD');
    expect(recorded.status).toBe(200);
    const c = (recorded.body as ClientSignUpDetail).candidates[0]!;
    expect(c).toMatchObject({ actions: ['LINK'], checks: { permissionScope: 'LINK_RECORD' } });
    const hours = (Date.parse(c.checks!.expiresAt) - Date.parse(c.checks!.recordedAt)) / 3_600_000;
    expect(hours).toBe(24);

    const sent = outbox.length;
    const linked = await onRecord(signUps.linkB, 'link', records.linkB);
    expect(linked.status).toBe(200);
    expect(linked.body).toMatchObject({ clientId: records.linkB, status: 'ACTIVE' });
    expect(await account(signUps.linkB)).toMatchObject({
      status: 'ACTIVE',
      clientId: records.linkB,
      matchStatus: 'LINKED',
    });
    // The record keeps its own email, and no second record was made.
    const kept = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.findUniqueOrThrow({ where: { id: records.linkB }, select: { email: true } }),
    );
    expect(kept.email).toBe(`r3-q-link-record-${tag}@example.com`);
    expect(outbox.slice(sent)).toEqual([
      expect.objectContaining({ kind: 'approved', to: signUps.linkB.email }),
    ]);
    expect(await ops(signUps.linkB)).toEqual([{ kind: 'LINK_EXISTING' }]);
    const after = await detail(signUps.linkB);
    expect(after.history.map((h) => h.kind)).toEqual(
      expect.arrayContaining(['CHECKS_RECORDED', 'LINKED', 'APPROVED']),
    );
  });

  it('S02, S03: Restore Access closes the request, makes no client and sends the existing login its recovery email', async () => {
    expect((await detail(signUps.restoreB)).candidates[0]).toMatchObject({
      hasPortalLogin: true,
      actions: [],
    });
    expect((await checks(signUps.restoreB, records.restoreB, 'BOTH')).status).toBe(200);
    // Checks older than 24 hours count no more.
    await age(signUps.restoreB);
    const old = await onRecord(signUps.restoreB, 'restore-access', records.restoreB);
    expect([old.status, codeOf(old)]).toEqual([409, 'CHECKS_REQUIRED']);
    const fresh = await checks(signUps.restoreB, records.restoreB, 'BOTH');
    expect((fresh.body as ClientSignUpDetail).candidates[0]!.actions).toEqual(['RESTORE_ACCESS']);
    // A record with a login is never linked a second login.
    const link = await onRecord(signUps.restoreB, 'link', records.restoreB);
    expect([link.status, codeOf(link)]).toEqual([409, 'CLIENT_NOT_LINKABLE']);
    expect((await account(signUps.restoreB)).status).toBe('PENDING_APPROVAL');

    const sent = outbox.length;
    const key = randomUUID();
    const restored = await onRecord(signUps.restoreB, 'restore-access', records.restoreB, key);
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ status: 'DECLINED', clientId: records.restoreB });
    const again = await as(staff.ownerX, 'post', `/${signUps.restoreB.accountId}/restore-access`, {
      candidateClientId: records.restoreB,
      version: (restored.body as { version: number }).version - 1,
      idempotencyKey: key,
    });
    expect([again.status, again.body]).toEqual([200, restored.body]);
    expect(await account(signUps.restoreB)).toMatchObject({
      status: 'DECLINED',
      clientId: null,
      declineReason: 'access restored',
    });
    // No decline notice to the sign-up's address; the recovery goes to the login on file.
    expect(outbox.slice(sent)).toEqual([]);
    const clients = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.count({ where: { email: signUps.restoreB.email } }),
    );
    expect(clients).toBe(0);
    expect(await ops(signUps.restoreB)).toEqual([{ kind: 'RESTORE_ACCESS' }]);
  });

  it('F12: Not a Match by Owner or Admin, with a reason, for phone matches; an email match stays blocked', async () => {
    const held = await approve(signUps.notMatchB);
    expect([held.status, codeOf(held)]).toEqual([409, 'POTENTIAL_MATCH']);
    const body = async () => ({ ...(await write(signUps.notMatchB)), reason: 'Another person' });
    const byStaff = await as(
      staff.staffX,
      'post',
      `/${signUps.notMatchB.accountId}/not-a-match`,
      await body(),
    );
    expect(byStaff.status).toBe(403);
    const noReason = await as(staff.ownerX, 'post', `/${signUps.notMatchB.accountId}/not-a-match`, {
      ...(await write(signUps.notMatchB)),
    });
    expect(noReason.status).toBe(400);
    const resolved = await as(
      staff.adminX,
      'post',
      `/${signUps.notMatchB.accountId}/not-a-match`,
      await body(),
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body).toMatchObject({ resolved: 1, version: 2 });
    const now = await detail(signUps.notMatchB);
    expect(now).toMatchObject({ match: 'NO_MATCH', version: 2 });
    expect(now.candidates[0]).toMatchObject({ resolution: 'NOT_A_MATCH' });
    expect(now.allowedActions).toEqual(['APPROVE', 'DECLINE', 'KEEP_PENDING']);
    expect(now.history.find((h) => h.kind === 'NOT_A_MATCH')).toMatchObject({
      note: 'Another person',
    });
    // Approving checks again and now makes the new client.
    const approved = await approve(signUps.notMatchB);
    expect(approved.status).toBe(200);
    expect(approved.body.clientId).not.toBe(records.notMatchB);

    expect((await detail(signUps.emailB)).allowedActions).toEqual(['DECLINE', 'KEEP_PENDING']);
    const email = await as(staff.ownerX, 'post', `/${signUps.emailB.accountId}/not-a-match`, {
      ...(await write(signUps.emailB)),
      reason: 'Not her',
    });
    expect([email.status, codeOf(email)]).toEqual([409, 'DUPLICATE_EMAIL']);
  });

  it('Clients Review 3 R02: Approve as Separate Account resolves the phone match and approves in one step, audited', async () => {
    const s = signUps.separateB;
    const before = await detail(s);
    expect(before.allowedActions).toContain('APPROVE_SEPARATE');
    expect(before.candidates).toMatchObject([
      { clientId: records.separateB, matchedOn: ['phone'], resolution: 'OPEN' },
    ]);
    // Staff may not; a reason is required; not together with linking a record.
    expect((await approve(s, { separateReason: 'Different person' }, staff.staffX)).status).toBe(
      403,
    );
    expect((await approve(s, { separateReason: '' })).status).toBe(400);
    expect(
      (await approve(s, { separateReason: 'Different person', clientId: records.separateB }))
        .status,
    ).toBe(400);
    expect((await account(s)).status).toBe('PENDING_APPROVAL');

    const body = {
      version: (await account(s)).version,
      idempotencyKey: randomUUID(),
      separateReason: 'Different person, other date of birth',
    };
    const done = await as(staff.adminX, 'post', `/${s.accountId}/approve`, body);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    // A new client: the matched record is kept as it is, nothing merged.
    expect(done.body.clientId).not.toBe(records.separateB);
    // The same key returns the same outcome and does nothing again.
    const again = await as(staff.adminX, 'post', `/${s.accountId}/approve`, body);
    expect(again.body.clientId).toBe(done.body.clientId);
    const after = await detail(s);
    expect(after.status).toBe('APPROVED');
    // The record is marked not this person, with who and the reason.
    const marked = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.clientSignupMatchCandidate.findFirstOrThrow({
        where: { clientAccountId: s.accountId, candidateClientId: records.separateB },
        select: { resolution: true, reviewedByUserId: true, rationale: true },
      }),
    );
    expect(marked).toEqual({
      resolution: 'NOT_A_MATCH',
      reviewedByUserId: staff.adminX.id,
      rationale: 'Different person, other date of birth',
    });
    expect(after.history.map((h) => [h.kind, h.note])).toEqual(
      expect.arrayContaining([
        ['NOT_A_MATCH', 'Different person, other date of birth'],
        ['APPROVED', null],
      ]),
    );
    const entries = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firmX.id, entityId: s.accountId },
        orderBy: { createdAt: 'asc' },
        select: { action: true, actorUserId: true, metadata: true },
      }),
    );
    const resolved = entries.find((e) => e.action === 'client_sign_up.not_a_match');
    expect(resolved).toMatchObject({
      actorUserId: staff.adminX.id,
      metadata: { resolved: 1, matchedClientIds: [records.separateB], separateAccount: true },
    });
    // The reason is in the request's history only, never in the audit log.
    expect(JSON.stringify(resolved?.metadata)).not.toContain('date of birth');
    expect(entries.find((e) => e.action === 'client_account.approved')?.metadata).toMatchObject({
      separateFrom: [records.separateB],
      linked: false,
    });

    // An email match never offers it, and the API refuses it.
    expect((await detail(signUps.emailB)).allowedActions).not.toContain('APPROVE_SEPARATE');
    const email = await approve(signUps.emailB, { separateReason: 'Not her' });
    expect([email.status, codeOf(email)]).toEqual([409, 'DUPLICATE_EMAIL']);
    // With no open match there is nothing to resolve.
    const none = await approve(signUps.keepB, { separateReason: 'Nobody' });
    expect([none.status, codeOf(none)]).toEqual([409, 'NOT_A_CANDIDATE']);
  });

  it('F11: Keep Pending changes nothing and keeps the note in the history', async () => {
    const kept = await as(staff.ownerX, 'post', `/${signUps.keepB.accountId}/keep-pending`, {
      note: 'Waiting for the client to call back',
      idempotencyKey: randomUUID(),
    });
    expect(kept.status).toBe(200);
    expect(await account(signUps.keepB)).toMatchObject({ status: 'PENDING_APPROVAL', version: 1 });
    const d = await detail(signUps.keepB);
    expect(d.history.find((h) => h.kind === 'KEPT_PENDING')).toMatchObject({
      note: 'Waiting for the client to call back',
      actorName: expect.any(String),
    });
  });
});

describe("R04: a business client's contact person signs up (Client Portal Review 3)", () => {
  const contactEmail = `r3-q-contact-${tag}@example.com`;
  const detail = async (s: SignUp) =>
    (await as(staff.ownerX, 'get', `/${s.accountId}`)).body as ClientSignUpDetail;
  /**
   * A Business client: the business's own email and phone on the record, the person who runs it
   * on the profile (the responsible party), as the Clients module keeps them.
   */
  const business = async (key: 'business' | 'businessAuto', email: string, phone: string) => {
    await record(key, firmX, `r3-q-${key.toLowerCase()}-${tag}@example.com`, '(770) 555-0199');
    await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.clientProfile.create({
        data: {
          businessId: firmX.id,
          clientId: records[key],
          responsiblePartyName: 'Fake Contact',
          responsiblePartyEmail: email,
          responsiblePartyPhone: phone,
        },
      }),
    );
  };

  beforeAll(async () => {
    // Sign-up minute 42 has the phone +17705550142: the contact's. Minute 44 matches nothing.
    await business('business', contactEmail, '+17705550142');
    await signUp('contactEmail', firmX, 44, { email: contactEmail });
    await signUp('contactPhone', firmX, 42);
  });

  it("the contact person's email or phone is a possible match: approving a new client is refused", async () => {
    for (const s of [signUps.contactEmail, signUps.contactPhone]) {
      const res = await approve(s);
      expect([res.status, codeOf(res)]).toEqual([409, 'POTENTIAL_MATCH']);
      expect(await account(s)).toMatchObject({ status: 'PENDING_APPROVAL', clientId: null });
    }
    // R23: the business's own email and phone, and the contact person's value that matched.
    const own = { email: `r3-q-business-${tag}@example.com`, phone: '(770) 555-0199' };
    expect((await detail(signUps.contactEmail)).candidates).toEqual([
      expect.objectContaining({
        clientId: records.business,
        matchedOn: ['contact_email'],
        existing: { ...own, contactEmail, contactPhone: null, masked: false },
      }),
    ]);
    expect((await detail(signUps.contactPhone)).candidates).toEqual([
      expect.objectContaining({
        clientId: records.business,
        matchedOn: ['contact_phone'],
        existing: { ...own, contactEmail: null, contactPhone: '+17705550142', masked: false },
      }),
    ]);
  });

  it('an override by Owner or Admin records who, why and on what; the approval then confirms the type', async () => {
    const s = signUps.contactPhone;
    await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.clientAccount.update({
        where: { id: s.accountId },
        data: {
          accountType: 'BUSINESS',
          businessName: 'Example Bakery LLC (fake)',
          businessAddressLine1: '100 Example Street',
          businessCity: 'Las Vegas',
          businessState: 'NV',
          businessPostalCode: '89101',
          businessEinStatus: 'HAS_EIN',
          classificationReview: true,
        },
      }),
    );
    const before = await detail(s);
    expect(before).toMatchObject({
      classificationReview: true,
      business: {
        name: 'Example Bakery LLC (fake)',
        addressLine1: '100 Example Street',
        addressLine2: null,
        city: 'Las Vegas',
        state: 'NV',
        postalCode: '89101',
        einStatus: 'HAS_EIN',
      },
    });
    expect(before.allowedActions).toContain('OVERRIDE_MATCH');
    expect(before.allowedActions).not.toContain('APPROVE');

    const path = `/${s.accountId}/override-match`;
    const words = {
      reason: 'Two businesses share this phone',
      evidence: 'Called the number on the record',
    };
    const body = { ...(await write(s)), ...words };
    const refused = async (res: Response) => [res.status, codeOf(res)];
    expect(await refused(await as(staff.staffX, 'post', path, body))).toEqual([403, 'FORBIDDEN']);
    expect((await as(ownerY, 'post', path, body, firmY.id)).status).toBe(404);
    expect(
      await refused(await as(staff.adminX, 'post', path, { ...body, evidence: undefined })),
    ).toEqual([400, 'VALIDATION_FAILED']);
    expect(await refused(await as(staff.adminX, 'post', path, { ...body, version: 99 }))).toEqual([
      409,
      'STALE_VERSION',
    ]);

    const done = await as(staff.adminX, 'post', path, body);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ overridden: 1, version: body.version + 1 });
    // A retry with the same key answers the same and does nothing again.
    expect((await as(staff.adminX, 'post', path, body)).body).toMatchObject(done.body as object);

    const [kept, audit] = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      Promise.all([
        tx.clientSignupMatchCandidate.findFirstOrThrow({
          where: { clientAccountId: s.accountId, candidateClientId: records.business },
        }),
        tx.auditLog.findMany({
          where: { entityId: s.accountId, action: 'client_sign_up.match_overridden' },
        }),
      ]),
    );
    expect(kept).toMatchObject({
      resolution: 'OVERRIDDEN',
      reviewedByUserId: staff.adminX.id,
      rationale: words.reason,
      evidence: words.evidence,
    });
    expect(kept.reviewedAt).not.toBeNull();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: staff.adminX.id });
    // The member's words stay on the request, never in the audit log.
    expect(JSON.stringify(audit[0]!.metadata)).not.toContain('phone');

    const after = await detail(s);
    expect(after.candidates[0]).toMatchObject({ resolution: 'OVERRIDDEN' });
    expect(after.allowedActions).toContain('APPROVE');
    expect(after.allowedActions).not.toContain('OVERRIDE_MATCH');
    expect(after.history).toContainEqual(
      expect.objectContaining({
        kind: 'MATCH_OVERRIDDEN',
        actorName: 'Fake staff',
        note: words.reason,
        evidence: words.evidence,
      }),
    );

    // The applicant wasn't sure of the account type: the approval must confirm it.
    expect(await refused(await approve(s))).toEqual([409, 'CLASSIFICATION_REQUIRED']);
    expect(await account(s)).toMatchObject({ status: 'PENDING_APPROVAL', clientId: null });
    const approved = await approve(s, { accountType: 'BUSINESS' });
    expect(approved.status).toBe(200);
    expect(approved.body.clientId).not.toBe(records.business);
    const client = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.client.findUniqueOrThrow({
        where: { id: approved.body.clientId as string },
        include: { profile: true },
      }),
    );
    expect(client).toMatchObject({
      accountType: 'BUSINESS',
      profile: {
        businessName: 'Example Bakery LLC (fake)',
        addressLine1: '100 Example Street',
        city: 'Las Vegas',
        state: 'NV',
        postalCode: '89101',
        einStatus: 'HAS_EIN',
        einLast4: null,
      },
    });
    expect((await detail(s)).classificationReview).toBe(false);
  });

  it('an email match is never overridden: one email, one client', async () => {
    const res = await as(staff.ownerX, 'post', `/${signUps.emailB.accountId}/override-match`, {
      ...(await write(signUps.emailB)),
      reason: 'Trying anyway',
      evidence: 'Nothing',
    });
    expect([res.status, codeOf(res)]).toEqual([409, 'DUPLICATE_EMAIL']);
  });

  it('the firm may say it is not this person: it is someone else at the business', async () => {
    const d = await detail(signUps.contactEmail);
    expect(d.allowedActions).toContain('NOT_A_MATCH');
    const resolved = await as(
      staff.ownerX,
      'post',
      `/${signUps.contactEmail.accountId}/not-a-match`,
      {
        ...(await write(signUps.contactEmail)),
        reason: 'A different person at the business',
      },
    );
    expect(resolved.status).toBe(200);
    const approved = await approve(signUps.contactEmail);
    expect(approved.status).toBe(200);
    expect(approved.body.clientId).not.toBe(records.business);
  });

  it('Automatic Approval never makes a second client for the contact person', async () => {
    const db = app.get<Database>(DATABASE);
    await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.businessSettings.upsert({
        where: { businessId: firmX.id },
        create: { businessId: firmX.id, clientSignupMode: 'AUTOMATIC' },
        update: { clientSignupMode: 'AUTOMATIC' },
      }),
    );
    try {
      // Another business, its contact's phone that of the sign-up at minute 43:
      // +17705550143.
      await business('businessAuto', `r3-q-contact-auto-${tag}@example.com`, '+17705550143');
      await signUp('contactAuto', firmX, 43);
      const decided = await db.withScope({ kind: 'business', businessId: firmX.id }, (tx) =>
        approveAutomatically(tx, firmX.id, signUps.contactAuto.accountId),
      );
      expect(decided).toEqual({ approved: false });
      expect(await account(signUps.contactAuto)).toMatchObject({
        status: 'PENDING_APPROVAL',
        clientId: null,
        matchStatus: 'POTENTIAL_MATCH',
      });

      // Nobody matches, but the person wasn't sure of the account type: the firm reviews it.
      await signUp('unsureAuto', firmX, 45);
      await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
        tx.clientAccount.update({
          where: { id: signUps.unsureAuto.accountId },
          data: { classificationReview: true },
        }),
      );
      expect(
        await db.withScope({ kind: 'business', businessId: firmX.id }, (tx) =>
          approveAutomatically(tx, firmX.id, signUps.unsureAuto.accountId),
        ),
      ).toEqual({ approved: false });
      expect(await account(signUps.unsureAuto)).toMatchObject({
        status: 'PENDING_APPROVAL',
        clientId: null,
        matchStatus: 'NO_MATCH',
      });
    } finally {
      await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
        tx.businessSettings.update({
          where: { businessId: firmX.id },
          data: { clientSignupMode: 'MANUAL' },
        }),
      );
    }
  });
});

describe('Templates Review 3 M02: approve and decline in the firm’s own words', () => {
  const template = async (firm: { id: string }, by: Person) =>
    asOwner({ kind: 'business', businessId: firm.id }, async (tx) => {
      const t = await tx.messageTemplate.create({
        data: {
          businessId: firm.id,
          kind: 'EMAIL',
          name: `Fake welcome ${randomUUID().slice(0, 8)}`,
          subject: 'Welcome [Client First Name]',
          body: '<p>Hello [Client Full Name], your invoice [Invoice Number].</p>',
          status: 'ACTIVE',
          ownerUserId: by.id,
        },
        select: { id: true },
      });
      return t.id;
    });
  const preview = async (who: Person, id: string, signUpId: string, businessId = firmX.id) =>
    request(app.getHttpServer())
      .post(`/api/v1/business/templates/${id}/preview`)
      .set('authorization', `Bearer ${await tokenFor(who.email)}`)
      .set('x-business-id', businessId)
      .send({ signUpId });
  const uses = (templateId: string) =>
    asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.messageTemplateUse.findMany({ where: { templateId }, select: { entityId: true } }),
    );

  it('fills the words from the waiting sign-up, for its own firm’s managers only', async () => {
    await signUp('wordsYes', firmX, 58);
    const id = await template(firmX, staff.ownerX);
    const res = await preview(staff.adminX, id, signUps.wordsYes.accountId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      sample: false,
      unresolved: ['Invoice Number'],
      recipient: { email: signUps.wordsYes.email, phone: null },
    });
    expect(JSON.stringify(res.body)).not.toContain('[Client');
    // Staff do not decide sign-ups; another firm's sign-up and a decided one do not exist here.
    expect((await preview(staff.staffX, id, signUps.wordsYes.accountId)).status).toBe(404);
    expect((await preview(staff.ownerX, id, signUps.ofY.accountId)).status).toBe(404);
    expect((await preview(staff.ownerX, id, signUps.declined.accountId)).status).toBe(404);
  });

  it('sends them, records the use, and refuses another firm’s template with nothing decided', async () => {
    const mine = await template(firmX, staff.ownerX);
    const theirs = await template(firmY, ownerY);
    const words = { subject: 'Welcome', text: 'Hello, we are glad to have you.' };
    const refused = await approve(signUps.wordsYes, { message: { templateId: theirs, ...words } });
    expect(refused.status).toBe(404);
    expect(await account(signUps.wordsYes)).toMatchObject({ status: 'PENDING_APPROVAL' });

    const done = await approve(signUps.wordsYes, { message: { templateId: mine, ...words } });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(outbox.at(-1)).toMatchObject({ kind: 'approved', to: signUps.wordsYes.email, words });
    expect(await uses(mine)).toEqual([{ entityId: signUps.wordsYes.accountId }]);

    await signUp('wordsNo', firmX, 57);
    const no = { subject: 'About your request', text: 'We can’t take new clients right now.' };
    const declined = await decline(signUps.wordsNo, {
      reason: 'Private reason (fake)',
      message: { templateId: mine, ...no },
    });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    expect(outbox.at(-1)).toMatchObject({ kind: 'declined', words: no });
    expect(JSON.stringify(outbox.at(-1))).not.toContain('Private reason');

    // With the email off, the words go nowhere and no use is recorded.
    await signUp('wordsOff', firmX, 56);
    const sent = outbox.length;
    const off = await decline(signUps.wordsOff, {
      notify: false,
      message: { templateId: mine, ...no },
    });
    expect(off.status).toBe(200);
    expect(outbox.length).toBe(sent);
    expect((await uses(mine)).map((u) => u.entityId)).not.toContain(signUps.wordsOff.accountId);
  });
});

describe('Templates Review 3 R3-R05: no announcements, chosen at sign-up', () => {
  const optOuts = (clientId: string, businessId = firmX.id) =>
    asOwner({ kind: 'business', businessId }, (tx) =>
      tx.communicationOptOut.findMany({
        where: { clientId },
        orderBy: { channel: 'asc' },
        select: { businessId: true, channel: true, category: true, source: true },
      }),
    );
  const off = (channel: 'EMAIL' | 'PORTAL', source: 'SIGNUP' | 'LINK', businessId = firmX.id) => ({
    businessId,
    channel,
    category: 'ANNOUNCEMENT',
    source,
  });

  beforeAll(async () => {
    await signUp('quietNew', firmX, 50, { announcementOptOut: true });
    await signUp('quietLinked', firmX, 51, { announcementOptOut: true });
    await signUp('quietMatched', firmX, 52, { announcementOptOut: true });
    await signUp('quietOfY', firmY, 53, { announcementOptOut: true });
    await record('quietLinked', firmX, signUps.quietLinked.email);
    await record('quietMatched', firmX, `r3-q-quiet-record-${tag}@example.com`, '(770) 555-0152');
  });

  it('a new client starts with the opt-outs, and the audit entry says so', async () => {
    const res = await approve(signUps.quietNew);
    expect(res.status).toBe(200);
    const { clientId } = res.body as ApproveSignUpResponse;
    expect(await optOuts(clientId)).toEqual([off('EMAIL', 'SIGNUP'), off('PORTAL', 'SIGNUP')]);
    const entry = await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { entityId: signUps.quietNew.accountId, action: 'client_account.approved' },
        select: { metadata: true },
      }),
    );
    expect(entry.metadata).toMatchObject({ announcementsOff: true });
  });

  it('a linked record gets them too, and keeps an opt-out it already had', async () => {
    await asOwner({ kind: 'business', businessId: firmX.id }, (tx) =>
      tx.communicationOptOut.create({
        data: {
          businessId: firmX.id,
          clientId: records.quietLinked,
          channel: 'EMAIL',
          category: 'ANNOUNCEMENT',
          source: 'LINK',
        },
      }),
    );
    expect((await approve(signUps.quietLinked, { clientId: records.quietLinked })).status).toBe(
      200,
    );
    expect(await optOuts(records.quietLinked)).toEqual([
      off('EMAIL', 'LINK'),
      off('PORTAL', 'SIGNUP'),
    ]);
  });

  it('Link Existing Record after the three checks keeps the choice', async () => {
    const at = `/${signUps.quietMatched.accountId}`;
    const candidateClientId = records.quietMatched;
    const checked = await as(staff.ownerX, 'post', `${at}/checks`, {
      candidateClientId,
      contactRef: 'CLIENT_PHONE',
      callOutcome: 'REACHED',
      identityResult: 'VERIFIED',
      permissionScope: 'LINK_RECORD',
    });
    expect(checked.status).toBe(200);
    const linked = await as(staff.ownerX, 'post', `${at}/link`, {
      candidateClientId,
      version: (await account(signUps.quietMatched)).version,
      idempotencyKey: randomUUID(),
    });
    expect(linked.status).toBe(200);
    expect(await optOuts(candidateClientId)).toEqual([
      off('EMAIL', 'SIGNUP'),
      off('PORTAL', 'SIGNUP'),
    ]);
  });

  it("another firm's sign-up is never decided here, and its opt-outs stay in its own firm", async () => {
    const refused = await as(staff.ownerX, 'post', `/${signUps.quietOfY.accountId}/approve`, {
      version: 1,
      idempotencyKey: randomUUID(),
    });
    expect(refused.status).toBe(404);
    const res = await as(
      ownerY,
      'post',
      `/${signUps.quietOfY.accountId}/approve`,
      { version: 1, idempotencyKey: randomUUID() },
      firmY.id,
    );
    expect(res.status).toBe(200);
    const { clientId } = res.body as ApproveSignUpResponse;
    expect(await optOuts(clientId, firmY.id)).toEqual([
      off('EMAIL', 'SIGNUP', firmY.id),
      off('PORTAL', 'SIGNUP', firmY.id),
    ]);
  });
});
